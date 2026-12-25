import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatBlacklist, isStale, parseBlacklist } from "../src/data/blacklist.ts";
import type { Blacklist, Standing } from "../src/data/blacklist.ts";
import { toInvoice } from "../src/data/invoice.ts";
import type { Invoice } from "../src/data/invoice.ts";
import { Collector } from "../src/data/library.ts";
import { findRisks, settlements } from "../src/data/risk.ts";
import { sampleFiles, SAMPLE_BLACKLIST } from "../src/data/sample.ts";
import { report } from "../src/data/summary.ts";
import { emptyRow } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";
import { checkAgainst, csv, isoDate, readSatList } from "../scripts/sat.ts";
import { engine, loose } from "./engine.ts";

const M = 1e6;
let next = 1;
const invoice = (over: Partial<Row>): Invoice =>
  toInvoice(
    {
      ...emptyRow(),
      version: "4.0",
      type: "I",
      method: "PUE",
      form: "03",
      currency: "MXN",
      uuid: `U${next}`,
      issuer: "AAA010101AAA",
      receiver: "YO",
      ...over,
    },
    next++,
    "a.xml",
  );
const sale = (total: number, over: Partial<Row> = {}) =>
  invoice({ subtotal: (total / 1.16) * M, items: (total / 1.16) * M, vat: (total - total / 1.16) * M, total: total * M, ...over });
const payment = (settles: string) => invoice({ type: "P", method: "", currency: "XXX", settles });
const standing = (over: Partial<Standing> = {}): Standing => ({ status: "final", date: "2025-08-14", cleared: false, ...over });
const listed = (s: Standing): Blacklist => ({ cutoff: "2026-11-30", people: new Map([["AAA010101AAA", s]]) });
const risks = (
  invoices: Array<Invoice>,
  list: Blacklist | null = null,
  direction: "received" | "issued" = "received",
  statuses: Map<string, string> = new Map(),
) => findRisks(invoices, direction, settlements(invoices), { blacklist: list, statuses });
const kinds = (...args: Parameters<typeof risks>) => risks(...args).items.map((r) => r.kind);

describe("pagos en efectivo", () => {
  it("el límite es más de $2,000, no $2,000 exactos", () => {
    expect(kinds([sale(2000, { form: "01" })])).toEqual([]);
    expect(kinds([sale(2000.01, { form: "01" })])).toEqual(["cash"]);
    expect(kinds([sale(50_000, { form: "03" })])).toEqual([]);
  });
  it("el combustible en efectivo cuenta desde cualquier monto, y una sola vez", () => {
    expect(kinds([sale(200, { form: "01", fuelItems: 1 })])).toEqual(["fuelCash"]);
    expect(kinds([sale(9000, { form: "01", fuelItems: 1 })])).toEqual(["fuelCash"]);
    expect(kinds([sale(200, { form: "28", fuelItems: 1 })])).toEqual([]);
  });
  it("ve el efectivo de un complemento, pago por pago", () => {
    const v = sale(3000, { method: "PPD", form: "99", uuid: "X" });
    expect(kinds([v, payment(`X,${1500 * M},01,${1500 * M};`), payment(`X,${1500 * M},01,${1500 * M};`)])).toEqual([]);
    expect(kinds([v, payment(`X,${3000 * M},01,${3000 * M};`)])).toEqual(["cash"]);
  });
  it("no aplica a notas de crédito, nómina ni a lo que tú facturas", () => {
    expect(kinds([sale(9000, { form: "01", type: "E" }), sale(9000, { form: "01", type: "N" })])).toEqual([]);
    expect(kinds([sale(9000, { form: "01" })], null, "issued")).toEqual([]);
  });
});

