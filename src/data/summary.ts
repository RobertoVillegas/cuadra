import type { Blacklist } from "./blacklist.ts";
import type { Group, Invoice, Problem } from "./invoice.ts";
import type { Duplicate, Library, Unread } from "./library.ts";
import { findRisks, settlements } from "./risk.ts";
import type { Risks } from "./risk.ts";

export type Direction = "received" | "issued";
export type Filter = { me: string; direction: Direction; /** "2026-11", o vacío para todo. */ month: string };

/** RFC genéricos: público en general y extranjeros. Nunca son "yo". */
const GENERIC = new Set(["XAXX010101000", "XEXX010101000"]);

/** Los RFC que más aparecen, de mayor a menor. El primero casi siempre es el dueño de las facturas. */
export function owners(invoices: Array<Invoice>, limit = 30): Array<{ rfc: string; name: string; count: number }> {
  const seen = new Map<string, { rfc: string; name: string; count: number }>();
  const add = (rfc: string, name: string) => {
    if (!rfc || GENERIC.has(rfc)) {
      return;
    }
    const entry = seen.get(rfc);
    if (entry) {
      entry.count++;
    } else {
      seen.set(rfc, { rfc, name, count: 1 });
    }
  };
  for (const v of invoices) {
    add(v.receiver, v.receiverName);
    if (v.issuer !== v.receiver) {
      add(v.issuer, v.issuerName);
    }
  }
  return [...seen.values()].toSorted((a, b) => b.count - a.count).slice(0, limit);
}

const belongs = (v: Invoice, me: string, direction: Direction) =>
  direction === "issued" ? v.issuer === me : v.receiver === me && v.issuer !== me;
const inMonth = (v: Invoice, month: string) => !month || v.date.startsWith(month);

export function select(invoices: Array<Invoice>, { me, direction, month }: Filter): Array<Invoice> {
  return invoices.filter((v) => belongs(v, me, direction) && inMonth(v, month));
}

export function countDirections(invoices: Array<Invoice>, me: string): Record<Direction, number> {
  const counts = { received: 0, issued: 0 };
  for (const v of invoices) {
    if (v.issuer === me) {
      counts.issued++;
    } else if (v.receiver === me) {
      counts.received++;
    }
  }
  return counts;
}

export function months(invoices: Array<Invoice>): Array<string> {
  return [...new Set(invoices.map((v) => v.date.slice(0, 7)))].filter((m) => /^\d{4}-\d{2}$/.test(m)).toSorted();
}

export type Line = {
  count: number;
  subtotal: number;
  discount: number;
  vat: number;
  ieps: number;
  other: number;
  held: number;
  total: number;
  /** Suma de las diferencias de las facturas cuyo total no cuadra, sin que se compensen entre sí. */
  gap: number;
};

const emptyLine = (): Line => ({ count: 0, subtotal: 0, discount: 0, vat: 0, ieps: 0, other: 0, held: 0, total: 0, gap: 0 });

function addTo(line: Line, v: Invoice, sign: 1 | -1 = 1): void {
  line.count++;
  line.subtotal += sign * v.subtotal;
  line.discount += sign * v.discount;
  line.vat += sign * v.vat;
  line.ieps += sign * v.ieps;
  line.other += sign * v.other;
  line.held += sign * (v.heldIsr + v.heldVat + v.heldOther);
  line.total += sign * v.total;
  line.gap += Math.abs(v.gap);
}

export type Ledger = {
  lines: Partial<Record<Group, Line>>;
  /** Facturas menos notas de crédito. La nómina va aparte. */
  net: Line;
  payments: { count: number; paid: number; vat: number };
  transfers: number;
};

export const INCOME: Array<Group> = ["pue", "ppd", "noMethod"];

export function ledger(invoices: Array<Invoice>): Ledger {
  const result: Ledger = { lines: {}, net: emptyLine(), payments: { count: 0, paid: 0, vat: 0 }, transfers: 0 };
  for (const v of invoices) {
    if (v.group === "payment") {
      result.payments.count++;
      result.payments.paid += v.paid;
      result.payments.vat += v.paidVat;
      continue;
    }
    if (v.group === "transfer") {
      result.transfers++;
      continue;
    }
    addTo((result.lines[v.group] ??= emptyLine()), v);
    if (v.group !== "payroll") {
      addTo(result.net, v, v.group === "credit" ? -1 : 1);
    }
  }
  return result;
}

