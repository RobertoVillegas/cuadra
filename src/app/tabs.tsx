import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { count } from "../data/words.ts";

export type TabOption<Id extends string> = { id: Id; name: string; count?: number };

type Props<Id extends string> = {
  label: string;
  options: Array<TabOption<Id>>;
  selected: Id;
  /** Changes whenever the panel shows something else, like another month. */
  view: string;
  onSelect: (id: Id) => void;
  children: ReactNode;
};

const STEP = new Map([
  ["ArrowRight", 1],
  ["ArrowLeft", -1],
]);

/** Tabs following the ARIA pattern: Tab reaches the selected one and the arrows move between them. */
export function Tabs<Id extends string>({ label, options, selected, view, onSelect, children }: Props<Id>) {
  const list = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The tabs stay in view while scrolling, so the panel may change from deep inside a long list: go back to its start.
  useLayoutEffect(() => {
    const tab = document.getElementById(`tab-${selected}`);
    if (!list.current || !panel.current || !tab) {
      return;
    }
    list.current.scrollLeft = tab.offsetLeft - (list.current.clientWidth - tab.clientWidth) / 2;
    if (panel.current.getBoundingClientRect().top < list.current.clientHeight) {
      panel.current.scrollIntoView();
    }
  }, [selected, view]);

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
    <div>
      <div ref={list} className="tabs" role="tablist" aria-label={label}>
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
      <div ref={panel} id="panel" role="tabpanel" aria-labelledby={`tab-${selected}`}>
        {children}
      </div>
    </div>
  );
}
