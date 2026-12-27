import { strToU8, zipSync } from "fflate";
import type { Standing } from "./blacklist.ts";
import type { Party } from "./summary.ts";

// Made-up invoices to try Cuadra without anyone's data. The RFCs, names and stamps are fake.

type SupplierKind = "goods" | "fuel" | "fees" | "hotel" | "usd";
type Supplier = Party & { kind: SupplierKind };

const ME: Party = { rfc: "DEM010101AA1", name: "EMPRESA DE EJEMPLO" };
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

/** How long ago the DOF published the sample's blacklisted supplier: recent enough for its term to be open. */
const SAMPLE_PUBLISHED_DAYS_AGO = 21;

/** In the sample, two of these made-up suppliers show up in the 69-B list. */
export function sampleBlacklist(today: string): Array<[rfc: string, standing: Standing]> {
  const published = new Date(Date.parse(today) - SAMPLE_PUBLISHED_DAYS_AGO * 86_400_000).toISOString().slice(0, 10);
  return [
    ["LIX010101AA7", { status: "final", date: published, isInDof: true, cleared: false }],
    ["TRX010101AA8", { status: "alleged", date: "2025-11-07", isInDof: true, cleared: false }],
  ];
}

const YEAR = 2025;
const SEED = 7;
const DIGITS = "0123456789";
const HEX = "0123456789ABCDEF";
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const pad = (value: number) => String(value).padStart(2, "0");

/** Always yields the same values, so the sample and the tests never change. */
class Random {
  #state = SEED;

