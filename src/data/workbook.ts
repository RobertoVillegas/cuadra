import { UNKNOWN_DATE } from "../reader/metadata.ts";
import type { SupplierDeadline } from "./deadline.ts";
import { flatDue } from "./flat-rate.ts";
import type { Invoice } from "./invoice.ts";
import type { Risks } from "./risk.ts";
import { counterpart, NET_GROUPS } from "./summary.ts";
import type { Direction, Ledger, Line, Partner, Report, Review } from "./summary.ts";
import { vatDue, vatDueWithoutRisk } from "./vat.ts";
import type { VatMonth } from "./vat.ts";
import { GROUP_NAME, GROUP_SHORT, monthName, PARTNER_NAME, PARTNERS_NAME, PROBLEM_NAME, RISK_NAME, shortDate } from "./words.ts";
import type { Cell, Column, Sheet } from "./xlsx.ts";

type Statuses = ReadonlyMap<string, string>;

const text = (title: string, width = 14): Column => ({ title, width, type: "text" });
const money = (title: string): Column => ({ title, width: 15, type: "money" });
const integer = (title: string): Column => ({ title, width: 10, type: "integer" });
const date = (title: string): Column => ({ title, width: 12, type: "date" });

const toPesos = (cents: number): number => cents / 100;

const LINE_COLUMNS = ["Subtotal", "Descuento", "IVA", "IEPS", "Otros", "Retenciones", "Total", "Diferencia"].map(money);
const lineCells = ({ subtotal, discount, vat, ieps, other, held, total, gap }: Line): Array<Cell> =>
  [subtotal, discount, vat, ieps, other, held, total, gap].map(toPesos);

const partyColumns = (direction: Direction): Array<Column> => {
  const name = PARTNER_NAME[direction];
  return [text(`RFC ${name.toLowerCase()}`, 16), text(name, 44)];
};
const partyCells = (invoice: Invoice, direction: Direction): Array<Cell> => {
  const { rfc, name } = counterpart(invoice, direction);
  return [rfc, name];
};

const risksSheet = ({ items }: Risks, direction: Direction): Sheet => ({
  name: "Riesgos",
  columns: [
    text("Riesgo", 28),
    text("Detalle", 70),
    money("Deducción"),
    money("IVA"),
    date("Fecha"),
    text("Folio"),
    ...partyColumns(direction),
    money("Total"),
    text("UUID", 40),
    text("Archivo", 44),
  ],
  rows: items.map(({ kind, detail, deduction, vat, invoice }) => [
    RISK_NAME[kind],
    detail,
    toPesos(deduction),
    toPesos(vat),
    invoice.date,
    invoice.folio,
    ...partyCells(invoice, direction),
    toPesos(invoice.total),
    invoice.uuid,
    invoice.file,
  ]),
});

const VAT_COLUMNS: Array<[title: string, value: (month: VatMonth) => number]> = [
  ["Cobrado", (m) => m.charged],
  ["Te retuvieron", (m) => m.heldFromMe],
  ["Pagado", (m) => m.paid],
  ["Retuviste", (m) => m.heldByMe],
  ["Retuviste el mes anterior", (m) => m.heldBefore],
  ["Si acreditas todo", vatDue],
  ["En riesgo", (m) => m.atRisk],
  ["Sin el riesgo", vatDueWithoutRisk],
];
const vatSheet = (months: Array<VatMonth>): Sheet => ({
  name: "IVA por mes",
  columns: [text("Mes", 20), ...VAT_COLUMNS.map(([title]) => money(title))],
  rows: months.map((month) => [monthName(month.month), ...VAT_COLUMNS.map(([, value]) => toPesos(value(month)))]),
});

/** Month by month, so an accountant can check the comparison. The range is explained on screen. */
const flatRateSheet = (months: Array<VatMonth>): Sheet => ({
  name: "IVA al 7 %",
  columns: [
    text("Mes", 20),
    ...["Cobrado sin IVA", "Ventas a tasa 0 %", "Te retuvieron", "Como hasta ahora", "Con el 7 %, mínimo", "Con el 7 %, máximo"].map(money),
  ],
  rows: months.map((month) => {
    const { low, high } = flatDue(month);
    return [monthName(month.month), ...[month.base, month.zeroBase, month.heldFromMe, vatDue(month), low, high].map(toPesos)];
  }),
});

const blanks = (length: number): Array<Cell> => Array.from({ length }, () => null);
const NET_NAME = "Facturas menos notas de crédito";

function summarySheet({ lines, net, payments, transfers }: Ledger): Sheet {
  const rows: Array<Array<Cell>> = [];
  const add = (name: string, line: Line | undefined) => {
    if (line) {
      rows.push([name, line.count, ...lineCells(line)]);
    }
  };
  for (const group of NET_GROUPS) {
    add(GROUP_NAME[group], lines[group]);
  }
  add(NET_NAME, net);
  add(GROUP_NAME.payroll, lines.payroll);
  if (payments.count) {
    // Only the VAT and Total columns apply to payments.
    const amounts = [...blanks(2), toPesos(payments.vat), ...blanks(3), toPesos(payments.paid), ...blanks(1)];
    rows.push([GROUP_NAME.payment, payments.count, ...amounts]);
  }
  if (transfers) {
    rows.push([GROUP_NAME.transfer, transfers, ...blanks(LINE_COLUMNS.length)]);
  }
  return {
    name: "Resumen",
    columns: [text("Concepto", 34), integer("CFDI"), ...LINE_COLUMNS],
    rows,
    isBold: ([name]) => name === NET_NAME,
  };
}

