import { NUMBERS_PER_ROW } from "./row.ts";
import type { Packed } from "./row.ts";
import type { Stored } from "./stored.ts";

type EngineExports = {
  /** Only there when the module has something to set up. */
  __wasm_call_ctors?: () => void;
  memory: WebAssembly.Memory;
  blood_alloc: (size: number, align: number) => number;
  blood_free: (at: number, size: number) => void;
  cuadra_read: (
    input: number,
    inputSize: number,
    texts: number,
    textsSize: number,
    numbers: number,
    numbersLength: number,
    result: number,
    resultLength: number,
  ) => void;
};

function assertEngine(exports: WebAssembly.Exports): asserts exports is EngineExports {
  for (const name of ["blood_alloc", "blood_free", "cuadra_read"]) {
    if (typeof exports[name] !== "function") {
      throw new TypeError(`The engine doesn't export ${name}`);
    }
  }
  if (typeof exports.memory !== "object") {
    throw new TypeError("The engine doesn't export its memory");
  }
}

/** The module imports nothing, so it can't reach the disk or the network. */
function start(module: WebAssembly.Module): EngineExports {
  const { exports } = new WebAssembly.Instance(module, {});
  assertEngine(exports);
  exports.__wasm_call_ctors?.();
  return exports;
}

const ALIGNMENT = 16;
const HEADER_SIZE = 16;
const RESULT_LENGTH = 2;
/** A row's texts rarely exceed 400 bytes. When they don't fit, the batch is read again with the room it asked for. */
const TEXT_GUESS = 512;

/** Bridge to engine/cuadra.blood. */
export class Engine {
  readonly #module: WebAssembly.Module;
  #wasm: EngineExports;

  constructor(module: WebAssembly.Module) {
    this.#module = module;
    this.#wasm = start(module);
  }

  /** After an internal error the module's memory can't be trusted: start over with a new one. */
  reset(): void {
    this.#wasm = start(this.#module);
  }

  get memorySize(): number {
    return this.#wasm.memory.buffer.byteLength;
  }

  read(files: Array<Stored>, textRoom = files.length * TEXT_GUESS): Packed {
    const wasm = this.#wasm;
    const blocks: Array<{ at: number; size: number }> = [];
    const allocate = (wanted: number): number => {
      const size = Math.max(wanted, 1);
      const at = wasm.blood_alloc(size, ALIGNMENT) >>> 0;
      if (!at) {
        throw new RangeError("The engine ran out of memory");
      }
      blocks.push({ at, size });
      return at;
    };

    const inputSize = files.reduce((sum, file) => sum + HEADER_SIZE + file.bytes.length, 0);
    const numbersLength = files.length * NUMBERS_PER_ROW;
    const input = allocate(inputSize);
    const texts = allocate(textRoom);
    const numbers = allocate(numbersLength * Float64Array.BYTES_PER_ELEMENT);
    const result = allocate(RESULT_LENGTH * Float64Array.BYTES_PER_ELEMENT);

    writeInput(wasm.memory.buffer, input, files);
    wasm.cuadra_read(input, inputSize, texts, textRoom, numbers, numbersLength, result, RESULT_LENGTH);

    // The engine may have grown its memory, which detaches earlier views.
    const { buffer } = wasm.memory;
    const [count = 0, textSize = 0] = new Float64Array(buffer, result, RESULT_LENGTH);
    if (count !== files.length) {
      throw new Error(`The engine read ${count} of ${files.length} files`);
    }
    const packed = textSize <= textRoom && {
      count,
      texts: new TextDecoder().decode(new Uint8Array(buffer, texts, textSize)),
      numbers: new Float64Array(buffer, numbers, numbersLength).slice(),
    };
    for (const { at, size } of blocks) {
      wasm.blood_free(at, size);
    }
    return packed || this.read(files, textSize);
  }
}

function writeInput(buffer: ArrayBuffer, start: number, files: Array<Stored>): void {
  const heap = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let at = start;
  for (const { method, crc, size, bytes } of files) {
    view.setUint32(at, method, true);
    view.setUint32(at + 4, crc, true);
    view.setUint32(at + 8, size, true);
    view.setUint32(at + 12, bytes.length, true);
    heap.set(bytes, at + HEADER_SIZE);
    at += HEADER_SIZE + bytes.length;
  }
}
