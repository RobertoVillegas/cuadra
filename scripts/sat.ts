import type { Blacklist, Standing } from "../src/data/blacklist.ts";

/** Un CSV con comillas y saltos de línea dentro de los campos. */
export function csv(text: string): Array<Array<string>> {
  const rows: Array<Array<string>> = [[]];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') {
        field += c;
      } else if (text[i + 1] === '"') {
        field += text[++i]!;
      } else {
        quoted = false;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      rows.at(-1)!.push(field);
      field = "";
    } else if (c === "\n") {
      rows.at(-1)!.push(field.replace(/\r$/, ""));
      field = "";
      rows.push([]);
    } else {
      field += c;
    }
  }
  rows.at(-1)!.push(field);
  return rows;
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
const pad = (n: number) => String(n).padStart(2, "0");

/** "28/06/2018" a "2018-06-28". Si hay varias fechas, la última. Vacío si no se entiende. */
export function isoDate(text: string): string {
  const dates = [...text.matchAll(/(?<!\d)(\d{2})[/-](\d{2})[/-](\d{4})(?!\d)/g)].map(([, d, m, y]) => `${y}-${m}-${d}`);
  return (
    dates
      .filter((date) => !Number.isNaN(Date.parse(date)))
      .toSorted()
      .at(-1) ?? ""
  );
}

const COLUMNS = {
  1: "RFC",
  3: "Situación del contribuyente",
  5: "Publicación página SAT presuntos",
  7: "Publicación DOF presuntos",
  13: "Publicación página SAT definitivos",
  15: "Publicación DOF definitivos",
};
const STATUSES = new Set(["Definitivo", "Presunto", "Desvirtuado", "Sentencia Favorable"]);
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
/** Así publica el SAT los registros con información suprimida. */
const HIDDEN = /^X+$/;
const MIN_ROWS = 12_000;

/** Convierte el CSV del SAT. Falla si el formato cambió: es mejor quedarse con la lista anterior. */
export function readSatList(bytes: Uint8Array, minRows = MIN_ROWS): Blacklist {
  const rows = csv(new TextDecoder("windows-1252").decode(bytes));
  const cut = /actualizada al (\d{1,2}) de ([a-z]+) de (\d{4})/i.exec(rows[0]?.[0] ?? "");
  const month = MONTHS.indexOf(cut?.[2]?.toLowerCase() ?? "") + 1;
  if (!cut || !month) {
    throw new Error("No encontré la fecha de corte");
  }
  const cutoff = `${cut[3]}-${pad(month)}-${pad(Number(cut[1]))}`;
  for (const [i, title] of Object.entries(COLUMNS)) {
    if (rows[2]?.[Number(i)]?.trim() !== title) {
      throw new Error(`La columna ${i} ya no es "${title}", es "${rows[2]?.[Number(i)]}"`);
    }
  }
  const records = rows.slice(3).filter((row) => row.length > 15);
  if (records.length < minRows) {
    throw new Error(`Solo trae ${records.length} registros`);
  }

  const people = new Map<string, Standing>();
  const cleared = new Set<string>();
  let odd = 0;
  for (const row of records) {
    const rfc = row[1]!.trim().toUpperCase();
    const status = row[3]!.trim();
    if (!STATUSES.has(status)) {
      throw new Error(`Situación desconocida: "${status}"`);
    }
    if (HIDDEN.test(rfc)) {
      continue;
    }
    if (!RFC.test(rfc)) {
      odd++;
      continue;
    }
    if (status === "Desvirtuado" || status === "Sentencia Favorable") {
      cleared.add(rfc);
      continue;
    }
    const final = status === "Definitivo";
    const old = people.get(rfc);
    // Un RFC puede venir varias veces, una por oficio: manda el definitivo, y de esos el más reciente.
    const date = final ? isoDate(row[15]!) || isoDate(row[13]!) : isoDate(row[7]!) || isoDate(row[5]!);
    if (old && ((old.status === "final" && !final) || ((old.status === "final") === final && old.date >= date))) {
      continue;
    }
    people.set(rfc, { status: final ? "final" : "alleged", date, cleared: false });
  }
  if (odd > records.length / 100) {
    throw new Error(`Hay ${odd} RFC con formato raro`);
  }
  for (const rfc of cleared) {
    const standing = people.get(rfc);
    if (standing) {
      standing.cleared = true;
    }
  }
  return { cutoff, people };
}

const count = (list: Blacklist) => [...list.people.values()].filter((s) => s.status === "final").length;

/** Los definitivos casi no se borran: si faltan muchos o el corte retrocede, el archivo está mal. */
export function checkAgainst(previous: Blacklist, next: Blacklist): void {
  if (next.cutoff < previous.cutoff) {
    throw new Error(`El corte retrocedió de ${previous.cutoff} a ${next.cutoff}`);
  }
  if (count(next) < count(previous) * 0.95) {
    throw new Error(`Los definitivos bajaron de ${count(previous)} a ${count(next)}`);
  }
}
