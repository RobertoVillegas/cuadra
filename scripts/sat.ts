import type { Blacklist, Standing } from "../src/data/blacklist.ts";
import { MONTH_NAMES } from "../src/data/words.ts";

/** A CSV with quotes, and line breaks inside its fields. */
export function parseCsv(text: string): Array<Array<string>> {
  const rows: Array<Array<string>> = [];
  let row: Array<string> = [];
  let field = "";
  let isQuoted = false;
  const endRow = () => {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
    row = [];
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (isQuoted && char === '"' && text[i + 1] === '"') {
      field += char;
      i++;
    } else if (char === '"') {
      isQuoted = !isQuoted;
    } else if (!isQuoted && char === ",") {
      row.push(field);
      field = "";
    } else if (!isQuoted && char === "\n") {
      endRow();
    } else {
      field += char;
    }
  }
  endRow();
  return rows;
}

const isRealDate = (date: string) => !Number.isNaN(Date.parse(date));

/** "28/06/2018" to "2018-06-28". The last one if there are several, empty if none makes sense. */
export function isoDate(text: string): string {
  const matches = [...text.matchAll(/(?<!\d)(\d{2})[/-](\d{2})[/-](\d{4})(?!\d)/g)];
  const dates = matches.map(([, day, month, year]) => `${year}-${month}-${day}`);
  return dates.toSorted().findLast(isRealDate) ?? "";
}

const COLUMN = {
  rfc: { index: 1, title: "RFC" },
  situation: { index: 3, title: "Situación del contribuyente" },
  allegedOnSite: { index: 5, title: "Publicación página SAT presuntos" },
  allegedOnDof: { index: 7, title: "Publicación DOF presuntos" },
  finalOnSite: { index: 13, title: "Publicación página SAT definitivos" },
  finalOnDof: { index: 15, title: "Publicación DOF definitivos" },
};
type ColumnName = keyof typeof COLUMN;
const cell = (row: Array<string>, column: ColumnName): string => row[COLUMN[column].index]?.trim() ?? "";

const TITLE_ROW = 2;
const FIRST_RECORD = 3;
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
/** How the SAT publishes records whose information was suppressed. */
const SUPPRESSED = /^X+$/;
const MIN_RECORDS = 12_000;
const MAX_ODD_SHARE = 0.01;

function readCutoff(title: string): string {
  const [, day = "", monthName = "", year = ""] = /actualizada al (\d{1,2}) de ([a-z]+) de (\d{4})/i.exec(title) ?? [];
  const month = MONTH_NAMES.indexOf(monthName.toLowerCase()) + 1;
  if (!month) {
    throw new Error("The cutoff date is missing");
  }
  return [year, String(month).padStart(2, "0"), day.padStart(2, "0")].join("-");
}

function checkTitles(titles: Array<string>): void {
  for (const { index, title } of Object.values(COLUMN)) {
    if (titles[index]?.trim() !== title) {
      throw new Error(`Column ${index} is no longer "${title}", it's "${titles[index]}"`);
    }
  }
}

/** The DOF comes weeks after the SAT's site. Until then, the site's date is the only one there is. */
function readPublication(row: Array<string>, onDof: ColumnName, onSite: ColumnName): Pick<Standing, "date" | "isInDof"> {
  const dofDate = isoDate(cell(row, onDof));
  return { date: dofDate || isoDate(cell(row, onSite)), isInDof: dofDate !== "" };
}

/** `null` for an entry in the taxpayer's favor. */
function readStanding(row: Array<string>): Standing | null {
  const situation = cell(row, "situation");
  switch (situation) {
    case "Definitivo":
      return { status: "final", ...readPublication(row, "finalOnDof", "finalOnSite"), cleared: false };
    case "Presunto":
      return { status: "alleged", ...readPublication(row, "allegedOnDof", "allegedOnSite"), cleared: false };
    case "Desvirtuado":
    case "Sentencia Favorable":
      return null;
    default:
      throw new Error(`Unknown situation: "${situation}"`);
  }
}

/** An RFC may come several times, once per official letter: final wins, and among equals the latest. */
function prevails(next: Standing, current: Standing | undefined): boolean {
  if (!current) {
    return true;
  }
  return next.status === current.status ? next.date > current.date : next.status === "final";
}

/** Reads the SAT's CSV. It throws if the format changed: better to keep the previous list than to publish a wrong one. */
export function readSatList(bytes: Uint8Array, minRecords = MIN_RECORDS): Blacklist {
  const rows = parseCsv(new TextDecoder("windows-1252").decode(bytes));
  const cutoff = readCutoff(rows[0]?.[0] ?? "");
  checkTitles(rows[TITLE_ROW] ?? []);
  const records = rows.slice(FIRST_RECORD).filter((row) => row.length > COLUMN.finalOnDof.index);
  if (records.length < minRecords) {
    throw new Error(`It only has ${records.length} records`);
  }

  const people = new Map<string, Standing>();
  const cleared = new Set<string>();
  let odd = 0;
  for (const row of records) {
    const rfc = cell(row, "rfc").toUpperCase();
    const standing = readStanding(row);
    if (SUPPRESSED.test(rfc)) {
      continue;
    }
    if (!RFC.test(rfc)) {
      odd++;
    } else if (!standing) {
      cleared.add(rfc);
    } else if (prevails(standing, people.get(rfc))) {
      people.set(rfc, standing);
    }
  }
  if (odd > records.length * MAX_ODD_SHARE) {
    throw new Error(`${odd} RFCs are malformed`);
  }
  for (const [rfc, standing] of people) {
    standing.cleared = cleared.has(rfc);
  }
  return { cutoff, people };
}

export const countFinal = ({ people }: Blacklist): number => [...people.values()].filter(({ status }) => status === "final").length;

/** Final entries are hardly ever removed: if many are gone or the cutoff goes back, the file is wrong. */
const MIN_KEPT_SHARE = 0.95;

export function checkAgainst(previous: Blacklist, next: Blacklist): void {
  if (next.cutoff < previous.cutoff) {
    throw new Error(`The cutoff went back from ${previous.cutoff} to ${next.cutoff}`);
  }
  if (countFinal(next) < countFinal(previous) * MIN_KEPT_SHARE) {
    throw new Error(`Final entries dropped from ${countFinal(previous)} to ${countFinal(next)}`);
  }
}
