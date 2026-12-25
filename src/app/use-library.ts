import { useCallback, useEffect, useRef, useState } from "react";
import { Collector, EMPTY_LIBRARY } from "../data/library.ts";
import type { Library } from "../data/library.ts";
import type { Progress, Source } from "../reader/collect.ts";
import type { FromWorker } from "../reader/worker.ts";

/** How often the figures are refreshed while reading. */
const REFRESH_MS = 500;

type State = { library: Library; progress: Progress | null; error: string | null };
const INITIAL: State = { library: EMPTY_LIBRARY, progress: null, error: null };

/** One worker and everything it has read. It lives until the user starts over. */
class Session {
  readonly #worker = new Worker(new URL("../reader/worker.ts", import.meta.url), { type: "module" });
  readonly #collector = new Collector();
  readonly #controller = new AbortController();
  readonly #update: (change: (state: State) => State) => void;
  #pendingDrops = 0;
  #refreshedAt = performance.now();

  constructor(update: (change: (state: State) => State) => void) {
    this.#update = update;
    // Messages already on their way would otherwise arrive after closing.
    const { signal } = this.#controller;
    this.#worker.addEventListener("error", ({ message }) => this.#finish(message || "El lector se detuvo"), { signal });
    this.#worker.addEventListener("message", ({ data }: MessageEvent<FromWorker>) => this.#receive(data), { signal });
  }

  read(sources: Array<Source>): void {
    this.#pendingDrops++;
    this.#worker.postMessage(sources);
    this.#update((state) => ({ ...state, progress: state.progress ?? { done: 0, total: 0 }, error: null }));
  }

  close(): void {
    this.#controller.abort();
    this.#worker.terminate();
  }

  #receive(message: FromWorker): void {
    switch (message.kind) {
      case "batch":
        this.#collector.add(message.batch);
        break;
      case "statuses":
        this.#collector.mark(message.statuses);
        break;
      case "skipped":
        this.#collector.skip(message.skipped);
        break;
      case "progress":
        this.#show(message.progress);
        break;
      case "error":
        this.#finish(message.message);
        break;
      case "done":
        this.#pendingDrops--;
        if (this.#pendingDrops === 0) {
          this.#finish(null);
        }
        break;
    }
  }

  #show(progress: Progress): void {
    const now = performance.now();
    if (now - this.#refreshedAt > REFRESH_MS) {
      this.#refreshedAt = now;
      this.#update((state) => ({ ...state, progress, library: this.#collector.snapshot() }));
    } else {
      this.#update((state) => ({ ...state, progress }));
    }
  }

  #finish(error: string | null): void {
    this.#update(() => ({ library: this.#collector.snapshot(), progress: null, error }));
  }
}

export function useLibrary() {
  const [state, setState] = useState(INITIAL);
  const session = useRef<Session>(null);

  const close = useCallback(() => {
    session.current?.close();
    session.current = null;
  }, []);
  useEffect(() => close, [close]);

  const reset = useCallback(() => {
    close();
    setState(INITIAL);
  }, [close]);

  const add = useCallback((sources: Array<Source>) => {
    if (sources.length > 0) {
      session.current ??= new Session(setState);
      session.current.read(sources);
    }
  }, []);

  return { ...state, add, reset };
}
