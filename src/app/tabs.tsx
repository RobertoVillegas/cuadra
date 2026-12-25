import type { KeyboardEvent, ReactNode } from "react";
import { count } from "../data/words.ts";

export type TabOption<Id extends string> = { id: Id; name: string; count?: number };

type Props<Id extends string> = {
  label: string;
  options: Array<TabOption<Id>>;
  selected: Id;
  onSelect: (id: Id) => void;
  children: ReactNode;
};

const STEP = new Map([
  ["ArrowRight", 1],
  ["ArrowLeft", -1],
]);

/** Tabs following the ARIA pattern: Tab reaches the selected one and the arrows move between them. */
export function Tabs<Id extends string>({ label, options, selected, onSelect, children }: Props<Id>) {
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEP.get(event.key);
    const next = step && options.at((options.findIndex(({ id }) => id === selected) + step) % options.length);
    if (next) {
      event.preventDefault();
      onSelect(next.id);
      document.getElementById(`tab-${next.id}`)?.focus();
    }
  };
  return (
    <>
      <div className="tabs" role="tablist" aria-label={label}>
        {options.map(({ id, name, count: amount }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={id === selected}
            aria-controls="panel"
            tabIndex={id === selected ? 0 : -1}
            onClick={() => onSelect(id)}
            onKeyDown={onKeyDown}
          >
            {name}
            {amount !== undefined && <span className="count"> {count(amount)}</span>}
          </button>
        ))}
      </div>
      <div id="panel" role="tabpanel" aria-labelledby={`tab-${selected}`}>
        {children}
      </div>
    </>
  );
}
