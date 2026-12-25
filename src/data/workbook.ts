import type { Group } from "./invoice.ts";
import { UNKNOWN_DATE } from "../reader/metadata.ts";
import type { Line, Report } from "./summary.ts";
import { vatDue, vatDueWithoutRisk } from "./vat.ts";
import type { Vat } from "./vat.ts";
import { GROUP_NAME, GROUP_SHORT, PARTNER_NAME, PARTNERS_NAME, PROBLEM_NAME, RISK_NAME, shortDate, monthName } from "./words.ts";
import type { Cell, Column, Sheet } from "./xlsx.ts";

const text = (title: string, width = 14): Column => ({ title, width, type: "text" });
const money = (title: string): Column => ({ title, width: 15, type: "money" });
const count = (title: string): Column => ({ title, width: 10, type: "integer" });

const LINE = [
  money("Subtotal"),
  money("Descuento"),
  money("IVA"),
  money("IEPS"),
  money("Otros"),
  money("Retenciones"),
  money("Total"),
  money("Diferencia"),
];
const line = (l: Line): Array<Cell> => [l.subtotal, l.discount, l.vat, l.ieps, l.other, l.held, l.total, l.gap].map((cents) => cents / 100);

const ROWS: Array<Group> = ["pue", "ppd", "noMethod", "credit"];

/** El libro de Excel con lo mismo que se ve en pantalla. Importes en pesos. */
export function workbook(
  { filter, invoices, ledger, partners, risks, review }: Report,
  statuses: ReadonlyMap<string, string>,
  vat: Vat,
): Array<Sheet> {
  const satStatus = (uuid: string): string => {
    const cancelled = statuses.get(uuid);
    if (cancelled === undefined) {
      return "Sin dato";
    }
    return cancelled === "" ? "Vigente" : cancelled === UNKNOWN_DATE ? "Cancelada" : `Cancelada el ${shortDate(cancelled)}`;
  };
  const { direction } = filter;
  const partner = PARTNER_NAME[direction];
  const counterpart = (v: { issuer: string; issuerName: string; receiver: string; receiverName: string }): [string, string] =>
    direction === "received" ? [v.issuer, v.issuerName] : [v.receiver, v.receiverName];
  const blank: Array<Cell> = Array.from({ length: LINE.length }, () => null);
  const NET = "Facturas menos notas de crédito";
  const summary: Array<Array<Cell>> = ROWS.flatMap((g) =>
    ledger.lines[g] ? [[GROUP_NAME[g], ledger.lines[g].count, ...line(ledger.lines[g])]] : [],
  );
  summary.push([NET, ledger.net.count, ...line(ledger.net)]);
  if (ledger.lines.payroll) {
    summary.push([GROUP_NAME.payroll, ledger.lines.payroll.count, ...line(ledger.lines.payroll)]);
  }
  if (ledger.payments.count) {
    const row: Array<Cell> = [GROUP_NAME.payment, ledger.payments.count, ...blank];
    row[4] = ledger.payments.vat / 100;
    row[8] = ledger.payments.paid / 100;
    summary.push(row);
  }
  if (ledger.transfers) {
    summary.push([GROUP_NAME.transfer, ledger.transfers, ...blank]);
  }

  return [
    {
      name: "Riesgos",
      columns: [
        text("Riesgo", 28),
        text("Detalle", 70),
        money("Deducción"),
        money("IVA"),
        { title: "Fecha", width: 12, type: "date" },
        text("Folio"),
        text(`RFC ${partner.toLowerCase()}`, 16),
        text(partner, 44),
        money("Total"),
        text("UUID", 40),
        text("Archivo", 44),
      ],
      rows: risks.items.map(({ kind, detail, deduction, vat: tax, invoice: v }) => [
        RISK_NAME[kind],
        detail,
        deduction / 100,
        tax / 100,
        v.date,
        v.folio,
        ...counterpart(v),
        v.total / 100,
        v.uuid,
        v.file,
      ]),
    },
    {
      name: "IVA por mes",
      columns: [
        text("Mes", 20),
        money("Cobrado"),
        money("Te retuvieron"),
        money("Pagado"),
        money("Retuviste"),
        money("Retuviste el mes anterior"),
        money("Si acreditas todo"),
        money("En riesgo"),
        money("Sin el riesgo"),
      ],
      rows: vat.months.map((m) => [
        monthName(m.month),
        ...[m.charged, m.heldFromMe, m.paid, m.heldByMe, m.heldBefore, vatDue(m), m.atRisk, vatDueWithoutRisk(m)].map(
          (cents) => cents / 100,
        ),
      ]),
    },
    { name: "Resumen", columns: [text("Concepto", 34), count("CFDI"), ...LINE], rows: summary, bold: (row) => row[0] === NET },
    {
      name: PARTNERS_NAME[direction],
      columns: [text("RFC", 16), text(partner, 44), count("CFDI"), ...LINE, money("En riesgo")],
      rows: partners.map((p) => [p.rfc, p.name, p.count, ...line(p), p.atRisk ? p.atRisk / 100 : null]),
    },
    {
      name: "Facturas",
      columns: [
        { title: "Fecha", width: 12, type: "date" },
        text("Folio"),
        text(`RFC ${partner.toLowerCase()}`, 16),
        text(partner, 44),
        text("Tipo", 15),
        text("Uso", 8),
        text("Forma de pago", 14),
        money("Subtotal"),
        money("Descuento"),
        money("IVA"),
        money("IEPS"),
        money("Otros"),
        money("ISR retenido"),
        money("IVA retenido"),
        money("Otras retenciones"),
        money("Total"),
        money("Pagado (complemento)"),
        text("Moneda", 9),
        { title: "Tipo de cambio", width: 14, type: "rate" },
        text("UUID", 40),
        text("Estatus en el SAT", 24),
        text("Por revisar", 60),
        text("Archivo", 44),
      ],
      rows: (function* () {
        for (const v of invoices) {
          yield [
            v.date,
            v.folio,
            ...counterpart(v),
            GROUP_SHORT[v.group],
            v.use,
            v.form,
            ...[v.subtotal, v.discount, v.vat, v.ieps, v.other, v.heldIsr, v.heldVat, v.heldOther, v.total].map((cents) => cents / 100),
            v.group === "payment" ? v.paid / 100 : null,
            v.currency === "XXX" ? "" : v.currency,
            v.currency === "XXX" ? null : v.rate || null,
            v.uuid,
            satStatus(v.uuid),
            v.problems.map((p) => p.detail).join(". "),
            v.file,
          ];
        }
      })(),
    },
    {
      name: "Por revisar",
      columns: [
        text("Motivo", 26),
        text("Detalle", 80),
        money("Diferencia"),
        { title: "Fecha", width: 12, type: "date" },
        text("Folio"),
        text(`RFC ${partner.toLowerCase()}`, 16),
        text(partner, 44),
        text("UUID", 40),
        text("Archivo", 44),
      ],
      rows: review.map(({ problem, invoice, file, gap }) => [
        PROBLEM_NAME[problem.kind],
        problem.detail,
        gap ? gap / 100 : null,
        ...(invoice ? [invoice.date, invoice.folio, ...counterpart(invoice), invoice.uuid] : ["", "", "", "", ""]),
        file,
      ]),
    },
  ];
}
