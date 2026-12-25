import { describe, expect, it } from "vitest";
import { Collector } from "../src/data/library.ts";
import { sampleZip } from "../src/data/sample.ts";
import { months, owners, report } from "../src/data/summary.ts";
import type { Filter } from "../src/data/summary.ts";
import { emptyRow, pack } from "../src/reader/row.ts";
import { at, load, M, makeInvoice, makeLibrary } from "./support.ts";

const RECEIVED: Filter = { me: "DEM010101AA1", direction: "received", month: "" };
const sample = await load([sampleZip(1200)]);

describe("reading files into a library", () => {
  it("doesn't duplicate anything when the same ZIP comes twice", async () => {
    const twice = await load([sampleZip(1200), sampleZip(1200)]);
    expect(twice.invoices).toHaveLength(sample.invoices.length);
    expect(twice.duplicates).toHaveLength(sample.duplicates.length * 2 + sample.invoices.length);
  });

  it("tells a copy from a different invoice with the same UUID", () => {
    const row = { ...emptyRow(), version: "4.0", type: "I", currency: "MXN", uuid: "U" };
    const collector = new Collector();
    collector.add({ names: ["a", "b", "c"], packed: pack([row, row, { ...row, total: 5 * M }]) });
    const details = collector.snapshot().duplicates.map(({ invoice }) => at(invoice.problems).detail);
    expect(details).toEqual(["Es la misma que a. Se cuenta una vez", "Tiene el UUID de a, pero sus datos son distintos"]);
  });

  it("lets the cancellation win when two metadata files disagree", () => {
    const collector = new Collector();
    collector.mark([{ uuid: "X", cancelled: "2025-03-01" }]);
    collector.mark([{ uuid: "X", cancelled: "" }]);
    expect(collector.snapshot().statuses.get("X")).toBe("2025-03-01");
  });
});

describe("the figures", () => {
  it("recognizes who the invoices belong to", () => {
    expect(at(owners(sample.invoices)).rfc).toBe("DEM010101AA1");
    const toThePublic = [makeInvoice({ issuer: "AAA010101AAA", receiver: "XAXX010101000" })];
    expect(owners(toThePublic).map(({ rfc }) => rfc)).toEqual(["AAA010101AAA"]);
  });

  it("adds up to the same by month, by supplier and overall", () => {
    const { ledger, partners } = report(sample, RECEIVED, null);
    const byMonth = months(sample.invoices).map((month) => report(sample, { ...RECEIVED, month }, null).ledger.net.total);
    expect(ledger.net.total).toBeGreaterThan(0);
    expect(byMonth.reduce((a, b) => a + b, 0)).toBe(ledger.net.total);
    expect(partners.reduce((sum, { total }) => sum + total, 0)).toBe(ledger.net.total);
  });

  it("subtracts credit notes and keeps payments and payroll apart", () => {
    const library = makeLibrary([
      makeInvoice({ total: 100 * M }),
      makeInvoice({ type: "E", total: 30 * M }),
      makeInvoice({ type: "P", currency: "XXX", paid: 58 * M, paidVat: 8 * M }),
      makeInvoice({ type: "N", total: 9 * M }),
    ]);
    const { ledger } = report(library, { ...RECEIVED, me: "ME" }, null);
    expect(ledger.net).toMatchObject({ count: 2, total: 7000 });
    expect(ledger.payments).toEqual({ count: 1, paid: 5800, vat: 800 });
    expect(ledger.lines.payroll?.total).toBe(900);
  });

  it("finds what is repeated and what is damaged in the sample", () => {
    const { review } = report(sample, RECEIVED, null);
    expect(new Set(review.map(({ problem }) => problem.kind))).toEqual(new Set(["duplicate", "unreadable"]));
  });
});
