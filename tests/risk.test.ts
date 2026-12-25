import { describe, expect, it } from "vitest";
import type { Blacklist, Standing } from "../src/data/blacklist.ts";
import type { Invoice } from "../src/data/invoice.ts";
import { Collector } from "../src/data/library.ts";
import { findRisks } from "../src/data/risk.ts";
import type { Risks } from "../src/data/risk.ts";
import { sampleFiles } from "../src/data/sample.ts";
import { settle } from "../src/data/settlement.ts";
import { report } from "../src/data/summary.ts";
import type { Direction } from "../src/data/summary.ts";
import type { Row } from "../src/reader/row.ts";
import { amounts, at, engine, loose, M, makeInvoice, makeLibrary } from "./support.ts";

const purchase = (total: number, fields: Partial<Row> = {}) => makeInvoice({ ...amounts(total), ...fields });
const deferred = (fields: Partial<Row> = {}) => purchase(1160, { method: "PPD", form: "99", uuid: "X", ...fields });
const payment = (settles: string) => makeInvoice({ type: "P", method: "", currency: "XXX", settles });

const standing = (fields: Partial<Standing> = {}): Standing => ({
  status: "final",
  date: "2025-08-14",
  isInDof: true,
  cleared: false,
  ...fields,
});
const listed = (fields: Partial<Standing> = {}): Blacklist => ({
  cutoff: "2026-11-30",
  people: new Map([["PROV", standing(fields)]]),
});

type Context = { blacklist?: Blacklist; direction?: Direction; statuses?: ReadonlyMap<string, string> };
const find = (invoices: Array<Invoice>, { blacklist, direction = "received", statuses = new Map() }: Context = {}): Risks =>
  findRisks(invoices, direction, settle(invoices), { blacklist: blacklist ?? null, statuses });
const kinds = (invoices: Array<Invoice>, context?: Context) => find(invoices, context).items.map(({ kind }) => kind);

describe("cash payments", () => {
  it("allows exactly $2,000 and flags anything above", () => {
    expect(kinds([purchase(2000, { form: "01" })])).toEqual([]);
    expect(kinds([purchase(2000.01, { form: "01" })])).toEqual(["cash"]);
    expect(kinds([purchase(50_000, { form: "03" })])).toEqual([]);
  });

  it("flags fuel paid in cash whatever the amount, and only once", () => {
    expect(kinds([purchase(200, { form: "01", fuelItems: 1 })])).toEqual(["fuelCash"]);
    expect(kinds([purchase(9000, { form: "01", fuelItems: 1 })])).toEqual(["fuelCash"]);
    expect(kinds([purchase(200, { form: "28", fuelItems: 1 })])).toEqual([]);
  });

  it("looks at each payment of a complement on its own", () => {
    const invoice = purchase(3000, { method: "PPD", form: "99", uuid: "X" });
    const half = `X,${1500 * M},01,${1500 * M};`;
    expect(kinds([invoice, payment(half), payment(half)])).toEqual([]);
    expect(kinds([invoice, payment(`X,${3000 * M},01,${3000 * M};`)])).toEqual(["cash"]);
  });

  it("doesn't apply to credit notes, payroll or what you issue", () => {
    expect(kinds([purchase(9000, { form: "01", type: "E" }), purchase(9000, { form: "01", type: "N" })])).toEqual([]);
    expect(kinds([purchase(9000, { form: "01" })], { direction: "issued" })).toEqual([]);
  });
});

