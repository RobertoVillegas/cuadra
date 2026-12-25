import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkAgainst, isoDate, parseCsv, readSatList } from "../scripts/sat.ts";
import { BLACKLIST_PATH, formatBlacklist, isStale, parseBlacklist } from "../src/data/blacklist.ts";
import type { Blacklist } from "../src/data/blacklist.ts";
import { sampleBlacklist } from "../src/data/sample.ts";

const listOf = (count: number, cutoff = "2026-11-30"): Blacklist => ({
  cutoff,
  people: new Map(
    Array.from({ length: count }, (_, i) => [`RFC${i}`, { status: "final", date: "2025-08-14", isInDof: i % 2 === 0, cleared: true }]),
  ),
});

describe("the published list", () => {
  it("survives a round trip, and rejects a file that isn't the list", () => {
    expect(parseBlacklist(formatBlacklist(listOf(3)))).toEqual(listOf(3));
    for (const bad of ["", "<!doctype html>", "2026-11-30\nAAA010101AAA,X,,"]) {
      expect(() => parseBlacklist(bad)).toThrow();
    }
  });

  it("knows when it's too old", () => {
    expect(isStale(listOf(1), Date.parse("2027-01-31"))).toBe(false);
    expect(isStale(listOf(1), Date.parse("2027-03-01"))).toBe(true);
  });

  it("is the real one, without the sample's made-up suppliers", () => {
    const { people } = parseBlacklist(readFileSync(new URL(`../public${BLACKLIST_PATH}`, import.meta.url), "utf8"));
    expect(people.size).toBeGreaterThan(12_000);
    expect(sampleBlacklist("2026-12-25").filter(([rfc]) => people.has(rfc))).toEqual([]);
  });
});

const TITLE = "Información actualizada al 30 de noviembre de 2026; los listados";
const HEAD = `No,RFC,Nombre del Contribuyente,Situación del contribuyente,a,Publicación página SAT presuntos,b,Publicación DOF presuntos,c,d,e,f,g,Publicación página SAT definitivos,h,Publicación DOF definitivos,i,j,k,l`;
const line = (rfc: string, situation: string, alleged = "", final = "") =>
  `1,${rfc},"UNO, S.A. ""X""",${situation},,${alleged},,${alleged},,,,,,${final},,${final},,,,`;
/** Every character used here is below 256, where Windows-1252 matches Unicode. */
const file = (lines: Array<string>, head = HEAD, title = TITLE) =>
  Uint8Array.from([`"${title}"`, "Listado,,", head, ...lines].join("\r\n"), (char) => char.codePointAt(0) ?? 0);

describe("the SAT's file", () => {
  it("keeps the situation that prevails", () => {
    const { cutoff, people } = readSatList(
      file([
        line("AAA010101AA1", "Definitivo", "01/01/2017", "28/06/2018"),
        line("AAA010101AA1", "Presunto", "01/01/2020"),
        line("AAA010101AA1", "Sentencia Favorable", "01/01/2017", "28/06/2018"),
        line("ÑAA010101AA2", "Presunto", "05/02/2026"),
        line("AAA010101AA3", "Desvirtuado", "05/02/2026"),
        line("XXXXXXXXXXXX", "Definitivo", "01/01/2017", "28/06/2018"),
      ]),
      1,
    );
    expect(cutoff).toBe("2026-11-30");
    expect([...people]).toEqual([
      ["AAA010101AA1", { status: "final", date: "2018-06-28", isInDof: true, cleared: true }],
      ["ÑAA010101AA2", { status: "alleged", date: "2026-02-05", isInDof: true, cleared: false }],
    ]);
  });

  it("remembers when only the SAT's site has published a supplier", () => {
    const onlyOnSite = line("AAA010101AA1", "Definitivo", "01/01/2017", "24/11/2026").replace(/24\/11\/2026(?=,,,,$)/, "");
    const { people } = readSatList(file([onlyOnSite]), 1);
    expect(people.get("AAA010101AA1")).toEqual({ status: "final", date: "2026-11-24", isInDof: false, cleared: false });
  });

  it("is refused when its format changed or it's incomplete", () => {
    const lines = [line("AAA010101AA1", "Definitivo")];
    expect(() => readSatList(file(lines))).toThrow("only has 1 records");
    expect(() => readSatList(file(lines, HEAD.replace("RFC", "Clave")), 1)).toThrow("Column 1");
    expect(() => readSatList(file(lines, HEAD, "Sin fecha"), 1)).toThrow("cutoff date");
    expect(() => readSatList(file([line("AAA010101AA1", "Otra")]), 1)).toThrow("Unknown situation");
  });

  it("is refused when it's older or lost final entries", () => {
    expect(() => checkAgainst(listOf(100), listOf(100, "2026-10-31"))).toThrow("went back");
    expect(() => checkAgainst(listOf(100), listOf(90, "2026-12-31"))).toThrow("dropped");
    expect(() => checkAgainst(listOf(100), listOf(99, "2026-12-31"))).not.toThrow();
  });

  it("may contain quotes, line breaks and odd dates", () => {
    expect(parseCsv('a,"b\n""c""",d\r\ne')).toEqual([["a", 'b\n"c"', "d"], ["e"]]);
    expect(isoDate("28/06/2018 - 01-07-2019")).toBe("2019-07-01");
    expect(isoDate("43210")).toBe("");
    expect(isoDate("31/13/2020")).toBe("");
  });
});
