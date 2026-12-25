import { describe, expect, it } from "vitest";
import type { Blacklist } from "../src/data/blacklist.ts";
import type { Invoice } from "../src/data/invoice.ts";
import type { Library } from "../src/data/library.ts";
import { vatByMonth, vatDue, vatDueWithoutRisk } from "../src/data/vat.ts";
import type { Vat, VatMonth } from "../src/data/vat.ts";
import type { Row } from "../src/reader/row.ts";
import { amounts, M, makeInvoice, makeLibrary } from "./support.ts";

/** An invoice of `total` pesos, VAT included. ME receives it unless told otherwise. */
const bill = (date: string, total: number, fields: Partial<Row> = {}) =>
  makeInvoice({ date: `${date}T10:00:00`, ...amounts(total), ...fields });
const deferred = (date: string, total: number, fields: Partial<Row> = {}) =>
  bill(date, total, { method: "PPD", form: "99", uuid: "A", ...fields });
const SALE = { issuer: "ME", receiver: "CLIENTE" };

const complement = (date: string, settles: string) => bill(date, 0, { type: "P", method: "", form: "", currency: "XXX", settles });
/** "`total` pesos of the invoice `uuid` were paid on `date`", with the VAT itemized. */
const paid = (uuid: string, total: number, date: string) => `${uuid},${total * M},03,${total * M},${date},${amounts(total).vat},0;`;

const vatOf = (invoices: Array<Invoice>, statuses?: Library["statuses"], blacklist: Blacklist | null = null) =>
  vatByMonth(makeLibrary(invoices, statuses), "ME", blacklist);

function monthOf({ months }: Vat, name: string): VatMonth {
  const found = months.find(({ month }) => month === name);
  if (!found) {
    throw new RangeError(`${name} isn't among the months`);
  }
  return found;
}

describe("the month it counts in", () => {
  it("is what you charged minus what you paid", () => {
    const march = monthOf(vatOf([bill("2025-03-05", 11_600, SALE), bill("2025-03-09", 1160)]), "2025-03");
    expect(march).toMatchObject({ charged: 160_000, paid: 16_000 });
    expect(vatDue(march)).toBe(144_000);
  });

  it("is the month a PPD was paid, not the one of the invoice or the complement", () => {
    const invoice = deferred("2025-01-20", 1160);
    expect(vatOf([invoice]).months).toEqual([]);
    const { months } = vatOf([invoice, complement("2025-04-03", paid("A", 580, "2025-03-28"))]);
    expect(months.map((month) => [month.month, month.paid])).toEqual([["2025-03", 8000]]);
  });

  it("prorates the invoice's VAT when an old complement doesn't itemize it", () => {
    const old = complement("2025-02-01", `A,${290 * M},03,${290 * M},2025-02-01,,;`);
    expect(monthOf(vatOf([deferred("2025-01-20", 1160), old]), "2025-02").paid).toBe(4000);
    expect(vatOf([old])).toMatchObject({ months: [], unknownPayments: 1 });
  });

  it("converts each payment with its own exchange rate", () => {
    const invoice = deferred("2025-01-20", 116, { currency: "USD", rate: 17 * M });
    const payment = complement("2025-02-01", `A,${116 * M},03,${2204 * M},2025-02-01,${304 * M},0;`);
    expect(monthOf(vatOf([invoice, payment]), "2025-02").paid).toBe(30_400);
  });
});

describe("withholdings", () => {
  it("lower what you owe when a customer withheld from you", () => {
    const result = vatOf([bill("2025-03-05", 11_600, { ...SALE, heldVat: 1000 * M })]);
    expect(vatDue(monthOf(result, "2025-03"))).toBe(60_000);
  });

  it("are credited the month after you withheld them, even across years", () => {
    const result = vatOf([bill("2025-12-05", 1160, { heldVat: 100 * M }), bill("2026-01-09", 11_600, SALE)]);
    expect(vatDue(monthOf(result, "2025-12"))).toBe(-6000);
    expect(vatDue(monthOf(result, "2026-01"))).toBe(150_000);
  });

  it("don't make up a month on their own", () => {
    const { months } = vatOf([bill("2025-12-05", 1160, { heldVat: 100 * M })]);
    expect(months.map(({ month }) => month)).toEqual(["2025-12"]);
  });
});

