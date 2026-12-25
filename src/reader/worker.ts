import wasmUrl from "../../engine/cuadra.wasm?url";
import { collect } from "./collect.ts";
import type { Batch, Progress, Skipped, Source } from "./collect.ts";
import { Engine } from "./engine.ts";
import { readWithoutEngine } from "./fallback.ts";
import type { SatStatus } from "./metadata.ts";
import type { Packed } from "./row.ts";
import type { Stored } from "./stored.ts";

export type FromWorker =
  | { kind: "batch"; batch: Batch }
  | { kind: "statuses"; statuses: Array<SatStatus> }
  | { kind: "skipped"; skipped: Skipped }
  | { kind: "progress"; progress: Progress }
  | { kind: "done" }
  | { kind: "error"; message: string };

const send = (message: FromWorker, transfer: Array<Transferable> = []) => postMessage(message, { transfer });

const engine: Promise<Engine | null> = fetch(wasmUrl)
  .then((response) => response.arrayBuffer())
  .then((bytes) => WebAssembly.compile(bytes))
  .then((module) => new Engine(module))
  .catch((error: unknown) => {
    console.warn("Sin motor WASM, se usa el lector de respaldo", error);
    return null;
  });

/** Si el motor truena con un lote, ese lote lo lee el respaldo y el motor arranca de cero. */
function reader(motor: Engine | null) {
  return (files: Array<Stored>): Packed => {
    if (!motor) {
      return readWithoutEngine(files);
    }
    try {
      return motor.read(files);
    } catch (error) {
      console.warn("El motor falló con un lote, lo lee el respaldo", error);
      motor.reset();
      return readWithoutEngine(files);
    }
  };
}

let queue: Promise<void> = Promise.resolve();

addEventListener("message", ({ data }: MessageEvent<Array<Source>>) => {
  queue = queue.then(async () => {
    try {
      await collect(data, reader(await engine), {
        batch: (batch) => send({ kind: "batch", batch }, [batch.packed.nums.buffer]),
        statuses: (statuses) => send({ kind: "statuses", statuses }),
        skipped: (skipped) => send({ kind: "skipped", skipped }),
        progress: (progress) => send({ kind: "progress", progress }),
      });
      send({ kind: "done" });
    } catch (error) {
      send({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  });
});
