// Downloads the SAT's current 69-B list and leaves it ready for the browser.
// .github/workflows/update-blacklist.yml runs it every day. By hand: `bun run blacklist`
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { BLACKLIST_PATH, formatBlacklist, parseBlacklist } from "../src/data/blacklist.ts";
import { checkAgainst, countFinal, readSatList } from "./sat.ts";

const PAGE = "https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html";
const OUTPUT = new URL(`../public${BLACKLIST_PATH}`, import.meta.url);
const ATTEMPTS = 4;
const RETRY_MS = 15_000;
const TIMEOUT_MS = 120_000;

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; cuadra)" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** The SAT's site fails now and then. */
async function downloadPatiently(url: string, attempt = 1): Promise<Uint8Array> {
  try {
    return await download(url);
  } catch (error) {
    if (attempt === ATTEMPTS) {
      throw error;
    }
    await sleep(RETRY_MS * attempt);
    return downloadPatiently(url, attempt + 1);
  }
}

// The link is read from the page because the SAT has moved the file to another server before.
const page = new TextDecoder().decode(await downloadPatiently(PAGE));
const link = /href="(https:\/\/[^"]*\/Listado_completo_69-B\.csv)"/i.exec(page)?.[1];
if (!link) {
  throw new Error("The SAT's page no longer links to the full 69-B list");
}
const list = readSatList(await downloadPatiently(link));
const previous = existsSync(OUTPUT) ? readFileSync(OUTPUT, "utf8") : null;
if (previous) {
  checkAgainst(parseBlacklist(previous), list);
}
const next = formatBlacklist(list);
if (next === previous) {
  console.log(`No changes: cutoff ${list.cutoff}`);
} else {
  writeFileSync(OUTPUT, next);
  const final = countFinal(list);
  console.log(`Cutoff ${list.cutoff}: ${final} final and ${list.people.size - final} alleged, from ${link}`);
}
