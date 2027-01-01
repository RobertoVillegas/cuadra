import { describe, expect, it } from "vitest";
import type { Blacklist, Standing } from "../src/data/blacklist.ts";
import { endOfTerm, openDeadlines, termFrom } from "../src/data/deadline.ts";
import { report } from "../src/data/summary.ts";
import { amounts, makeInvoice, makeLibrary } from "./support.ts";

describe("terms set in working days", () => {
  it.each([
    // Checked by hand against the calendar: two holidays and the SAT's vacations fall in between.
    ["2026-11-06", { correct: "2026-12-21", prove: "2027-01-06" }],
    ["2026-11-20", { correct: "2027-01-05", prove: "2027-01-19" }],
    // February 1st, 2027 is a holiday.
    ["2026-12-04", { correct: "2027-01-19", prove: "2027-02-03" }],
  ])("ends 30 days after %s", (published, term) => {
    expect(termFrom(published)).toEqual(term);
  });

  it("skips the days off the SAT published for 2027", () => {
    expect(endOfTerm("2027-03-24", 1, { skipsSatDaysOff: true })).toBe("2027-03-29");
  });

  it("stops during the SAT's vacations, except to file returns", () => {
    expect(endOfTerm("2026-12-15", 10, { skipsSatDaysOff: true })).toBe("2027-01-14");
    expect(endOfTerm("2026-12-15", 10, { skipsSatDaysOff: false })).toBe("2026-12-30");
  });

  it.each([
    ["the first Monday of February", "2026-01-30", "2026-02-03"],
    ["the third Monday of March", "2026-03-13", "2026-03-17"],
    ["May 1st", "2026-04-30", "2026-05-04"],
    ["May 5th", "2026-05-04", "2026-05-06"],
    ["September 16th", "2026-09-15", "2026-09-17"],
    ["the third Monday of November", "2026-11-13", "2026-11-17"],
  ])("skips %s", (_, from, next) => {
    expect(endOfTerm(from, 1, { skipsSatDaysOff: false })).toBe(next);
  });
});

const TODAY = "2026-12-25";
const standing = (fields: Partial<Standing>): Standing => ({
  status: "final",
  date: "2026-11-20",
  isInDof: true,
  cleared: false,
  ...fields,
});
const purchase = (issuer: string, total: number, type = "I") =>
  makeInvoice({ ...amounts(total), issuer, issuerName: issuer, type, date: "2025-03-01T10:00:00" });

const find = (people: Record<string, Partial<Standing>>, invoices = Object.keys(people).map((rfc) => purchase(rfc, 1160))) => {
  const blacklist: Blacklist = {
    cutoff: "2026-11-30",
    people: new Map(Object.entries(people).map(([rfc, fields]) => [rfc, standing(fields)])),
  };
  const { risks } = report(makeLibrary(invoices), { me: "ME", direction: "received", month: "" }, blacklist);
  return openDeadlines(risks.items, blacklist, TODAY);
};

describe("suppliers something can still be done about", () => {
  it("lists the most urgent first and leaves out the ones whose term ended", () => {
    const found = find({
      LATER: { date: "2026-12-04" },
      SOONER: { date: "2026-11-06" },
      ENDED: { date: "2026-10-09" },
      OLD: { date: "2018-06-28" },
    });
    expect(found.map(({ rfc }) => rfc)).toEqual(["SOONER", "LATER"]);
  });

  it("says the term hasn't started while the DOF hasn't published it", () => {
    const found = find({ WAITING: { date: "2026-11-24", isInDof: false }, FORGOTTEN: { date: "2025-12-16", isInDof: false }, OPEN: {} });
    expect(found.map(({ rfc, term }) => [rfc, term?.prove])).toEqual([
      ["OPEN", "2027-01-19"],
      ["WAITING", undefined],
    ]);
  });

  it("ignores alleged suppliers: they have no term yet", () => {
    expect(find({ ALLEGED: { status: "alleged" } })).toEqual([]);
  });

  it("adds up everything from the same supplier, minus its credit notes", () => {
    const invoices = [purchase("A", 1160), purchase("A", 2320), purchase("A", 116, "E")];
    expect(find({ A: {} }, invoices)).toMatchObject([{ rfc: "A", count: 2, deduction: 290_000, vat: 46_400 }]);
  });
});