  fraction(): number {
    this.#state = (Math.imul(this.#state, 1_103_515_245) + 12_345) >>> 0;
    return (this.#state >>> 8) / 2 ** 24;
  }

  integer(min: number, max: number): number {
    return min + Math.floor(this.fraction() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.fraction() < probability;
  }

  pick<T>(options: ReadonlyArray<T>): T {
    const option = options[this.integer(0, options.length - 1)];
    if (option === undefined) {
      throw new RangeError("There's nothing to pick from");
    }
    return option;
  }

  text(alphabet: string, length: number): string {
    return Array.from({ length }, () => alphabet[this.integer(0, alphabet.length - 1)]).join("");
  }

  uuid(): string {
    return [8, 4, 4, 4, 12].map((length) => this.text(HEX, length)).join("-");
  }

  date(month: number): string {
    const day = this.integer(1, 28);
    const time = [this.integer(8, 20), this.integer(0, 59), this.integer(0, 59)].map(pad).join(":");
    return `${YEAR}-${pad(month)}-${pad(day)}T${time}`;
  }
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const fixed = (cents: number) => (cents / 100).toFixed(2);

export type SampleFile = { name: string; xml: string };

/** A PPD invoice waiting for its payment complement. */
type Unpaid = {
  uuid: string;
  from: Party;
  to: Party;
  total: number;
  base: number;
  vat: number;
  held: number;
  month: number;
  currency: string;
  rate: string;
};

type Header = { series: string; folio: number; date: string; seal: string; certificate: string; random: Random };

const openCfdi = ({ series, folio, date, seal, certificate, random }: Header) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="${series}" Folio="${folio}" Fecha="${date}" Sello="${seal}" NoCertificado="${random.text(DIGITS, 20)}" Certificado="${certificate}" Exportacion="01" LugarExpedicion="86000"`;

const stampOf = (uuid: string, date: string, seal: string, random: Random) =>
  `<tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${uuid}" FechaTimbrado="${date}" RfcProvCertif="AAA010101AAA" SelloCFD="${seal}" NoCertificadoSAT="${random.text(DIGITS, 20)}" SelloSAT="${random.text(BASE64, 344)}"/>`;

/** The company in the sample is in RESICO, so there's something to compare. */
const regimeOf = ({ rfc }: Party) => (rfc === ME.rfc ? "626" : "601");

const partiesOf = (from: Party, to: Party, use: string) =>
  `<cfdi:Emisor Rfc="${from.rfc}" Nombre="${escape(from.name)}" RegimenFiscal="${regimeOf(from)}"/><cfdi:Receptor Rfc="${to.rfc}" Nombre="${escape(to.name)}" DomicilioFiscalReceptor="86000" RegimenFiscalReceptor="${regimeOf(to)}" UsoCFDI="${use}"/>`;

function paymentBody(unpaid: Unpaid, date: string, random: Random): string {
  const { uuid, total, base, vat, held, currency, rate } = unpaid;
  const share = random.chance(0.12) ? 0.5 : 1;
  const paid = Math.round(total * share);
  const form = random.chance(0.05) ? "01" : "03";
  const toPesos = (cents: number) => fixed(Math.round(cents * Number(rate)));
  const heldTaxes = held
    ? `<pago20:RetencionesDR><pago20:RetencionDR ImpuestoDR="002" ImporteDR="${fixed(Math.round(held * share))}"/></pago20:RetencionesDR>`
    : "";
  const taxes = `<pago20:ImpuestosDR>${heldTaxes}<pago20:TrasladosDR><pago20:TrasladoDR BaseDR="${fixed(Math.round(base * share))}" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="${fixed(Math.round(vat * share))}"/></pago20:TrasladosDR></pago20:ImpuestosDR>`;
  return `<pago20:Pagos xmlns:pago20="http://www.sat.gob.mx/Pagos20" Version="2.0"><pago20:Totales TotalTrasladosImpuestoIVA16="${toPesos(vat * share)}" MontoTotalPagos="${toPesos(paid)}"/><pago20:Pago FechaPago="${date}" FormaDePagoP="${form}" MonedaP="${currency}" TipoCambioP="${rate}" Monto="${fixed(paid)}"><pago20:DoctoRelacionado IdDocumento="${uuid.toLowerCase()}" MonedaDR="${currency}" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="${fixed(total)}" ImpPagado="${fixed(paid)}" ImpSaldoInsoluto="${fixed(total - paid)}" ObjetoImpDR="02">${taxes}</pago20:DoctoRelacionado></pago20:Pago></pago20:Pagos>`;
}

const PAYMENT_ITEM = `<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>`;
const VAT_RATE = 0.16;
const FUEL_KEY = "15101514";

type Items = { xml: string; subtotal: number; discount: number };

function randomItems(kind: SupplierKind, isCredit: boolean, scale: number, random: Random): Items {
  const items: Items = { xml: "", subtotal: 0, discount: 0 };
  for (let left = isCredit ? 1 : random.integer(1, 5); left > 0; left--) {
    const amount = Math.round(random.integer(5000, isCredit ? 60_000 : 900_000) * scale);
    const discount = random.chance(0.1) ? Math.round(amount * 0.1) : 0;
    const key = kind === "fuel" ? FUEL_KEY : random.integer(20_101_501, 95_141_904);
    items.subtotal += amount;
    items.discount += discount;
    items.xml += `<cfdi:Concepto ClaveProdServ="${key}" Cantidad="1" ClaveUnidad="E48" Descripcion="${escape('Artículo de ejemplo 3/4" & más')}" ValorUnitario="${fixed(amount)}" Importe="${fixed(amount)}"${discount ? ` Descuento="${fixed(discount)}"` : ""} ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${fixed(amount - discount)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${fixed(Math.round((amount - discount) * VAT_RATE))}"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>`;
  }
  return items;
}

type Taxes = { vat: number; ieps: number; lodging: number; heldIsr: number; heldVat: number };

const taxesFor = (kind: SupplierKind, base: number): Taxes => ({
  vat: Math.round(base * VAT_RATE),
  ieps: kind === "fuel" ? Math.round(base * 0.02) : 0,
  lodging: kind === "hotel" ? Math.round(base * 0.03) : 0,
  heldIsr: kind === "fees" ? Math.round(base * 0.1) : 0,
  heldVat: kind === "fees" ? Math.round(base * 0.106667) : 0,
});

function taxesXml(base: number, { vat, ieps, heldIsr, heldVat }: Taxes): string {
  const held = heldIsr
    ? `<cfdi:Retenciones><cfdi:Retencion Impuesto="001" Importe="${fixed(heldIsr)}"/><cfdi:Retencion Impuesto="002" Importe="${fixed(heldVat)}"/></cfdi:Retenciones>`
    : "";
  const heldTotal = heldIsr ? ` TotalImpuestosRetenidos="${fixed(heldIsr + heldVat)}"` : "";
  const iepsLine = ieps
    ? `<cfdi:Traslado Base="${fixed(base)}" Impuesto="003" TipoFactor="Cuota" TasaOCuota="0.020000" Importe="${fixed(ieps)}"/>`
    : "";
  return `<cfdi:Impuestos TotalImpuestosTrasladados="${fixed(vat + ieps)}"${heldTotal}>${held}<cfdi:Traslados><cfdi:Traslado Base="${fixed(base)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${fixed(vat)}"/>${iepsLine}</cfdi:Traslados></cfdi:Impuestos>`;
}

const lodgingXml = (lodging: number) =>
  lodging
    ? `<implocal:ImpuestosLocales xmlns:implocal="http://www.sat.gob.mx/implocal" version="1.0" TotaldeRetenciones="0.00" TotaldeTraslados="${fixed(lodging)}"><implocal:TrasladosLocales ImpLocTrasladado="ISH" TasadeTraslado="3.00" Importe="${fixed(lodging)}"/></implocal:ImpuestosLocales>`
    : "";

/** `count` invoices from one year. It includes repeated ones, cash payments and unpaid PPDs on purpose. */
export function sampleFiles(count: number): Array<SampleFile> {
  const random = new Random();
  const certificate = random.text(BASE64, 2000);
  const files: Array<SampleFile> = [];
  const unpaid: Array<Unpaid> = [];
  /** The last invoice between each pair of parties: the one a credit note refers to. */
  const latest = new Map<string, string>();

  for (let i = 0; i < count; i++) {
    if (i % 150 === 149) {
      const { name, xml } = random.pick(files);
      files.push({ name: `copia-${i}-${name}`, xml });
      continue;
    }
    const due = random.chance(0.2) && unpaid.length > 3 ? unpaid.splice(random.integer(0, unpaid.length - 1), 1)[0] : undefined;
    const isSale = due ? due.from === ME : random.chance(0.3);
    const supplier = random.pick(SUPPLIERS);
    const [from, to] = due ? [due.from, due.to] : isSale ? [ME, supplier] : [supplier, ME];
    const uuid = random.uuid();
    const month = due ? Math.min(12, due.month + 1) : random.integer(1, 12);
    const date = random.date(month);
    const isCredit = !due && random.chance(0.07);
    const seal = random.text(BASE64, 344);
    const stamp = stampOf(uuid, date, seal, random);
    const header = openCfdi({ series: isSale ? "V" : "A", folio: 1000 + i, date, seal, certificate, random });
    const add = (rest: string) => files.push({ name: `${uuid}.xml`, xml: `${header} ${rest}</cfdi:Comprobante>` });

    if (due) {
      const payment = paymentBody(due, date, random);
      add(
        `SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P">${partiesOf(from, to, "CP01")}${PAYMENT_ITEM}<cfdi:Complemento>${payment}${stamp}</cfdi:Complemento>`,
      );
      continue;
    }

    const kind = isSale ? "goods" : supplier.kind;
    // It sells more than it buys, and spends little in dollars.
    const scale = kind === "usd" ? 1 / 15 : isSale ? 3.5 : 1;
    const { xml: items, subtotal, discount } = randomItems(kind, isCredit, scale, random);
    const base = subtotal - discount;
    const taxes = taxesFor(kind, base);
    const total = base + taxes.vat + taxes.ieps + taxes.lodging - taxes.heldIsr - taxes.heldVat;

    const isForeign = kind === "usd";
    const rate = isForeign ? (17 + random.fraction() * 2).toFixed(4) : "1";
    const currency = isForeign ? "USD" : "MXN";
    const isDeferred = !isCredit && kind !== "fuel" && random.chance(0.27);
    const isCash = random.chance(kind === "fuel" ? 0.2 : 0.03);
    if (isDeferred) {
      unpaid.push({ uuid, from, to, total, base, vat: taxes.vat, held: taxes.heldVat, month, currency, rate });
    }

    const pair = `${from.rfc} ${to.rfc}`;
    const original = latest.get(pair);
    const relation =
      isCredit && original
        ? `<cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="${original}"/></cfdi:CfdiRelacionados>`
        : "";
    if (!isCredit) {
      latest.set(pair, uuid);
    }

    const amounts = `SubTotal="${fixed(subtotal)}"${discount ? ` Descuento="${fixed(discount)}"` : ""} Moneda="${currency}"${isForeign ? ` TipoCambio="${rate}"` : ""} Total="${fixed(total)}"`;
    const payment = `MetodoPago="${isDeferred ? "PPD" : "PUE"}" FormaPago="${isDeferred ? "99" : isCash ? "01" : "03"}"`;
    add(
      `${amounts} TipoDeComprobante="${isCredit ? "E" : "I"}" ${payment}>${relation}${partiesOf(from, to, "G03")}<cfdi:Conceptos>${items}</cfdi:Conceptos>${taxesXml(base, taxes)}<cfdi:Complemento>${lodgingXml(taxes.lodging)}${stamp}</cfdi:Complemento>`,
    );
  }
  return files;
}

const METADATA_HEADER =
  "Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion";

/** The metadata of those invoices, with a few cancelled. */
export function sampleMetadata(files: Array<SampleFile>): string {
  const lines = files.map(({ xml }, i) => {
    const find = (pattern: RegExp) => pattern.exec(xml)?.[1] ?? "";
    const isCancelled = i % 83 === 20;
    return [
      find(/TimbreFiscalDigital [^>]*UUID="([^"]+)"/).toLowerCase(),
      find(/Emisor Rfc="([^"]+)"/),
      find(/Emisor Rfc="[^"]+" Nombre="([^"]+)"/),
      find(/Receptor Rfc="([^"]+)"/),
      find(/Receptor Rfc="[^"]+" Nombre="([^"]+)"/),
      "AAA010101AAA",
      find(/ Fecha="([^"]+)"/).replace("T", " "),
      find(/ FechaTimbrado="([^"]+)"/).replace("T", " "),
      find(/ Total="([^"]+)"/),
      find(/TipoDeComprobante="([^"]+)"/),
      isCancelled ? "0" : "1",
      isCancelled ? "2025-12-19 10:15:00" : "",
    ].join("~");
  });
  return [METADATA_HEADER, ...lines, ""].join("\r\n");
}

/** Everything the sample needs: the invoices, one cut short, and their metadata. */
export function sampleZip(count: number): Blob {
  const files = sampleFiles(count);
  const cut = files[0]?.xml.slice(0, 3000) ?? "";
  const entries = Object.fromEntries(files.map(({ name, xml }) => [name, strToU8(xml)]));
  entries["cortado-por-la-descarga.xml"] = strToU8(cut);
  entries["metadatos.txt"] = strToU8(sampleMetadata(files));
  return new Blob([zipSync(entries, { level: 1 })], { type: "application/zip" });
}
