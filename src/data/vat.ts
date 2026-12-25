import type { Blacklist } from "./blacklist.ts";
import type { Invoice } from "./invoice.ts";
import type { Library } from "./library.ts";
import { CASH, CASH_LIMIT, findRisks, refunded, RISK_LEVEL, settlements } from "./risk.ts";
import type { Settled } from "./risk.ts";

/** El IVA de un mes, en centavos. Cuenta cuando se paga, no cuando se factura (LIVA 1-B). */
export type VatMonth = {
  /** "2025-11". */
  month: string;
  charged: number;
  /** Lo que tus clientes te retuvieron: se resta de lo que cobraste (LIVA 5-D). */
  heldFromMe: number;
  paid: number;
  /** Lo que retuviste a tus proveedores: no se acredita este mes (LIVA 5, fracción IV). */
  heldByMe: number;
  /** Lo que retuviste el mes anterior, que se acredita en este. */
  heldBefore: number;
  /** Parte de lo acreditable que viene de facturas en riesgo. */
  atRisk: number;
  riskCount: number;
};
export type Vat = {
  months: Array<VatMonth>;
  /** Pagos sin desglose de IVA cuya factura no está: no se pudieron contar. */
  unknownPayments: number;
  /** Notas de crédito que no dicen a qué factura se refieren, o esa factura no está: se restaron completas. */
  looseNotes: number;
};

/** Positivo: por pagar. Negativo: a favor. */
export const vatDue = (m: VatMonth): number => m.charged - m.heldFromMe - (m.paid - m.heldByMe + m.heldBefore);
export const vatDueWithoutRisk = (m: VatMonth): number => vatDue(m) + m.atRisk;

function nextMonth(month: string): string {
  const [year, n] = month.split("-").map(Number) as [number, number];
  return n === 12 ? `${year + 1}-01` : `${year}-${String(n + 1).padStart(2, "0")}`;
}

/** Qué parte de una nota de crédito devuelve IVA que ya se había pagado. El resto solo cancela lo que se debía. */
function noteShare(note: Invoice, byUuid: Map<string, Invoice>, settled: Map<string, Settled>): number | null {
  const related = note.related.map((uuid) => byUuid.get(uuid)).filter((v) => v !== undefined);
  const total = related.reduce((sum, v) => sum + v.total, 0);
  if (!total) {
    return null;
  }
  return related.reduce((sum, v) => sum + (v.total / total) * refunded(v, settled.get(v.uuid)), 0);
}

export function vatByMonth({ invoices, statuses }: Library, me: string, blacklist: Blacklist | null): Vat {
  const isCancelled = (v: Invoice) => Boolean(statuses.get(v.uuid));
  const valid = invoices.filter((v) => !isCancelled(v));
  const settled = settlements(valid);
  const byUuid = new Map<string, Invoice>();
  for (const v of invoices) {
    if (v.uuid && v.group !== "payment") {
      byUuid.set(v.uuid, v);
    }
  }

  const received = invoices.filter((v) => v.receiver === me && v.issuer !== me);
  const lost = new Set<Invoice>();
  for (const { kind, invoice } of findRisks(received, "received", settled, { blacklist, statuses }).items) {
    if (RISK_LEVEL[kind] === "lost") {
      lost.add(invoice);
    }
  }

  const months = new Map<string, VatMonth>();
  const at = (month: string): VatMonth => {
    let entry = months.get(month);
    if (!entry) {
      entry = { month, charged: 0, heldFromMe: 0, paid: 0, heldByMe: 0, heldBefore: 0, atRisk: 0, riskCount: 0 };
      months.set(month, entry);
    }
    return entry;
  };
  const charge = (month: string, vat: number, held: number) => {
    const m = at(month);
    m.charged += vat;
    m.heldFromMe += held;
  };
  /** Meses con movimiento propio: el siguiente a una retención no cuenta por sí solo. */
  const active = new Set<string>();
  const pay = (month: string, vat: number, held: number, risky: boolean) => {
    const m = at(month);
    m.paid += vat;
    m.heldByMe += held;
    if (risky) {
      m.atRisk += vat - held;
      if (vat > 0) {
        m.riskCount++;
      }
    }
    if (!held) {
      return;
    }
    const next = at(nextMonth(month));
    next.heldBefore += held;
    if (risky) {
      next.atRisk += held;
    }
  };

  const result: Vat = { months: [], unknownPayments: 0, looseNotes: 0 };
  for (const v of invoices) {
    const mine = v.issuer === me;
    if (!mine && v.receiver !== me) {
      continue;
    }
    const cancelled = isCancelled(v);
    // Lo que cancelaste ya no causa IVA. Lo que te cancelaron sí se enseña, como riesgo.
    if (cancelled && (mine || v.group === "credit")) {
      continue;
    }
    const add = (month: string, vat: number, held: number, risky: boolean) => {
      if (!vat && !held) {
        return;
      }
      active.add(month);
      if (mine) {
        charge(month, vat, held);
      } else {
        pay(month, vat, held, risky);
      }
    };
    const month = v.date.slice(0, 7);

    if (v.group === "pue" || v.group === "noMethod") {
      add(month, v.vat, v.heldVat, lost.has(v));
    } else if (v.group === "credit") {
      const share = noteShare(v, byUuid, settled);
      if (share === null) {
        result.looseNotes++;
      }
      add(month, -Math.round(v.vat * (share ?? 1)), -Math.round(v.heldVat * (share ?? 1)), lost.has(v));
    } else if (v.group === "payment") {
      for (const part of v.settles) {
        const invoice = byUuid.get(part.uuid);
        let { vat, held } = part;
        if (vat === null || held === null) {
          // Los complementos 1.0 no desglosan el IVA: se toma en proporción de la factura.
          if (!invoice?.rawTotal) {
            result.unknownPayments++;
            continue;
          }
          const share = part.amount / invoice.rawTotal;
          vat = Math.round(invoice.vat * share);
          held = Math.round(invoice.heldVat * share);
        }
        const risky =
          cancelled ||
          (invoice
            ? lost.has(invoice)
            : blacklist?.people.get(v.issuer)?.status === "final" || (part.form === CASH && part.pesos > CASH_LIMIT));
        add(part.date.slice(0, 7) || month, vat, held, risky);
      }
    }
  }
  result.months = [...months.values()].filter((m) => active.has(m.month)).toSorted((a, b) => (a.month < b.month ? -1 : 1));
  return result;
}
