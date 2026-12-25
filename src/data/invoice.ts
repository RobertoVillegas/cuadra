import { STATUS } from "../reader/row.ts";
import type { Row } from "../reader/row.ts";

/** Cómo entra cada CFDI a las cuentas. */
export type Group = "pue" | "ppd" | "noMethod" | "credit" | "payroll" | "payment" | "transfer";

export type Problem =
  | { kind: "unreadable"; detail: string }
  | { kind: "duplicate"; detail: string }
  | { kind: "total"; detail: string }
  | { kind: "subtotal"; detail: string }
  | { kind: "discount"; detail: string }
  | { kind: "rate"; detail: string }
  | { kind: "unstamped"; detail: string };

/** Una factura liquidada por un complemento de pago. */
export type Settlement = {
  uuid: string;
  /** Millonésimas, en la moneda de la factura. */
  amount: number;
  form: string;
  /** Centavos de peso del pago completo. */
  pesos: number;
  /** "2025-03-01", o vacío. */
  date: string;
  /** IVA de esta parte, en centavos de peso. `null` si el complemento no lo desglosa. */
  vat: number | null;
  held: number | null;
};

/** Una factura con sus importes en centavos de peso. */
export type Invoice = {
  id: number;
  file: string;
  group: Group;
  version: string;
  uuid: string;
  date: string;
  folio: string;
  method: string;
  form: string;
  use: string;
  currency: string;
  /** Pesos por unidad de la moneda. */
  rate: number;
  issuer: string;
  issuerName: string;
  receiver: string;
  receiverName: string;
  subtotal: number;
  discount: number;
  vat: number;
  ieps: number;
  /** Impuestos locales, otros trasladados y cargos de aerolínea. */
  other: number;
  heldIsr: number;
  heldVat: number;
  heldOther: number;
  total: number;
  /** Lo que le sobra o le falta al total frente a sus partes. */
  gap: number;
  paid: number;
  paidVat: number;
  /** Total en millonésimas de su propia moneda. */
  rawTotal: number;
  fuel: boolean;
  settles: Array<Settlement>;
  /** UUID de las facturas a las que se refiere. */
  related: Array<string>;
  problems: Array<Problem>;
};

const twoDecimals = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const exact = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const money = (value: number): string => twoDecimals.format(value / 100 || 0);

const digits = new Map<string, number>();
/** Decimales que usa cada moneda: 2 el peso, 0 el yen. */
function decimals(currency: string): number {
  let n = digits.get(currency);
  if (n === undefined) {
    try {
      n = new Intl.NumberFormat("es-MX", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      n = 2;
    }
    digits.set(currency, n);
  }
  return n;
}

const UNREADABLE: Record<number, string> = {
  [STATUS.notCfdi]: "No es una factura CFDI",
  [STATUS.oldVersion]: "Es de una versión anterior a la 3.3",
  [STATUS.brokenXml]: "El XML está dañado o incompleto",
  [STATUS.badAmount]: "Trae un importe que no es un número válido",
  [STATUS.badZip]: "Se dañó dentro del ZIP",
};

const GROUPS: Record<string, Group> = { E: "credit", N: "payroll", P: "payment", T: "transfer" };

const NONE: Array<Settlement> = [];
const NO_UUIDS: Array<string> = [];
const readSettles = (text: string): Array<Settlement> =>
  text
    .split(";")
    .slice(0, -1)
    .map((part) => {
      const [uuid = "", amount, form = "", pesos, date = "", vat, held] = part.split(",");
      const cents = (micros: string | undefined) => Math.round((Number(micros) || 0) / 1e4);
      return {
        uuid,
        amount: Number(amount) || 0,
        form,
        pesos: cents(pesos),
        date,
        vat: vat ? cents(vat) : null,
        held: held ? cents(held) : null,
      };
    });

/** `null` si el archivo se leyó bien. */
export const unreadable = (row: Row): string | null => UNREADABLE[row.status] ?? null;

export function toInvoice(row: Row, id: number, file: string): Invoice {
  const problems: Array<Problem> = [];
  const foreign = row.currency !== "MXN" && row.currency !== "XXX" && row.currency !== "";
  const rate = foreign ? row.rate / 1e6 : 1;
  const cents = (micros: number) => Math.round((micros * rate) / 1e4) || 0;
  const unit = 10 ** (6 - decimals(row.currency));
  const round = (micros: number) => Math.round(micros / unit) * unit;
  const show = (micros: number) => `$${exact.format(micros / 1e6)}`;

  const parts =
    row.subtotal -
    row.discount +
    row.vat +
    row.ieps +
    row.otherTaxes +
    row.local -
    row.heldIsr -
    row.heldVat -
    row.heldIeps -
    row.heldLocal;
  // Las aerolíneas ponen la TUA a veces fuera y a veces dentro de los conceptos.
  const charges = round(parts) !== round(row.total) && round(parts + row.charges) === round(row.total) ? row.charges : 0;
  const gap = round(row.total) - round(parts + charges);

  if (foreign && !rate) {
    problems.push({ kind: "rate", detail: `Está en ${row.currency} y no dice el tipo de cambio, así que no se suma` });
  }
  if (gap) {
    problems.push({ kind: "total", detail: `El total dice ${show(row.total)} y sus partes suman ${show(round(parts))}` });
  }
  if (round(row.items) !== round(row.subtotal)) {
    problems.push({ kind: "subtotal", detail: `El subtotal dice ${show(row.subtotal)} y los conceptos suman ${show(row.items)}` });
  }
  if (round(row.itemDiscounts) !== round(row.discount)) {
    problems.push({ kind: "discount", detail: `El descuento dice ${show(row.discount)} y los conceptos suman ${show(row.itemDiscounts)}` });
  }
  if (!row.uuid) {
    problems.push({ kind: "unstamped", detail: "No trae el timbre del SAT (UUID)" });
  }

  return {
    id,
    file,
    group: GROUPS[row.type] ?? (row.method === "PUE" ? "pue" : row.method === "PPD" ? "ppd" : "noMethod"),
    version: row.version,
    uuid: row.uuid,
    date: row.date,
    folio: [row.series, row.folio].filter(Boolean).join("-"),
    method: row.method,
    form: row.form,
    use: row.use,
    currency: row.currency,
    rate,
    issuer: row.issuer.toUpperCase(),
    issuerName: row.issuerName,
    receiver: row.receiver.toUpperCase(),
    receiverName: row.receiverName,
    subtotal: cents(row.subtotal),
    discount: cents(row.discount),
    vat: cents(row.vat),
    ieps: cents(row.ieps),
    other: cents(row.otherTaxes + row.local + charges),
    heldIsr: cents(row.heldIsr),
    heldVat: cents(row.heldVat),
    heldOther: cents(row.heldIeps + row.heldLocal),
    total: cents(row.total),
    gap: cents(gap),
    // El complemento de pago ya viene en pesos.
    paid: Math.round(row.paid / 1e4),
    paidVat: Math.round(row.paidVat / 1e4),
    rawTotal: row.total,
    fuel: row.fuelItems > 0,
    settles: row.settles ? readSettles(row.settles) : NONE,
    related: row.related ? row.related.split(";").slice(0, -1) : NO_UUIDS,
    problems,
  };
}
