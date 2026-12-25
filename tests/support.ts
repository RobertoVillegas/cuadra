import { readFileSync } from "node:fs";
import { toInvoice } from "../src/data/invoice.ts";
import type { Invoice } from "../src/data/invoice.ts";
import { Collector } from "../src/data/library.ts";
import type { Library } from "../src/data/library.ts";
import { collect } from "../src/reader/collect.ts";
import { Engine } from "../src/reader/engine.ts";
import { emptyRow } from "../src/reader/row.ts";
import type { Row } from "../src/reader/row.ts";
import { METHOD } from "../src/reader/stored.ts";
import type { Stored } from "../src/reader/stored.ts";

/** Rows hold amounts in millionths. */
export const M = 1e6;

export const wasm = new WebAssembly.Module(readFileSync(new URL("../engine/cuadra.wasm", import.meta.url)));
export const engine = new Engine(wasm);

/** An XML on its own, outside of any ZIP. */
export function loose(xml: string | Uint8Array): Stored {
  const bytes = typeof xml === "string" ? new TextEncoder().encode(xml) : xml;
  return { method: METHOD.loose, crc: 0, size: bytes.length, bytes };
}

/** The item at `index`, or a failed test. */
export function at<T>(items: ArrayLike<T>, index = 0): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`There are only ${items.length} items, not ${index + 1}`);
  }
  return item;
}

let nextId = 1;
/** An invoice from PROV to ME, paid by transfer, with only the given fields filled in. */
export function makeInvoice(fields: Partial<Row> = {}): Invoice {
  const id = nextId++;
  const row = {
    ...emptyRow(),
    version: "4.0",
    type: "I",
    method: "PUE",
    form: "03",
    currency: "MXN",
    uuid: `U${id}`,
    issuer: "PROV",
    receiver: "ME",
    ...fields,
  };
  return toInvoice(row, id, "a.xml");
}

/** The amounts of an invoice of `total` pesos, 16% VAT included. */
export function amounts(total: number): Pick<Row, "subtotal" | "items" | "vat" | "total"> {
  const base = total / 1.16;
  return { subtotal: base * M, items: base * M, vat: (total - base) * M, total: total * M };
}

export const makeLibrary = (invoices: Array<Invoice>, statuses: Library["statuses"] = new Map()): Library => ({
  invoices,
  duplicates: [],
  unread: [],
  statuses,
});

/** Reads ZIPs the way the page does. */
export async function load(zips: Array<Blob>): Promise<Library> {
  const collector = new Collector();
  await collect(
    zips.map((blob, i) => ({ name: `${i}.zip`, blob })),
    (files) => engine.read(files),
    {
      batch: (batch) => collector.add(batch),
      statuses: (statuses) => collector.mark(statuses),
      skipped: (skipped) => collector.skip(skipped),
      progress: () => undefined,
    },
  );
  return collector.snapshot();
}
