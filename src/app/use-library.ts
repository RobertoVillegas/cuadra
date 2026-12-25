import { useCallback, useEffect, useRef, useState } from "react";
import { Collector, EMPTY } from "../data/library.ts";
import type { Library } from "../data/library.ts";
import type { Progress, Source } from "../reader/collect.ts";
import type { FromWorker } from "../reader/worker.ts";

/** Cada cuánto se refrescan las cuentas mientras se lee. */
const REFRESH_MS = 500;

type State = { library: Library; progress: Progress | null; error: string | null };
const START: State = { library: EMPTY, progress: null, error: null };

export function useLibrary() {
  const [state, setState] = useState<State>(START);
  const session = useRef<{ worker: Worker; collector: Collector; running: number } | null>(null);

  const close = useCallback(() => {
    session.current?.worker.terminate();
    session.current = null;
  }, []);
  useEffect(() => close, [close]);

  const reset = useCallback(() => {
    close();
    setState(START);
  }, [close]);

  const add = useCallback(
    (sources: Array<Source>) => {
      if (!sources.length) {
        return;
      }
      if (!session.current) {
        const collector = new Collector();
        const worker = new Worker(new URL("../reader/worker.ts", import.meta.url), { type: "module" });
        const current = { worker, collector, running: 0 };
        session.current = current;
        let refreshed = performance.now();
        const fail = (message: string) => {
          setState({ library: collector.snapshot(), progress: null, error: message });
          close();
        };
        worker.addEventListener("error", (event) => fail(event.message || "El lector se detuvo"));
        worker.addEventListener("message", ({ data }: MessageEvent<FromWorker>) => {
          if (session.current !== current) {
            return;
          }
          if (data.kind === "batch") {
            collector.add(data.batch);
          } else if (data.kind === "statuses") {
            collector.mark(data.statuses);
          } else if (data.kind === "skipped") {
            collector.skip(data.skipped);
          } else if (data.kind === "error") {
            fail(data.message);
          } else if (data.kind === "progress") {
            const now = performance.now();
            const refresh = now - refreshed > REFRESH_MS;
            if (refresh) {
              refreshed = now;
            }
            setState((old) => ({ ...old, progress: data.progress, library: refresh ? collector.snapshot() : old.library }));
          } else if (--current.running === 0) {
            setState({ library: collector.snapshot(), progress: null, error: null });
          }
        });
      }
      session.current.running++;
      session.current.worker.postMessage(sources);
      setState((old) => ({ ...old, progress: old.progress ?? { done: 0, total: 0 }, error: null }));
    },
    [close],
  );

  return { ...state, add, reset };
}
