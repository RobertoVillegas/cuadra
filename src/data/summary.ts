import type { Blacklist } from "./blacklist.ts";
import type { Group, Invoice, Problem, ProblemKind } from "./invoice.ts";
import type { Library } from "./library.ts";
import { findRisks } from "./risk.ts";
import type { Risks } from "./risk.ts";
import { settle } from "./settlement.ts";

export type Direction = "received" | "issued";
export type Filter = {
  me: string;
  direction: Direction;
  /** "2026-11", or empty for all of them. */
  month: string;
};

/** Generic RFCs, for the general public and foreigners. They're never "me". */
const GENERIC_RFCS = new Set(["XAXX010101000", "XEXX010101000"]);
const MAX_OWNERS = 30;

export type Owner = { rfc: string; name: string; count: number };

/** The RFCs that show up the most, from most to least. The first is almost always the one the invoices belong to. */
export function owners(invoices: Array<Invoice>): Array<Owner> {
  const seen = new Map<string, Owner>();
  const add = (rfc: string, name: string) => {
    if (!rfc || GENERIC_RFCS.has(rfc)) {
      return;
    }
    const owner = seen.get(rfc) ?? { rfc, name, count: 0 };
    owner.count++;
    seen.set(rfc, owner);
  };
  for (const { issuer, issuerName, receiver, receiverName } of invoices) {
    add(receiver, receiverName);
    if (issuer !== receiver) {
      add(issuer, issuerName);
    }
  }
  return [...seen.values()].toSorted((a, b) => b.count - a.count).slice(0, MAX_OWNERS);
}

function directionOf({ issuer, receiver }: Invoice, me: string): Direction | null {
  if (issuer === me) {
    return "issued";
  }
  return receiver === me ? "received" : null;
}

const select = (invoices: Array<Invoice>, { me, direction, month }: Filter): Array<Invoice> =>
  invoices.filter((invoice) => directionOf(invoice, me) === direction && invoice.date.startsWith(month));

export function countDirections(invoices: Array<Invoice>, me: string): Record<Direction, number> {
  const counts = { received: 0, issued: 0 };
  for (const invoice of invoices) {
    const direction = directionOf(invoice, me);
    if (direction) {
      counts[direction]++;
    }
  }
  return counts;
}

export const months = (invoices: Array<Invoice>): Array<string> =>
  [...new Set(invoices.map(({ date }) => date.slice(0, 7)))].filter((month) => /^\d{4}-\d{2}$/.test(month)).toSorted();

export type Line = {
  count: number;
  subtotal: number;
  discount: number;
  vat: number;
  ieps: number;
  other: number;
  held: number;
  total: number;
  /** Differences of the invoices whose total doesn't add up, without letting them offset each other. */
  gap: number;
};

const emptyLine = (): Line => ({ count: 0, subtotal: 0, discount: 0, vat: 0, ieps: 0, other: 0, held: 0, total: 0, gap: 0 });

function addTo(line: Line, invoice: Invoice, sign: 1 | -1 = 1): void {
  line.count++;
  line.subtotal += sign * invoice.subtotal;
  line.discount += sign * invoice.discount;
  line.vat += sign * invoice.vat;
  line.ieps += sign * invoice.ieps;
  line.other += sign * invoice.other;
  line.held += sign * (invoice.heldIsr + invoice.heldVat + invoice.heldOther);
  line.total += sign * invoice.total;
  line.gap += Math.abs(invoice.gap);
}

const signOf = ({ group }: Invoice): 1 | -1 => (group === "credit" ? -1 : 1);

export type Ledger = {
  lines: Partial<Record<Group, Line>>;
  /** Invoices minus credit notes. Payroll goes apart. */
  net: Line;
  payments: { count: number; paid: number; vat: number };
  transfers: number;
};

/** The groups that add up to the net line, in the order they're shown. */
export const NET_GROUPS: ReadonlyArray<Group> = ["pue", "ppd", "noMethod", "credit"];

