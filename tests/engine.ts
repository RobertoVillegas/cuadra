import { readFileSync } from "node:fs";
import { Engine } from "../src/reader/engine.ts";
import { LOOSE, type Stored } from "../src/reader/stored.ts";

export const wasm = new WebAssembly.Module(readFileSync(new URL("../engine/cuadra.wasm", import.meta.url)));
export const engine = new Engine(wasm);
export const loose = (xml: string | Uint8Array): Stored => {
  const bytes = typeof xml === "string" ? new TextEncoder().encode(xml) : xml;
  return { method: LOOSE, crc: 0, size: bytes.length, bytes };
};
