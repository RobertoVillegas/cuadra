import { describe, expect, it } from "vitest";
import type { Blacklist } from "../src/data/blacklist.ts";
import { toInvoice } from "../src/data/invoice.ts";
import type { Invoice } from "../src/data/invoice.ts";
import { vatByMonth, vatDue, vatDueWithoutRisk } from "../src/data/vat.ts";
import type { VatMonth } from "../src/data/vat.ts";
import { emptyRow } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";

const M = 1e6;
let next = 1;
/** Una factura de `total` pesos con 16 % de IVA. `me` la recibe, salvo que diga otra cosa. */
const bill = (date: string, total: number, over: Partial<Row> = {}): Invoice => {
  const base = total / 1.16;
  const row = {
    ...emptyRow(),
    version: "4.0",
    type: "I",
    method: "PUE",
    form: "03",
    currency: "MXN",
    uuid: `U${next}`,
    issuer: "PROV",
    receiver: "YO",
  };
  return toInvoice(
    { ...row, date: `${date}T10:00:00`, subtotal: base * M, items: base * M, vat: (total - base) * M, total: total * M, ...over },
    next++,
    "a.xml",
  );
};
const mine = { issuer: "YO", receiver: "CLIENTE" };
const pay = (date: string, settles: string, over: Partial<Row> = {}) =>
  bill(date, 0, { type: "P", method: "", form: "", currency: "XXX", settles, ...over });
/** "Pagué `total` de la factura `uuid` el día `date`", con el IVA desglosado. */
const part = (uuid: string, total: number, date: string, form = "03", held = 0) =>
  `${uuid},${total * M},${form},${total * M},${date},${(total - total / 1.16) * M},${held * M};`;

const vat = (invoices: Array<Invoice>, statuses: Map<string, string> = new Map(), blacklist: Blacklist | null = null) =>
  vatByMonth({ invoices, duplicates: [], unread: [], statuses }, "YO", blacklist);
const month = (result: ReturnType<typeof vat>, name: string): VatMonth => result.months.find((m) => m.month === name)!;

describe("en qué mes cuenta", () => {
  it("lo cobrado menos lo pagado", () => {
    const m = month(vat([bill("2025-03-05", 11_600, mine), bill("2025-03-09", 1160)]), "2025-03");
    expect(m).toMatchObject({ charged: 160_000, paid: 16_000 });
    expect(vatDue(m)).toBe(144_000);
  });
  it("una PPD no cuenta hasta que se paga, y en el mes del pago, no del complemento", () => {
    const ppd = bill("2025-01-20", 1160, { method: "PPD", form: "99", uuid: "A" });
    expect(vat([ppd]).months).toEqual([]);
    const result = vat([ppd, pay("2025-04-03", part("A", 580, "2025-03-28"))]);
    expect(result.months.map((m) => [m.month, m.paid])).toEqual([["2025-03", 8000]]);
  });
  it("un complemento viejo sin desglose toma el IVA en proporción de su factura", () => {
    const ppd = bill("2025-01-20", 1160, { method: "PPD", form: "99", uuid: "A" });
    const old = pay("2025-02-01", `A,${290 * M},03,${290 * M},2025-02-01,,;`);
    expect(month(vat([ppd, old]), "2025-02").paid).toBe(4000);
    expect(vat([old])).toMatchObject({ months: [], unknownPayments: 1 });
  });
  it("convierte cada pago con su propio tipo de cambio", () => {
    const ppd = bill("2025-01-20", 116, { method: "PPD", form: "99", uuid: "A", currency: "USD", rate: 17 * M });
    const result = vat([ppd, pay("2025-02-01", `A,${116 * M},03,${2204 * M},2025-02-01,${304 * M},0;`)]);
    expect(month(result, "2025-02").paid).toBe(30_400);
  });
});

