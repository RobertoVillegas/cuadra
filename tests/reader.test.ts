import { deflateSync, strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { sampleFiles } from "../src/data/sample.ts";
import { collect } from "../src/reader/collect.ts";
import type { Batch, Progress, Skipped, Source } from "../src/reader/collect.ts";
import { Engine } from "../src/reader/engine.ts";
import { micros } from "../src/reader/amount.ts";
import { crc32 } from "../src/reader/crc32.ts";
import { readWithoutEngine } from "../src/reader/fallback.ts";
import { readMetadata, UNKNOWN_DATE } from "../src/reader/metadata.ts";
import { STATUS, unpack } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";
import { METHOD } from "../src/reader/stored.ts";
import type { Stored } from "../src/reader/stored.ts";
import { at, engine, loose, wasm } from "./support.ts";

const both = (files: Array<Stored>): [Array<Row>, Array<Row>] => [unpack(engine.read(files)), unpack(readWithoutEngine(files))];
const invoice = (inside: string, attributes = "") => `<c:Comprobante xmlns:c="x" Version="4.0" ${attributes}>${inside}</c:Comprobante>`;

const PAYMENT = invoice(
  `<c:Complemento><p:Pagos xmlns:p="p"><p:Totales MontoTotalPagos="116.00" TotalTrasladosImpuestoIVA16="16" TotalTrasladosImpuestoIVA8="1.5"/><p:Pago Monto="999"/></p:Pagos></c:Complemento>`,
);
const ODD_NAMES = invoice(`<c:Emisor Rfc="&#xD1;A&amp;010101AAA" Nombre='"Ñ" &lt;b&gt; &#233; 😀'/>`);

/** What confuses CFDI readers in practice. */
const CASES = {
  "an addenda with another invoice inside": invoice(
    `<c:Emisor Rfc="AAA010101AAA"/><c:Addenda><Comprobante Total="9"/><Emisor Rfc="MALO"/><x><Pago Monto="4"/></x></c:Addenda>`,
    `Total="10.00"`,
  ),
  "payroll's own issuer and receiver": invoice(
    `<c:Emisor Rfc="AAA010101AAA"/><c:Receptor Rfc="BBB010101BBB"/><c:Complemento><n:Nomina xmlns:n="n"><n:Emisor Rfc="X" RfcPatronOrigen="Y"/><n:Receptor Curp="Z"/></n:Nomina></c:Complemento>`,
  ),
  "fuel taxes inside a complement": invoice(
    `<c:Complemento><e:EstadoDeCuentaCombustible xmlns:e="e" Total="5"><e:Conceptos><e:Traslados><e:Traslado Impuesto="IVA" Importe="3"/></e:Traslados></e:Conceptos></e:EstadoDeCuentaCombustible></c:Complemento>`,
  ),
  "payments 1.0 in dollars": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="10.50" TipoCambioP="17.123456"/><p:Pago Monto="5"/></p:Pagos></c:Complemento>`,
  ),
  "payments 2.0": PAYMENT,
  "a payment split among invoices": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="100" FormaDePagoP=" 01 "><p:DoctoRelacionado IdDocumento=" ab-1 " ImpPagado="60"/><p:DoctoRelacionado IdDocumento="ab-2"><p:ImpuestosDR><p:DoctoRelacionado IdDocumento="no"/></p:ImpuestosDR></p:DoctoRelacionado></p:Pago><p:Pago Monto="3.5" TipoCambioP="17.1234"><p:DoctoRelacionado/></p:Pago><p:Otro><p:DoctoRelacionado IdDocumento="no"/></p:Otro></p:Pagos></c:Complemento>`,
  ),
  "a payment's VAT, with a 10-decimal equivalence": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago FechaPago="2025-03-01T12:00:00" Monto="2000.55" TipoCambioP="1.0" FormaDePagoP="03"><p:DoctoRelacionado IdDocumento="u-1" ImpPagado="116.03" EquivalenciaDR="0.0583871123" ObjetoImpDR="02"><p:ImpuestosDR><p:RetencionesDR><p:RetencionDR ImpuestoDR="002" ImporteDR="5.333333"/><p:RetencionDR ImpuestoDR="001" ImporteDR="9"/></p:RetencionesDR><p:TrasladosDR><p:TrasladoDR ImpuestoDR="002" ImporteDR="11.604"/><p:TrasladoDR ImpuestoDR="002" TipoFactorDR="Exento"/></p:TrasladosDR></p:ImpuestosDR></p:DoctoRelacionado><p:DoctoRelacionado IdDocumento="u-2" ObjetoImpDR="01"/><p:DoctoRelacionado IdDocumento="u-3" ObjetoImpDR="02" EquivalenciaDR="1."/></p:Pago><p:Pago/></p:Pagos><x:TrasladoDR ImpuestoDR="002" ImporteDR="1"/></c:Complemento>`,
  ),
  "an invalid equivalence": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="1"><p:DoctoRelacionado IdDocumento="a" EquivalenciaDR="1e3"/></p:Pago></p:Pagos></c:Complemento>`,
  ),
  "related CFDI": invoice(
    `<c:CfdiRelacionados TipoRelacion="01"><c:CfdiRelacionado UUID=" aa-1 "/><c:CfdiRelacionado UUID="aa-2"/></c:CfdiRelacionados><c:CfdiRelacionados><c:CfdiRelacionado UUID="aa-3"/></c:CfdiRelacionados><c:Addenda><c:CfdiRelacionado UUID="no"/></c:Addenda>`,
  ),
  "an invalid payment amount": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="1"><p:DoctoRelacionado IdDocumento="a" ImpPagado="uno"/></p:Pago></p:Pagos></c:Complemento>`,
  ),
  "fuel among other line items": invoice(
    `<c:Conceptos><c:Concepto ClaveProdServ="15101514" Importe="1"/><c:Concepto ClaveProdServ="15101505"/><c:Concepto ClaveProdServ="15101500"/></c:Conceptos>`,
  ),
  "two complements": invoice(
    `<c:Complemento><i:ImpuestosLocales xmlns:i="i" TotaldeTraslados="3.10" TotaldeRetenciones="1"/></c:Complemento><c:Complemento><t:TimbreFiscalDigital xmlns:t="t" UUID="abc-def"/></c:Complemento>`,
  ),
  "withholdings of all three kinds": invoice(
    `<c:Impuestos><c:Retenciones><c:Retencion Impuesto="001" Importe="1"/><c:Retencion Impuesto="002" Importe="2"/><c:Retencion Impuesto="003" Importe="3"/></c:Retenciones><c:Traslados><c:Traslado Impuesto="002" TipoFactor="Exento"/><c:Traslado Impuesto="001" Importe="4"/></c:Traslados></c:Impuestos>`,
  ),
  "names with entities and quotes": ODD_NAMES,
  "sales with VAT, at 0%, exempt and with a malformed base": invoice(
    `<c:Emisor Rfc="A" RegimenFiscal=" 626 "/><c:Impuestos><c:Traslados><c:Traslado Base="100.50" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16.08"/><c:Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.000000" Importe="0" Base="30"/><c:Traslado Base="7" Impuesto="002" TipoFactor="Exento" TasaOCuota="0"/><c:Traslado Base="mil" Impuesto="002" TasaOCuota="0.16" Importe="1"/><c:Traslado Base="5" Impuesto="002" TasaOCuota="x"/><c:Traslado Base="9" Impuesto="003" TasaOCuota="0.08" Importe="1"/></c:Traslados><c:Retenciones><c:Retencion Base="3" Impuesto="002" TasaOCuota="0.1" Importe="1"/></c:Retenciones></c:Impuestos><c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="10" TipoCambioP="17.1234"><p:DoctoRelacionado IdDocumento="u-1" ImpPagado="10" EquivalenciaDR="0.3333333333"><p:ImpuestosDR><p:RetencionesDR><p:RetencionDR BaseDR="8" ImpuestoDR="002" TasaOCuotaDR="0.1" ImporteDR="1"/></p:RetencionesDR><p:TrasladosDR><p:TrasladoDR BaseDR="5.01" ImpuestoDR="002" TasaOCuotaDR="0.160000" ImporteDR="0.80"/><p:TrasladoDR BaseDR="4.2" ImpuestoDR="002" TasaOCuotaDR="0.000000" ImporteDR="0"/></p:TrasladosDR></p:ImpuestosDR></p:DoctoRelacionado></p:Pago></p:Pagos></c:Complemento>`,
  ),
  "comments, CDATA and instructions": invoice(
    `<!-- <c:Emisor Rfc="NO"/> --><?algo x?><c:Emisor Rfc="SI"/><c:Addenda><![CDATA[<a>]]></c:Addenda>`,
  ),
  "another kind of document": `<retenciones:Retenciones xmlns:retenciones="r" Version="2.0"/>`,
  "version 3.2": `<Comprobante version="3.2" total="1"/>`,
  "an amount with commas": invoice("", `Total="1,000.00"`),
  "an absurd amount": invoice("", `Total="999999999999999999999"`),
  "an unclosed tag": `<Comprobante Version="4.0"><Emisor/>`,
  "a mismatched closing tag": `<Comprobante Version="4.0"><a></b></Comprobante>`,
  "two roots": `<Comprobante Version="4.0"/><Comprobante/>`,
  "an empty file": "",
};

describe("the engine and its fallback agree", () => {
  it.each(Object.entries(CASES))("on %s", (_, xml) => {
    const [fast, slow] = both([loose(xml)]);
    expect(fast).toEqual(slow);
  });

  it("on 1,500 sample invoices", () => {
    const [fast, slow] = both(sampleFiles(1500).map(({ xml }) => loose(xml)));
    expect(fast).toEqual(slow);
    expect(fast.every(({ status }) => status === STATUS.ok)).toBe(true);
  });

  it("on randomly damaged XML, whenever the stricter one accepts it", () => {
    const base = strToU8(at(sampleFiles(40), 3).xml);
    let state = 99;
    const random = (limit: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return (state >>> 8) % limit;
    };
    const files = Array.from({ length: 3000 }, () => {
      const bytes = base.slice();
      for (let left = random(3) + 1; left > 0; left--) {
        bytes[random(bytes.length)] = 32 + random(95);
      }
      return loose(bytes);
    });
    const [fast, slow] = both(files);
    const accepted = slow.flatMap((row, i) => (row.status === STATUS.brokenXml ? [] : [i]));
    expect(accepted.length).toBeGreaterThan(100);
    expect(accepted.map((i) => fast[i])).toEqual(accepted.map((i) => slow[i]));
  });
});

describe("the engine", () => {
  it("imports nothing, so it can't reach the disk or the network", () => {
    expect(WebAssembly.Module.imports(wasm)).toEqual([]);
  });

  it("reads the batch again when its texts didn't fit", () => {
    const files = [loose(ODD_NAMES)];
    expect(unpack(engine.read(files, 3))).toEqual(unpack(readWithoutEngine(files)));
  });

  it("doesn't pile up memory between batches", () => {
    const own = new Engine(wasm);
    const files = sampleFiles(300).map(({ xml }) => loose(xml));
    const readTimes = (times: number) => {
      for (let i = 0; i < times; i++) {
        own.read(files);
      }
      return own.memorySize;
    };
    expect(readTimes(40)).toBe(readTimes(3));
  });

  it("inflates files and checks their CRC and size", () => {
    const plain = strToU8(PAYMENT);
    const file = { method: METHOD.deflate, crc: crc32(plain), size: plain.length, bytes: deflateSync(plain) };
    const [fast, slow] = both([file, { ...file, crc: 1 }, { ...file, size: 5 }, { ...file, method: 12 }]);
    expect(fast).toEqual(slow);
    expect(fast.map(({ status }) => status)).toEqual([STATUS.ok, STATUS.badZip, STATUS.badZip, STATUS.badZip]);
  });
});

it("converts amounts without losing cents", () => {
  expect(micros("0.1")).toBe(100_000);
  expect(micros("99999999.99")).toBe(99_999_999_990_000);
  expect(micros("-3")).toBe(-3_000_000);
  for (const bad of ["", ".", "-", "1e3", "1,000", " 1", "123456789012"]) {
    expect(micros(bad)).toBeNull();
  }
});

/** Reads the sources and gathers everything reported along the way. */
async function run(sources: Array<Source>) {
  const batches: Array<Batch> = [];
  const skipped: Array<Skipped> = [];
  const progress: Array<Progress> = [];
  await collect(sources, (files) => engine.read(files), {
    batch: (batch) => batches.push(batch),
    statuses: () => undefined,
    skipped: (file) => skipped.push(file),
    progress: (step) => progress.push(step),
  });
  return {
    names: batches.flatMap(({ names }) => names),
    rows: batches.flatMap(({ packed }) => unpack(packed)),
    skipped,
    last: progress.at(-1),
  };
}

const source = (name: string, bytes: Uint8Array): Source => ({ name, blob: new Blob([Uint8Array.from(bytes)]) });

describe("ZIP files", () => {
  const xml = strToU8(PAYMENT);
  it("goes into ZIPs inside a ZIP and skips what isn't an invoice", async () => {
    const inner = zipSync({ "b/two.XML": xml, "__MACOSX/b/._two.xml": xml });
    const outer = zipSync({
      "one.xml": [xml, { level: 0 }],
      "more.zip": inner,
      "readme.txt": strToU8("hola"),
      "folder/": new Uint8Array(),
    });
    const { names, rows, skipped, last } = await run([
      source("sat.zip", outer),
      source("loose.xml", xml),
      source("photo.png", strToU8("no")),
    ]);
    expect(names).toEqual(["one.xml", "b/two.XML", "loose.xml"]);
    expect(rows.every(({ paid }) => paid === 116e6)).toBe(true);
    expect(skipped).toEqual([{ name: "photo.png", reason: "No es XML, ZIP ni metadatos del SAT" }]);
    expect(last?.done).toBe(last?.total);
  });

  it("tells which ZIP is cut short, empty or locked", async () => {
    const good = zipSync({ "one.xml": xml });
    const locked = good.slice();
    const central = locked.findLastIndex((_, i) => locked[i] === 0x50 && locked[i + 1] === 0x4b && locked[i + 2] === 1);
    locked[central + 8] = at(locked, central + 8) | 1;
    const { names, skipped, last } = await run([
      source("cut.zip", good.slice(0, -30)),
      source("empty.zip", zipSync({ "a.txt": xml })),
      source("locked.zip", locked),
    ]);
    expect(names).toEqual([]);
    expect(skipped.map(({ reason }) => reason)).toEqual([
      "El ZIP está incompleto",
      "El ZIP no trae facturas ni metadatos",
      "Tiene contraseña",
    ]);
    expect(last).toEqual({ done: 3, total: 3 });
  });

  it("splits a large ZIP into batches without losing any file", async () => {
    const files = Object.fromEntries(Array.from({ length: 2345 }, (_, i) => [`${i}.xml`, xml]));
    const { names, last } = await run([source("large.zip", zipSync(files, { level: 1 }))]);
    expect(new Set(names).size).toBe(2345);
    expect(last).toEqual({ done: 2345, total: 2345 });
  });
});

const HEAD =
  "Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion";
const line = (uuid: string, name: string, end: string) =>
  `${uuid}~AAA~${name}~BBB~DOS~PAC~2025-01-01 10:00:00~2025-01-01 10:00:01~1.00~I~${end}`;

describe("SAT metadata", () => {
  it("tells what is valid from what was cancelled", () => {
    const lines = [HEAD, line("ab-1", "UNO", "1~"), line("AB-2", "UNO", "0~2025-03-01 09:00:00"), line("AB-3", "UNO", "0~"), ""];
    expect(readMetadata(lines.join("\r\n"))).toEqual([
      { uuid: "AB-1", cancelled: "" },
      { uuid: "AB-2", cancelled: "2025-03-01" },
      { uuid: "AB-3", cancelled: UNKNOWN_DATE },
    ]);
  });

  it.each([
    ["line breaks inside a name", [HEAD, line("A", "UNO\nSA", "0~2025-03-01")].join("\r\n")],
    ["the separator inside a name", [HEAD, line("A", "UNO~SA", "0~2025-03-01")].join("\n")],
    ["new columns at the end", [`${HEAD}~RfcACuentaTerceros`, line("A", "UNO", "0~2025-03-01~X")].join("\n")],
  ])("copes with %s", (_, text) => {
    expect(readMetadata(text)).toEqual([{ uuid: "A", cancelled: "2025-03-01" }]);
  });

  it("doesn't guess when the file is cut short", () => {
    expect(() => readMetadata([HEAD, line("A", "UNO", "1~"), "B~AAA~UN"].join("\n"))).toThrow("incompletos");
    expect(() => readMetadata("Uuid~RfcEmisor~Otra\n")).toThrow("estatus");
  });
});
