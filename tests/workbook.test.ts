import { XMLValidator } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { sampleZip } from "../src/data/sample.ts";
import { report } from "../src/data/summary.ts";
import { vatByMonth } from "../src/data/vat.ts";
import { workbook } from "../src/data/workbook.ts";
import { serial, xlsx } from "../src/data/xlsx.ts";
import type { Sheet } from "../src/data/xlsx.ts";
import { load } from "./support.ts";

const ME = "DEM010101AA1";

/** Writes the sheets and returns the XML of a file inside the workbook. */
async function writeAndOpen(sheets: Array<Sheet>): Promise<(path: string) => string> {
  const files = unzipSync(new Uint8Array(await (await xlsx(sheets)).arrayBuffer()));
  return (path) => strFromU8(files[path] ?? new Uint8Array());
}

describe("the Excel file", () => {
  it("keeps dates as dates", () => {
    expect(serial("2026-01-01T12:00:00")).toBe(46_023.5);
    expect(serial("ayer")).toBeNull();
  });

  it("has the six sheets, with a row per invoice", async () => {
    const library = await load([sampleZip(1200)]);
    const current = report(library, { me: ME, direction: "received", month: "" }, null);
    const open = await writeAndOpen(workbook(current, new Map(), vatByMonth(library, ME, null).months));

    const names = [...open("xl/workbook.xml").matchAll(/<sheet name="([^"]+)"/g)].map(([, name]) => name);
    expect(names).toEqual(["Riesgos", "IVA por mes", "Resumen", "Proveedores", "Facturas", "Por revisar"]);
    // Excel refuses to open a sheet that isn't well-formed.
    expect(XMLValidator.validate(open("xl/worksheets/sheet5.xml"))).toBe(true);
    expect(open("xl/worksheets/sheet5.xml").match(/<row\b/g)).toHaveLength(current.invoices.length + 1);
  });

  it("escapes odd names and never writes a formula", async () => {
    const open = await writeAndOpen([
      { name: "x", columns: [{ title: "a", width: 9, type: "text" }], rows: [['=1+1 & <b> \u0001"Ñ"\uD800']] },
    ]);
    const xml = open("xl/worksheets/sheet1.xml");
    expect(xml).toContain('<t xml:space="preserve">=1+1 &amp; &lt;b&gt; "Ñ"</t>');
    expect(xml).not.toContain("<f>");
  });
});
