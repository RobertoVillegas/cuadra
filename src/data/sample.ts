import { strToU8, zipSync } from "fflate";
import type { Standing } from "./blacklist.ts";

// Facturas inventadas para probar Cuadra sin datos de nadie. Los RFC, nombres y sellos son falsos.

type Supplier = { rfc: string; name: string; kind: "goods" | "fuel" | "fees" | "hotel" | "usd" };

const ME = { rfc: "DEM010101AA1", name: "EMPRESA DE EJEMPLO" };
type Party = { rfc: string; name: string };
const SUPPLIERS: Array<Supplier> = [
  { rfc: "FEX010101AA1", name: "FERRETERÍA EL TORNILLO FELIZ", kind: "goods" },
  { rfc: "PAX010101AA2", name: 'PAPELERÍA "LA GOMA" & HIJOS', kind: "goods" },
  { rfc: "GAX010101AA3", name: "GASOLINERA EL TANQUE LLENO", kind: "fuel" },
  { rfc: "XEXA010101AA4", name: "CONTADORA DE EJEMPLO", kind: "fees" },
  { rfc: "HOX010101AA5", name: "HOTEL LA HAMACA", kind: "hotel" },
  { rfc: "NUX010101AA6", name: "NUBE Y SERVIDORES", kind: "usd" },
  { rfc: "LIX010101AA7", name: "LIMPIEZA RECHINANDO", kind: "goods" },
  { rfc: "TRX010101AA8", name: "TRANSPORTES EL ATAJO", kind: "goods" },
];

/** En el ejemplo, dos de estos proveedores inventados aparecen en la lista 69-B. */
export const SAMPLE_BLACKLIST: Array<[string, Standing]> = [
  ["LIX010101AA7", { status: "final", date: "2025-08-14", cleared: false }],
  ["TRX010101AA8", { status: "alleged", date: "2025-11-07", cleared: false }],
];

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const pad = (n: number) => String(n).padStart(2, "0");
const fixed = (cents: number) => (cents / 100).toFixed(2);

export type SampleFile = { name: string; xml: string };

