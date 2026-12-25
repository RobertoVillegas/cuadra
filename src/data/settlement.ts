import type { Invoice } from "./invoice.ts";

/** SAT's code for cash, in "forma de pago". */
export const CASH = "01";
/** Difference forgiven between an invoice and what settles it: one unit of its currency. */
const TOLERANCE = 1e6;

export type Settled = {
  /** What was paid, in millionths of the invoice's currency. */
  amount: number;
  /** The largest single cash payment, in cents of a peso. */
  cash: number;
  /** What its credit notes cover, in cents of a peso. */
  credited: number;
};
/** By invoice UUID. */
export type Settlements = ReadonlyMap<string, Settled>;

function addPayments(settlements: Map<string, Settled>, invoices: Array<Invoice>): void {
  for (const { settles } of invoices) {
    for (const { uuid, amount, form, pesos } of settles) {
      const settled = settlements.get(uuid) ?? { amount: 0, cash: 0, credited: 0 };
      settled.amount += amount;
      settled.cash = Math.max(settled.cash, form === CASH ? pesos : 0);
      settlements.set(uuid, settled);
    }
  }
}

/** A note that refers to several invoices is split among them in proportion to their totals. */
function addCreditNotes(settlements: Map<string, Settled>, invoices: Array<Invoice>): void {
  const notes = invoices.filter(({ group, related }) => group === "credit" && related.length > 0);
  const wanted = new Set(notes.flatMap(({ related }) => related));
  const totals = new Map(invoices.flatMap(({ uuid, total }) => (wanted.has(uuid) ? [[uuid, total] as const] : [])));
  for (const { related, total: noteTotal } of notes) {
    const relatedTotal = related.reduce((sum, uuid) => sum + (totals.get(uuid) ?? 0), 0);
    for (const uuid of related) {
      const total = totals.get(uuid);
      if (total === undefined || !relatedTotal) {
        continue;
      }
      const settled = settlements.get(uuid) ?? { amount: 0, cash: 0, credited: 0 };
      settled.credited += (noteTotal * total) / relatedTotal;
      settlements.set(uuid, settled);
    }
  }
}

/** What payments and credit notes cover. Pass every month: a complement usually arrives after its invoice. */
export function settle(invoices: Array<Invoice>): Settlements {
  const settlements = new Map<string, Settled>();
  addPayments(settlements, invoices);
  addCreditNotes(settlements, invoices);
  return settlements;
}

/** Fractions of an invoice covered by its payments and by its credit notes. */
function coverage({ rawTotal, total }: Invoice, settled: Settled | undefined): { paid: number; credited: number } {
  return { paid: (settled?.amount ?? 0) / rawTotal, credited: total ? (settled?.credited ?? 0) / total : 0 };
}

export type Outstanding = { missing: number; paid: number; credited: number };

/** What a PPD invoice still owes, as fractions of its total. `null` when it's settled. */
export function outstanding(invoice: Invoice, settled: Settled | undefined): Outstanding | null {
  const { paid, credited } = coverage(invoice, settled);
  const missing = 1 - paid - credited;
  return missing * invoice.rawTotal > TOLERANCE ? { missing, paid, credited } : null;
}

/** Fraction of an invoice's credit notes that gives back something already paid. For a PUE, all of it. */
export function refundedShare(invoice: Invoice, settled: Settled | undefined): number {
  if (invoice.group !== "ppd" || !invoice.rawTotal) {
    return 1;
  }
  const { paid, credited } = coverage(invoice, settled);
  const excess = paid + credited - 1;
  return credited && excess * invoice.rawTotal > TOLERANCE ? Math.min(1, excess / credited) : 0;
}
