import { STATUS } from "../reader/row.ts";
import type { Row } from "../reader/row.ts";

/** How each CFDI enters the books. */
export type Group = "pue" | "ppd" | "noMethod" | "credit" | "payroll" | "payment" | "transfer";

export type ProblemKind = "unreadable" | "duplicate" | "total" | "subtotal" | "discount" | "rate" | "unstamped";
export type Problem = { kind: ProblemKind; detail: string };

/** One invoice settled by a payment complement. */
export type Settlement = {
  uuid: string;
  /** Millionths, in the invoice's currency. */
  amount: number;
  form: string;
  /** The whole payment, in cents of a peso. */
  pesos: number;
  /** "2025-03-01", or empty. */
  date: string;
  /** This part's VAT, in cents of a peso. `null` when the complement doesn't itemize it. */
  vat: number | null;
  held: number | null;
  /** What that VAT was calculated on, and what was sold at 0%, in cents of a peso. */
  vatBase: number | null;
  zeroBase: number | null;
};

/** An invoice with its amounts in cents of a peso. */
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
  /** Pesos per unit of its currency. */
  rate: number;
  issuer: string;
  issuerName: string;
  /** SAT code of its tax regime. */
  issuerRegime: string;
  receiver: string;
  receiverName: string;
  subtotal: number;
  discount: number;
  vat: number;
  ieps: number;
  /** Local taxes, other transferred taxes and airline charges. */
  other: number;
  heldIsr: number;
  heldVat: number;
  heldOther: number;
  total: number;
  /** How far the total is from the sum of its parts. */
  gap: number;
  /** What was sold with VAT, before taxes. */
  vatBase: number;
  /** What was sold at the 0% rate. */
  zeroBase: number;
  paid: number;
  paidVat: number;
  /** The total in millionths of its own currency. */
  rawTotal: number;
  fuel: boolean;
  settles: Array<Settlement>;
  /** UUIDs of the invoices it refers to. */
  related: Array<string>;
  problems: Array<Problem>;
};

const twoDecimals = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const upToSixDecimals = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
// `|| 0` turns -0 into 0.
export const money = (cents: number): string => twoDecimals.format(cents / 100 || 0);
const noDecimals = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });
/** For headlines, where cents only get in the way. */
export const wholePesos = (cents: number): string => noDecimals.format(cents / 100 || 0);
const exactMoney = (micros: number): string => `$${upToSixDecimals.format(micros / 1e6)}`;