const partnersSheet = (partners: Array<Partner>, direction: Direction): Sheet => ({
  name: PARTNERS_NAME[direction],
  columns: [text("RFC", 16), text(PARTNER_NAME[direction], 44), integer("CFDI"), ...LINE_COLUMNS, money("En riesgo")],
  rows: partners.map((partner) => [
    partner.rfc,
    partner.name,
    partner.count,
    ...lineCells(partner),
    partner.atRisk ? toPesos(partner.atRisk) : null,
  ]),
});

function describeStatus(cancelled: string | undefined): string {
  if (cancelled === undefined) {
    return "Sin dato";
  }
  if (cancelled === "") {
    return "Vigente";
  }
  return cancelled === UNKNOWN_DATE ? "Cancelada" : `Cancelada el ${shortDate(cancelled)}`;
}

/** Payment complements have no currency of their own. */
const NO_CURRENCY = "XXX";

function invoiceCells(invoice: Invoice, direction: Direction, statuses: Statuses): Array<Cell> {
  const { group, currency, subtotal, discount, vat, ieps, other, heldIsr, heldVat, heldOther, total } = invoice;
  const hasCurrency = currency !== NO_CURRENCY;
  return [
    invoice.date,
    invoice.folio,
    ...partyCells(invoice, direction),
    GROUP_SHORT[group],
    invoice.use,
    invoice.form,
    ...[subtotal, discount, vat, ieps, other, heldIsr, heldVat, heldOther, total].map(toPesos),
    group === "payment" ? toPesos(invoice.paid) : null,
    hasCurrency ? currency : "",
    hasCurrency ? invoice.rate || null : null,
    invoice.uuid,
    describeStatus(statuses.get(invoice.uuid)),
    invoice.problems.map(({ detail }) => detail).join(". "),
    invoice.file,
  ];
}

/** One row at a time: a year of invoices never sits twice in memory. */
function* invoiceRows(invoices: Array<Invoice>, direction: Direction, statuses: Statuses): Generator<Array<Cell>> {
  for (const invoice of invoices) {
    yield invoiceCells(invoice, direction, statuses);
  }
}

const invoicesSheet = (invoices: Array<Invoice>, direction: Direction, statuses: Statuses): Sheet => ({
  name: "Facturas",
  columns: [
    date("Fecha"),
    text("Folio"),
    ...partyColumns(direction),
    text("Tipo", 15),
    text("Uso", 8),
    text("Forma de pago", 14),
    ...["Subtotal", "Descuento", "IVA", "IEPS", "Otros", "ISR retenido", "IVA retenido", "Otras retenciones", "Total"].map(money),
    money("Pagado (complemento)"),
    text("Moneda", 9),
    { title: "Tipo de cambio", width: 14, type: "rate" },
    text("UUID", 40),
    text("Estatus en el SAT", 24),
    text("Por revisar", 60),
    text("Archivo", 44),
  ],
  rows: invoiceRows(invoices, direction, statuses),
});

const reviewSheet = (reviews: Array<Review>, direction: Direction): Sheet => ({
  name: "Por revisar",
  columns: [
    text("Motivo", 26),
    text("Detalle", 80),
    money("Diferencia"),
    date("Fecha"),
    text("Folio"),
    ...partyColumns(direction),
    text("UUID", 40),
    text("Archivo", 44),
  ],
  rows: reviews.map(({ problem, invoice, file, gap }) => [
    PROBLEM_NAME[problem.kind],
    problem.detail,
    gap ? toPesos(gap) : null,
    ...(invoice ? [invoice.date, invoice.folio, ...partyCells(invoice, direction), invoice.uuid] : ["", "", "", "", ""]),
    file,
  ]),
});

/** It includes the days that don't count because the SAT was closed, so there's nothing to work out by hand. */
const deadlinesSheet = (deadlines: Array<SupplierDeadline>): Sheet => ({
  name: "Plazos 69-B",
  columns: [
    text("RFC proveedor", 16),
    text("Proveedor", 44),
    date("Publicado"),
    date("Corregir"),
    date("Demostrar"),
    integer("Facturas"),
    money("Deducción"),
    money("IVA"),
    text("Nota", 50),
  ],
  rows: deadlines.map(({ rfc, name, published, term, count, deduction, vat }) => [
    rfc,
    name,
    published,
    term?.correct ?? null,
    term?.prove ?? null,
    count,
    toPesos(deduction),
    toPesos(vat),
    term ? "" : "El plazo empieza cuando se publique en el DOF",
  ]),
});

export type WorkbookData = {
  report: Report;
  statuses: Statuses;
  months: Array<VatMonth>;
  deadlines: Array<SupplierDeadline>;
  /** Whether the 7% VAT is an option for them. */
  hasFlatRate: boolean;
};

/** The Excel file, with the same things shown on screen. Amounts are in pesos. */
export function workbook({ report, statuses, months, deadlines, hasFlatRate }: WorkbookData): Array<Sheet> {
  const { filter, invoices, ledger, partners, risks, review } = report;
  const { direction } = filter;
  return [
    risksSheet(risks, direction),
    ...(deadlines.length > 0 ? [deadlinesSheet(deadlines)] : []),
    vatSheet(months),
    ...(hasFlatRate ? [flatRateSheet(months)] : []),
    summarySheet(ledger),
    partnersSheet(partners, direction),
    invoicesSheet(invoices, direction, statuses),
    reviewSheet(review, direction),
  ];
}