/** `count` facturas de un año, siempre las mismas para el mismo `seed`. Trae a propósito repetidas, pagos en efectivo y PPD sin complemento. */
export function sampleFiles(count: number, year = 2025, seed = 7): Array<SampleFile> {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) / 0x1_00_00_00;
  };
  const int = (a: number, b: number) => a + Math.floor(random() * (b - a + 1));
  const chars = (set: string, n: number) => Array.from({ length: n }, () => set[int(0, set.length - 1)]).join("");
  const uuid = () => [8, 4, 4, 4, 12].map((n) => chars("0123456789ABCDEF", n)).join("-");
  const base64 = (n: number) => chars("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", n);
  const certificate = base64(2000);

  const files: Array<SampleFile> = [];
  /** Facturas PPD que esperan su complemento. */
  const open: Array<{
    id: string;
    from: Party;
    to: Party;
    total: number;
    vat: number;
    held: number;
    month: number;
    money: string;
    rate: string;
  }> = [];
  const latest = new Map<string, string>();
  const push = (id: string, xml: string) => files.push({ name: `${id}.xml`, xml });

  for (let i = 0; i < count; i++) {
    if (i % 150 === 149) {
      const again = files[int(0, files.length - 1)]!;
      files.push({ name: `copia-${i}-${again.name}`, xml: again.xml });
      continue;
    }
    const due = random() < 0.2 && open.length > 3 ? open.splice(int(0, open.length - 1), 1)[0] : undefined;
    const outgoing = due ? due.from === ME : random() < 0.3;
    const supplier = SUPPLIERS[int(0, SUPPLIERS.length - 1)]!;
    const kind = outgoing ? "goods" : supplier.kind;
    const other: Party = supplier;
    const [from, to] = due ? [due.from, due.to] : outgoing ? [ME, other] : [other, ME];
    const id = uuid();
    const month = due ? Math.min(12, due.month + 1) : int(1, 12);
    const date = `${year}-${pad(month)}-${pad(int(1, 28))}T${pad(int(8, 20))}:${pad(int(0, 59))}:${pad(int(0, 59))}`;
    const type = due ? "P" : random() < 0.07 ? "E" : "I";
    const seal = base64(344);
    const stamp = `<tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${id}" FechaTimbrado="${date}" RfcProvCertif="AAA010101AAA" SelloCFD="${seal}" NoCertificadoSAT="${chars("0123456789", 20)}" SelloSAT="${base64(344)}"/>`;
    const parties = `<cfdi:Emisor Rfc="${from.rfc}" Nombre="${escape(from.name)}" RegimenFiscal="601"/><cfdi:Receptor Rfc="${to.rfc}" Nombre="${escape(to.name)}" DomicilioFiscalReceptor="86000" RegimenFiscalReceptor="601" UsoCFDI="${type === "P" ? "CP01" : "G03"}"/>`;
    const root = `<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="${outgoing ? "V" : "A"}" Folio="${1000 + i}" Fecha="${date}" Sello="${seal}" NoCertificado="${chars("0123456789", 20)}" Certificado="${certificate}" Exportacion="01" LugarExpedicion="86000"`;

    if (due) {
      const share = random() < 0.12 ? 0.5 : 1;
      const paid = Math.round(due.total * share);
      const pesos = (cents: number) => fixed(Math.round(cents * Number(due.rate)));
      push(
        id,
        `${root} SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P">${parties}<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos><cfdi:Complemento><pago20:Pagos xmlns:pago20="http://www.sat.gob.mx/Pagos20" Version="2.0"><pago20:Totales TotalTrasladosImpuestoIVA16="${pesos(due.vat * share)}" MontoTotalPagos="${pesos(paid)}"/><pago20:Pago FechaPago="${date}" FormaDePagoP="${random() < 0.05 ? "01" : "03"}" MonedaP="${due.money}" TipoCambioP="${due.rate}" Monto="${fixed(paid)}"><pago20:DoctoRelacionado IdDocumento="${due.id.toLowerCase()}" MonedaDR="${due.money}" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="${fixed(due.total)}" ImpPagado="${fixed(paid)}" ImpSaldoInsoluto="${fixed(due.total - paid)}" ObjetoImpDR="02"><pago20:ImpuestosDR>${due.held ? `<pago20:RetencionesDR><pago20:RetencionDR ImpuestoDR="002" ImporteDR="${fixed(Math.round(due.held * share))}"/></pago20:RetencionesDR>` : ""}<pago20:TrasladosDR><pago20:TrasladoDR ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="${fixed(Math.round(due.vat * share))}"/></pago20:TrasladosDR></pago20:ImpuestosDR></pago20:DoctoRelacionado></pago20:Pago></pago20:Pagos>${stamp}</cfdi:Complemento></cfdi:Comprobante>`,
      );
      continue;
    }

    // Vende más de lo que compra, y en dólares gasta poco.
    const scale = kind === "usd" ? 1 / 15 : outgoing ? 3.5 : 1;
    let subtotal = 0;
    let discount = 0;
    let items = "";
    for (let k = type === "E" ? 1 : int(1, 5); k > 0; k--) {
      const amount = Math.round((type === "E" ? int(5000, 60_000) : int(5000, 900_000)) * scale);
      const less = random() < 0.1 ? Math.round(amount * 0.1) : 0;
      subtotal += amount;
      discount += less;
      items += `<cfdi:Concepto ClaveProdServ="${kind === "fuel" ? "15101514" : int(20_101_501, 95_141_904)}" Cantidad="1" ClaveUnidad="E48" Descripcion="${escape('Artículo de ejemplo 3/4" & más')}" ValorUnitario="${fixed(amount)}" Importe="${fixed(amount)}"${less ? ` Descuento="${fixed(less)}"` : ""} ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${fixed(amount - less)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${fixed(Math.round((amount - less) * 0.16))}"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>`;
    }
    const base = subtotal - discount;
    const vat = Math.round(base * 0.16);
    const ieps = kind === "fuel" ? Math.round(base * 0.02) : 0;
    const lodging = kind === "hotel" ? Math.round(base * 0.03) : 0;
    const heldIsr = kind === "fees" ? Math.round(base * 0.1) : 0;
    const heldVat = kind === "fees" ? Math.round(base * 0.106667) : 0;
    const total = base + vat + ieps + lodging - heldIsr - heldVat;
    const held = heldIsr
      ? `<cfdi:Retenciones><cfdi:Retencion Impuesto="001" Importe="${fixed(heldIsr)}"/><cfdi:Retencion Impuesto="002" Importe="${fixed(heldVat)}"/></cfdi:Retenciones>`
      : "";
    const taxes = `<cfdi:Impuestos TotalImpuestosTrasladados="${fixed(vat + ieps)}"${heldIsr ? ` TotalImpuestosRetenidos="${fixed(heldIsr + heldVat)}"` : ""}>${held}<cfdi:Traslados><cfdi:Traslado Base="${fixed(base)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${fixed(vat)}"/>${ieps ? `<cfdi:Traslado Base="${fixed(base)}" Impuesto="003" TipoFactor="Cuota" TasaOCuota="0.020000" Importe="${fixed(ieps)}"/>` : ""}</cfdi:Traslados></cfdi:Impuestos>`;
    const local = lodging
      ? `<implocal:ImpuestosLocales xmlns:implocal="http://www.sat.gob.mx/implocal" version="1.0" TotaldeRetenciones="0.00" TotaldeTraslados="${fixed(lodging)}"><implocal:TrasladosLocales ImpLocTrasladado="ISH" TasadeTraslado="3.00" Importe="${fixed(lodging)}"/></implocal:ImpuestosLocales>`
      : "";
    const rate = kind === "usd" ? (17 + random() * 2).toFixed(4) : "1";
    const currency = kind === "usd" ? `Moneda="USD" TipoCambio="${rate}"` : `Moneda="MXN"`;
    const deferred = type === "I" && kind !== "fuel" && random() < 0.27;
    // Cada nota de crédito se refiere a la última factura entre las mismas partes.
    const pair = `${from.rfc} ${to.rfc}`;
    const relation =
      type === "E" && latest.has(pair)
        ? `<cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="${latest.get(pair)}"/></cfdi:CfdiRelacionados>`
        : "";
    if (type === "I") {
      latest.set(pair, id);
    }
    const cash = random() < (kind === "fuel" ? 0.2 : 0.03);
    if (deferred) {
      open.push({ id, from, to, total, vat, held: heldVat, month, money: kind === "usd" ? "USD" : "MXN", rate });
    }
    push(
      id,
      `${root} SubTotal="${fixed(subtotal)}"${discount ? ` Descuento="${fixed(discount)}"` : ""} ${currency} Total="${fixed(total)}" TipoDeComprobante="${type}" MetodoPago="${deferred ? "PPD" : "PUE"}" FormaPago="${deferred ? "99" : cash ? "01" : "03"}">${relation}${parties}<cfdi:Conceptos>${items}</cfdi:Conceptos>${taxes}<cfdi:Complemento>${local}${stamp}</cfdi:Complemento></cfdi:Comprobante>`,
    );
  }
  return files;
}