const DEFAULT_DECIMALS = 2;
const decimalsByCurrency = new Map<string, number>();
/** Decimals each currency uses: 2 for the peso, 0 for the yen. */
function decimalsOf(currency: string): number {
  const known = decimalsByCurrency.get(currency);
  if (known !== undefined) {
    return known;
  }
  let decimals = DEFAULT_DECIMALS;
  try {
    decimals = new Intl.NumberFormat("es-MX", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? DEFAULT_DECIMALS;
  } catch {
    // Not a currency code.
  }
  decimalsByCurrency.set(currency, decimals);
  return decimals;
}

const UNREADABLE = new Map<number, string>([
  [STATUS.notCfdi, "No es una factura CFDI"],
  [STATUS.oldVersion, "Es de una versión anterior a la 3.3"],
  [STATUS.brokenXml, "El XML está dañado o incompleto"],
  [STATUS.badAmount, "Trae un importe que no es un número válido"],
  [STATUS.badZip, "Se dañó dentro del ZIP"],
]);

/** `null` when the file was read without trouble. */
export const unreadableReason = ({ status }: Row): string | null => UNREADABLE.get(status) ?? null;

const GROUP_BY_TYPE = new Map<string, Group>([
  ["E", "credit"],
  ["N", "payroll"],
  ["P", "payment"],
  ["T", "transfer"],
]);
const GROUP_BY_METHOD = new Map<string, Group>([
  ["PUE", "pue"],
  ["PPD", "ppd"],
]);

const microsToCents = (micros: number): number => Math.round(micros / 1e4);

/** The fields come from the XML, so a malformed one must not spread as `NaN`. */
const toNumber = (text: string | undefined): number => Number(text) || 0;

const readSettlement = (text: string): Settlement => {
  const [uuid = "", amount, form = "", pesos, date = "", ...taxes] = text.split(",");
  const [vat = null, held = null, vatBase = null, zeroBase = null] = taxes.map((tax) => (tax ? microsToCents(toNumber(tax)) : null));
  return {
    uuid,
    amount: toNumber(amount),
    form,
    pesos: microsToCents(toNumber(pesos)),
    date,
    vat,
    held,
    vatBase,
    zeroBase,
  };
};

const readList = (text: string): Array<string> => (text ? text.split(";").slice(0, -1) : []);

type Rounding = (micros: number) => number;

/** Airlines put the airport tax sometimes inside the line items and sometimes outside: count it only if it's missing. */
function reconcile(row: Row, round: Rounding): { parts: number; charges: number; gap: number } {
  const taxes = row.vat + row.ieps + row.otherTaxes + row.local;
  const held = row.heldIsr + row.heldVat + row.heldIeps + row.heldLocal;
  const parts = row.subtotal - row.discount + taxes - held;
  const total = round(row.total);
  const charges = round(parts) !== total && round(parts + row.charges) === total ? row.charges : 0;
  return { parts, charges, gap: total - round(parts + charges) };
}

function findProblems(row: Row, { parts, gap }: { parts: number; gap: number }, round: Rounding, hasRate: boolean): Array<Problem> {
  const problems: Array<Problem> = [];
  const differ = (kind: ProblemKind, name: string, stated: number, sum: number) =>
    problems.push({ kind, detail: `${name} dice ${exactMoney(stated)} y los conceptos suman ${exactMoney(sum)}` });

  if (!hasRate) {
    problems.push({ kind: "rate", detail: `Está en ${row.currency} y no dice el tipo de cambio, así que no se suma` });
  }
  if (gap) {
    problems.push({ kind: "total", detail: `El total dice ${exactMoney(row.total)} y sus partes suman ${exactMoney(round(parts))}` });
  }
  if (round(row.items) !== round(row.subtotal)) {
    differ("subtotal", "El subtotal", row.subtotal, row.items);
  }
  if (round(row.itemDiscounts) !== round(row.discount)) {
    differ("discount", "El descuento", row.discount, row.itemDiscounts);
  }
  if (!row.uuid) {
    problems.push({ kind: "unstamped", detail: "No trae el timbre del SAT (UUID)" });
  }
  return problems;
}

/** Payment complements use XXX: they have no currency of their own. */
const isPesos = (currency: string) => currency === "MXN" || currency === "XXX" || currency === "";

export function toInvoice(row: Row, id: number, file: string): Invoice {
  const rate = isPesos(row.currency) ? 1 : row.rate / 1e6;
  const toCents = (micros: number) => microsToCents(micros * rate) || 0;
  const unit = 10 ** (6 - decimalsOf(row.currency));
  const round: Rounding = (micros) => Math.round(micros / unit) * unit;
  const { parts, charges, gap } = reconcile(row, round);

  return {
    id,
    file,
    group: GROUP_BY_TYPE.get(row.type) ?? GROUP_BY_METHOD.get(row.method) ?? "noMethod",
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
    issuerRegime: row.issuerRegime,
    receiver: row.receiver.toUpperCase(),
    receiverName: row.receiverName,
    subtotal: toCents(row.subtotal),
    discount: toCents(row.discount),
    vat: toCents(row.vat),
    ieps: toCents(row.ieps),
    other: toCents(row.otherTaxes + row.local + charges),
    heldIsr: toCents(row.heldIsr),
    heldVat: toCents(row.heldVat),
    heldOther: toCents(row.heldIeps + row.heldLocal),
    total: toCents(row.total),
    gap: toCents(gap),
    vatBase: toCents(row.vatBase),
    zeroBase: toCents(row.zeroBase),
    // Payment complements already come in pesos.
    paid: microsToCents(row.paid),
    paidVat: microsToCents(row.paidVat),
    rawTotal: row.total,
    fuel: row.fuelItems > 0,
    settles: readList(row.settles).map(readSettlement),
    related: readList(row.related),
    problems: findProblems(row, { parts, gap }, round, rate > 0),
  };
}