const note = (date: string, total: number, related: string) => bill(date, total, { type: "E", related });

/** The VAT paid in April, when a note for $116 arrives after `amount` of a $1,160 invoice was paid. */
const paidAfterNote = (amount: number) =>
  monthOf(
    vatOf([deferred("2025-03-01", 1160), complement("2025-03-05", paid("A", amount, "2025-03-05")), note("2025-04-20", 116, "A;")]),
    "2025-04",
  ).paid;

describe("credit notes", () => {
  it("subtract in full from a PUE", () => {
    const result = vatOf([bill("2025-03-01", 1160, { uuid: "A" }), note("2025-03-20", 116, "A;")]);
    expect(monthOf(result, "2025-03").paid).toBe(14_400);
  });

  it("don't change the VAT of an unpaid PPD: they only cancel what you owed", () => {
    const payment = complement("2025-04-01", paid("A", 1044, "2025-04-01"));
    const result = vatOf([deferred("2025-03-01", 1160), note("2025-03-20", 116, "A;"), payment]);
    expect(result.months).toHaveLength(1);
    expect(monthOf(result, "2025-04").paid).toBe(14_400);
  });

  it("give back VAT from a paid PPD, but only for what was overpaid", () => {
    expect(paidAfterNote(1160)).toBe(-1600);
    expect(paidAfterNote(1102)).toBe(-800);
  });

  it("subtract in full without a related invoice, and are reported", () => {
    const result = vatOf([bill("2025-03-01", 1160), note("2025-03-20", 116, "")]);
    expect(result.looseNotes).toBe(1);
    expect(monthOf(result, "2025-03").paid).toBe(14_400);
  });
});

describe("what is at risk", () => {
  it("raises what you owe once it's left out", () => {
    const march = monthOf(vatOf([bill("2025-03-01", 1160), bill("2025-03-02", 11_600, { form: "01" })]), "2025-03");
    expect(march).toMatchObject({ paid: 176_000, atRisk: 160_000, riskCount: 1 });
    expect([vatDue(march), vatDueWithoutRisk(march)]).toEqual([-176_000, -16_000]);
  });

  it("includes a blacklisted supplier even when the paid invoice is missing", () => {
    const blacklist: Blacklist = {
      cutoff: "2026-11-30",
      people: new Map([["PROV", { status: "final", date: "", isInDof: true, cleared: false }]]),
    };
    const result = vatOf([complement("2025-03-05", paid("MISSING", 1160, "2025-03-05"))], new Map(), blacklist);
    expect(monthOf(result, "2025-03")).toMatchObject({ paid: 16_000, atRisk: 16_000 });
  });

  it("includes a cancelled purchase, while a cancelled sale simply disappears", () => {
    const statuses = new Map([
      ["SOLD", "2025-05-01"],
      ["BOUGHT", "2025-05-01"],
    ]);
    const result = vatOf([bill("2025-03-01", 1160, { ...SALE, uuid: "SOLD" }), bill("2025-03-02", 580, { uuid: "BOUGHT" })], statuses);
    expect(monthOf(result, "2025-03")).toMatchObject({ charged: 0, paid: 8000, atRisk: 8000 });
  });

  it("also drops the later credit for what you withheld", () => {
    const result = vatOf([bill("2025-03-01", 11_600, { form: "01", heldVat: 1000 * M }), bill("2025-04-01", 1160, SALE)]);
    expect(vatDueWithoutRisk(monthOf(result, "2025-03"))).toBe(0);
    expect(vatDueWithoutRisk(monthOf(result, "2025-04"))).toBe(16_000);
  });
});
