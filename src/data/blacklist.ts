/** An RFC's standing in the 69-B list. `final`: its invoices have no tax effect. `alleged`: still being cleared up. */
export type Standing = {
  status: "final" | "alleged";
  /** When the DOF published it ("2018-06-28"), or empty. */
  date: string;
  /** It also has an entry in its favor. */
  cleared: boolean;
};
export type Blacklist = {
  /** The date the SAT says the list is updated to: "2026-11-30". */
  cutoff: string;
  people: ReadonlyMap<string, Standing>;
};

export const BLACKLIST_PATH = "/lists/69b.txt";

const DAY_MS = 86_400_000;
/** The SAT updates it every month. After more days than these, something stopped working. */
const STALE_DAYS = 75;

const STATUS_BY_CODE = new Map<string | undefined, Standing["status"]>([
  ["D", "final"],
  ["P", "alleged"],
]);
const CODE = { final: "D", alleged: "P" };
const CLEARED = "1";

/** First line: the cutoff date. Then, one RFC per line: `RFC,D|P,date,1 if it also has an entry in its favor`. */
export function parseBlacklist(text: string): Blacklist {
  const [cutoff = "", ...lines] = text.trimEnd().split("\n");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) {
    throw new Error("The 69-B list has no cutoff date");
  }
  const people = new Map<string, Standing>();
  for (const line of lines) {
    const [rfc, code, date = "", cleared] = line.split(",");
    const status = STATUS_BY_CODE.get(code);
    if (!rfc || !status) {
      throw new Error(`The 69-B list has a malformed line: ${line}`);
    }
    people.set(rfc, { status, date, cleared: cleared === CLEARED });
  }
  return { cutoff, people };
}

export function formatBlacklist({ cutoff, people }: Blacklist): string {
  const lines = [...people]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([rfc, { status, date, cleared }]) => [rfc, CODE[status], date, cleared ? CLEARED : ""].join(","));
  return `${[cutoff, ...lines].join("\n")}\n`;
}

export const isStale = ({ cutoff }: Blacklist, now = Date.now()): boolean => now - Date.parse(cutoff) > STALE_DAYS * DAY_MS;