describe("a PPD without its payment complement", () => {
  it("puts only the VAT at stake, and only for the unpaid part", () => {
    expect(at(find([deferred()]).items)).toMatchObject({ kind: "unsettled", deduction: 0, vat: 16_000 });
    const { vat, detail } = at(find([deferred(), payment(`X,${580 * M},03,${580 * M};`)]).items);
    expect(vat).toBe(8000);
    expect(detail).toContain("50 %");
    expect(kinds([deferred(), payment(`X,${580 * M},03,0;`), payment(`X,${580 * M},03,0;`)])).toEqual([]);
  });

  it("compares in the invoice's currency and forgives one unit", () => {
    expect(kinds([deferred({ currency: "USD", rate: 17 * M }), payment(`X,${1159.5 * M},03,0;`)])).toEqual([]);
  });

  it("counts credit notes towards what is owed", () => {
    const note = purchase(580, { type: "E", related: "X;" });
    expect(at(find([deferred(), note]).items)).toMatchObject({
      vat: 8000,
      detail: "Sus notas de crédito cubren 50 % de la factura",
    });
    expect(kinds([deferred(), note, payment(`X,${580 * M},03,0;`)])).toEqual([]);
  });

  it("searches for the complement in every month, not only in the selected one", () => {
    const files = sampleFiles(900).map(({ xml }) => loose(xml));
    const collector = new Collector();
    collector.add({ names: files.map((_, i) => `${i}`), packed: engine.read(files) });
    const library = collector.snapshot();
    const me = "DEM010101AA1";
    const countUnsettled = (month: string) => report(library, { me, direction: "received", month }, null).risks.byKind.unsettled.count;

    const byMonth = Array.from({ length: 12 }, (_, i) => countUnsettled(`2025-${String(i + 1).padStart(2, "0")}`));
    expect(byMonth.reduce((a, b) => a + b, 0)).toBe(countUnsettled(""));
    const allDeferred = library.invoices.filter(({ group, receiver }) => group === "ppd" && receiver === me);
    expect(countUnsettled("")).toBeLessThan(allDeferred.length);
  });

  it("also points out the ones you have to issue", () => {
    expect(kinds([deferred()], { direction: "issued" })).toEqual(["unsettled"]);
  });
});

describe("cancelled invoices", () => {
  it("flags them once and ignores their other problems", () => {
    const invoice = purchase(11_600, { form: "01", uuid: "X" });
    const { items, lost } = find([invoice], { blacklist: listed(), statuses: new Map([["X", "2025-03-01"]]) });
    expect(items).toHaveLength(1);
    expect(at(items)).toMatchObject({ kind: "cancelled", detail: "Se canceló el 01/03/2025, según los metadatos del SAT" });
    expect(lost).toEqual({ count: 1, deduction: 1_000_000, vat: 160_000 });
    expect(kinds([invoice], { statuses: new Map([["X", ""]]) })).toEqual(["cash"]);
  });

  it("leaves them out of the totals, and a cancelled complement settles nothing", () => {
    const complement = payment(`A,${1160 * M},03,0;`);
    const invoices = [deferred({ uuid: "A" }), purchase(116, { uuid: "B" }), complement];
    const run = (cancelled: Array<string>) => {
      const statuses = new Map(cancelled.map((uuid) => [uuid, "2025-03-01"]));
      return report(makeLibrary(invoices, statuses), { me: "ME", direction: "received", month: "" }, null);
    };
    expect(run([]).risks.items).toEqual([]);
    const { ledger, cancelled, checkedStatus, risks } = run(["B", complement.uuid]);
    expect(ledger.net.total).toBe(116_000);
    expect(cancelled).toHaveLength(2);
    expect(checkedStatus).toBe(2);
    expect(risks.items.map(({ kind }) => kind)).toEqual(["cancelled", "unsettled"]);
  });
});

describe("blacklisted suppliers", () => {
  it("counts a final entry as lost and an alleged one as pending", () => {
    const { lost, items } = find([purchase(1160)], { blacklist: listed() });
    expect(lost).toEqual({ count: 1, deduction: 100_000, vat: 16_000 });
    expect(at(items).detail).toBe("Está como definitivo en la lista 69-B desde el 14/08/2025");
    const alleged = find([purchase(1160)], { blacklist: listed({ status: "alleged" }) });
    expect(at(alleged.items).kind).toBe("alleged");
    expect(alleged.lost.count).toBe(0);
  });

  it("mentions a ruling in the supplier's favor", () => {
    expect(at(find([purchase(1)], { blacklist: listed({ cleared: true }) }).items).detail).toContain("a su favor");
  });

  it("adds an invoice with two problems only once", () => {
    const { items, lost, lostByIssuer } = find([purchase(11_600, { form: "01" })], { blacklist: listed() });
    expect(items.map(({ kind }) => kind)).toEqual(["blacklisted", "cash"]);
    expect(lost).toEqual({ count: 1, deduction: 1_000_000, vat: 160_000 });
    expect(lostByIssuer.get("PROV")).toBe(1_160_000);
  });

  it("subtracts the supplier's credit notes from what is at stake", () => {
    const { lost, lostByIssuer } = find([purchase(1160), purchase(116, { type: "E" })], { blacklist: listed() });
    expect(lost).toEqual({ count: 1, deduction: 90_000, vat: 14_400 });
    expect(lostByIssuer.get("PROV")).toBe(104_400);
  });
});
