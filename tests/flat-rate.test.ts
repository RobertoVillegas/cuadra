import { describe, expect, it } from "vitest";
import { compareFlatRate, flatDue, isResico } from "../src/data/flat-rate.ts";
import type { FlatRate } from "../src/data/flat-rate.ts";
import { vatByMonth } from "../src/data/vat.ts";
import type { VatMonth } from "../src/data/vat.ts";
import type { Row } from "../src/reader/row.ts";
import { M, makeInvoice, makeLibrary } from "./support.ts";

const cents = (value: number) => Math.round(value * 100);

/** One month, in pesos: what was sold with VAT, and the VAT of its expenses. */
function month(base: number, credited: number, fields: Partial<VatMonth> = {}, name = "2026-01"): VatMonth {
  return {
    month: name,
    charged: cents(base * 0.16),
    base: cents(base),
    zeroBase: 0,
    heldFromMe: 0,
    paid: cents(credited),
    heldByMe: 0,
    heldBefore: 0,
    atRisk: 0,
    riskCount: 0,
    ...fields,
  };
}

const PERSON = "XEXA010101AA4";
const COMPANY = "DEM010101AA1";

function compare(...months: Array<VatMonth>): FlatRate {
  const found = compareFlatRate(months, PERSON);
  if (!found) {
    throw new Error("There was nothing to compare");
  }
  return found;
}

describe("the usual VAT against the 7%", () => {
  it("favors whoever has few expenses with VAT", () => {
    const { best, usual, flat, difference, credited, limit } = compare(month(100_000, 3200));
    expect(best).toBe("flat");
    expect([usual.low, flat.low, difference.low, difference.high]).toEqual([1_280_000, 700_000, 580_000, 580_000]);
    expect(credited).toBeCloseTo(0.032);
    expect(limit).toBeCloseTo(0.09);
  });

  it("goes against whoever resells", () => {
    const { best, difference } = compare(month(100_000, 12_800));
    expect(best).toBe("usual");
    expect(difference).toEqual({ low: 380_000, high: 380_000 });
  });

  it("is unclear when both cost the same", () => {
    expect(compare(month(100_000, 9000)).best).toBe("unclear");
  });

  it("says how much income tax a company could save, since it may outweigh the VAT", () => {
    const months = [month(100_000, 12_800)];
    expect(compareFlatRate(months, COMPANY)).toMatchObject({ best: "usual", difference: { low: 380_000 }, incomeTaxRelief: 384_000 });
    expect(compareFlatRate(months, PERSON)?.incomeTaxRelief).toBe(0);
  });

  it.each([
    [600_000, 36_000, 60_000, 42_000],
    [600_000, 60_000, 36_000, 42_000],
    [100_000, 4000, 12_000, 7000],
    [100_000, 12_000, 4000, 7000],
  ])("gets the known result for %d collected and %d credited", (base, credited, usual, flat) => {
    const found = compare(month(base, credited));
    expect([found.usual.low, found.flat.low]).toEqual([cents(usual), cents(flat)]);
  });

  it("is preliminary until there are 12 months", () => {
    const year = Array.from({ length: 12 }, (_, i) => month(100, 0, {}, `2026-${String(i + 1).padStart(2, "0")}`));
    expect(compare(...year).doubts).toEqual([]);
    expect(compare(...year.slice(1)).doubts).toEqual(["partial"]);
  });

  it("only looks at the last 12 months", () => {
    const { first, last, base } = compare(month(500, 0, {}, "2025-12"), month(100, 0, {}, "2026-01"), month(100, 0, {}, "2026-12"));
    expect([first, last, base]).toEqual(["2026-01", "2026-12", 20_000]);
  });

  it("has nothing to say without sales", () => {
    expect(compareFlatRate([], PERSON)).toBeNull();
    expect(compareFlatRate([month(0, 500)], PERSON)).toBeNull();
  });
});

