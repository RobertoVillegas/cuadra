import { useDeferredValue, useId, useMemo, useState } from "react";
import { money } from "../data/invoice.ts";
import type { Invoice } from "../data/invoice.ts";
import { RISK_LEVEL } from "../data/risk.ts";
import type { Risk } from "../data/risk.ts";
import type { Direction, Partner, Review } from "../data/summary.ts";
import { GROUP_SHORT, PARTNER_NAME, PARTNERS_NAME, PROBLEM_NAME, RISK_NAME, shortDate } from "../data/words.ts";
import { Table } from "./table.tsx";
import type { Sort, TableColumn } from "./table.tsx";

const other = (v: Invoice, direction: Direction) =>
  direction === "received" ? { rfc: v.issuer, name: v.issuerName } : { rfc: v.receiver, name: v.receiverName };

const Who = ({ rfc, name }: { rfc: string; name: string }) => (
  <>
    <span className="clip" title={name}>
      {name || "Sin nombre"}
    </span>
    <span className="code">{rfc}</span>
  </>
);

export function RiskList({ items, direction }: { items: Array<Risk>; direction: Direction }) {
  const columns = useMemo<Array<TableColumn<Risk>>>(
    () => [
      {
        key: "kind",
        title: "Riesgo",
        width: "15rem",
        render: (r) => <span className={RISK_LEVEL[r.kind] === "lost" ? "off" : undefined}>{RISK_NAME[r.kind]}</span>,
      },
      {
        key: "who",
        title: PARTNER_NAME[direction],
        width: "minmax(0, 1fr)",
        render: (r) => <Who {...other(r.invoice, direction)} />,
      },
      {
        key: "detail",
        title: "Detalle",
        width: "minmax(0, 1.3fr)",
        render: (r) => (
          <span className="lines" title={r.detail}>
            {r.invoice.group === "credit" && "Nota de crédito, resta. "}
            {r.detail}
          </span>
        ),
      },
      {
        key: "file",
        title: "Factura",
        width: "11rem",
        render: (r) => (
          <>
            <span className="clip">{shortDate(r.invoice.date)}</span>
            <span className="code clip" title={r.invoice.uuid}>
              {r.invoice.folio || r.invoice.uuid.slice(0, 8)}
            </span>
          </>
        ),
      },
      {
        key: "total",
        title: "Total",
        width: "9rem",
        numeric: true,
        render: (r) => money(r.invoice.group === "credit" ? -r.invoice.total : r.invoice.total),
      },
    ],
    [direction],
  );
  if (!items.length) {
    return <p className="blank">No encontré riesgos en estas facturas.</p>;
  }
  return <Table label="Riesgos" layout="is-risks" items={items} columns={columns} id={(r) => r.id} rowHeight={{ wide: 64, narrow: 148 }} />;
}

export function ReviewList({ items, direction }: { items: Array<Review>; direction: Direction }) {
  const columns = useMemo<Array<TableColumn<Review>>>(
    () => [
      { key: "kind", title: "Motivo", width: "13rem", render: (r) => PROBLEM_NAME[r.problem.kind] },
      {
        key: "detail",
        title: "Detalle",
        width: "minmax(0, 1.4fr)",
        render: (r) => (
          <span className="lines" title={r.problem.detail}>
            {r.problem.detail}
          </span>
        ),
      },
      {
        key: "who",
        title: PARTNER_NAME[direction],
        width: "minmax(0, 1fr)",
        render: (r) => (r.invoice ? <Who {...other(r.invoice, direction)} /> : null),
      },
      {
        key: "file",
        title: "Factura",
        width: "minmax(0, 1fr)",
        render: (r) => (
          <>
            {r.invoice && (
              <span className="clip">{`${shortDate(r.invoice.date)}${r.invoice.folio ? `, folio ${r.invoice.folio}` : ""}`}</span>
            )}
            <span className="code clip" title={r.file}>
              {r.file.split("/").at(-1)}
            </span>
          </>
        ),
      },
    ],
    [direction],
  );
  if (!items.length) {
    return <p className="blank">Todo cuadra: no hay facturas repetidas, dañadas ni con sumas que no coincidan.</p>;
  }
  return (
    <Table label="Por revisar" layout="is-review" items={items} columns={columns} id={(r) => r.id} rowHeight={{ wide: 64, narrow: 172 }} />
  );
}

