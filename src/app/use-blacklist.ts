import { useEffect, useState } from "react";
import { BLACKLIST_PATH, parseBlacklist } from "../data/blacklist.ts";
import type { Blacklist } from "../data/blacklist.ts";

export type BlacklistState = Blacklist | "loading" | "failed";

/** La lista 69-B que se publica junto con el sitio. Pedirla no revela nada de tus facturas: siempre se baja completa. */
export function useBlacklist(): BlacklistState {
  const [state, setState] = useState<BlacklistState>("loading");
  useEffect(() => {
    const abort = new AbortController();
    fetch(BLACKLIST_PATH, { signal: abort.signal })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`La lista respondió ${response.status}`))))
      .then((text) => setState(parseBlacklist(text)))
      .catch((error: unknown) => {
        if (abort.signal.aborted) {
          return;
        }
        console.warn(error);
        setState("failed");
      });
    return () => abort.abort();
  }, []);
  return state;
}