function buildLedger(invoices: Array<Invoice>): Ledger {
  const ledger: Ledger = { lines: {}, net: emptyLine(), payments: { count: 0, paid: 0, vat: 0 }, transfers: 0 };
  const { lines, net, payments } = ledger;
  for (const invoice of invoices) {
    const { group } = invoice;
    if (group === "payment") {
      payments.count++;
      payments.paid += invoice.paid;
      payments.vat += invoice.paidVat;
    } else if (group === "transfer") {
      ledger.transfers++;
    } else {
      lines[group] ??= emptyLine();
      addTo(lines[group], invoice);
      if (group !== "payroll") {
        addTo(net, invoice, signOf(invoice));
      }
    }
  }
  return ledger;
}

export type Party = { rfc: string; name: string };

/** The other side: the supplier of what you receive, the customer of what you issue. */
export const counterpart = ({ issuer, issuerName, receiver, receiverName }: Invoice, direction: Direction): Party =>
  direction === "received" ? { rfc: issuer, name: issuerName } : { rfc: receiver, name: receiverName };

export type Partner = Line &
  Party & {
    /** Total of its invoices at risk. */
    atRisk: number;
  };

/** Totals by counterpart. The ones with the most at risk go first. */
function findPartners(invoices: Array<Invoice>, direction: Direction, atRisk: ReadonlyMap<string, number>): Array<Partner> {
  const partners = new Map<string, Partner>();
  for (const invoice of invoices) {
    if (!NET_GROUPS.includes(invoice.group)) {
      continue;
    }
    const party = counterpart(invoice, direction);
    const partner = partners.get(party.rfc) ?? { ...party, atRisk: atRisk.get(party.rfc) ?? 0, ...emptyLine() };
    addTo(partner, invoice, signOf(invoice));
    partners.set(party.rfc, partner);
  }
  return [...partners.values()].toSorted((a, b) => b.atRisk - a.atRisk || b.total - a.total);
}

export type Review = { id: string; problem: Problem; invoice: Invoice | null; file: string; gap: number };

const PROBLEM_ORDER: ReadonlyArray<ProblemKind> = ["total", "subtotal", "discount", "rate", "unstamped", "duplicate", "unreadable"];

/** Everything worth a look by hand. Unreadable files always show up: there's no telling whose they are. */
function findReviews(invoices: Array<Invoice>, { duplicates, unread }: Library, filter: Filter): Array<Review> {
  const repeated = select(
    duplicates.map(({ invoice }) => invoice),
    filter,
  );
  const reviews = [...invoices, ...repeated].flatMap((invoice) =>
    invoice.problems.map((problem, i): Review => ({
      id: `${invoice.id}-${i}`,
      problem,
      invoice,
      file: invoice.file,
      gap: problem.kind === "total" ? invoice.gap : 0,
    })),
  );
  for (const { id, file, reason } of unread) {
    reviews.push({ id: `${id}`, problem: { kind: "unreadable", detail: reason }, invoice: null, file, gap: 0 });
  }
  return reviews.toSorted(
    (a, b) => PROBLEM_ORDER.indexOf(a.problem.kind) - PROBLEM_ORDER.indexOf(b.problem.kind) || Math.abs(b.gap) - Math.abs(a.gap),
  );
}

export type Report = {
  filter: Filter;
  invoices: Array<Invoice>;
  ledger: Ledger;
  partners: Array<Partner>;
  risks: Risks;
  /** Cancelled invoices in the selection. They're left out of the totals. */
  cancelled: Array<Invoice>;
  /** How many invoices in the selection show up in the SAT metadata. */
  checkedStatus: number;
  review: Array<Review>;
};

/** Without `blacklist`, suppliers aren't checked against it: the caller has to say so. */
export function report(library: Library, filter: Filter, blacklist: Blacklist | null): Report {
  const { statuses } = library;
  const isValid = ({ uuid }: Invoice) => !statuses.get(uuid);
  const invoices = select(library.invoices, filter);
  const valid = invoices.filter(isValid);
  // A cancelled payment complement settles nothing.
  const settlements = settle(library.invoices.filter(isValid));
  const risks = findRisks(invoices, filter.direction, settlements, { blacklist, statuses });
  return {
    filter,
    invoices,
    ledger: buildLedger(valid),
    partners: findPartners(valid, filter.direction, risks.lostByIssuer),
    risks,
    cancelled: invoices.filter((invoice) => !isValid(invoice)),
    checkedStatus: invoices.filter(({ uuid }) => statuses.has(uuid)).length,
    review: findReviews(invoices, library, filter),
  };
}
