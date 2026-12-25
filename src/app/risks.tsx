import { isStale } from "../data/blacklist.ts";
import { money } from "../data/invoice.ts";
import { RISK_KINDS, RISK_LEVEL } from "../data/risk.ts";
import type { RiskKind, Risks, Sum } from "../data/risk.ts";
import type { Direction } from "../data/summary.ts";
import { count, longDate, RISK_NAME, RISK_REASON } from "../data/words.ts";
import type { BlacklistState } from "./use-blacklist.ts";

/** What the SAT metadata covers: how many invoices in the selection show up in it. */
export type StatusCheck = { hasMetadata: boolean; checked: number; total: number };

const LOST_KINDS = RISK_KINDS.filter((kind) => RISK_LEVEL[kind] === "lost");
const PENDING_KINDS: Record<Direction, Array<RiskKind>> = {
  received: RISK_KINDS.filter((kind) => RISK_LEVEL[kind] === "pending"),
  issued: ["unsettled"],
};

type RowProps = { kind: RiskKind; sum: Sum; isChecked: boolean; reason: string };

function Row({ kind, sum, isChecked, reason }: RowProps) {
  const amountClass = RISK_LEVEL[kind] === "lost" && sum.count ? "num off" : "num";
  return (
    <tr className={sum.count ? undefined : "is-clear"}>
      <th scope="row">
        {RISK_NAME[kind]}
        <span className="reason">{reason}</span>
      </th>
      {isChecked ? (
        <>
          <td className="num" data-label="Facturas">
            {sum.count ? count(sum.count) : "Ninguna"}
          </td>
          <td className={amountClass} data-label="Deducción">
            {sum.deduction !== 0 && money(sum.deduction)}
          </td>
          <td className={amountClass} data-label="IVA">
            {sum.vat !== 0 && money(sum.vat)}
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

const GroupTitle = ({ children }: { children: string }) => (
  <tr className="group">
    <th scope="rowgroup" colSpan={4}>
      {children}
    </th>
  </tr>
);

function Verdict({ lost, direction }: { lost: Sum; direction: Direction }) {
  if (direction === "issued") {
    return "Complementos de pago por emitir";
  }
  if (!lost.count) {
    return "No encontré deducciones en riesgo";
  }
  return (
    <>
      <span className="off">${money(lost.deduction)}</span> de deducciones y <span className="off">${money(lost.vat)}</span> de IVA en
      riesgo
    </>
  );
}

type Props = { risks: Risks; direction: Direction; list: BlacklistState; status: StatusCheck };

function Notes({ risks: { byKind, lost }, direction, list, status }: Props) {
  const isPurchase = direction === "received";
  const hasRepeated = LOST_KINDS.reduce((sum, kind) => sum + byKind[kind].count, 0) > lost.count;
  return (
    <div className="notes">
      {hasRepeated && <p>Hay facturas con más de un problema. En el total de arriba cuentan una sola vez.</p>}
      {status.checked > 0 && status.checked < status.total && (
        <p>
          Los metadatos cubren {count(status.checked)} de {count(status.total)} facturas. De las demás no sé si se cancelaron.
        </p>
      )}
      {status.hasMetadata && status.checked === 0 && <p>Los metadatos que soltaste son de otras facturas o de otro periodo.</p>}
      {isPurchase && typeof list === "object" && (
        <p>
          Lista 69-B del SAT con corte al {longDate(list.cutoff)}.
          {isStale(list) && <strong> Ya tiene más de dos meses: confirma en el portal del SAT.</strong>}
        </p>
      )}
      {isPurchase && list === "failed" && (
        <p className="off">
          No se pudo cargar la lista 69-B, así que no revisé a tus proveedores. Recarga la página para intentarlo otra vez.
        </p>
      )}
      {byKind.unsettled.count > 0 && (
        <p>Suelta también los meses siguientes: el complemento de pago suele llegar después que la factura.</p>
      )}
      <p>Son reglas generales sobre lo que dice el XML. Antes de corregir algo, revísalo con tu contador.</p>
    </div>
  );
}

/** The first thing shown: how much money is at stake, and why. */
export function RiskTable(props: Props) {
  const { risks, direction, list, status } = props;
  const isChecked: Record<RiskKind, boolean> = {
    cancelled: status.checked > 0,
    blacklisted: typeof list === "object",
    alleged: typeof list === "object",
    cash: true,
    fuelCash: true,
    unsettled: true,
  };
  const reasonFor = (kind: RiskKind) => {
    if (direction === "issued") {
      return "Lo emites tú cuando te pagan una factura PPD";
    }
    return kind === "cancelled" && !isChecked.cancelled ? "El XML no lo dice. Suelta también los metadatos del SAT" : RISK_REASON[kind];
  };
  const toRow = (kind: RiskKind) => (
    <Row key={kind} kind={kind} sum={risks.byKind[kind]} isChecked={isChecked[kind]} reason={reasonFor(kind)} />
  );
  return (
    <section aria-labelledby="risk-title">
      <h2 id="risk-title" className="verdict-line">
        <Verdict lost={risks.lost} direction={direction} />
      </h2>
      <table className="ledger risks">
        <thead>
          <tr>
            <th scope="col">Pesos mexicanos</th>
            {["Facturas", "Deducción", "IVA"].map((title) => (
              <th key={title} scope="col" className="num">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        {direction === "received" && (
          <tbody>
            <GroupTitle>En riesgo: como están, normalmente no se deducen</GroupTitle>
            {LOST_KINDS.map(toRow)}
          </tbody>
        )}
        <tbody>
          {direction === "received" && <GroupTitle>Por resolver: todavía estás a tiempo</GroupTitle>}
          {PENDING_KINDS[direction].map(toRow)}
        </tbody>
      </table>
      <Notes {...props} />
    </section>
  );
}