export type Partner = Line & { rfc: string; name: string; /** Total de sus facturas en riesgo. */ atRisk: number };

/** Totales por contraparte: proveedores si son recibidas, clientes si son emitidas. Primero los de más riesgo. */
export function partners(invoices: Array<Invoice>, direction: Direction, atRisk: Map<string, number> = new Map()): Array<Partner> {
  const all = new Map<string, Partner>();
  for (const v of invoices) {
    if (v.group === "payment" || v.group === "transfer" || v.group === "payroll") {
      continue;
    }
    const [rfc, name] = direction === "received" ? [v.issuer, v.issuerName] : [v.receiver, v.receiverName];
    let partner = all.get(rfc);
    if (!partner) {
      all.set(rfc, (partner = { rfc, name, atRisk: atRisk.get(rfc) ?? 0, ...emptyLine() }));
    }
    addTo(partner, v, v.group === "credit" ? -1 : 1);
  }
  return [...all.values()].toSorted((a, b) => b.atRisk - a.atRisk || b.total - a.total);
}

export type Review = { id: string; problem: Problem; invoice: Invoice | null; file: string; gap: number };

const ORDER: Array<Problem["kind"]> = ["total", "subtotal", "discount", "rate", "unstamped", "duplicate", "unreadable"];

/** Todo lo que conviene mirar a mano. Los archivos ilegibles salen siempre: no se sabe de quién son. */
export function review(invoices: Array<Invoice>, duplicates: Array<Duplicate>, unread: Array<Unread>, filter: Filter): Array<Review> {
  const list: Array<Review> = [];
  const add = (v: Invoice) => {
    for (const [i, problem] of v.problems.entries()) {
      list.push({ id: `${v.id}-${i}`, problem, invoice: v, file: v.file, gap: problem.kind === "total" ? v.gap : 0 });
    }
  };
  invoices.forEach(add);
  select(
    duplicates.map((d) => d.invoice),
    filter,
  ).forEach(add);
  for (const u of unread) {
    list.push({ id: `${u.id}`, problem: { kind: "unreadable", detail: u.reason }, invoice: null, file: u.file, gap: 0 });
  }
  return list.toSorted((a, b) => ORDER.indexOf(a.problem.kind) - ORDER.indexOf(b.problem.kind) || Math.abs(b.gap) - Math.abs(a.gap));
}

export type Report = {
  filter: Filter;
  invoices: Array<Invoice>;
  ledger: Ledger;
  partners: Array<Partner>;
  risks: Risks;
  /** Facturas canceladas de la selección. No entran en los totales. */
  cancelled: Array<Invoice>;
  /** Cuántas facturas de la selección aparecen en los metadatos del SAT. */
  checkedStatus: number;
  review: Array<Review>;
};

/** Sin `blacklist` no se revisa la lista 69-B: quien llama debe decirlo. */
export function report(library: Library, filter: Filter, blacklist: Blacklist | null): Report {
  const invoices = select(library.invoices, filter);
  const { statuses } = library;
  const isValid = (v: Invoice) => !statuses.get(v.uuid);
  const valid = invoices.filter(isValid);
  // Un complemento de pago cancelado no liquida nada.
  const risks = findRisks(invoices, filter.direction, settlements(library.invoices.filter(isValid)), { blacklist, statuses });
  return {
    filter,
    invoices,
    ledger: ledger(valid),
    partners: partners(valid, filter.direction, risks.lostByIssuer),
    risks,
    cancelled: invoices.filter((v) => !isValid(v)),
    checkedStatus: statuses.size ? invoices.reduce((n, v) => n + (statuses.has(v.uuid) ? 1 : 0), 0) : 0,
    review: review(invoices, library.duplicates, library.unread, filter),
  };
}