describe("retenciones", () => {
  it("lo que te retuvieron baja lo que pagas", () => {
    const m = month(vat([bill("2025-03-05", 11_600, { ...mine, heldVat: 1000 * M })]), "2025-03");
    expect(vatDue(m)).toBe(60_000);
  });
  it("lo que retuviste se acredita hasta el mes siguiente, también al cambiar de año", () => {
    const result = vat([bill("2025-12-05", 1160, { heldVat: 100 * M }), bill("2026-01-09", 11_600, mine)]);
    expect(vatDue(month(result, "2025-12"))).toBe(-6000);
    expect(vatDue(month(result, "2026-01"))).toBe(150_000);
  });
  it("no inventa un mes solo por la retención del anterior", () => {
    expect(vat([bill("2025-12-05", 1160, { heldVat: 100 * M })]).months.map((m) => m.month)).toEqual(["2025-12"]);
  });
});

describe("notas de crédito", () => {
  const note = (date: string, total: number, related: string, over: Partial<Row> = {}) =>
    bill(date, total, { type: "E", related, ...over });
  it("de una PUE restan completas", () => {
    expect(month(vat([bill("2025-03-01", 1160, { uuid: "A" }), note("2025-03-20", 116, "A;")]), "2025-03").paid).toBe(14_400);
  });
  it("de una PPD sin pagar no mueven el IVA: solo cancelan lo que debías", () => {
    const ppd = bill("2025-03-01", 1160, { method: "PPD", form: "99", uuid: "A" });
    const result = vat([ppd, note("2025-03-20", 116, "A;"), pay("2025-04-01", part("A", 1044, "2025-04-01"))]);
    expect(month(result, "2025-04").paid).toBe(14_400);
    expect(result.months).toHaveLength(1);
  });
  it("de una PPD ya pagada devuelven IVA, y solo por lo que se pagó de más", () => {
    const ppd = bill("2025-03-01", 1160, { method: "PPD", form: "99", uuid: "A" });
    const whole = vat([ppd, pay("2025-03-05", part("A", 1160, "2025-03-05")), note("2025-04-20", 116, "A;")]);
    expect(month(whole, "2025-04").paid).toBe(-1600);
    const half = vat([ppd, pay("2025-03-05", part("A", 1102, "2025-03-05")), note("2025-04-20", 116, "A;")]);
    expect(month(half, "2025-04").paid).toBe(-800);
  });
  it("sin factura relacionada resta completa y lo dice", () => {
    const result = vat([bill("2025-03-01", 1160), note("2025-03-20", 116, "")]);
    expect(result.looseNotes).toBe(1);
    expect(month(result, "2025-03").paid).toBe(14_400);
  });
});

describe("lo que está en riesgo", () => {
  it("separa el efectivo, y lo acreditable sin riesgo sube lo que pagas", () => {
    const m = month(vat([bill("2025-03-01", 1160), bill("2025-03-02", 11_600, { form: "01" })]), "2025-03");
    expect(m).toMatchObject({ paid: 176_000, atRisk: 160_000, riskCount: 1 });
    expect([vatDue(m), vatDueWithoutRisk(m)]).toEqual([-176_000, -16_000]);
  });
  it("cuenta la lista 69-B aunque no esté la factura que se pagó", () => {
    const list: Blacklist = { cutoff: "2026-11-30", people: new Map([["PROV", { status: "final", date: "", cleared: false }]]) };
    const result = vat([pay("2025-03-05", part("NO-ESTA", 1160, "2025-03-05"))], new Map(), list);
    expect(month(result, "2025-03")).toMatchObject({ paid: 16_000, atRisk: 16_000 });
  });
  it("una venta cancelada no causa IVA; una compra cancelada es riesgo", () => {
    const result = vat(
      [bill("2025-03-01", 1160, { ...mine, uuid: "V" }), bill("2025-03-02", 580, { uuid: "C" })],
      new Map([
        ["V", "2025-05-01"],
        ["C", "2025-05-01"],
      ]),
    );
    expect(month(result, "2025-03")).toMatchObject({ charged: 0, paid: 8000, atRisk: 8000 });
  });
  it("la retención de una compra en riesgo tampoco se acredita después", () => {
    const result = vat([bill("2025-03-01", 11_600, { form: "01", heldVat: 1000 * M }), bill("2025-04-01", 1160, mine)]);
    expect(vatDueWithoutRisk(month(result, "2025-03"))).toBe(0);
    expect(vatDueWithoutRisk(month(result, "2025-04"))).toBe(16_000);
  });
});
