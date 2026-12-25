import { strFromU8, unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { toInvoice } from "../src/data/invoice.ts";
import type { Invoice } from "../src/data/invoice.ts";
import { Collector } from "../src/data/library.ts";
import { sampleZip } from "../src/data/sample.ts";
import { ledger, months, owners, report } from "../src/data/summary.ts";
import type { Filter } from "../src/data/summary.ts";
import { vatByMonth } from "../src/data/vat.ts";
import { workbook } from "../src/data/workbook.ts";
import { serial, xlsx } from "../src/data/xlsx.ts";
import { collect } from "../src/reader/collect.ts";
import { emptyRow, pack } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";
import { engine } from "./engine.ts";

const M = 1e6;
const row = (over: Partial<Row>): Row => ({ ...emptyRow(), version: "4.0", type: "I", method: "PUE", currency: "MXN", uuid: "U", ...over });
const invoice = (over: Partial<Row>): Invoice => toInvoice(row(over), 1, "a.xml");
const kinds = (over: Partial<Row>) => invoice(over).problems.map((p) => p.kind);

describe("si cuadra o no", () => {
  const good = { subtotal: 100 * M, items: 100 * M, vat: 16 * M, total: 116 * M };

  it("una factura normal cuadra", () => expect(kinds(good)).toEqual([]));
  it("un centavo de más en el total se ve", () => {
    const v = invoice({ ...good, total: 116.01 * M });
    expect(v.problems[0]!.kind).toBe("total");
    expect(v.gap).toBe(1);
  });
  it("los decimales de los conceptos no son un descuadre", () => {
    expect(kinds({ ...good, items: 99.996552 * M })).toEqual([]);
    expect(kinds({ ...good, items: 99.99 * M })).toEqual(["subtotal"]);
  });
  it("cuenta descuento, retenciones, IEPS e impuestos locales", () => {
    expect(
      kinds({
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
      }),
    ).toEqual([]);
  });
  it("acepta la TUA fuera o dentro de los conceptos", () => {
    expect(invoice({ ...good, charges: 50 * M, total: 166 * M })).toMatchObject({ problems: [], other: 5000 });
    expect(invoice({ ...good, charges: 50 * M })).toMatchObject({ problems: [], other: 0 });
  });
  it("convierte a pesos, y sin tipo de cambio no suma", () => {
    expect(invoice({ ...good, currency: "USD", rate: 17.1234 * M })).toMatchObject({ total: 198_631, problems: [] });
    const v = invoice({ ...good, currency: "USD" });
    expect(v.total).toBe(0);
    expect(v.problems.map((p) => p.kind)).toEqual(["rate"]);
  });
  it("respeta las monedas sin decimales", () => {
    expect(kinds({ currency: "JPY", rate: 0.12 * M, subtotal: 1000 * M, items: 999.6 * M, vat: 160 * M, total: 1160 * M })).toEqual([]);
  });
});

const load = async (zips: Array<Blob>) => {
  const library = new Collector();
  await collect(
    zips.map((blob, i) => ({ name: `${i}.zip`, blob })),
    (files) => engine.read(files),
    { batch: (b) => library.add(b), statuses: (s) => library.mark(s), skipped: (s) => library.skip(s), progress: () => {} },
  );
  return library.snapshot();
};
const sample = load([sampleZip(1200)]);

describe("las cuentas", () => {
  it("el mismo ZIP dos veces no duplica nada", async () => {
    const once = await sample;
    const twice = await load([sampleZip(1200), sampleZip(1200)]);
    expect(twice.invoices.length).toBe(once.invoices.length);
    expect(twice.duplicates.length).toBe(once.duplicates.length * 2 + once.invoices.length);
  });

  it("un UUID repetido con otros datos se señala distinto", () => {
    const library = new Collector();
    library.add({ names: ["a", "b", "c"], packed: pack([row({}), row({}), row({ total: 5 * M })]) });
    const details = library.snapshot().duplicates.map((d) => d.invoice.problems[0]!.detail);
    expect(details).toEqual(["Es la misma que a. Se cuenta una vez", "Tiene el UUID de a, pero sus datos son distintos"]);
  });

  it("reconoce de quién son las facturas", async () => {
    expect(owners((await sample).invoices)[0]!.rfc).toBe("DEM010101AA1");
    const generic = [invoice({ issuer: "AAA010101AAA", receiver: "XAXX010101000" })];
    expect(owners(generic).map((o) => o.rfc)).toEqual(["AAA010101AAA"]);
  });

  it("los meses, los proveedores y el neto suman lo mismo", async () => {
    const { invoices } = await sample;
    const all: Filter = { me: "DEM010101AA1", direction: "received", month: "" };
    const whole = report(await sample, all, null);
    const byMonth = await Promise.all(
      months(invoices).map(async (month) => report(await sample, { ...all, month }, null).ledger.net.total),
    );
    const total = whole.ledger.net.total;
    expect(total).toBeGreaterThan(0);
    expect(byMonth.reduce((a, b) => a + b, 0)).toBe(total);
    expect(whole.partners.reduce((sum, p) => sum + p.total, 0)).toBe(total);
  });

  it("las notas de crédito restan y los pagos van aparte", () => {
    const l = ledger([
      invoice({ total: 100 * M }),
      invoice({ type: "E", total: 30 * M }),
      invoice({ type: "P", currency: "XXX", paid: 58 * M, paidVat: 8 * M }),
      invoice({ type: "N", total: 9 * M }),
    ]);
    expect(l.net).toMatchObject({ count: 2, total: 7000 });
    expect(l.payments).toEqual({ count: 1, paid: 5800, vat: 800 });
    expect(l.lines.payroll!.total).toBe(900);
  });

  it("encuentra lo repetido y lo dañado del ejemplo", async () => {
    const { review } = report(await sample, { me: "DEM010101AA1", direction: "received", month: "" }, null);
    expect(new Set(review.map((r) => r.problem.kind))).toEqual(new Set(["duplicate", "unreadable"]));
  });
});

describe("el Excel", () => {
  it("guarda fechas como fechas", () => {
    expect(serial("2026-01-01T12:00:00")).toBe(46_023.5);
    expect(serial("ayer")).toBeNull();
  });

  it("trae las seis hojas con los mismos totales", async () => {
    const r = report(await sample, { me: "DEM010101AA1", direction: "received", month: "" }, null);
    const files = unzipSync(
      new Uint8Array(await (await xlsx(workbook(r, new Map(), vatByMonth(await sample, "DEM010101AA1", null)))).arrayBuffer()),
    );
    const parser = new XMLParser({ ignoreAttributes: false, isArray: (n) => n === "row" || n === "c" || n === "sheet" });
    const sheets = parser.parse(strFromU8(files["xl/workbook.xml"]!)).workbook.sheets.sheet.map((s: { "@_name": string }) => s["@_name"]);
    expect(sheets).toEqual(["Riesgos", "IVA por mes", "Resumen", "Proveedores", "Facturas", "Por revisar"]);
    const rows = parser.parse(strFromU8(files["xl/worksheets/sheet5.xml"]!)).worksheet.sheetData.row;
    expect(rows.length).toBe(r.invoices.length + 1);
  });

  it("escapa los nombres raros y no deja fórmulas", async () => {
    const book = await xlsx([{ name: "x", columns: [{ title: "a", width: 9, type: "text" }], rows: [['=1+1 & <b> \u0001"Ñ"\uD800']] }]);
    const xml = strFromU8(unzipSync(new Uint8Array(await book.arrayBuffer()))["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('<t xml:space="preserve">=1+1 &amp; &lt;b&gt; "Ñ"</t>');
    expect(xml).not.toContain("<f>");
  });
});
