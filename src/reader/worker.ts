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

async function loadEngine(): Promise<Engine | null> {
  try {
    const response = await fetch(wasmUrl);
    return new Engine(await WebAssembly.compile(await response.arrayBuffer()));
  } catch (error) {
    console.warn("No WASM engine, using the fallback reader", error);
    return null;
  }
}

/** If the engine crashes on a batch, the fallback reads that batch and the engine starts over. */
const readWith =
  (engine: Engine | null) =>
  (files: Array<Stored>): Packed => {
    if (!engine) {
      return readWithoutEngine(files);
    }
    try {
      return engine.read(files);
    } catch (error) {
      console.warn("The engine failed on a batch, the fallback will read it", error);
      engine.reset();
      return readWithoutEngine(files);
    }
  };

const engine = loadEngine();

async function handle(sources: Array<Source>): Promise<void> {
  try {
    await collect(sources, readWith(await engine), {
      batch: (batch) => send({ kind: "batch", batch }, [batch.packed.numbers.buffer]),
      statuses: (statuses) => send({ kind: "statuses", statuses }),
      skipped: (skipped) => send({ kind: "skipped", skipped }),
      progress: (progress) => send({ kind: "progress", progress }),
    });
    send({ kind: "done" });
  } catch (error) {
    send({ kind: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

// One drop at a time, in the order they arrived.
let queue = Promise.resolve();
addEventListener("message", ({ data }: MessageEvent<Array<Source>>) => {
  queue = queue.then(() => handle(data));
});
