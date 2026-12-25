import { NUMS } from "./row.ts";
import type { Packed } from "./row.ts";
import type { Stored } from "./stored.ts";

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (size: number, align: number) => number;
  blood_free: (at: number, size: number) => void;
  cuadra_read: (
    data: number,
    dataLen: number,
    texts: number,
    textsLen: number,
    nums: number,
    numsLen: number,
    out: number,
    outLen: number,
  ) => void;
};

const HEADER = 16;
/** Los textos de una fila rara vez pasan de 400 bytes. Si no caben, se repite con lo que pidió. */
const TEXT_GUESS = 512;

/** Puente con engine/cuadra.blood. El módulo no importa nada: no puede leer disco ni red. */
export class Engine {
  readonly #module: WebAssembly.Module;
  #wasm!: Exports;

  constructor(module: WebAssembly.Module) {
    this.#module = module;
    this.reset();
  }

  /** Tras un error interno la memoria del módulo ya no es de fiar: se empieza con otra. */
  reset(): void {
    this.#wasm = new WebAssembly.Instance(this.#module, {}).exports as unknown as Exports;
    this.#wasm.__wasm_call_ctors?.();
  }

  get memory(): number {
    return this.#wasm.memory.buffer.byteLength;
  }

  read(files: Array<Stored>, textRoom = files.length * TEXT_GUESS): Packed {
    const wasm = this.#wasm;
    const dataLen = files.reduce((sum, f) => sum + HEADER + f.bytes.length, 0);
    const numsLen = files.length * NUMS;
    const sizes = [dataLen, textRoom, numsLen * 8, 16].map((n) => Math.max(n, 1));
    const spots = sizes.map((n) => wasm.blood_alloc(n, 16) >>> 0);
    if (spots.includes(0)) {
      throw new Error("El motor se quedó sin memoria");
    }
    const [data, texts, nums, out] = spots as [number, number, number, number];
    const heap = new Uint8Array(wasm.memory.buffer);
    const view = new DataView(wasm.memory.buffer);
    let at = data;
    for (const f of files) {
      view.setUint32(at, f.method, true);
      view.setUint32(at + 4, f.crc, true);
      view.setUint32(at + 8, f.size, true);
      view.setUint32(at + 12, f.bytes.length, true);
      heap.set(f.bytes, at + HEADER);
      at += HEADER + f.bytes.length;
    }
    wasm.cuadra_read(data, dataLen, texts, textRoom, nums, numsLen, out, 2);
    const [count, textLen] = new Float64Array(wasm.memory.buffer, out, 2) as unknown as [number, number];
    if (count !== files.length) {
      throw new Error(`El motor leyó ${count} de ${files.length} archivos`);
    }
    const fits = textLen <= textRoom;
    const packed = fits && {
      count,
      texts: new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, texts, textLen)),
      nums: new Float64Array(wasm.memory.buffer, nums, numsLen).slice(),
    };
    spots.forEach((spot, i) => wasm.blood_free(spot, sizes[i]!));
    return packed || this.read(files, textLen);
  }
}
