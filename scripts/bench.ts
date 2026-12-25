// Mide de punta a punta: abrir el ZIP, descomprimir, leer y clasificar. `node scripts/bench.ts [facturas]`
import { readFileSync } from "node:fs";
import { strToU8, unzipSync, zipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { Collector } from "../src/data/library.ts";
import { sampleFiles } from "../src/data/sample.ts";
import { collect } from "../src/reader/collect.ts";
import { Engine } from "../src/reader/engine.ts";
import { readWithoutEngine } from "../src/reader/fallback.ts";
import type { Packed } from "../src/reader/row.ts";
import type { Stored } from "../src/reader/stored.ts";

const count = Number(process.argv[2] ?? 20_000);
const files = sampleFiles(count);
const zip = zipSync(Object.fromEntries(files.map((f) => [f.name, strToU8(f.xml)])), { level: 6 });
const blob = new Blob([zip as Uint8Array<ArrayBuffer>]);
const plain = files.reduce((sum, f) => sum + f.xml.length, 0);
console.log(`${count} CFDI, ZIP de ${(zip.length / 1e6).toFixed(1)} MB, ${(plain / 1e6).toFixed(1)} MB sin comprimir`);

const engine = new Engine(new WebAssembly.Module(readFileSync(new URL("../engine/cuadra.wasm", import.meta.url))));
const whole = async (read: (files: Array<Stored>) => Packed) => {
  const library = new Collector();
  await collect([{ name: "a.zip", blob }], read, {
    batch: (b) => library.add(b),
    statuses: (s) => library.mark(s),
    skipped: (s) => library.skip(s),
    progress: () => {},
  });
  const { invoices, duplicates, unread } = library.snapshot();
  return `${invoices.length} facturas, ${duplicates.length} repetidas, ${unread.length} sin leer`;
};
const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, attributeNamePrefix: "" });
const cases: Record<string, () => Promise<string> | string> = {
  "Motor en Blood, todo": () => whole((f) => engine.read(f)),
  "Respaldo en TypeScript, todo": () => whole(readWithoutEngine),
  "fflate + fast-xml-parser, solo leer": () => {
    const all = Object.values(unzipSync(zip));
    const text = new TextDecoder();
    for (const bytes of all) {
      parser.parse(text.decode(bytes));
    }
    return `${all.length} archivos`;
  },
};
for (const [name, run] of Object.entries(cases)) {
  await run();
  const times: Array<number> = [];
  let result = "";
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    result = await run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(38)} ${times[2]!.toFixed(0).padStart(6)} ms  [${times[0]!.toFixed(0)} a ${times[4]!.toFixed(0)}]  ${result}`);
}
