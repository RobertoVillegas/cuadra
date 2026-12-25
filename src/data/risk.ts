import { UNKNOWN_DATE } from "../reader/metadata.ts";
import { record } from "../record.ts";
import type { Blacklist, Standing } from "./blacklist.ts";
import { money } from "./invoice.ts";
import type { Invoice } from "./invoice.ts";
import { CASH, outstanding } from "./settlement.ts";
import type { Outstanding, Settled, Settlements } from "./settlement.ts";
import type { Direction } from "./summary.ts";
import { shortDate } from "./words.ts";

/** In the order they're shown. */
export const RISK_KINDS = ["cancelled", "blacklisted", "cash", "fuelCash", "unsettled", "alleged"] as const;
/** What can cost money in an invoice that is otherwise well made. */
export type RiskKind = (typeof RISK_KINDS)[number];

/** `lost`: as it is, it usually can't be deducted. `pending`: it can still be solved. */
export const RISK_LEVEL: Record<RiskKind, "lost" | "pending"> = {
  cancelled: "lost",
  blacklisted: "lost",
  cash: "lost",
  fuelCash: "lost",
  unsettled: "pending",
  alleged: "pending",
};

/** In cents. Negative for a credit note. */
type Stake = { deduction: number; vat: number };
type Finding = Stake & { kind: RiskKind; detail: string };
export type Risk = Finding & { id: string; invoice: Invoice };
export type Sum = Stake & { count: number };
export type Risks = {
  items: Array<Risk>;
  byKind: Record<RiskKind, Sum>;
  /** Each invoice counts once, even with several problems. */
  lost: Sum;
  /** Total of the valid invoices at risk, by the supplier's RFC. */
  lostByIssuer: Map<string, number>;
};

/** What is known besides the XML. Without `blacklist`, suppliers weren't checked against it. */
export type Outside = { blacklist: Blacklist | null; statuses: ReadonlyMap<string, string> };

/** LISR 27-III: payments over $2,000 can't be deducted if they were made in cash. */
export const CASH_LIMIT = 200_000;

const signOf = ({ group }: Invoice): 1 | -1 => (group === "credit" ? -1 : 1);

const stakeOf = (invoice: Invoice): Stake => ({
  deduction: signOf(invoice) * (invoice.subtotal - invoice.discount),
  vat: signOf(invoice) * invoice.vat,
});

function describeStanding({ status, date, cleared }: Standing): string {
  const since = date ? ` desde el ${shortDate(date)}` : "";
  const favorable = cleared ? ". También tiene una resolución a su favor: confírmalo en el SAT" : "";
  return status === "final"
    ? `Está como definitivo en la lista 69-B${since}${favorable}`
    : `Está como presunto en la lista 69-B${since}: aún puede aclararlo${favorable}`;
}

function describeOutstanding({ paid, credited }: Outstanding): string {
  if (!paid && !credited) {
    return "No encontré su complemento de pago en estos archivos";
  }
  const covering = [paid && "complementos", credited && "notas de crédito"].filter(Boolean).join(" y ");
  return `Sus ${covering} cubren ${Math.floor((paid + credited) * 100)} % de la factura`;
}

function checkCancellation(invoice: Invoice, direction: Direction, cancelled: string): Array<Finding> {
  // A cancelled credit note no longer subtracts, and cancelling your own sale isn't a risk.
  if (direction === "issued" || invoice.group === "credit") {
    return [];
  }
  const when = cancelled === UNKNOWN_DATE ? "" : ` el ${shortDate(cancelled)}`;
  return [{ kind: "cancelled", ...stakeOf(invoice), detail: `Se canceló${when}, según los metadatos del SAT` }];
}

/** A credit note from a blacklisted supplier takes away from what is at stake. */
function checkSupplier(invoice: Invoice, blacklist: Blacklist | null): Array<Finding> {
  const standing = blacklist?.people.get(invoice.issuer);
  if (!standing) {
    return [];
  }
  const kind = standing.status === "final" ? "blacklisted" : "alleged";
  return [{ kind, ...stakeOf(invoice), detail: describeStanding(standing) }];
}

function checkCash(invoice: Invoice, settled: Settled | undefined): Array<Finding> {
  const cash = invoice.form === CASH ? invoice.total : (settled?.cash ?? 0);
  if (invoice.fuel && cash > 0) {
    return [{ kind: "fuelCash", ...stakeOf(invoice), detail: `Combustible pagado en efectivo por $${money(cash)}` }];
  }
  return cash > CASH_LIMIT ? [{ kind: "cash", ...stakeOf(invoice), detail: `Pagada en efectivo por $${money(cash)}` }] : [];
}

function checkSettlement(invoice: Invoice, settled: Settled | undefined): Array<Finding> {
  if (invoice.group !== "ppd" || !invoice.uuid || invoice.rawTotal <= 0) {
    return [];
  }
  const owed = outstanding(invoice, settled);
  // What depends on the payment is the VAT (LIVA 5-III). The deduction doesn't always.
  return owed ? [{ kind: "unsettled", deduction: 0, vat: Math.round(invoice.vat * owed.missing), detail: describeOutstanding(owed) }] : [];
}

const CHECKED_GROUPS = new Set<Invoice["group"]>(["pue", "ppd", "noMethod", "credit"]);

function check(invoice: Invoice, direction: Direction, settled: Settled | undefined, { blacklist, statuses }: Outside): Array<Finding> {
  if (!CHECKED_GROUPS.has(invoice.group)) {
    return [];
  }
  const cancelled = statuses.get(invoice.uuid);
  if (cancelled) {
    return checkCancellation(invoice, direction, cancelled);
  }
  const isPurchase = direction === "received";
  return [
    ...(isPurchase ? checkSupplier(invoice, blacklist) : []),
    ...(isPurchase && invoice.group !== "credit" ? checkCash(invoice, settled) : []),
    ...checkSettlement(invoice, settled),
  ];
}

const emptySum = (): Sum => ({ count: 0, deduction: 0, vat: 0 });
function addTo(sum: Sum, { deduction, vat }: Stake, invoice: Invoice): void {
  // Credit notes subtract, but the count is of invoices.
  sum.count += invoice.group === "credit" ? 0 : 1;
  sum.deduction += deduction;
  sum.vat += vat;
}

const byImportance = (a: Risk, b: Risk): number =>
  RISK_KINDS.indexOf(a.kind) - RISK_KINDS.indexOf(b.kind) || b.deduction + b.vat - a.deduction - a.vat || a.invoice.id - b.invoice.id;

export function findRisks(invoices: Array<Invoice>, direction: Direction, settlements: Settlements, outside: Outside): Risks {
  const risks: Risks = { items: [], byKind: record(RISK_KINDS, emptySum), lost: emptySum(), lostByIssuer: new Map() };
  const { items, byKind, lost, lostByIssuer } = risks;
  for (const invoice of invoices) {
    const findings = check(invoice, direction, settlements.get(invoice.uuid), outside);
    for (const finding of findings) {
      items.push({ ...finding, id: `${invoice.id}-${finding.kind}`, invoice });
      addTo(byKind[finding.kind], finding, invoice);
    }
    if (!findings.some(({ kind }) => RISK_LEVEL[kind] === "lost")) {
      continue;
    }
    addTo(lost, stakeOf(invoice), invoice);
    // Supplier totals leave cancelled invoices out, so their risk does too.
    if (!outside.statuses.get(invoice.uuid)) {
      lostByIssuer.set(invoice.issuer, (lostByIssuer.get(invoice.issuer) ?? 0) + signOf(invoice) * invoice.total);
    }
  }
  items.sort(byImportance);
  return risks;
}
