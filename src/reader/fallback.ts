import { inflateSync } from "fflate";
import { SaxesParser } from "saxes";
import { micros } from "./amount.ts";
import { crc32 } from "./crc32.ts";
import { emptyRow, pack, STATUS } from "./row.ts";
import type { Packed, Row } from "./row.ts";
import { METHOD } from "./stored.ts";
import type { Stored } from "./stored.ts";

// The same reader as engine/cuadra.blood, on top of another XML library. It steps in when the WASM
// fails, and the tests use it to check that both give the same answer. Change one, change the other.

type Attributes = Record<string, string | undefined>;

const SECTIONS = new Set(["CfdiRelacionados", "Emisor", "Receptor", "Conceptos", "Impuestos", "Complemento"]);
const SUPPORTED_VERSIONS = new Set(["3.3", "4.0"]);
/** SAT product keys for jet fuel, diesel, marine fuel and gasoline. */
const FUEL_KEYS = new Set(["15101504", "15101505", "15101509", "15101514", "15101515"]);
const TAX = { isr: "001", vat: "002", ieps: "003" };
const NOT_TAXED = "01";
const EXEMPT = "Exento";

const localName = (name: string): string => name.slice(name.indexOf(":") + 1);
const uppercase = (text: string | undefined): string => text?.trim().toUpperCase() ?? "";
const toInteger = (value: number): number => (Math.abs(value) < 1e18 ? Math.round(value) : 0);

/** The base of a transferred VAT: what is taxed above 0%, and what is taxed at 0%. Exempt sales have no rate. */
type Bases = { vatBase: number; zeroBase: number };
function basesOf(base: string | undefined, rate: string | undefined, factor: string | undefined): Bases {
  const taxRate = factor === EXEMPT ? null : micros(rate ?? "");
  // A malformed base is ignored: it isn't worth losing the invoice.
  const amount = micros(base ?? "") ?? 0;
  return { vatBase: taxRate !== null && taxRate > 0 ? amount : 0, zeroBase: taxRate !== null && taxRate <= 0 ? amount : 0 };
}

type Payment = { form: string; date: string; amount: number; pesos: number; rate: number };
/** An invoice settled by the current payment. `equivalence`: units of its currency per unit of the payment's. */
type Settling = { uuid: string; amount: number; equivalence: number; vat: number; held: number; itemized: boolean } & Bases;

class CfdiReader {
  readonly #row = emptyRow();
  #failure: number = STATUS.brokenXml;
  #depth = 0;
  /** The direct child of `Comprobante` being read. The same tags mean something else inside complements. */
  #section = "";
  #hasBadAmount = false;
  #hasTotals = false;
  #payment: Payment | null = null;
  #settling: Settling | null = null;

  read(source: string): Row {
    const parser = new SaxesParser();
    parser.on("error", (error) => {
      throw error;
    });
    parser.on("opentag", ({ name, attributes }) => {
      const local: Attributes = {};
      for (const [key, value] of Object.entries(attributes)) {
        local[localName(key)] = value;
      }
      this.#open(localName(name), local);
    });
    parser.on("closetag", () => this.#close());
    try {
      parser.write(source).close();
    } catch {
      return emptyRow(this.#failure);
    }
    const row = this.#row;
    if (!SUPPORTED_VERSIONS.has(row.version)) {
      row.status = STATUS.oldVersion;
    } else if (this.#hasBadAmount) {
      row.status = STATUS.badAmount;
    }
    return row;
  }

  #amount(text: string | undefined): number {
    if (text === undefined) {
      return 0;
    }
    const value = micros(text);
    this.#hasBadAmount ||= value === null;
    return value ?? 0;
  }

  /** `EquivalenciaDR` has up to 10 decimals: millionths aren't enough. */
  #equivalence(text: string | undefined): number {
    if (text === undefined) {
      return 1;
    }
    const isValid = micros(text) !== null;
    this.#hasBadAmount ||= !isValid;
    return isValid ? Number(text) : 1;
  }