describe("PPD sin complemento", () => {
  const ppd = (over: Partial<Row> = {}) => sale(1160, { method: "PPD", form: "99", uuid: "X", ...over });
  it("solo pone en juego el IVA, y solo la parte sin pagar", () => {
    expect(risks([ppd()]).items[0]).toMatchObject({ kind: "unsettled", deduction: 0, vat: 16_000 });
    const half = risks([ppd(), payment(`X,${580 * M},03,${580 * M};`)]).items[0]!;
    expect(half.vat).toBe(8000);
    expect(half.detail).toContain("50 %");
    expect(kinds([ppd(), payment(`X,${580 * M},03,0;`), payment(`X,${580 * M},03,0;`)])).toEqual([]);
  });
  it("compara en la moneda de la factura y perdona un peso", () => {
    expect(kinds([ppd({ currency: "USD", rate: 17 * M }), payment(`X,${1159.5 * M},03,0;`)])).toEqual([]);
  });
  it("una nota de crédito también cubre lo que debes", () => {
    const note = sale(580, { type: "E", related: "X;" });
    expect(risks([ppd(), note]).items[0]).toMatchObject({ vat: 8000, detail: "Sus notas de crédito cubren 50 % de la factura" });
    expect(kinds([ppd(), note, payment(`X,${580 * M},03,0;`)])).toEqual([]);
  });
  it("busca el complemento en todos los meses, no solo en el filtrado", () => {
    const library = new Collector();
    const files = sampleFiles(900).map((f) => loose(f.xml));
    library.add({ names: files.map((_, i) => `${i}`), packed: engine.read(files) });
    const { invoices, duplicates, unread } = library.snapshot();
    const by = (month: string) =>
      report({ invoices, duplicates, unread, statuses: new Map() }, { me: "DEM010101AA1", direction: "received", month }, null).risks.byKind
        .unsettled.count;
    const months = Array.from({ length: 12 }, (_, i) => by(`2025-${String(i + 1).padStart(2, "0")}`));
    expect(months.reduce((a, b) => a + b, 0)).toBe(by(""));
    expect(by("")).toBeLessThan(invoices.filter((v) => v.group === "ppd" && v.receiver === "DEM010101AA1").length);
  });
  it("también avisa de los que te toca emitir", () => expect(kinds([ppd()], null, "issued")).toEqual(["unsettled"]));
});

describe("canceladas", () => {
  const cancelled = (...uuids: Array<string>) => new Map(uuids.map((uuid) => [uuid, "2025-03-01"]));
  it("se marca una vez y lo demás deja de importar", () => {
    const v = sale(11_600, { form: "01", uuid: "X" });
    const r = risks([v], listed(standing()), "received", cancelled("X"));
    expect(r.items.map((i) => [i.kind, i.detail])).toEqual([["cancelled", "Se canceló el 01/03/2025, según los metadatos del SAT"]]);
    expect(r.lost).toEqual({ count: 1, deduction: 1_000_000, vat: 160_000 });
    expect(risks([v], null, "received", new Map([["X", ""]])).items.map((i) => i.kind)).toEqual(["cash"]);
  });
  it("sale de los totales, y un complemento cancelado no liquida la factura", () => {
    const [a, b] = [sale(1160, { uuid: "A", method: "PPD", form: "99" }), sale(116, { uuid: "B" })];
    const pay = payment(`A,${1160 * M},03,0;`);
    const run = (statuses: Map<string, string>) =>
      report({ invoices: [a, b, pay], duplicates: [], unread: [], statuses }, { me: "YO", direction: "received", month: "" }, null);
    expect(run(new Map()).risks.items).toEqual([]);
    const r = run(cancelled("B", pay.uuid));
    expect(r.ledger.net.total).toBe(116_000);
    expect(r.cancelled).toHaveLength(2);
    expect(r.checkedStatus).toBe(2);
    expect(r.risks.items.map((i) => i.kind)).toEqual(["cancelled", "unsettled"]);
  });
  it("si dos archivos no coinciden, gana la cancelación", () => {
    const library = new Collector();
    library.mark([{ uuid: "X", cancelled: "2025-03-01" }]);
    library.mark([{ uuid: "X", cancelled: "" }]);
    expect(library.snapshot().statuses.get("X")).toBe("2025-03-01");
  });
});

describe("lista negra", () => {
  it("definitivo es riesgo y presunto queda por resolver", () => {
    const lost = risks([sale(1160)], listed(standing()));
    expect(lost.lost).toEqual({ count: 1, deduction: 100_000, vat: 16_000 });
    expect(lost.items[0]!.detail).toBe("Está como definitivo en la lista 69-B desde el 14/08/2025");
    const alleged = risks([sale(1160)], listed(standing({ status: "alleged" })));
    expect(alleged.items[0]!.kind).toBe("alleged");
    expect(alleged.lost.count).toBe(0);
  });
  it("avisa si el RFC también tiene una resolución a su favor", () => {
    expect(risks([sale(1)], listed(standing({ cleared: true }))).items[0]!.detail).toContain("a su favor");
  });
  it("una factura con dos problemas suma una vez", () => {
    const r = risks([sale(11_600, { form: "01" })], listed(standing()));
    expect(r.items.map((i) => i.kind)).toEqual(["blacklisted", "cash"]);
    expect(r.lost).toEqual({ count: 1, deduction: 1_000_000, vat: 160_000 });
    expect(r.lostByIssuer.get("AAA010101AAA")).toBe(1_160_000);
  });
  it("las notas de crédito del proveedor restan, y nunca quedan más en riesgo que su total", () => {
    const r = risks([sale(1160), sale(116, { type: "E" })], listed(standing()));
    expect(r.lost).toEqual({ count: 1, deduction: 90_000, vat: 14_400 });
    expect(r.lostByIssuer.get("AAA010101AAA")).toBe(104_400);
  });
  it("va y vuelve sin perder nada, y rechaza un archivo que no es la lista", () => {
    const list = listed(standing({ cleared: true }));
    expect(parseBlacklist(formatBlacklist(list))).toEqual(list);
    for (const bad of ["", "<!doctype html>", "2026-11-30\nAAA010101AAA,X,,"]) {
      expect(() => parseBlacklist(bad)).toThrow();
    }
  });
  it("avisa cuando ya está vieja", () => {
    expect(isStale(listed(standing()), Date.parse("2027-01-31"))).toBe(false);
    expect(isStale(listed(standing()), Date.parse("2027-03-01"))).toBe(true);
  });
  it("la que se publica es real y no trae a los proveedores del ejemplo", () => {
    const list = parseBlacklist(readFileSync(new URL("../public/listas/69b.txt", import.meta.url), "utf8"));
    expect(list.people.size).toBeGreaterThan(12_000);
    for (const [rfc] of SAMPLE_BLACKLIST) {
      expect(list.people.has(rfc)).toBe(false);
    }
  });
});