describe("what the law leaves open", () => {
  const WITHHELD = { heldFromMe: 1_066_700 };

  it("doesn't assume that what was withheld beyond the 7% comes back", () => {
    expect(flatDue(month(100_000, 0, WITHHELD))).toEqual({ low: -366_700, high: 0 });
  });

  it("still answers when the 7% wins in the worst case", () => {
    const { best, difference, doubts } = compare(month(100_000, 2000, WITHHELD));
    expect([best, difference.low, doubts]).toEqual(["flat", 333_300, ["partial", "withheld"]]);
  });

  it("doesn't answer when it depends on that", () => {
    expect(compare(month(100_000, 6000, WITHHELD)).best).toBe("unclear");
  });

  it("counts sales at 0% only in the worst case", () => {
    const sales = { zeroBase: 5_000_000 };
    expect(flatDue(month(100_000, 0, sales))).toEqual({ low: 700_000, high: 1_050_000 });
    expect(compare(month(100_000, 1000, sales)).best).toBe("flat");
    expect(compare(month(100_000, 7000, sales))).toMatchObject({ best: "unclear", doubts: ["partial", "zeroRate"] });
  });

  it("depends on the invoices at risk when they tip the balance", () => {
    expect(compare(month(100_000, 12_000, { atRisk: 100_000 })).best).toBe("usual");
    expect(compare(month(100_000, 12_000, { atRisk: 900_000 }))).toMatchObject({ best: "unclear", doubts: ["partial", "risk"] });
  });

  it("never answers for the border's 8%, nor when the base is missing", () => {
    expect(compare(month(100_000, 0, { charged: 800_000 }))).toMatchObject({ best: "unclear", doubts: ["partial", "border"] });
    expect(compare(month(100_000, 0, { base: 0 })).best).toBe("unclear");
  });
});

const sale = (date: string, fields: Partial<Row>) =>
  makeInvoice({ issuer: "ME", receiver: "CLIENTE", date: `${date}T10:00:00`, ...fields });
const taxed = { vat: 16 * M, vatBase: 100 * M, total: 116 * M };
const basesOf = (...invoices: Parameters<typeof makeLibrary>[0]) =>
  vatByMonth(makeLibrary(invoices), "ME", null).months.map(({ month: name, base, zeroBase }) => [name, base, zeroBase]);

describe("what counts as collected", () => {
  it("is when it's paid, itemized or not", () => {
    const deferred = sale("2026-01-10", { ...taxed, method: "PPD", uuid: "A" });
    const pay = (taxes: string) =>
      sale("2026-04-02", { type: "P", method: "", currency: "XXX", settles: `A,${58 * M},03,${58 * M},2026-03-05,${taxes};` });
    expect(basesOf(deferred)).toEqual([]);
    expect(basesOf(deferred, pay(`${8 * M},0,${50 * M},0`))).toEqual([["2026-03", 5000, 0]]);
    expect(basesOf(deferred, pay(",,,"))).toEqual([["2026-03", 5000, 0]]);
  });

  it("subtracts credit notes and includes months with sales at 0% only", () => {
    const note = sale("2026-01-20", { ...taxed, type: "E", related: "A;", vat: 1.6 * M, vatBase: 10 * M, total: 11.6 * M });
    expect(basesOf(sale("2026-01-10", { ...taxed, uuid: "A" }), note, sale("2026-02-10", { zeroBase: 40 * M, total: 40 * M }))).toEqual([
      ["2026-01", 9000, 0],
      ["2026-02", 0, 4000],
    ]);
  });
});

const issued = (date: string, issuerRegime: string) => makeInvoice({ issuer: "ME", receiver: "CLIENTE", date, issuerRegime });

it("goes by the regime on the last invoice issued", () => {
  const received = makeInvoice({ date: "2026-12-01", issuerRegime: "626" });
  expect(isResico([issued("2026-01-01", "612"), issued("2026-06-01", "626"), received], "ME")).toBe(true);
  expect(isResico([issued("2026-06-01", "626"), issued("2026-07-01", "601"), received], "ME")).toBe(false);
  expect(isResico([received], "ME")).toBe(false);
});
