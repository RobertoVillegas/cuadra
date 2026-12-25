import { isStale } from "../data/blacklist.ts";
import { money } from "../data/invoice.ts";
import { RISK_LEVEL } from "../data/risk.ts";
import type { RiskKind, Risks, Sum } from "../data/risk.ts";
import type { Direction } from "../data/summary.ts";
import { integer, longDate, RISK_NAME, RISK_REASON } from "../data/words.ts";
import type { BlacklistState } from "./use-blacklist.ts";

/** Contra qué se revisó el estatus: cuántas facturas de la selección venían en los metadatos. */
export type StatusCheck = { loaded: boolean; checked: number; total: number };

const NEEDS_LIST = new Set<RiskKind>(["blacklisted", "alleged"]);
const ROWS: Record<Direction, Array<RiskKind>> = {
  received: ["cancelled", "blacklisted", "cash", "fuelCash", "unsettled", "alleged"],
  issued: ["unsettled"],
};

function Row({ kind, sum, checked, reason }: { kind: RiskKind; sum: Sum; checked: boolean; reason: string }) {
  const lost = RISK_LEVEL[kind] === "lost";
  return (
    <tr className={sum.count ? undefined : "is-clear"}>
      <th scope="row">
        {RISK_NAME[kind]}
        <span className="reason">{reason}</span>
      </th>
      {checked ? (
        <>
          <td className="num" data-label="Facturas">
            {sum.count ? integer.format(sum.count) : "Ninguna"}
          </td>
          <td className={lost && sum.count ? "num off" : "num"} data-label="Deducción">
            {sum.deduction ? money(sum.deduction) : ""}
          </td>
          <td className={lost && sum.count ? "num off" : "num"} data-label="IVA">
            {sum.vat ? money(sum.vat) : ""}
          </td>
        </>
      ) : (
        <td className="num" colSpan={3} data-label="Facturas">
          Sin revisar
        </td>
      )}
    </tr>
  );
}

type Props = { risks: Risks; direction: Direction; list: BlacklistState; status: StatusCheck };

/** Lo primero que se ve: cuánto dinero está en juego y por qué. */
export function RiskTable({ risks, direction, list, status }: Props) {
  const { byKind, lost } = risks;
  const kinds = ROWS[direction];
  const repeated = kinds.filter((k) => RISK_LEVEL[k] === "lost").reduce((sum, k) => sum + byKind[k].count, 0) > lost.count;
  const checked = (kind: RiskKind) => (kind === "cancelled" ? status.checked > 0 : typeof list === "object" || !NEEDS_LIST.has(kind));
  const row = (kind: RiskKind) => (
    <Row
      key={kind}
      kind={kind}
      sum={byKind[kind]}
      checked={checked(kind)}
      reason={
        direction === "issued"
          ? "Lo emites tú cuando te pagan una factura PPD"
          : kind === "cancelled" && !checked(kind)
            ? "El XML no lo dice. Suelta también los metadatos del SAT"
            : RISK_REASON[kind]
      }
    />
  );
  return (
    <section aria-labelledby="risk-title">
      <h2 id="risk-title" className="verdict-line">
        {direction === "issued" ? (
          "Complementos de pago por emitir"
        ) : lost.count ? (
          <>
            <span className="off">${money(lost.deduction)}</span> de deducciones y <span className="off">${money(lost.vat)}</span> de IVA en
            riesgo
          </>
        ) : (
          "No encontré deducciones en riesgo"
        )}
      </h2>
      <table className="ledger risks">
        <thead>
          <tr>
            <th scope="col">Pesos mexicanos</th>
            <th scope="col" className="num">
              Facturas
            </th>
            <th scope="col" className="num">
              Deducción
            </th>
            <th scope="col" className="num">
              IVA
            </th>
          </tr>
        </thead>
        {direction === "received" && (
          <tbody>
            <tr className="group">
              <th scope="rowgroup" colSpan={4}>
                En riesgo: como están, normalmente no se deducen
              </th>
            </tr>
            {kinds.filter((k) => RISK_LEVEL[k] === "lost").map(row)}
          </tbody>
        )}
        <tbody>
          {direction === "received" && (
            <tr className="group">
              <th scope="rowgroup" colSpan={4}>
                Por resolver: todavía estás a tiempo
              </th>
            </tr>
          )}
          {kinds.filter((k) => RISK_LEVEL[k] === "pending").map(row)}
        </tbody>
      </table>
      <div className="notes">
        {repeated && <p>Hay facturas con más de un problema. En el total de arriba cuentan una sola vez.</p>}
        {status.checked > 0 && status.checked < status.total && (
          <p>
            Los metadatos cubren {integer.format(status.checked)} de {integer.format(status.total)} facturas. De las demás no sé si se
            cancelaron.
          </p>
        )}
        {status.loaded && status.checked === 0 && <p>Los metadatos que soltaste son de otras facturas o de otro periodo.</p>}
        {direction === "received" && typeof list === "object" && (
          <p>
            Lista 69-B del SAT con corte al {longDate(list.cutoff)}.
            {isStale(list) && <strong> Ya tiene más de dos meses: confirma en el portal del SAT.</strong>}
          </p>
        )}
        {direction === "received" && list === "failed" && (
          <p className="off">
            No se pudo cargar la lista 69-B, así que no revisé a tus proveedores. Recarga la página para intentarlo otra vez.
          </p>
        )}
        {byKind.unsettled.count > 0 && (
          <p>Suelta también los meses siguientes: el complemento de pago suele llegar después que la factura.</p>
        )}
        <p>Son reglas generales sobre lo que dice el XML. Antes de corregir algo, revísalo con tu contador.</p>
      </div>
    </section>
  );
}
