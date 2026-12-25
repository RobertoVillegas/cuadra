import { inflateSync } from "fflate";
import { SaxesParser } from "saxes";
import { emptyRow, pack, STATUS } from "./row.ts";
import type { Packed, Row } from "./row.ts";
import { LOOSE } from "./stored.ts";
import type { Stored } from "./stored.ts";

// El mismo lector que engine/cuadra.blood, con otra librería de XML. Entra si el WASM falla,
// y en las pruebas sirve para comprobar que los dos dicen lo mismo.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) {
    n = n & 1 ? (n >>> 1) ^ 0xed_b8_83_20 : n >>> 1;
  }
  return n >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xff_ff_ff_ff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

const AMOUNT = /^-?(?:0*(\d{0,11})(?:\.(\d*))?)$/;

/** "1234.5" a 1234500000. `null` si no es un número o pasa de 11 enteros. */
export function micros(text: string): number | null {
  const m = AMOUNT.exec(text);
  if (!m || !/\d/.test(text)) {
    return null;
  }
  const n = Number(m[1] || "0") * 1e6 + Number((m[2] ?? "").slice(0, 6).padEnd(6, "0"));
  return text.startsWith("-") && n ? -n : n;
}

const HEAD: Record<string, "version" | "series" | "folio" | "date" | "type" | "method" | "form" | "currency"> = {
  Version: "version",
  Serie: "series",
  Folio: "folio",
  Fecha: "date",
  TipoDeComprobante: "type",
  MetodoPago: "method",
  FormaPago: "form",
  Moneda: "currency",
};
const HEAD_AMOUNTS: Record<string, "subtotal" | "discount" | "total" | "rate"> = {
  SubTotal: "subtotal",
  Descuento: "discount",
  Total: "total",
  TipoCambio: "rate",
};
/** Turbosina, diésel, combustible marítimo y gasolinas. */
const FUEL = new Set(["15101504", "15101505", "15101509", "15101514", "15101515"]);
const SECTIONS = new Set(["CfdiRelacionados", "Emisor", "Receptor", "Conceptos", "Impuestos", "Complemento"]);

class Stop extends Error {}

const whole = (x: number): number => (Math.abs(x) < 1e18 ? Math.round(x) : 0);

