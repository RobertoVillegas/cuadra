import { describe, expect, it } from "vitest";
import type { Row } from "../src/reader/row.ts";
import { at, M, makeInvoice } from "./support.ts";

const kinds = (fields: Partial<Row>) => makeInvoice(fields).problems.map(({ kind }) => kind);

describe("whether an invoice adds up", () => {
  const good = { subtotal: 100 * M, items: 100 * M, vat: 16 * M, total: 116 * M };

  it("finds nothing wrong in a normal invoice", () => {
    expect(kinds(good)).toEqual([]);
  });

  it("notices one extra cent in the total", () => {
    const { problems, gap } = makeInvoice({ ...good, total: 116.01 * M });
    expect(at(problems).kind).toBe("total");
    expect(gap).toBe(1);
  });

  it("forgives the extra decimals of the line items", () => {
    expect(kinds({ ...good, items: 99.996552 * M })).toEqual([]);
    expect(kinds({ ...good, items: 99.99 * M })).toEqual(["subtotal"]);
  });

  it("takes discounts, withholdings, IEPS and local taxes into account", () => {
    const fields = {
      subtotal: 1000 * M,
      items: 1000 * M,
      discount: 100 * M,
      itemDiscounts: 100 * M,
      vat: 144 * M,
      ieps: 20 * M,
      local: 27 * M,
      heldIsr: 90 * M,
      heldVat: 96 * M,
      total: 905 * M,
    };
    expect(kinds(fields)).toEqual([]);
  });

  it("accepts the airport fee inside or outside the line items", () => {
    expect(makeInvoice({ ...good, charges: 50 * M, total: 166 * M })).toMatchObject({ problems: [], other: 5000 });
    expect(makeInvoice({ ...good, charges: 50 * M })).toMatchObject({ problems: [], other: 0 });
  });

  it("converts to pesos, and without an exchange rate adds nothing", () => {
    expect(makeInvoice({ ...good, currency: "USD", rate: 17.1234 * M })).toMatchObject({ total: 198_631, problems: [] });
    expect(makeInvoice({ ...good, currency: "USD" })).toMatchObject({ total: 0, problems: [{ kind: "rate" }] });
  });

  it("respects currencies without decimals", () => {
    const yen = { currency: "JPY", rate: 0.12 * M, subtotal: 1000 * M, items: 999.6 * M, vat: 160 * M, total: 1160 * M };
    expect(kinds(yen)).toEqual([]);
  });
});
