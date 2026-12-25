import type { Blacklist } from "./blacklist.ts";
import { money, type Invoice } from "./invoice.ts";
import { UNKNOWN_DATE } from "../reader/metadata.ts";
import type { Direction } from "./summary.ts";

/** Lo que puede costar dinero de una factura que, por lo demás, está bien hecha. */
export type RiskKind = "cancelled" | "blacklisted" | "cash" | "fuelCash" | "unsettled" | "alleged";

/** `lost`: como está, normalmente no se deduce. `pending`: todavía se puede resolver. */
export const RISK_LEVEL: Record<RiskKind, "lost" | "pending"> = {
  cancelled: "lost",
  blacklisted: "lost",
  cash: "lost",
  fuelCash: "lost",
  unsettled: "pending",
  alleged: "pending",
};
export const RISK_KINDS = Object.keys(RISK_LEVEL) as RiskKind[];

export type Risk = {
  id: string;
  kind: RiskKind;
  invoice: Invoice;
  detail: string;
  /** Centavos. Negativos en una nota de crédito. */
  deduction: number;
  vat: number;
};
export type Sum = { count: number; deduction: number; vat: number };
export type Risks = {
  items: Risk[];
  byKind: Record<RiskKind, Sum>;
  /** Cada factura cuenta una vez, aunque tenga varios problemas. */
  lost: Sum;
  /** Total de las facturas vigentes en riesgo, por RFC del proveedor. */
  lostByIssuer: Map<string, number>;
};

/** LISR 27, fracción III: los pagos de más de $2,000 no se deducen si fueron en efectivo. */
const CASH_LIMIT = 200_000;
const CASH = "01";
/** Diferencia que se perdona entre una factura y sus complementos, en su moneda. */
const SETTLED_WITHIN = 1e6;

type Settled = { amount: number; /** El pago en efectivo más grande, en centavos de peso. */ cash: number };

/** Lo que liquidan los complementos de pago, por UUID de factura. Usa todos los meses, no solo el filtrado. */
export function settlements(invoices: Invoice[]): Map<string, Settled> {
  const all = new Map<string, Settled>();
  for (const { settles } of invoices) {
    for (const { uuid, amount, form, pesos } of settles) {
      let entry = all.get(uuid);
      if (!entry) all.set(uuid, (entry = { amount: 0, cash: 0 }));
      entry.amount += amount;
      if (form === CASH) entry.cash = Math.max(entry.cash, pesos);
    }
  }
  return all;
}

const day = (iso: string) => iso.split("-").toReversed().join("/");

/** Lo que se sabe además del XML. Sin `blacklist`, esa lista no se pudo revisar. */
export type Outside = { blacklist: Blacklist | null; statuses: ReadonlyMap<string, string> };

function check(
  v: Invoice,
  direction: Direction,
  settled: Settled | undefined,
  { blacklist, statuses }: Outside,
): Omit<Risk, "id" | "invoice">[] {
  // Las notas de crédito de un proveedor de la lista restan de lo que está en juego.
  const credit = v.group === "credit";
  if (v.group !== "pue" && v.group !== "ppd" && v.group !== "noMethod" && !credit) return [];
  const sign = credit ? -1 : 1;
  const found: Omit<Risk, "id" | "invoice">[] = [];
  const whole = { deduction: sign * (v.subtotal - v.discount), vat: sign * v.vat };

  const cancelled = statuses.get(v.uuid);
  if (cancelled) {
    // Lo demás ya no importa. Una nota de crédito cancelada tampoco resta.
    if (direction === "issued" || credit) return [];
    const when = cancelled === UNKNOWN_DATE ? "" : ` el ${day(cancelled)}`;
    return [{ kind: "cancelled", ...whole, detail: `Se canceló${when}, según los metadatos del SAT` }];
  }

  if (direction === "received") {
    const standing = blacklist?.people.get(v.issuer);
    if (standing) {
      const since = standing.date ? ` desde el ${day(standing.date)}` : "";
      const cleared = standing.cleared ? ". También tiene una resolución a su favor: confírmalo en el SAT" : "";
      if (standing.status === "final")
        found.push({ kind: "blacklisted", ...whole, detail: `Está como definitivo en la lista 69-B${since}${cleared}` });
      else found.push({ kind: "alleged", ...whole, detail: `Está como presunto en la lista 69-B${since}: aún puede aclararlo${cleared}` });
    }
    if (credit) return found;
    const inCash = v.form === CASH ? v.total : (settled?.cash ?? 0);
    if (v.fuel && inCash > 0) found.push({ kind: "fuelCash", ...whole, detail: `Combustible pagado en efectivo por $${money(inCash)}` });
    else if (inCash > CASH_LIMIT) found.push({ kind: "cash", ...whole, detail: `Pagada en efectivo por $${money(inCash)}` });
  }

  if (v.group === "ppd" && v.uuid && v.rawTotal > 0) {
    const amount = settled?.amount ?? 0;
    if (v.rawTotal - amount > SETTLED_WITHIN) {
      const missing = 1 - amount / v.rawTotal;
      const detail = amount
        ? `Sus complementos cubren ${Math.floor((amount / v.rawTotal) * 100)} % de la factura`
        : "No encontré su complemento de pago en estos archivos";
      // Lo que depende del pago es el IVA (LIVA 5, fracción III). La deducción no siempre.
      found.push({ kind: "unsettled", deduction: 0, vat: Math.round(v.vat * missing), detail });
    }
  }
  return found;
}

const emptySum = (): Sum => ({ count: 0, deduction: 0, vat: 0 });
function addTo(sum: Sum, { deduction, vat }: { deduction: number; vat: number }, counts: boolean): void {
  if (counts) sum.count++;
  sum.deduction += deduction;
  sum.vat += vat;
}

export function findRisks(invoices: Invoice[], direction: Direction, settled: Map<string, Settled>, outside: Outside): Risks {
  const byKind = Object.fromEntries(RISK_KINDS.map((kind) => [kind, emptySum()])) as Record<RiskKind, Sum>;
  const result: Risks = { items: [], byKind, lost: emptySum(), lostByIssuer: new Map() };
  for (const v of invoices) {
    const credit = v.group === "credit";
    const sign = credit ? -1 : 1;
    const found = check(v, direction, settled.get(v.uuid), outside);
    for (const risk of found) {
      result.items.push({ ...risk, id: `${v.id}-${risk.kind}`, invoice: v });
      addTo(byKind[risk.kind], risk, !credit);
    }
    if (!found.some(({ kind }) => RISK_LEVEL[kind] === "lost")) continue;
    addTo(result.lost, { deduction: sign * (v.subtotal - v.discount), vat: sign * v.vat }, !credit);
    if (!outside.statuses.get(v.uuid)) result.lostByIssuer.set(v.issuer, (result.lostByIssuer.get(v.issuer) ?? 0) + sign * v.total);
  }
  result.items.sort(
    (a, b) =>
      RISK_KINDS.indexOf(a.kind) - RISK_KINDS.indexOf(b.kind) || b.deduction + b.vat - a.deduction - a.vat || a.invoice.id - b.invoice.id,
  );
  return result;
}
