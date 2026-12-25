import { deflateSync, strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { sampleFiles } from "../src/data/sample.ts";
import { collect } from "../src/reader/collect.ts";
import type { Batch, Skipped, Source } from "../src/reader/collect.ts";
import { Engine } from "../src/reader/engine.ts";
import { crc32, micros, readWithoutEngine } from "../src/reader/fallback.ts";
import { readMetadata } from "../src/reader/metadata.ts";
import type { SatStatus } from "../src/reader/metadata.ts";
import { STATUS, unpack } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";
import type { Stored } from "../src/reader/stored.ts";
import { engine, loose, wasm } from "./engine.ts";

const both = (files: Array<Stored>): [Array<Row>, Array<Row>] => [unpack(engine.read(files)), unpack(readWithoutEngine(files))];
const invoice = (inside: string, attributes = "") => `<c:Comprobante xmlns:c="x" Version="4.0" ${attributes}>${inside}</c:Comprobante>`;

/** Facturas de casos que en la práctica confunden a los lectores de CFDI. */
const CASES: Record<string, string> = {
  "addenda con otra factura adentro": invoice(
    `<c:Emisor Rfc="AAA010101AAA"/><c:Addenda><Comprobante Total="9"/><Emisor Rfc="MALO"/><x><Pago Monto="4"/></x></c:Addenda>`,
    `Total="10.00"`,
  ),
  "emisor y receptor de nómina": invoice(
    `<c:Emisor Rfc="AAA010101AAA"/><c:Receptor Rfc="BBB010101BBB"/><c:Complemento><n:Nomina xmlns:n="n"><n:Emisor Rfc="X" RfcPatronOrigen="Y"/><n:Receptor Curp="Z"/></n:Nomina></c:Complemento>`,
  ),
  "traslados de gasolina en el complemento": invoice(
    `<c:Complemento><e:EstadoDeCuentaCombustible xmlns:e="e" Total="5"><e:Conceptos><e:Traslados><e:Traslado Impuesto="IVA" Importe="3"/></e:Traslados></e:Conceptos></e:EstadoDeCuentaCombustible></c:Complemento>`,
  ),
  "pagos 1.0 en dólares": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="10.50" TipoCambioP="17.123456"/><p:Pago Monto="5"/></p:Pagos></c:Complemento>`,
  ),
  "pagos 2.0": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Totales MontoTotalPagos="116.00" TotalTrasladosImpuestoIVA16="16" TotalTrasladosImpuestoIVA8="1.5"/><p:Pago Monto="999"/></p:Pagos></c:Complemento>`,
  ),
  "pago repartido entre facturas": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="100" FormaDePagoP=" 01 "><p:DoctoRelacionado IdDocumento=" ab-1 " ImpPagado="60"/><p:DoctoRelacionado IdDocumento="ab-2"><p:ImpuestosDR><p:DoctoRelacionado IdDocumento="no"/></p:ImpuestosDR></p:DoctoRelacionado></p:Pago><p:Pago Monto="3.5" TipoCambioP="17.1234"><p:DoctoRelacionado/></p:Pago><p:Otro><p:DoctoRelacionado IdDocumento="no"/></p:Otro></p:Pagos></c:Complemento>`,
  ),
  "IVA de un pago, con equivalencia de 10 decimales": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago FechaPago="2025-03-01T12:00:00" Monto="2000.55" TipoCambioP="1.0" FormaDePagoP="03"><p:DoctoRelacionado IdDocumento="u-1" ImpPagado="116.03" EquivalenciaDR="0.0583871123" ObjetoImpDR="02"><p:ImpuestosDR><p:RetencionesDR><p:RetencionDR ImpuestoDR="002" ImporteDR="5.333333"/><p:RetencionDR ImpuestoDR="001" ImporteDR="9"/></p:RetencionesDR><p:TrasladosDR><p:TrasladoDR ImpuestoDR="002" ImporteDR="11.604"/><p:TrasladoDR ImpuestoDR="002" TipoFactorDR="Exento"/></p:TrasladosDR></p:ImpuestosDR></p:DoctoRelacionado><p:DoctoRelacionado IdDocumento="u-2" ObjetoImpDR="01"/><p:DoctoRelacionado IdDocumento="u-3" ObjetoImpDR="02" EquivalenciaDR="1."/></p:Pago><p:Pago/></p:Pagos><x:TrasladoDR ImpuestoDR="002" ImporteDR="1"/></c:Complemento>`,
  ),
  "equivalencia inválida": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="1"><p:DoctoRelacionado IdDocumento="a" EquivalenciaDR="1e3"/></p:Pago></p:Pagos></c:Complemento>`,
  ),
  "CFDI relacionados": invoice(
    `<c:CfdiRelacionados TipoRelacion="01"><c:CfdiRelacionado UUID=" aa-1 "/><c:CfdiRelacionado UUID="aa-2"/></c:CfdiRelacionados><c:CfdiRelacionados><c:CfdiRelacionado UUID="aa-3"/></c:CfdiRelacionados><c:Addenda><c:CfdiRelacionado UUID="no"/></c:Addenda>`,
  ),
  "importe de pago inválido": invoice(
    `<c:Complemento><p:Pagos xmlns:p="p"><p:Pago Monto="1"><p:DoctoRelacionado IdDocumento="a" ImpPagado="uno"/></p:Pago></p:Pagos></c:Complemento>`,
  ),
  "gasolina y otros conceptos": invoice(
    `<c:Conceptos><c:Concepto ClaveProdServ="15101514" Importe="1"/><c:Concepto ClaveProdServ="15101505"/><c:Concepto ClaveProdServ="15101500"/></c:Conceptos>`,
  ),
  "dos complementos": invoice(
    `<c:Complemento><i:ImpuestosLocales xmlns:i="i" TotaldeTraslados="3.10" TotaldeRetenciones="1"/></c:Complemento><c:Complemento><t:TimbreFiscalDigital xmlns:t="t" UUID="abc-def"/></c:Complemento>`,
  ),
  "retenciones de los tres tipos": invoice(
    `<c:Impuestos><c:Retenciones><c:Retencion Impuesto="001" Importe="1"/><c:Retencion Impuesto="002" Importe="2"/><c:Retencion Impuesto="003" Importe="3"/></c:Retenciones><c:Traslados><c:Traslado Impuesto="002" TipoFactor="Exento"/><c:Traslado Impuesto="001" Importe="4"/></c:Traslados></c:Impuestos>`,
  ),
  "nombres con entidades y comillas": invoice(`<c:Emisor Rfc="&#xD1;A&amp;010101AAA" Nombre='"Ñ" &lt;b&gt; &#233; 😀'/>`),
  "comentarios, CDATA e instrucciones": invoice(
    `<!-- <c:Emisor Rfc="NO"/> --><?algo x?><c:Emisor Rfc="SI"/><c:Addenda><![CDATA[<a>]]></c:Addenda>`,
  ),
  "otro tipo de documento": `<retenciones:Retenciones xmlns:retenciones="r" Version="2.0"/>`,
  "versión 3.2": `<Comprobante version="3.2" total="1"/>`,
  "importe con comas": invoice("", `Total="1,000.00"`),
  "importe absurdo": invoice("", `Total="999999999999999999999"`),
  "sin cerrar": `<Comprobante Version="4.0"><Emisor/>`,
  "cierra otra etiqueta": `<Comprobante Version="4.0"><a></b></Comprobante>`,
  "dos raíces": `<Comprobante Version="4.0"/><Comprobante/>`,
  vacío: "",
};

describe("el motor y el respaldo dicen lo mismo", () => {
  for (const [name, xml] of Object.entries(CASES)) {
    it(name, () => {
      const [fast, slow] = both([loose(xml)]);
      expect(fast).toEqual(slow);
    });
  }

  it("en 1,500 facturas de ejemplo", () => {
    const [fast, slow] = both(sampleFiles(1500).map((f) => loose(f.xml)));
    expect(fast).toEqual(slow);
    expect(fast.every((row) => row.status === STATUS.ok)).toBe(true);
  });

  it("en XML dañado al azar: si el estricto lo acepta, el motor lee lo mismo", () => {
    const base = strToU8(sampleFiles(40)[3]!.xml);
    let state = 99;
    const int = (n: number) => ((state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0) >>> 8) % n;
    const files = Array.from({ length: 3000 }, () => {
      const bytes = base.slice();
      for (let k = int(3) + 1; k > 0; k--) {
        bytes[int(bytes.length)] = 32 + int(95);
      }
      return loose(bytes);
    });
    const [fast, slow] = both(files);
    let accepted = 0;
    slow.forEach((row, i) => {
      if (row.status === STATUS.brokenXml) {
        return;
      }
      accepted++;
      expect(fast[i]).toEqual(row);
    });
    expect(accepted).toBeGreaterThan(100);
  });
});

describe("el motor", () => {
  it("no importa nada: no puede leer disco ni red", () => {
    expect(WebAssembly.Module.imports(wasm)).toEqual([]);
  });

  it("repite el lote si los textos no cupieron", () => {
    const files = [loose(CASES["nombres con entidades y comillas"]!)];
    expect(unpack(engine.read(files, 3))).toEqual(unpack(readWithoutEngine(files)));
  });

  it("no acumula memoria entre lotes", () => {
    const own = new Engine(wasm);
    const files = sampleFiles(300).map((f) => loose(f.xml));
    for (let i = 0; i < 3; i++) {
      own.read(files);
    }
    const before = own.memory;
    for (let i = 0; i < 40; i++) {
      own.read(files);
    }
    expect(own.memory).toBe(before);
  });

  it("lee deflate y detecta un CRC que no coincide", () => {
    const plain = strToU8(CASES["pagos 2.0"]!);
    const file = { method: 8, crc: crc32(plain), size: plain.length, bytes: deflateSync(plain) };
    const [fast, slow] = both([file, { ...file, crc: 1 }, { ...file, size: 5 }, { ...file, method: 12 }]);
    expect(fast).toEqual(slow);
    expect(fast.map((row) => row.status)).toEqual([STATUS.ok, STATUS.badZip, STATUS.badZip, STATUS.badZip]);
  });
});

it("convierte importes sin perder centavos", () => {
  expect(micros("0.1")).toBe(100_000);
  expect(micros("99999999.99")).toBe(99_999_999_990_000);
  expect(micros("-3")).toBe(-3_000_000);
  for (const bad of ["", ".", "-", "1e3", "1,000", " 1", "123456789012"]) {
    expect(micros(bad)).toBeNull();
  }
});

describe("los ZIP", () => {
  const run = async (sources: Array<Source>) => {
    const batches: Array<Batch> = [];
    const skipped: Array<Skipped> = [];
    const statuses: Array<SatStatus> = [];
    let last = { done: 0, total: 0 };
    await collect(sources, (files) => engine.read(files), {
      batch: (b) => batches.push(b),
      statuses: (s) => statuses.push(...s),
      skipped: (s) => skipped.push(s),
      progress: (p) => (last = p),
    });
    return { names: batches.flatMap((b) => b.names), rows: batches.flatMap((b) => unpack(b.packed)), statuses, skipped, last };
  };
  const blob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]);
  const xml = strToU8(CASES["pagos 2.0"]!);

  it("entra a los ZIP que vienen dentro de otro y se salta lo que no es factura", async () => {
    const inner = zipSync({ "b/dos.XML": xml, "__MACOSX/b/._dos.xml": xml });
    const outer = zipSync({ "uno.xml": [xml, { level: 0 }], "mas.zip": inner, "leeme.txt": strToU8("hola"), "carpeta/": new Uint8Array() });
    const { names, rows, skipped, last } = await run([
      { name: "sat.zip", blob: blob(outer) },
      { name: "suelta.xml", blob: blob(xml) },
      { name: "foto.png", blob: blob(strToU8("no")) },
    ]);
    expect(names).toEqual(["uno.xml", "b/dos.XML", "suelta.xml"]);
    expect(rows.every((row) => row.paid === 116e6)).toBe(true);
    expect(skipped).toEqual([{ name: "foto.png", reason: "No es XML, ZIP ni metadatos del SAT" }]);
    expect(last.done).toBe(last.total);
  });

  it("dice qué ZIP está cortado, vacío o con contraseña", async () => {
    const good = zipSync({ "uno.xml": xml });
    const locked = good.slice();
    const central = locked.findLastIndex((_, i) => locked[i] === 0x50 && locked[i + 1] === 0x4b && locked[i + 2] === 1);
    locked[central + 8]! |= 1;
    const { names, skipped, last } = await run([
      { name: "cortado.zip", blob: blob(good.slice(0, -30)) },
      { name: "vacio.zip", blob: blob(zipSync({ "a.txt": xml })) },
      { name: "candado.zip", blob: blob(locked) },
    ]);
    expect(names).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual(["El ZIP está incompleto", "El ZIP no trae facturas ni metadatos", "Tiene contraseña"]);
    expect(last).toEqual({ done: 3, total: 3 });
  });

  it("parte en lotes un ZIP grande sin perder ninguno", async () => {
    const files = Object.fromEntries(Array.from({ length: 2345 }, (_, i) => [`${i}.xml`, xml]));
    const { names, last } = await run([{ name: "grande.zip", blob: blob(zipSync(files, { level: 1 })) }]);
    expect(new Set(names).size).toBe(2345);
    expect(last).toEqual({ done: 2345, total: 2345 });
  });
});

describe("los metadatos del SAT", () => {
  const HEAD =
    "Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion";
  const line = (uuid: string, name: string, end: string) =>
    `${uuid}~AAA~${name}~BBB~DOS~PAC~2025-01-01 10:00:00~2025-01-01 10:00:01~1.00~I~${end}`;

  it("dice qué está vigente y qué se canceló", () => {
    const text = [HEAD, line("ab-1", "UNO", "1~"), line("AB-2", "UNO", "0~2025-03-01 09:00:00"), line("AB-3", "UNO", "0~"), ""].join(
      "\r\n",
    );
    expect(readMetadata(text)).toEqual([
      { uuid: "AB-1", cancelled: "" },
      { uuid: "AB-2", cancelled: "2025-03-01" },
      { uuid: "AB-3", cancelled: "?" },
    ]);
  });
  it("aguanta nombres con saltos de línea o con el separador, y columnas nuevas al final", () => {
    expect(readMetadata([HEAD, line("A", "UNO\nSA", "0~2025-03-01")].join("\r\n"))).toEqual([{ uuid: "A", cancelled: "2025-03-01" }]);
    expect(readMetadata([HEAD, line("A", "UNO~SA", "0~2025-03-01")].join("\n"))).toEqual([{ uuid: "A", cancelled: "2025-03-01" }]);
    expect(readMetadata([`${HEAD}~RfcACuentaTerceros`, line("A", "UNO", "0~2025-03-01~X")].join("\n"))).toEqual([
      { uuid: "A", cancelled: "2025-03-01" },
    ]);
  });
  it("si viene cortado no adivina", () => {
    expect(() => readMetadata([HEAD, line("A", "UNO", "1~"), "B~AAA~UN"].join("\n"))).toThrow("incompletos");
    expect(() => readMetadata("Uuid~RfcEmisor~Otra\n")).toThrow("estatus");
  });
});
