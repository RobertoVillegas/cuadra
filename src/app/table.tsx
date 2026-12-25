import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

export type TableColumn<Item> = {
  key: string;
  title: string;
  /** A CSS grid track size. */
  width: string;
  isNumeric?: boolean;
  render: (item: Item) => ReactNode;
  compare?: (a: Item, b: Item) => number;
};
export type Sort = { key: string; isDescending: boolean };

const NARROW = "(max-width: 60rem)";
const subscribe = (notify: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useIsNarrow = () => useSyncExternalStore(subscribe, () => matchMedia(NARROW).matches);

function SortButton({ title, direction, onClick }: { title: string; direction: "up" | "down" | null; onClick: () => void }) {
  return (
    <button type="button" className="sort" onClick={onClick}>
      {title}
      <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
        <path d="M4 0l4 5H0z" opacity={direction === "up" ? 1 : 0.25} />
        <path d="M4 12L0 7h8z" opacity={direction === "down" ? 1 : 0.25} />
      </svg>
    </button>
  );
}

function ColumnHeader<Item>({ column, sort, onSort }: { column: TableColumn<Item>; sort?: Sort; onSort?: (key: string) => void }) {
  const { key, title, isNumeric, compare } = column;
  const isSorted = sort?.key === key;
  const direction = isSorted ? (sort.isDescending ? "down" : "up") : null;
  return (
    <div
      role="columnheader"
      className={isNumeric ? "cell num" : "cell"}
      aria-sort={direction ? (direction === "down" ? "descending" : "ascending") : undefined}
    >
      {compare && onSort ? <SortButton title={title} direction={direction} onClick={() => onSort(key)} /> : title}
    </div>
  );
}

type Props<Item> = {
  label: string;
  items: Array<Item>;
  columns: Array<TableColumn<Item>>;
  idOf: (item: Item) => string | number;
  rowHeight: { wide: number; narrow: number };
  /** Class that arranges the cells on narrow screens. */
  layout: string;
  sort?: Sort;
  onSort?: (key: string) => void;
};

/** A table that only draws the rows in view: it can hold hundreds of thousands. */
export function Table<Item>({ label, items, columns, idOf, rowHeight, layout, sort, onSort }: Props<Item>) {
  const body = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const height = useIsNarrow() ? rowHeight.narrow : rowHeight.wide;
  // The table moves whenever something above it changes size.
  useLayoutEffect(() => {
    const measure = () => setOffset(body.current ? body.current.getBoundingClientRect().top + scrollY : 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);
  // oxlint-disable-next-line react/incompatible-library -- it only matters with the React Compiler, which Cuadra doesn't use
  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => height,
    getItemKey: (index) => {
      const item = items[index];
      return item === undefined ? index : idOf(item);
    },
    overscan: 12,
    scrollMargin: offset,
  });
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, height]);
  const grid = { gridTemplateColumns: columns.map(({ width }) => width).join(" ") };

  return (
    <div className={`rows ${layout}`} role="table" aria-label={label} aria-rowcount={items.length + 1}>
      <div role="rowgroup" className="rows-head">
        <div role="row" className="row" style={grid} aria-rowindex={1}>
          {columns.map((column) => (
            <ColumnHeader key={column.key} column={column} sort={sort} onSort={onSort} />
          ))}
        </div>
      </div>
      <div ref={body} role="rowgroup" className="rows-body" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ key, index, start }) => {
          const item = items[index];
          return (
            item !== undefined && (
              <div
                key={key}
                role="row"
                className="row"
                aria-rowindex={index + 2}
                style={{ ...grid, height, transform: `translateY(${start - offset}px)` }}
              >
                {columns.map((column) => (
                  <div key={column.key} role="cell" className={`cell is-${column.key}${column.isNumeric ? " num" : ""}`}>
                    {column.render(item)}
                  </div>
                ))}
              </div>
            )
          );
        })}
      </div>
    </div>
  );
}
