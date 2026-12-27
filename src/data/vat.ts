import type { Blacklist } from "./blacklist.ts";
import type { Invoice, Settlement } from "./invoice.ts";
import type { Library } from "./library.ts";
import { CASH_LIMIT, findRisks, RISK_LEVEL } from "./risk.ts";
import { CASH, refundedShare, settle } from "./settlement.ts";
import type { Settlements } from "./settlement.ts";

/** One month's VAT, in cents. It counts when it's paid, not when it's invoiced (LIVA 1-B). */
export type VatMonth = {
  /** "2025-11". */
  month: string;
  charged: number;
  /** What you collected that causes VAT, before taxes, and what you collected at the 0% rate. */
  base: number;
  zeroBase: number;
  /** What your customers withheld: it's subtracted from what you charged (LIVA 5-D). */
  heldFromMe: number;
  paid: number;
  /** What you withheld from your suppliers: it can't be credited this month (LIVA 5-IV). */
  heldByMe: number;
  /** What you withheld the month before, credited in this one. */
  heldBefore: number;
  /** The part of the credit that comes from invoices at risk. */
  atRisk: number;
  riskCount: number;
};
export type Vat = {
  months: Array<VatMonth>;
  /** Payments that don't itemize their VAT and whose invoice is missing: they couldn't be counted. */
  unknownPayments: number;
  /** Credit notes that don't say which invoice they refer to, or it's missing: subtracted in full. */
  looseNotes: number;
};

/** Positive: to pay. Negative: in your favor. */
export const vatDue = (m: VatMonth): number => m.charged - m.heldFromMe - (m.paid - m.heldByMe + m.heldBefore);
export const vatDueWithoutRisk = (m: VatMonth): number => vatDue(m) + m.atRisk;

function monthAfter(month: string): string {
  const [year = 0, number = 0] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
}

type Amounts = { vat: number; held: number; base: number; zeroBase: number };

/** Adds movements up by month. */
class VatBook {
  readonly #months = new Map<string, VatMonth>();
  /** Months with movements of their own. The one after a withholding doesn't count by itself. */
  readonly #active = new Set<string>();

  charge(month: string, { vat, held, base, zeroBase }: Amounts): void {
    const entry = this.#activate(month);
    entry.charged += vat;
    entry.base += base;
    entry.zeroBase += zeroBase;
    entry.heldFromMe += held;
  }

  pay(month: string, { vat, held }: Amounts, isAtRisk: boolean): void {
    const entry = this.#activate(month);
    entry.paid += vat;
    entry.heldByMe += held;
    if (isAtRisk) {
      entry.atRisk += vat - held;
      entry.riskCount += vat > 0 ? 1 : 0;
    }
    if (held) {
      const next = this.#at(monthAfter(month));
      next.heldBefore += held;
      next.atRisk += isAtRisk ? held : 0;
    }
  }

  months(): Array<VatMonth> {
    return [...this.#months.values()].filter(({ month }) => this.#active.has(month)).toSorted((a, b) => (a.month < b.month ? -1 : 1));
  }

  #activate(month: string): VatMonth {
    this.#active.add(month);
    return this.#at(month);
  }

  #at(month: string): VatMonth {
    let entry = this.#months.get(month);
    if (!entry) {
      entry = { month, charged: 0, base: 0, zeroBase: 0, heldFromMe: 0, paid: 0, heldByMe: 0, heldBefore: 0, atRisk: 0, riskCount: 0 };
      this.#months.set(month, entry);
    }
    return entry;
  }
}

type InvoicesByUuid = ReadonlyMap<string, Invoice>;

/** The part of a credit note that gives back VAT already paid. The rest only cancels what was owed. */
function creditedShare(note: Invoice, byUuid: InvoicesByUuid, settlements: Settlements): number | null {
  const related = note.related.flatMap((uuid) => byUuid.get(uuid) ?? []);
  const total = related.reduce((sum, invoice) => sum + invoice.total, 0);
  return total
    ? related.reduce((sum, invoice) => sum + (invoice.total / total) * refundedShare(invoice, settlements.get(invoice.uuid)), 0)
    : null;
}