  #open(tag: string, attributes: Attributes): void {
    this.#depth++;
    if (this.#depth === 1) {
      this.#openRoot(tag, attributes);
      return;
    }
    if (this.#depth <= 4) {
      this.#payment = null;
    }
    if (this.#depth === 2) {
      this.#section = SECTIONS.has(tag) ? tag : "";
      this.#openParty(attributes);
    } else if (this.#section === "CfdiRelacionados" && this.#depth === 3 && tag === "CfdiRelacionado") {
      if (attributes.UUID !== undefined) {
        this.#row.related += `${uppercase(attributes.UUID)};`;
      }
    } else if (this.#section === "Conceptos" && this.#depth === 3 && tag === "Concepto") {
      this.#openItem(attributes);
    } else if (this.#section === "Impuestos" && this.#depth === 4) {
      this.#openTax(tag, attributes);
    } else if (this.#section === "Complemento") {
      if (this.#depth <= 4) {
        this.#openComplement(tag, attributes);
      } else {
        this.#openSettled(tag, attributes);
      }
    }
  }

  #openRoot(tag: string, attributes: Attributes): void {
    if (tag !== "Comprobante") {
      this.#failure = STATUS.notCfdi;
      throw new Error("Not a CFDI");
    }
    const row = this.#row;
    row.version = attributes.Version?.trim() ?? "";
    row.series = attributes.Serie?.trim() ?? "";
    row.folio = attributes.Folio?.trim() ?? "";
    row.date = attributes.Fecha?.trim() ?? "";
    row.type = attributes.TipoDeComprobante?.trim() ?? "";
    row.method = attributes.MetodoPago?.trim() ?? "";
    row.form = attributes.FormaPago?.trim() ?? "";
    row.currency = attributes.Moneda?.trim() ?? "";
    row.subtotal = this.#amount(attributes.SubTotal);
    row.discount = this.#amount(attributes.Descuento);
    row.total = this.#amount(attributes.Total);
    row.rate = this.#amount(attributes.TipoCambio);
  }

  #openParty(attributes: Attributes): void {
    const row = this.#row;
    if (this.#section === "Emisor") {
      row.issuer = attributes.Rfc?.trim() ?? row.issuer;
      row.issuerName = attributes.Nombre?.trim() ?? row.issuerName;
      row.issuerRegime = attributes.RegimenFiscal?.trim() ?? row.issuerRegime;
    } else if (this.#section === "Receptor") {
      row.receiver = attributes.Rfc?.trim() ?? row.receiver;
      row.receiverName = attributes.Nombre?.trim() ?? row.receiverName;
      row.use = attributes.UsoCFDI?.trim() ?? row.use;
    }
  }

  #openItem(attributes: Attributes): void {
    const row = this.#row;
    row.itemCount++;
    row.fuelItems += FUEL_KEYS.has(attributes.ClaveProdServ ?? "") ? 1 : 0;
    row.items += this.#amount(attributes.Importe);
    row.itemDiscounts += this.#amount(attributes.Descuento);
  }

  #openTax(tag: string, attributes: Attributes): void {
    const amount = this.#amount(attributes.Importe);
    const { Impuesto: tax } = attributes;
    if (tag === "Traslado") {
      this.#row[tax === TAX.vat ? "vat" : tax === TAX.ieps ? "ieps" : "otherTaxes"] += amount;
      if (tax === TAX.vat) {
        const { vatBase, zeroBase } = basesOf(attributes.Base, attributes.TasaOCuota, attributes.TipoFactor);
        this.#row.vatBase += vatBase;
        this.#row.zeroBase += zeroBase;
      }
    } else if (tag === "Retencion") {
      this.#row[tax === TAX.isr ? "heldIsr" : tax === TAX.vat ? "heldVat" : "heldIeps"] += amount;
    }
  }

  #openComplement(tag: string, attributes: Attributes): void {
    const row = this.#row;
    if (tag === "TimbreFiscalDigital") {
      row.uuid = attributes.UUID === undefined ? row.uuid : uppercase(attributes.UUID);
    } else if (tag === "ImpuestosLocales") {
      row.local += this.#amount(attributes.TotaldeTraslados);
      row.heldLocal += this.#amount(attributes.TotaldeRetenciones);
    } else if (tag === "Aerolineas") {
      row.charges += this.#amount(attributes.TUA);
    } else if (tag === "OtrosCargos") {
      row.charges += this.#amount(attributes.TotalCargos);
    } else if (tag === "Totales") {
      if (attributes.MontoTotalPagos !== undefined) {
        row.paid = this.#amount(attributes.MontoTotalPagos);
        this.#hasTotals = true;
      }
      row.paidVat += this.#amount(attributes.TotalTrasladosImpuestoIVA16) + this.#amount(attributes.TotalTrasladosImpuestoIVA8);
    } else if (tag === "Pago" && this.#depth === 4) {
      this.#openPayment(attributes);
    }
  }

  #openPayment(attributes: Attributes): void {
    const amount = this.#amount(attributes.Monto);
    const rate = this.#amount(attributes.TipoCambioP) || 1e6;
    const pesos = toInteger((amount * rate) / 1e6);
    this.#payment = {
      form: attributes.FormaDePagoP?.trim() ?? "",
      date: attributes.FechaPago?.trim().slice(0, 10) ?? "",
      amount,
      pesos,
      rate,
    };
    // Version 1.0 of the complement has no `Totales`: add up its payments instead.
    if (!this.#hasTotals) {
      this.#row.paid += pesos;
    }
  }

  #openSettled(tag: string, attributes: Attributes): void {
    if (this.#payment && this.#depth === 5 && tag === "DoctoRelacionado") {
      this.#settling = {
        uuid: uppercase(attributes.IdDocumento),
        // Without `ImpPagado`, the whole payment belongs to this invoice.
        amount: attributes.ImpPagado === undefined ? this.#payment.amount : this.#amount(attributes.ImpPagado),
        equivalence: this.#equivalence(attributes.EquivalenciaDR),
        vat: 0,
        held: 0,
        vatBase: 0,
        zeroBase: 0,
        itemized: attributes.ObjetoImpDR === NOT_TAXED,
      };
    } else if (this.#settling && (tag === "TrasladoDR" || tag === "RetencionDR")) {
      const amount = this.#amount(attributes.ImporteDR);
      this.#settling.itemized = true;
      if (attributes.ImpuestoDR === TAX.vat) {
        this.#settling[tag === "TrasladoDR" ? "vat" : "held"] += amount;
        if (tag === "TrasladoDR") {
          const { vatBase, zeroBase } = basesOf(attributes.BaseDR, attributes.TasaOCuotaDR, attributes.TipoFactorDR);
          this.#settling.vatBase += vatBase;
          this.#settling.zeroBase += zeroBase;
        }
      }
    }
  }

  /** A settled invoice is written when it closes, because its taxes come inside. */
  #close(): void {
    this.#depth--;
    if (this.#depth !== 4 || !this.#settling || !this.#payment) {
      return;
    }
    const { uuid, amount, equivalence, vat, held, vatBase, zeroBase, itemized } = this.#settling;
    const { form, pesos, date, rate } = this.#payment;
    const toPesos = (value: number) => toInteger(((value / (equivalence > 0 ? equivalence : 1)) * rate) / 1e6);
    const taxes = itemized ? [vat, held, vatBase, zeroBase].map(toPesos) : ["", "", "", ""];
    this.#row.settles += `${[uuid, amount, form, pesos, date, ...taxes].join(",")};`;
    this.#settling = null;
  }
}

function readXml(bytes: Uint8Array): Row {
  try {
    return new CfdiReader().read(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return emptyRow(STATUS.brokenXml);
  }
}

function readStored({ method, crc, size, bytes }: Stored): Row {
  if (method === METHOD.loose) {
    return readXml(bytes);
  }
  if (method !== METHOD.stored && method !== METHOD.deflate) {
    return emptyRow(STATUS.badZip);
  }
  try {
    const plain = method === METHOD.stored ? bytes : inflateSync(bytes, { out: new Uint8Array(size) });
    return plain.length === size && crc32(plain) === crc ? readXml(plain) : emptyRow(STATUS.badZip);
  } catch {
    return emptyRow(STATUS.badZip);
  }
}

export const readWithoutEngine = (files: Array<Stored>): Packed => pack(files.map(readStored));
