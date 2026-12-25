// Measures end to end: open the ZIP, inflate, read and classify. `node scripts/bench.ts [invoices]`
import { readFileSync } from "node:fs";
import { XMLParser } from "fast-xml-parser";
import { strToU8, unzipSync, zipSync } from "fflate";
import { Collector } from "../src/data/library.ts";
import { sampleFiles } from "../src/data/sample.ts";
import { collect } from "../src/reader/collect.ts";
import { Engine } from "../src/reader/engine.ts";
import { readWithoutEngine } from "../src/reader/fallback.ts";
import type { Packed } from "../src/reader/row.ts";
import type { Stored } from "../src/reader/stored.ts";

const RUNS = 5;
const count = Number(process.argv[2] ?? 20_000);

const files = sampleFiles(count);
const zip = zipSync(Object.fromEntries(files.map(({ name, xml }) => [name, strToU8(xml)])), { level: 6 });
const blob = new Blob([zip]);
const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const plainSize = files.reduce((sum, { xml }) => sum + xml.length, 0);
console.log(`${count} CFDI, ${megabytes(zip.length)} zipped, ${megabytes(plainSize)} plain`);

/** Everything Cuadra does with a ZIP, with the given reader. */
async function readAll(read: (files: Array<Stored>) => Packed): Promise<string> {
  const collector = new Collector();
  await collect([{ name: "a.zip", blob }], read, {
    batch: (batch) => collector.add(batch),
    statuses: (statuses) => collector.mark(statuses),
    skipped: (skipped) => collector.skip(skipped),
    progress: () => undefined,
  });
  const { invoices, duplicates, unread } = collector.snapshot();
  return `${invoices.length} invoices, ${duplicates.length} repeated, ${unread.length} unread`;
}

const engine = new Engine(new WebAssembly.Module(readFileSync(new URL("../engine/cuadra.wasm", import.meta.url))));
const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, attributeNamePrefix: "" });

const CASES: Record<string, () => Promise<string> | string> = {
  "Blood engine, everything": () => readAll((batch) => engine.read(batch)),
  "TypeScript fallback, everything": () => readAll(readWithoutEngine),
  "fflate + fast-xml-parser, only reading": () => {
    const contents = Object.values(unzipSync(zip));
    const decoder = new TextDecoder();
    for (const bytes of contents) {
      parser.parse(decoder.decode(bytes));
    }
    return `${contents.length} files`;
  },
};

for (const [name, run] of Object.entries(CASES)) {
  // The first run warms up the JIT and isn't counted.
  let result = await run();
  const times: Array<number> = [];
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    result = await run();
    times.push(performance.now() - start);
  }
  const [fastest, , median, , slowest] = times.toSorted((a, b) => a - b).map(Math.round);
  console.log(`${name.padEnd(40)} ${`${median}`.padStart(6)} ms  [${fastest} to ${slowest}]  ${result}`);
}
