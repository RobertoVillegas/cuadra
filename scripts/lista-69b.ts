// Baja la lista 69-B vigente del SAT y la deja lista para el navegador en public/listas/69b.txt.
// Lo corre todos los días .github/workflows/lista-69b.yml. A mano: `bun run lista`
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { BLACKLIST_PATH, formatBlacklist, parseBlacklist } from "../src/data/blacklist.ts";
import { checkAgainst, readSatList } from "./sat.ts";

const PAGE = "https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html";
const OUT = new URL(`../public${BLACKLIST_PATH}`, import.meta.url);

async function get(url: string): Promise<Uint8Array> {
  let last: unknown;
  for (let i = 0; i < 4; i++) {
    if (i) {
      await new Promise((resolve) => setTimeout(resolve, 15_000 * i));
    }
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; cuadra)" },
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
      last = new Error(`${url} respondió ${response.status}`);
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

// La liga se lee de la página porque el SAT ya la cambió de servidor antes.
const page = new TextDecoder().decode(await get(PAGE));
const link = /href="(https:\/\/[^"]*\/Listado_completo_69-B\.csv)"/i.exec(page)?.[1];
if (!link) {
  throw new Error("La página del SAT ya no enlaza el listado completo del 69-B");
}
const next = readSatList(await get(link));
const before = existsSync(OUT) ? readFileSync(OUT, "utf8") : null;
if (before) {
  checkAgainst(parseBlacklist(before), next);
}
const after = formatBlacklist(next);
if (after === before) {
  console.log(`Sin cambios: corte al ${next.cutoff}`);
} else {
  writeFileSync(OUT, after);
  const final = [...next.people.values()].filter((s) => s.status === "final").length;
  console.log(`Corte al ${next.cutoff}: ${final} definitivos y ${next.people.size - final} presuntos, de ${link}`);
}
