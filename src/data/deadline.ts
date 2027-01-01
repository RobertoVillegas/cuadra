import type { Blacklist, Standing } from "./blacklist.ts";
import type { Risk } from "./risk.ts";
import type { Party } from "./summary.ts";

// Whoever used invoices from a supplier on the final 69-B list has 30 days after the DOF publishes it to prove
// that the purchase was real, or to correct their returns (CFF 69-B). Dates are "2026-11-30".

const TERM_DAYS = 30;
const DAY_MS = 86_400_000;

/** Terms set in days skip weekends and these (CFF 12). The one on December 1st is gone: presidents now change on October 1st. */
const FIXED_HOLIDAYS = new Set(["01-01", "05-01", "05-05", "09-16", "12-25"]);
/** Which Monday of the month, by month. */
const MONDAY_HOLIDAYS = new Map([
  [2, 1],
  [3, 3],
  [11, 3],
]);
/**
 * Vacations and days off published by the SAT, first and last day included: RMF rule 2.1.6 (for 2026, with its
 * changes up to 2026-12-17; for 2027, DOF 2026-12-29, still without the summer and winter vacations). When one is missing here the real term ends later than what we say, never earlier.
 */
const SAT_DAYS_OFF: ReadonlyArray<readonly [first: string, last: string]> = [
  ["2025-12-18", "2026-01-02"],
  ["2026-04-02", "2026-04-03"],
  ["2026-07-20", "2026-07-31"],
  ["2026-11-02", "2026-11-02"],
  ["2026-12-18", "2027-01-04"],
  ["2027-03-25", "2027-03-26"],
];

const addDays = (date: string, days: number): string => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

function isHoliday(date: string): boolean {
  const [, month = 0, day = 0] = date.split("-").map(Number);
  const isMonday = new Date(date).getUTCDay() === 1;
  return FIXED_HOLIDAYS.has(date.slice(5)) || (isMonday && MONDAY_HOLIDAYS.get(month) === Math.ceil(day / 7));
}

const isWeekend = (date: string): boolean => [0, 6].includes(new Date(date).getUTCDay());
const isSatDayOff = (date: string): boolean => SAT_DAYS_OFF.some(([first, last]) => date >= first && date <= last);

/** The last of `days` working days, counted from the day after `date`. */
export function endOfTerm(date: string, days: number, { skipsSatDaysOff }: { skipsSatDaysOff: boolean }): string {
  let current = date;
  for (let left = days; left > 0;) {
    current = addDays(current, 1);
    if (!isWeekend(current) && !isHoliday(current) && !(skipsSatDaysOff && isSatDayOff(current))) {
      left--;
    }
  }
  return current;
}

export type Term = {
  /** Last day to prove to the SAT that the purchase was real. */
  prove: string;
  /** Last day to correct the returns. It comes first: for returns, the SAT's vacations count as working days (CFF 12). */
  correct: string;
};

/** The 30 days that start when the DOF publishes a supplier as final. */
export const termFrom = (published: string): Term => ({
  prove: endOfTerm(published, TERM_DAYS, { skipsSatDaysOff: true }),
  correct: endOfTerm(published, TERM_DAYS, { skipsSatDaysOff: false }),
});

/** The DOF usually takes a month to publish what the SAT's site already shows. After this many days, it isn't just late. */
const MAX_DOF_DELAY_DAYS = 120;

export type SupplierDeadline = Party & {
  published: string;
  /** `null` while the DOF hasn't published it: the term hasn't started. */
  term: Term | null;
  count: number;
  deduction: number;
  vat: number;
};

function openTerm({ status, date, isInDof }: Standing, today: string): { term: Term | null } | null {
  if (status !== "final" || !date) {
    return null;
  }
  if (!isInDof) {
    return daysBetween(date, today) <= MAX_DOF_DELAY_DAYS ? { term: null } : null;
  }
  const term = termFrom(date);
  return term.prove >= today ? { term } : null;
}

/** The blacklisted suppliers something can still be done about, the most urgent first. Pass the risks of every month. */
export function openDeadlines(risks: Array<Risk>, blacklist: Blacklist | null, today: string): Array<SupplierDeadline> {
  const suppliers = new Map<string, SupplierDeadline>();
  for (const { kind, invoice, deduction, vat } of risks) {
    const standing = kind === "blacklisted" ? blacklist?.people.get(invoice.issuer) : undefined;
    const open = standing && openTerm(standing, today);
    if (!open) {
      continue;
    }
    const { issuer: rfc, issuerName: name, group } = invoice;
    const supplier = suppliers.get(rfc) ?? { rfc, name, published: standing.date, ...open, count: 0, deduction: 0, vat: 0 };
    // Credit notes subtract, but the count is of invoices.
    supplier.count += group === "credit" ? 0 : 1;
    supplier.deduction += deduction;
    supplier.vat += vat;
    suppliers.set(rfc, supplier);
  }
  const urgency = ({ term }: SupplierDeadline) => term?.prove ?? "9999";
  return [...suppliers.values()].toSorted((a, b) => urgency(a).localeCompare(urgency(b)) || b.deduction - a.deduction);
}