/** Los metadatos de esas facturas, con algunas canceladas. */
export function sampleMetadata(files: Array<SampleFile>): string {
  const lines = files.map(({ xml }, i) => {
    const get = (pattern: RegExp) => pattern.exec(xml)?.[1] ?? "";
    const cancelled = i % 83 === 20;
    return [
      get(/TimbreFiscalDigital [^>]*UUID="([^"]+)"/).toLowerCase(),
      ...[
        /Emisor Rfc="([^"]+)"/,
        /Emisor Rfc="[^"]+" Nombre="([^"]+)"/,
        /Receptor Rfc="([^"]+)"/,
        /Receptor Rfc="[^"]+" Nombre="([^"]+)"/,
      ].map(get),
      "AAA010101AAA",
      ...[/ Fecha="([^"]+)"/, / FechaTimbrado="([^"]+)"/].map((p) => get(p).replace("T", " ")),
      get(/ Total="([^"]+)"/),
      get(/TipoDeComprobante="([^"]+)"/),
      cancelled ? "0" : "1",
      cancelled ? "2025-12-19 10:15:00" : "",
    ].join("~");
  });
  const head =
    "Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion";
  return `${[head, ...lines].join("\r\n")}\r\n`;
}

export function sampleZip(count: number): Blob {
  const files = sampleFiles(count);
  const metadata = sampleMetadata(files);
  files.push({ name: "cortado-por-la-descarga.xml", xml: files[0]!.xml.slice(0, 3000) });
  const zipped = zipSync(Object.fromEntries([...files, { name: "metadatos.txt", xml: metadata }].map((f) => [f.name, strToU8(f.xml)])), {
    level: 1,
  });
  return new Blob([zipped as Uint8Array<ArrayBuffer>], { type: "application/zip" });
}
