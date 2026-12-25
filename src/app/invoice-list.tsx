import { useDeferredValue, useId, useMemo, useState } from "react";
import { money } from "../data/invoice.ts";
import type { Invoice } from "../data/invoice.ts";
import { counterpart } from "../data/summary.ts";
import type { Direction } from "../data/summary.ts";
import { GROUP_SHORT, PARTNER_NAME, shortDate } from "../data/words.ts";
import { InvoiceCode } from "./lists.tsx";
import { PartyName } from "./party.tsx";
import { Table } from "./table.tsx";
import type { Sort, TableColumn } from "./table.tsx";

const withoutAccents = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

const searchable = new WeakMap<Invoice, string>();
function searchableText(invoice: Invoice): string {
  const known = searchable.get(invoice);
  if (known !== undefined) {
    return known;
  }
  const { folio, issuer, issuerName, receiver, receiverName, uuid, file } = invoice;
  const text = withoutAccents([folio, issuer, issuerName, receiver, receiverName, uuid, file].join(" "));
  searchable.set(invoice, text);
  return text;
}

/** Keeps the invoices that contain every word, in any order. */
function search(invoices: Array<Invoice>, query: string): Array<Invoice> {
  const words = withoutAccents(query).split(/\s+/).filter(Boolean);
  return words.length > 0 ? invoices.filter((invoice) => words.every((word) => searchableText(invoice).includes(word))) : invoices;
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** What the invoice is about: a payment complement's own total is always zero. */
const amountsOf = ({ group, vat, total, paid, paidVat }: Invoice) => (group === "payment" ? { vat: paidVat, total: paid } : { vat, total });

const invoiceColumns = (direction: Direction, statuses: ReadonlyMap<string, string>): Array<TableColumn<Invoice>> => [
  {
    key: "date",
    title: "Fecha",
    width: "5.5rem",
    render: ({ date }) => shortDate(date),
    compare: (a, b) => compareText(a.date, b.date),
  },
  { key: "folio", title: "Folio", width: "6.5rem", render: (invoice) => <InvoiceCode {...invoice} /> },
  {
    key: "who",
    title: PARTNER_NAME[direction],
    width: "minmax(0, 1.6fr)",
    render: (invoice) => <PartyName {...counterpart(invoice, direction)} />,
    compare: (a, b) => compareText(counterpart(a, direction).name, counterpart(b, direction).name),
  },
  {
    key: "group",
    title: "Tipo",
    width: "7.5rem",
    render: ({ uuid, group }) => (statuses.get(uuid) ? <span className="off">Cancelada</span> : GROUP_SHORT[group]),
  },
  {
    key: "subtotal",
    title: "Subtotal",
    width: "minmax(6.5rem, 0.8fr)",
    isNumeric: true,
    // A payment complement has no subtotal: it settles other invoices.
    render: ({ group, subtotal }) => group !== "payment" && money(subtotal),
  },
  {
    key: "vat",
    title: "IVA",
    width: "minmax(6rem, 0.7fr)",
    isNumeric: true,
    render: (invoice) => money(amountsOf(invoice).vat),
  },
  {
    key: "total",
    title: "Total",
    width: "minmax(7rem, 0.9fr)",
    isNumeric: true,
    render: (invoice) => (
      <>
        {money(amountsOf(invoice).total)}
        {invoice.rate !== 1 && (
          <span className="code">
            {money(invoice.rawTotal / 1e4)} {invoice.currency}
          </span>
        )}
      </>
    ),
    compare: (a, b) => amountsOf(a).total - amountsOf(b).total,
  },
];

type Props = {
  items: Array<Invoice>;
  statuses: ReadonlyMap<string, string>;
  direction: Direction;
  query: string;
  onQuery: (query: string) => void;
};

export function InvoiceList({ items, direction, statuses, query, onQuery }: Props) {
  const fieldId = useId();
  const [sort, setSort] = useState<Sort>({ key: "date", isDescending: true });
  const deferredQuery = useDeferredValue(query);
  const columns = useMemo(() => invoiceColumns(direction, statuses), [direction, statuses]);
  const shown = useMemo(() => {
    const compare = columns.find(({ key }) => key === sort.key)?.compare;
    const found = search(items, deferredQuery);
    return compare ? found.toSorted((a, b) => (sort.isDescending ? compare(b, a) : compare(a, b))) : found;
  }, [items, deferredQuery, columns, sort]);
  // Names read better from A to Z. Dates and amounts, from the latest and the largest.
  const sortBy = (key: string) =>
    setSort((current) => ({ key, isDescending: current.key === key ? !current.isDescending : key !== "who" }));

  return (
    <>
      <div className="search">
        <label htmlFor={fieldId}>Buscar por nombre, RFC, folio o UUID</label>
        <input
          id={fieldId}
          type="search"
          name="query"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={({ target }) => onQuery(target.value)}
        />
      </div>
      {shown.length > 0 ? (
        <Table
          label="Facturas"
          layout="is-invoices"
          items={shown}
          columns={columns}
          idOf={({ id }) => id}
          rowHeight={{ wide: 60, narrow: 96 }}
          sort={sort}
          onSort={sortBy}
        />
      ) : (
        <p className="blank">
          {query ? "Ninguna factura coincide con la búsqueda." : "No hay facturas en esta selección."}
          {query && (
            <button type="button" className="btn" onClick={() => onQuery("")}>
              Quitar la búsqueda
            </button>
          )}
        </p>
      )}
    </>
  );
}
