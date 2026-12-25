import { useMemo } from "react";
import { money } from "../data/invoice.ts";
import type { Invoice } from "../data/invoice.ts";
import { RISK_LEVEL } from "../data/risk.ts";
import type { Risk } from "../data/risk.ts";
import { counterpart } from "../data/summary.ts";
import type { Direction, Partner, Review } from "../data/summary.ts";
import { count, PARTNER_NAME, PARTNERS_NAME, PROBLEM_NAME, RISK_NAME, shortDate } from "../data/words.ts";
import { PartyName } from "./party.tsx";
import { Table } from "./table.tsx";
import type { TableColumn } from "./table.tsx";

/** Its folio or, without one, how its UUID starts. */
export const InvoiceCode = ({ folio, uuid }: Invoice) => (
  <span className="code clip" title={uuid}>
    {folio || uuid.slice(0, 8)}
  </span>
);

const Detail = ({ text }: { text: string }) => (
  <span className="lines" title={text}>
    {text}
  </span>
);

const RISK_KIND_COLUMN: TableColumn<Risk> = {
  key: "kind",
  title: "Riesgo",
  width: "15rem",
  render: ({ kind }) => <span className={RISK_LEVEL[kind] === "lost" ? "off" : undefined}>{RISK_NAME[kind]}</span>,
};

const riskColumns = (direction: Direction): Array<TableColumn<Risk>> => [
  {
    key: "who",
    title: PARTNER_NAME[direction],
    width: "minmax(0, 1fr)",
    render: ({ invoice }) => <PartyName {...counterpart(invoice, direction)} />,
  },
  {
    key: "detail",
    title: "Detalle",
    width: "minmax(0, 1.3fr)",
    render: ({ invoice, detail }) => <Detail text={invoice.group === "credit" ? `Nota de crédito, resta. ${detail}` : detail} />,
  },
  {
    key: "file",
    title: "Factura",
    width: "11rem",
    render: ({ invoice }) => (
      <>
        <span className="clip">{shortDate(invoice.date)}</span>
        <InvoiceCode {...invoice} />
      </>
    ),
  },
  {
    key: "total",
    title: "Total",
    width: "9rem",
    isNumeric: true,
    render: ({ invoice }) => money(invoice.group === "credit" ? -invoice.total : invoice.total),
  },
];

type RiskListProps = {
  items: Array<Risk>;
  direction: Direction;
  /** `false` when they're all of the same kind and the title already says it. */
  hasKind: boolean;
};

export function RiskList({ items, direction, hasKind }: RiskListProps) {
  const columns = useMemo(() => [...(hasKind ? [RISK_KIND_COLUMN] : []), ...riskColumns(direction)], [direction, hasKind]);
  return items.length > 0 ? (
    <Table
      label="Riesgos"
      layout="is-risks"
      items={items}
      columns={columns}
      idOf={({ id }) => id}
      rowHeight={{ wide: 64, narrow: hasKind ? 148 : 124 }}
    />
  ) : (
    <p className="blank">No encontré riesgos en estas facturas.</p>
  );
}

const reviewColumns = (direction: Direction): Array<TableColumn<Review>> => [
  { key: "kind", title: "Motivo", width: "13rem", render: ({ problem }) => PROBLEM_NAME[problem.kind] },
  { key: "detail", title: "Detalle", width: "minmax(0, 1.4fr)", render: ({ problem }) => <Detail text={problem.detail} /> },
  {
    key: "who",
    title: PARTNER_NAME[direction],
    width: "minmax(0, 1fr)",
    render: ({ invoice }) => invoice && <PartyName {...counterpart(invoice, direction)} />,
  },
  {
    key: "file",
    title: "Factura",
    width: "minmax(0, 1fr)",
    render: ({ invoice, file }) => (
      <>
        {invoice && (
          <span className="clip">{[shortDate(invoice.date), invoice.folio && `folio ${invoice.folio}`].filter(Boolean).join(", ")}</span>
        )}
        <span className="code clip" title={file}>
          {file.split("/").at(-1)}
        </span>
      </>
    ),
  },
];

export function ReviewList({ items, direction }: { items: Array<Review>; direction: Direction }) {
  const columns = useMemo(() => reviewColumns(direction), [direction]);
  return items.length > 0 ? (
    <Table
      label="Otros problemas"
      layout="is-review"
      items={items}
      columns={columns}
      idOf={({ id }) => id}
      rowHeight={{ wide: 64, narrow: 172 }}
    />
  ) : (
    <p className="blank">Todo cuadra: no hay facturas repetidas, dañadas ni con sumas que no coincidan.</p>
  );
}

const partnerColumns = (direction: Direction, onPick: (rfc: string) => void): Array<TableColumn<Partner>> => [
  {
    key: "who",
    title: PARTNER_NAME[direction],
    width: "minmax(0, 1.6fr)",
    render: ({ rfc, name }) => (
      <button type="button" className="pick" onClick={() => onPick(rfc)}>
        <PartyName rfc={rfc} name={name} />
      </button>
    ),
  },
  { key: "count", title: "CFDI", width: "4rem", isNumeric: true, render: (partner) => count(partner.count) },
  { key: "subtotal", title: "Subtotal", width: "minmax(6.5rem, 1fr)", isNumeric: true, render: ({ subtotal }) => money(subtotal) },
  { key: "vat", title: "IVA", width: "minmax(6.5rem, 1fr)", isNumeric: true, render: ({ vat }) => money(vat) },
  {
    key: "risk",
    title: "En riesgo",
    width: "minmax(6.5rem, 1fr)",
    isNumeric: true,
    render: ({ atRisk }) => atRisk !== 0 && <span className="off">{money(atRisk)}</span>,
  },
  { key: "total", title: "Total", width: "minmax(6.5rem, 1fr)", isNumeric: true, render: ({ total }) => money(total) },
];

type PartnerListProps = { items: Array<Partner>; direction: Direction; onPick: (rfc: string) => void };

export function PartnerList({ items, direction, onPick }: PartnerListProps) {
  const columns = useMemo(() => partnerColumns(direction, onPick), [direction, onPick]);
  return items.length > 0 ? (
    <Table
      label={PARTNERS_NAME[direction]}
      layout="is-partners"
      items={items}
      columns={columns}
      idOf={({ rfc }) => rfc}
      rowHeight={{ wide: 60, narrow: 84 }}
    />
  ) : (
    <p className="blank">No hay facturas con importe en esta selección.</p>
  );
}
