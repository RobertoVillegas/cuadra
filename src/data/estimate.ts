import { compareFlatRate, FLAT_RATE_YEAR, USUAL_RATE } from "./flat-rate.ts";
import type { FlatRate } from "./flat-rate.ts";

// The comparison of flat-rate.ts for someone without their invoices at hand: an average month, twelve times.

/** What companies withhold from a person for their services (LIVA 1-A and article 3 of its regulations). */
const WITHHELD_SHARE = 2 / 3;
/** Income tax companies withhold from people in RESICO (LISR 113-J). */
const INCOME_TAX_WITHHELD = 0.0125;
/** What lands in the bank for each peso charged before VAT. */
const DEPOSITED = 1 + USUAL_RATE;
const DEPOSITED_AFTER_WITHHOLDING = DEPOSITED - USUAL_RATE * WITHHELD_SHARE - INCOME_TAX_WITHHELD;
const MONTHS = 12;

/** An average month, in cents. */
export type AverageMonth = {
  /** Before VAT, all of it at 16%. */
  collected: number;
  /** The part of `collected` that comes from companies that withhold VAT. */
  withheldOn: number;
  /** VAT of the expenses. */
  credited: number;
};

export type Estimate = Pick<FlatRate, "best" | "difference" | "usual" | "flat"> & {
  /** VAT credited in the year below which the 7% pays off, and the purchases it comes from, before VAT. */
  limit: number;
  purchases: number;
  /** What would be withheld in the year beyond the 7%. Nobody knows if it can be recovered. */
  excess: number;
};

/** An average month as seen in the bank, in cents. */
export type Deposits = {
  /** From companies that withhold VAT and income tax. */
  withheld: number;
  /** From everyone else. */
  others: number;
  /** Spent with an invoice, VAT included. All of it is taken at 16%: if some isn't, the 7% looks worse than it is, never better. */
  spent: number;
};

/** Only for people: nobody withholds income tax from a company in RESICO. */
export function fromDeposits({ withheld, others, spent }: Deposits): AverageMonth {
  const withheldOn = Math.round(withheld / DEPOSITED_AFTER_WITHHOLDING);
  return {
    collected: withheldOn + Math.round(others / DEPOSITED),
    withheldOn,
    credited: Math.round((spent / DEPOSITED) * USUAL_RATE),
  };
}

/** `null` when nothing is collected. */
export function estimate({ collected, withheldOn, credited }: AverageMonth): Estimate | null {
  const month = {
    charged: Math.round(collected * USUAL_RATE),
    base: collected,
    zeroBase: 0,
    heldFromMe: Math.round(withheldOn * USUAL_RATE * WITHHELD_SHARE),
    paid: credited,
    heldByMe: 0,
    heldBefore: 0,
    atRisk: 0,
    riskCount: 0,
  };
  const year = Array.from({ length: MONTHS }, (_, i) => ({ ...month, month: `${FLAT_RATE_YEAR}-${String(i + 1).padStart(2, "0")}` }));
  const found = compareFlatRate(year, "");
  if (!found) {
    return null;
  }
  const { best, difference, usual, flat, base } = found;
  const limit = Math.round(found.limit * base);
  return { best, difference, usual, flat, limit, purchases: Math.round(limit / USUAL_RATE), excess: Math.max(0, -flat.low) };
}

/** "$31,831.03" to cents. `null` if it isn't an amount: "31831,03" could be read two ways, so it's not guessed. */
export function parsePesos(text: string): number | null {
  const clean = text.replaceAll(/[$\s]/g, "");
  return /^(?:\d{1,3}(?:,\d{3})+|\d{1,10})(?:\.\d{0,2})?$/.test(clean) ? Math.round(Number(clean.replaceAll(",", "")) * 100) : null;
}