export function readXml(bytes: Uint8Array): Row {
  const row = emptyRow();
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return emptyRow(STATUS.brokenXml);
  }
  let depth = 0;
  let section = "";
  let bad = false;
  let hasTotals = false;
  let payment: { form: string; date: string; amount: number; pesos: number; rate: number } | null = null;
  let settled: { uuid: string; amount: number; equals: number; vat: number; held: number; itemized: boolean } | null = null;
  const amount = (text: string | undefined): number => {
    if (text === undefined) {
      return 0;
    }
    const n = micros(text);
    if (n === null) {
      bad = true;
    }
    return n ?? 0;
  };
  /** `EquivalenciaDR` trae hasta 10 decimales: aquí no alcanzan las millonésimas. */
  const ratio = (text: string): number => {
    if (micros(text) !== null) {
      return Number(text);
    }
    bad = true;
    return 1;
  };
  const local = (name: string) => name.slice(name.indexOf(":") + 1);
  const parser = new SaxesParser();
  parser.on("error", (error) => {
    throw error;
  });
  parser.on("closetag", () => {
    depth--;
    // Una factura liquidada se escribe hasta que cierra: sus impuestos vienen adentro.
    if (depth !== 4 || !settled || !payment) {
      return;
    }
    const { uuid, amount: share, equals, vat, held, itemized } = settled;
    const { rate } = payment;
    const pesos = (n: number) => whole(((n / (equals > 0 ? equals : 1)) * rate) / 1e6);
    const taxes = itemized ? `${pesos(vat)},${pesos(held)}` : ",";
    row.settles += `${uuid},${share},${payment.form},${payment.pesos},${payment.date},${taxes};`;
    settled = null;
  });
  parser.on("opentag", (node) => {
    const tag = local(node.name);
    const at: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(node.attributes)) {
      at[local(name)] = value;
    }
    depth++;
    if (depth === 1) {
      if (tag !== "Comprobante") {
        throw new Stop();
      }
      for (const [name, key] of Object.entries(HEAD)) {
        row[key] = at[name]?.trim() ?? "";
      }
      for (const [name, key] of Object.entries(HEAD_AMOUNTS)) {
        row[key] = amount(at[name]);
      }
      return;
    }
    if (depth <= 4) {
      payment = null;
    }
    if (depth === 2) {
      section = SECTIONS.has(tag) ? tag : "";
    }
    if (depth === 2 && section === "Emisor") {
      row.issuer = at.Rfc?.trim() ?? row.issuer;
      row.issuerName = at.Nombre?.trim() ?? row.issuerName;
    } else if (depth === 2 && section === "Receptor") {
      row.receiver = at.Rfc?.trim() ?? row.receiver;
      row.receiverName = at.Nombre?.trim() ?? row.receiverName;
      row.use = at.UsoCFDI?.trim() ?? row.use;
    } else if (section === "Conceptos" && depth === 3 && tag === "Concepto") {
      row.itemCount++;
      if (FUEL.has(at.ClaveProdServ ?? "")) {
        row.fuelItems++;
      }
      row.items += amount(at.Importe);
      row.itemDiscounts += amount(at.Descuento);
    } else if (section === "Impuestos" && depth === 4) {
      const n = amount(at.Importe);
      if (tag === "Traslado") {
        row[at.Impuesto === "002" ? "vat" : at.Impuesto === "003" ? "ieps" : "otherTaxes"] += n;
      } else if (tag === "Retencion") {
        row[at.Impuesto === "001" ? "heldIsr" : at.Impuesto === "002" ? "heldVat" : "heldIeps"] += n;
      }
    } else if (section === "Complemento" && depth <= 4) {
      if (depth === 4 && tag === "Pago") {
        const paid = amount(at.Monto);
        const rate = amount(at.TipoCambioP) || 1e6;
        payment = {
          form: at.FormaDePagoP?.trim() ?? "",
          date: at.FechaPago?.trim().slice(0, 10) ?? "",
          amount: paid,
          pesos: whole((paid * rate) / 1e6),
          rate,
        };
        if (!hasTotals) {
          row.paid += payment.pesos;
        }
      } else if (tag === "TimbreFiscalDigital") {
        row.uuid = at.UUID?.trim().toUpperCase() ?? row.uuid;
      } else if (tag === "ImpuestosLocales") {
        row.local += amount(at.TotaldeTraslados);
        row.heldLocal += amount(at.TotaldeRetenciones);
      } else if (tag === "Aerolineas") {
        row.charges += amount(at.TUA);
      } else if (tag === "OtrosCargos") {
        row.charges += amount(at.TotalCargos);
      } else if (tag === "Totales") {
        if (at.MontoTotalPagos !== undefined) {
          row.paid = amount(at.MontoTotalPagos);
          hasTotals = true;
        }
        row.paidVat += amount(at.TotalTrasladosImpuestoIVA16) + amount(at.TotalTrasladosImpuestoIVA8);
      }
    }
    if (section === "CfdiRelacionados" && depth === 3 && tag === "CfdiRelacionado" && at.UUID !== undefined) {
      row.related += `${at.UUID.trim().toUpperCase()};`;
    }
    if (payment && depth === 5 && tag === "DoctoRelacionado") {
      settled = {
        uuid: at.IdDocumento?.trim().toUpperCase() ?? "",
        amount: at.ImpPagado === undefined ? payment.amount : amount(at.ImpPagado),
        equals: at.EquivalenciaDR === undefined ? 1 : ratio(at.EquivalenciaDR),
        vat: 0,
        held: 0,
        itemized: at.ObjetoImpDR === "01",
      };
    } else if (settled && depth > 5 && (tag === "TrasladoDR" || tag === "RetencionDR")) {
      const n = amount(at.ImporteDR);
      settled.itemized = true;
      if (at.ImpuestoDR === "002") {
        settled[tag === "TrasladoDR" ? "vat" : "held"] += n;
      }
    }
  });
  try {
    parser.write(source).close();
  } catch (error) {
    return emptyRow(error instanceof Stop ? STATUS.notCfdi : STATUS.brokenXml);
  }
  row.status = row.version !== "4.0" && row.version !== "3.3" ? STATUS.oldVersion : bad ? STATUS.badAmount : STATUS.ok;
  return row;
}

function readStored({ method, crc, size, bytes }: Stored): Row {
  if (method === LOOSE) {
    return readXml(bytes);
  }
  if (method !== 0 && method !== 8) {
    return emptyRow(STATUS.badZip);
  }
  try {
    const plain = method === 0 ? bytes : inflateSync(bytes, { out: new Uint8Array(size) });
    return plain.length === size && crc32(plain) === crc ? readXml(plain) : emptyRow(STATUS.badZip);
  } catch {
    return emptyRow(STATUS.badZip);
  }
}

export function readWithoutEngine(files: Array<Stored>): Packed {
  return pack(files.map(readStored));
}
