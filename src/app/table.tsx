import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

export type TableColumn<T> = {
  key: string;
  title: string;
  /** Ancho en CSS grid. */
  width: string;
  numeric?: boolean;
  render: (item: T) => ReactNode;
  sort?: (a: T, b: T) => number;
};
export type Sort = { key: string; down: boolean };

const NARROW = "(max-width: 60rem)";
const watch = (notify: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useNarrow = () => useSyncExternalStore(watch, () => matchMedia(NARROW).matches);

type Props<T> = {
  label: string;
  items: Array<T>;
  columns: Array<TableColumn<T>>;
  id: (item: T) => string | number;
  rowHeight: { wide: number; narrow: number };
  /** Nombre de clase que acomoda las celdas en pantallas angostas. */
  layout: string;
  sort?: Sort;
  onSort?: (key: string) => void;
};

/** Tabla que solo dibuja las filas a la vista: aguanta cientos de miles. */
export function Table<T>({ label, items, columns, id, rowHeight, layout, sort, onSort }: Props<T>) {
  const body = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const narrow = useNarrow();
  const height = narrow ? rowHeight.narrow : rowHeight.wide;
  // La posición de la tabla cambia si cambia lo que tiene arriba.
  useLayoutEffect(() => {
    const measure = () => setOffset(body.current ? body.current.getBoundingClientRect().top + scrollY : 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);
  const virtual = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => height,
    getItemKey: (i) => id(items[i]!),
    overscan: 12,
    scrollMargin: offset,
  });
  useLayoutEffect(() => virtual.measure(), [virtual, height]);
  const grid = { gridTemplateColumns: columns.map((c) => c.width).join(" ") };

  return (
    <div className={`rows ${layout}`} role="table" aria-label={label} aria-rowcount={items.length + 1}>
      <div role="rowgroup" className="rows-head">
        <div role="row" className="row" style={grid} aria-rowindex={1}>
          {columns.map((c) => {
            const active = sort?.key === c.key;
            return (
              <div
                key={c.key}
                role="columnheader"
                className={c.numeric ? "cell num" : "cell"}
                aria-sort={active ? (sort.down ? "descending" : "ascending") : undefined}
              >
                {c.sort && onSort ? (
                  <button type="button" className="sort" onClick={() => onSort(c.key)}>
                    {c.title}
                    <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
                      <path d="M4 0l4 5H0z" opacity={active && !sort.down ? 1 : 0.25} />
                      <path d="M4 12L0 7h8z" opacity={active && sort.down ? 1 : 0.25} />
                    </svg>
                  </button>
                ) : (
                  c.title
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div ref={body} role="rowgroup" className="rows-body" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => (
          <div
            key={v.key}
            role="row"
            className="row"
            aria-rowindex={v.index + 2}
            style={{ ...grid, height, transform: `translateY(${v.start - offset}px)` }}
          >
            {columns.map((c) => (
              <div key={c.key} role="cell" className={c.numeric ? `cell num is-${c.key}` : `cell is-${c.key}`}>
                {c.render(items[v.index]!)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