export function PartnerList({ items, direction, onPick }: { items: Array<Partner>; direction: Direction; onPick: (rfc: string) => void }) {
  const columns = useMemo<Array<TableColumn<Partner>>>(
    () => [
      {
        key: "who",
        title: PARTNER_NAME[direction],
        width: "minmax(0, 1.6fr)",
        render: (p) => (
          <button type="button" className="pick" onClick={() => onPick(p.rfc)}>
            <Who rfc={p.rfc} name={p.name} />
          </button>
        ),
      },
      { key: "count", title: "CFDI", width: "6rem", numeric: true, render: (p) => p.count },
      { key: "subtotal", title: "Subtotal", width: "minmax(0, 1fr)", numeric: true, render: (p) => money(p.subtotal) },
      { key: "vat", title: "IVA", width: "minmax(0, 1fr)", numeric: true, render: (p) => money(p.vat) },
      {
        key: "risk",
        title: "En riesgo",
        width: "minmax(0, 1fr)",
        numeric: true,
        render: (p) => (p.atRisk ? <span className="off">{money(p.atRisk)}</span> : ""),
      },
      { key: "total", title: "Total", width: "minmax(0, 1fr)", numeric: true, render: (p) => money(p.total) },
    ],
    [direction, onPick],
  );
  if (!items.length) {
    return <p className="blank">No hay facturas con importe en esta selección.</p>;
  }
  return (
    <Table
      label={PARTNERS_NAME[direction]}
      layout="is-partners"
      items={items}
      columns={columns}
      id={(p) => p.rfc}
      rowHeight={{ wide: 60, narrow: 84 }}
    />
  );
}

const plain = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
const haystacks = new WeakMap<Invoice, string>();
function haystack(v: Invoice): string {
  let text = haystacks.get(v);
  if (text === undefined) {
    text = plain([v.folio, v.issuer, v.issuerName, v.receiver, v.receiverName, v.uuid, v.file].join(" "));
    haystacks.set(v, text);
  }
  return text;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function InvoiceList({
  items,
  direction,
  statuses,
  query,
  onQuery,
}: {
  items: Array<Invoice>;
  statuses: ReadonlyMap<string, string>;
  direction: Direction;
  query: string;
  onQuery: (query: string) => void;
}) {
  const field = useId();
  const [sort, setSort] = useState<Sort>({ key: "date", down: true });
  const deferred = useDeferredValue(query);
  const columns = useMemo<Array<TableColumn<Invoice>>>(
    () => [
      { key: "date", title: "Fecha", width: "7rem", render: (v) => shortDate(v.date), sort: (a, b) => byText(a.date, b.date) },
      {
        key: "folio",
        title: "Folio",
        width: "8rem",
        render: (v) => (
          <span className="code clip" title={v.uuid}>
            {v.folio || v.uuid.slice(0, 8)}
          </span>
        ),
      },
      {
        key: "who",
        title: PARTNER_NAME[direction],
        width: "minmax(0, 1.6fr)",
        render: (v) => <Who {...other(v, direction)} />,
        sort: (a, b) => byText(other(a, direction).name, other(b, direction).name),
      },
      {
        key: "group",
        title: "Tipo",
        width: "9rem",
        render: (v) => (statuses.get(v.uuid) ? <span className="off">Cancelada</span> : GROUP_SHORT[v.group]),
      },
      { key: "subtotal", title: "Subtotal", width: "minmax(0, 0.8fr)", numeric: true, render: (v) => money(v.subtotal) },
      {
        key: "vat",
        title: "IVA",
        width: "minmax(0, 0.7fr)",
        numeric: true,
        render: (v) => money(v.group === "payment" ? v.paidVat : v.vat),
      },
      {
        key: "total",
        title: "Total",
        width: "minmax(0, 0.9fr)",
        numeric: true,
        render: (v) => (
          <>
            {money(v.group === "payment" ? v.paid : v.total)}
            {v.rate !== 1 && <span className="code">de {v.currency}</span>}
          </>
        ),
        sort: (a, b) => a.total + a.paid - b.total - b.paid,
      },
    ],
    [direction, statuses],
  );
  const shown = useMemo(() => {
    const words = plain(deferred).split(/\s+/).filter(Boolean);
    const found = words.length ? items.filter((v) => words.every((word) => haystack(v).includes(word))) : items;
    const compare = columns.find((c) => c.key === sort.key)?.sort;
    return compare ? found.toSorted((a, b) => (sort.down ? compare(b, a) : compare(a, b))) : found;
  }, [items, deferred, columns, sort]);

  return (
    <>
      <div className="search">
        <label htmlFor={field}>Buscar por nombre, RFC, folio o UUID</label>
        <input
          id={field}
          type="search"
          name="buscar"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </div>
      {shown.length ? (
        <Table
          label="Facturas"
          layout="is-invoices"
          items={shown}
          columns={columns}
          id={(v) => v.id}
          rowHeight={{ wide: 60, narrow: 96 }}
          sort={sort}
          onSort={(key) => setSort((old) => ({ key, down: old.key === key ? !old.down : key !== "who" }))}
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
