import { useRef } from "react";
import type { Source } from "../reader/collect.ts";
import { fromList } from "./files.ts";

type Props = { label: string; isPrimary?: boolean; onSources: (sources: Array<Source>) => void };

export function FileButton({ label, isPrimary = false, onSources }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={isPrimary ? "btn btn--primary" : "btn"} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".zip,.xml,.txt"
        aria-label={label}
        onChange={({ target }) => {
          onSources(fromList(target.files ?? []));
          // So choosing the same file again counts as a change.
          target.value = "";
        }}
      />
    </>
  );
}