const partOf = ({ vat, heldVat, vatBase, zeroBase }: Invoice, share: number): Amounts => ({
  vat: Math.round(vat * share),
  held: Math.round(heldVat * share),
  base: Math.round(vatBase * share),
  zeroBase: Math.round(zeroBase * share),
});

/** Version 1.0 complements don't itemize VAT: take it in proportion from the invoice. `null` when it isn't there. */
function amountsOf({ vat, held, vatBase, zeroBase, amount }: Settlement, invoice: Invoice | undefined): Amounts | null {
  if (vat !== null && held !== null) {
    return { vat, held, base: vatBase ?? 0, zeroBase: zeroBase ?? 0 };
  }
  return invoice?.rawTotal ? partOf(invoice, amount / invoice.rawTotal) : null;
}

export function vatByMonth({ invoices, statuses }: Library, me: string, blacklist: Blacklist | null): Vat {
  const isCancelled = ({ uuid }: Invoice) => Boolean(statuses.get(uuid));
  const settlements = settle(invoices.filter((invoice) => !isCancelled(invoice)));
  const byUuid: InvoicesByUuid = new Map(
    invoices.filter(({ uuid, group }) => uuid && group !== "payment").map((invoice) => [invoice.uuid, invoice]),
  );
  const received = invoices.filter(({ receiver, issuer }) => receiver === me && issuer !== me);
  const atRisk = new Set(
    findRisks(received, "received", settlements, { blacklist, statuses })
      .items.filter(({ kind }) => RISK_LEVEL[kind] === "lost")
      .map(({ invoice }) => invoice),
  );

  const book = new VatBook();
  const vat = { unknownPayments: 0, looseNotes: 0 };
  const add = (month: string, amounts: Amounts, owner: Invoice, isAtRisk: boolean) => {
    const hasVat = amounts.vat !== 0 || amounts.held !== 0;
    if (owner.issuer === me) {
      if (hasVat || amounts.zeroBase !== 0) {
        book.charge(month, amounts);
      }
    } else if (hasVat) {
      book.pay(month, amounts, isAtRisk);
    }
  };
  const addNote = (month: string, note: Invoice) => {
    const share = creditedShare(note, byUuid, settlements);
    vat.looseNotes += share === null ? 1 : 0;
    add(month, partOf(note, -(share ?? 1)), note, atRisk.has(note));
  };
  const addPayment = (month: string, payment: Invoice) => {
    const isBlacklisted = blacklist?.people.get(payment.issuer)?.status === "final";
    for (const part of payment.settles) {
      const invoice = byUuid.get(part.uuid);
      const amounts = amountsOf(part, invoice);
      if (!amounts) {
        vat.unknownPayments++;
        continue;
      }
      const isRisky = invoice ? atRisk.has(invoice) : isBlacklisted || (part.form === CASH && part.pesos > CASH_LIMIT);
      add(part.date.slice(0, 7) || month, amounts, payment, isRisky || isCancelled(payment));
    }
  };

  for (const invoice of invoices) {
    const isMine = invoice.issuer === me;
    // Sales you cancelled no longer cause VAT. Purchases that were cancelled are shown, as a risk.
    const isVoid = isCancelled(invoice) && (isMine || invoice.group === "credit");
    if (isVoid || (!isMine && invoice.receiver !== me)) {
      continue;
    }
    const month = invoice.date.slice(0, 7);
    if (invoice.group === "pue" || invoice.group === "noMethod") {
      add(month, partOf(invoice, 1), invoice, atRisk.has(invoice));
    } else if (invoice.group === "credit") {
      addNote(month, invoice);
    } else if (invoice.group === "payment") {
      addPayment(month, invoice);
    }
  }
  return { months: book.months(), ...vat };
}
