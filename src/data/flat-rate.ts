import type { Invoice } from "./invoice.ts";
import { vatDue, vatDueWithoutRisk } from "./vat.ts";
import type { VatMonth } from "./vat.ts";

// During 2027, whoever is in RESICO may pay 7% of what they collect instead of the usual VAT. They still subtract what
// was withheld from them, but can't credit the VAT of their expenses (Ley de Ingresos 2027, article 25-XVIII; RMF 2027, rules 3.13.38
// and 3.13.39).

export const FLAT_RATE_YEAR = "2027";
const FLAT_RATE = 0.07;
export const USUAL_RATE = 0.16;
/** "Régimen Simplificado de Confianza", for people and for companies. */
const RESICO = "626";
const MONTHS_COMPARED = 12;
/** LISR 9. */
const COMPANY_INCOME_TAX = 0.3;
const COMPANY_RFC_LENGTH = 12;

/** In cents. Both ends are the same when nothing is in doubt. */
export type Range = { low: number; high: number };
const span = (a: number, b: number): Range => ({ low: Math.min(a, b), high: Math.max(a, b) });
const total = (ranges: Array<Range>): Range => ({
  low: ranges.reduce((sum, { low }) => sum + low, 0),
  high: ranges.reduce((sum, { high }) => sum + high, 0),
});

/**
 * What a month would cost with the 7%. The law doesn't settle two things, so there's a best and a worst case: whether
 * sales at the 0% rate pay it too, and whether what was withheld beyond the 7% can be recovered.
 */
export function flatDue({ base, zeroBase, heldFromMe }: VatMonth): Range {
  const best = Math.round(base * FLAT_RATE) - heldFromMe;
  const worst = Math.round((base + Math.max(0, zeroBase)) * FLAT_RATE) - heldFromMe;
  return { low: best, high: Math.max(best, worst, 0) };
}

/** What keeps the comparison from being exact. */
export type Doubt = "partial" | "risk" | "zeroRate" | "withheld" | "border" | "noBase";

export type FlatRate = {
  /** "2026-01" and "2026-12". */
  first: string;
  last: string;
  /** What was collected with VAT, before taxes. */
  base: number;
  usual: Range;
  flat: Range;
  /** Which one costs less, whatever the doubts turn out to be. */
  best: "flat" | "usual" | "unclear";
  /** The least and the most one would save over the other. The least is negative when it's unclear. */
  difference: Range;
  /** VAT credited, as a fraction of what was collected, and the fraction below which the 7% pays off. */
  credited: number;
  limit: number;
  /**
   * The most a company could save in income tax with the 7%: VAT that can't be credited may be deducted instead
   * (LISR 28-XV). People in RESICO deduct nothing, so for them it's zero.
   */
  incomeTaxRelief: number;
  doubts: Array<Doubt>;
};

/** The last 12 months up to the latest one, even if some have nothing. */
function latestYear(months: Array<VatMonth>): Array<VatMonth> {
  const [year = 0, month = 0] = (months.at(-1)?.month ?? "").split("-").map(Number);
  const start = new Date(Date.UTC(year, month - MONTHS_COMPARED, 1)).toISOString().slice(0, 7);
  return months.filter((entry) => entry.month >= start);
}

function doubtsOf(months: Array<VatMonth>): Array<Doubt> {
  const base = months.reduce((sum, month) => sum + month.base, 0);
  const charged = months.reduce((sum, month) => sum + month.charged, 0);
  const doubts: Array<[Doubt, boolean]> = [
    ["partial", months.length < MONTHS_COMPARED],
    ["noBase", months.some((month) => month.charged > 0 && month.base <= 0)],
    ["border", base > 0 && charged < base * USUAL_RATE * 0.97],
    ["zeroRate", months.some(({ zeroBase }) => zeroBase > 0)],
    ["withheld", months.some((month) => month.heldFromMe > Math.round(month.base * FLAT_RATE))],
    ["risk", months.some(({ atRisk }) => atRisk !== 0)],
  ];
  return doubts.flatMap(([doubt, applies]) => (applies ? [doubt] : []));
}

/** These change the figures in ways that can't be bounded here. */
const UNBOUNDED = new Set<Doubt>(["noBase", "border"]);

function bestOf(usual: Range, flat: Range, doubts: Array<Doubt>): Pick<FlatRate, "best" | "difference"> {
  const flatSaves = { low: usual.low - flat.high, high: usual.high - flat.low };
  const usualSaves = { low: flat.low - usual.high, high: flat.high - usual.low };
  if (doubts.some((doubt) => UNBOUNDED.has(doubt)) || (flatSaves.low <= 0 && usualSaves.low <= 0)) {
    return { best: "unclear", difference: flatSaves };
  }
  return flatSaves.low > 0 ? { best: "flat", difference: flatSaves } : { best: "usual", difference: usualSaves };
}

/** Whether someone is in RESICO, going by the last invoice they issued. */
export function isResico(invoices: Array<Invoice>, me: string): boolean {
  let latest: Invoice | undefined;
  for (const invoice of invoices) {
    if (invoice.issuer === me && invoice.issuerRegime && (!latest || invoice.date > latest.date)) {
      latest = invoice;
    }
  }
  return latest?.issuerRegime === RESICO;
}

/** Compares both ways of paying over the last year. `null` when nothing was sold with VAT. */
export function compareFlatRate(allMonths: Array<VatMonth>, me: string): FlatRate | null {
  const months = latestYear(allMonths);
  const [first, last] = [months[0], months.at(-1)];
  const base = months.reduce((sum, month) => sum + month.base, 0);
  const charged = months.reduce((sum, month) => sum + month.charged, 0);
  if (!first || !last || charged <= 0) {
    return null;
  }
  const usual = total(months.map((month) => span(vatDue(month), vatDueWithoutRisk(month))));
  const flat = total(months.map(flatDue));
  const doubts = doubtsOf(months);
  const held = months.reduce((sum, { heldFromMe }) => sum + heldFromMe, 0);
  const collected = charged - held;
  const credit = Math.max(0, collected - usual.low);
  return {
    first: first.month,
    last: last.month,
    base,
    usual,
    flat,
    ...bestOf(usual, flat, doubts),
    credited: base > 0 ? credit / base : 0,
    limit: base > 0 ? (collected - flat.high) / base : 0,
    incomeTaxRelief: me.length === COMPANY_RFC_LENGTH ? Math.round(credit * COMPANY_INCOME_TAX) : 0,
    doubts,
  };
}