describe("el archivo del SAT", () => {
  const HEAD = `No,RFC,Nombre del Contribuyente,Situación del contribuyente,a,Publicación página SAT presuntos,b,Publicación DOF presuntos,c,d,e,f,g,Publicación página SAT definitivos,h,Publicación DOF definitivos,i,j,k,l`;
  const line = (rfc: string, status: string, alleged = "", final = "") =>
    `1,${rfc},"UNO, S.A. ""X""",${status},,${alleged},,${alleged},,,,,,${final},,${final},,,,`;
  const file = (lines: Array<string>, head = HEAD, title = "Información actualizada al 30 de noviembre de 2026; los listados") =>
    Uint8Array.from([`"${title}"`, "Listado,,", head, ...lines].join("\r\n"), (c) => c.charCodeAt(0));

  it("se queda con la situación que manda", () => {
    const { cutoff, people } = readSatList(
      file([
        line("AAA010101AA1", "Definitivo", "01/01/2017", "28/06/2018"),
        line("AAA010101AA1", "Presunto", "01/01/2020"),
        line("AAA010101AA1", "Sentencia Favorable", "01/01/2017", "28/06/2018"),
        line("ÑAA010101AA2", "Presunto", "05/02/2026"),
        line("AAA010101AA3", "Desvirtuado", "05/02/2026"),
        line("XXXXXXXXXXXX", "Definitivo", "01/01/2017", "28/06/2018"),
      ]),
      1,
    );
    expect(cutoff).toBe("2026-11-30");
    expect([...people]).toEqual([
      ["AAA010101AA1", { status: "final", date: "2018-06-28", cleared: true }],
      ["ÑAA010101AA2", { status: "alleged", date: "2026-02-05", cleared: false }],
    ]);
  });
  it("se niega si el formato cambió o viene incompleto", () => {
    const one = [line("AAA010101AA1", "Definitivo")];
    expect(() => readSatList(file(one))).toThrow("Solo trae 1");
    expect(() => readSatList(file(one, HEAD.replace("RFC", "Clave")), 1)).toThrow("columna 1");
    expect(() => readSatList(file(one, HEAD, "Sin fecha"), 1)).toThrow("fecha de corte");
    expect(() => readSatList(file([line("AAA010101AA1", "Otra")]), 1)).toThrow("Situación desconocida");
  });
  it("no acepta una lista más vieja ni una que perdió definitivos", () => {
    const list = (cutoff: string, n: number): Blacklist => ({
      cutoff,
      people: new Map(Array.from({ length: n }, (_, i) => [`${i}`, standing()])),
    });
    expect(() => checkAgainst(list("2026-11-30", 100), list("2026-10-31", 100))).toThrow("retrocedió");
    expect(() => checkAgainst(list("2026-11-30", 100), list("2026-12-31", 90))).toThrow("bajaron");
    expect(() => checkAgainst(list("2026-11-30", 100), list("2026-12-31", 99))).not.toThrow();
  });
  it("entiende comillas, saltos de línea y fechas raras", () => {
    expect(csv('a,"b\n""c""",d\r\ne')).toEqual([["a", 'b\n"c"', "d"], ["e"]]);
    expect(isoDate("28/06/2018 - 01-07-2019")).toBe("2019-07-01");
    expect(isoDate("43210")).toBe("");
    expect(isoDate("31/13/2020")).toBe("");
  });
});
