import { useEffect, useState } from "react";
import { BLACKLIST_PATH, parseBlacklist } from "../data/blacklist.ts";
import type { Blacklist } from "../data/blacklist.ts";

export type BlacklistState = Blacklist | "loading" | "failed";

async function loadBlacklist(signal: AbortSignal): Promise<Blacklist> {
  const response = await fetch(BLACKLIST_PATH, { signal });
  if (!response.ok) {
    throw new Error(`The 69-B list answered ${response.status}`);
  }
  return parseBlacklist(await response.text());
}

/** The 69-B list published with the site. Asking for it reveals nothing about your invoices: it's always downloaded whole. */
export function useBlacklist(): BlacklistState {
  const [state, setState] = useState<BlacklistState>("loading");
  useEffect(() => {
    const controller = new AbortController();
    loadBlacklist(controller.signal).then(setState, (error: unknown) => {
      if (!controller.signal.aborted) {
        console.warn(error);
        setState("failed");
      }
    });
    return () => controller.abort();
  }, []);
  return state;
}
