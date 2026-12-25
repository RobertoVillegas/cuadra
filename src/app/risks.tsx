import { useRef, useState } from "react";
import { isStale } from "../data/blacklist.ts";
import type { SupplierDeadline } from "../data/deadline.ts";
import { money, wholePesos } from "../data/invoice.ts";
import { RISK_KINDS, RISK_LEVEL } from "../data/risk.ts";
import type { RiskKind, Risks, Sum } from "../data/risk.ts";
import type { Direction } from "../data/summary.ts";
import { count, longDate, RISK_NAME, RISK_REASON } from "../data/words.ts";
import { Deadlines } from "./deadlines.tsx";
import { RiskList } from "./lists.tsx";
import type { BlacklistState } from "./use-blacklist.ts";

/** What the SAT metadata covers: how many invoices in the selection show up in it. */
export type StatusCheck = { hasMetadata: boolean; checked: number; total: number };

const LOST_KINDS = RISK_KINDS.filter((kind) => RISK_LEVEL[kind] === "lost");
const PENDING_KINDS: Record<Direction, Array<RiskKind>> = {
  received: RISK_KINDS.filter((kind) => RISK_LEVEL[kind] === "pending"),
  issued: ["unsettled"],
};

function Amounts({ sum, isLost = false }: { sum: Sum; isLost?: boolean }) {
  const className = isLost && sum.count ? "num off" : "num";
  return (
    <>
      <td className="num" data-label="Facturas">
        {sum.count ? count(sum.count) : "Ninguna"}
      </td>
      <td className={className} data-label="Deducción">
        {sum.deduction !== 0 && money(sum.deduction)}
      </td>
      <td className={className} data-label="IVA">
        {sum.vat !== 0 && money(sum.vat)}
      </td>
    </>
  );
}

type RowProps = { kind: RiskKind; sum: Sum; isChecked: boolean; reason: string; onPick: (kind: RiskKind) => void };

function Row({ kind, sum, isChecked, reason, onPick }: RowProps) {
  return (
    <tr className={sum.count ? undefined : "is-clear"}>
      <th scope="row">
        {sum.count ? (
          <button type="button" className="link" onClick={() => onPick(kind)}>
            {RISK_NAME[kind]}
          </button>
        ) : (
          RISK_NAME[kind]
        )}
        <span className="reason">{reason}</span>
      </th>
      {isChecked ? (
        <Amounts sum={sum} isLost={RISK_LEVEL[kind] === "lost"} />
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

/** An invoice with two problems shows up in two rows, so the rows can add up to more than this. */
const LostTotal = ({ lost, hasRepeated }: { lost: Sum; hasRepeated: boolean }) => (
  <tr className="is-net">
    <th scope="row">
      Total en riesgo
      {hasRepeated && <span className="reason">Una factura con varios problemas cuenta una sola vez</span>}
    </th>
    <Amounts sum={lost} isLost />
  </tr>
);

function Verdict({ lost, pending, direction }: { lost: Sum; pending: Sum; direction: Direction }) {
  if (direction === "issued") {
    return pending.count ? "Te faltan complementos de pago por emitir" : "No te falta emitir ningún complemento de pago";
  }
  if (!lost.count) {
    return "No encontré deducciones en riesgo";
  }
  return (
    <>
      <span className="off">${wholePesos(lost.deduction)}</span> de deducciones y <span className="off">${wholePesos(lost.vat)}</span> de
      IVA en riesgo
    </>
  );
}

type Props = { risks: Risks; direction: Direction; list: BlacklistState; status: StatusCheck };

function Notes({ risks: { byKind }, direction, list, status }: Props) {
  const isPurchase = direction === "received";
  return (
    <div className="notes">
      {status.checked > 0 && status.checked < status.total && (
        <p>
          Los metadatos cubren {count(status.checked)} de {count(status.total)} facturas. De las demás no sé si se cancelaron.
        </p>
      )}
      {status.hasMetadata && status.checked === 0 && <p>Los metadatos que soltaste son de otras facturas o de otro periodo.</p>}
      {isPurchase && list === "failed" && (
        <p className="off">
          No se pudo cargar la lista 69-B, así que no revisé a tus proveedores. Recarga la página para intentarlo otra vez.
        </p>
      )}
      {byKind.unsettled.count > 0 && (
        <p>¿Faltan complementos? Suelta también los meses siguientes: suelen llegar después que la factura.</p>
      )}
      {isPurchase && typeof list === "object" && (
        <p>
          Lista 69-B del SAT con corte al {longDate(list.cutoff)}.
          {isStale(list) && <strong> Ya tiene más de dos meses: confirma en el portal del SAT.</strong>}
        </p>
      )}
      <p>Son reglas generales sobre lo que dice el XML. Antes de corregir algo, revísalo con tu contador.</p>
    </div>
  );
}

function RiskTable({ risks, direction, list, status, onPick }: Props & { onPick: (kind: RiskKind) => void }) {
  const { byKind, lost } = risks;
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
    <Row key={kind} kind={kind} sum={byKind[kind]} isChecked={isChecked[kind]} reason={reasonFor(kind)} onPick={onPick} />
  );
  const hasRepeated = LOST_KINDS.reduce((sum, kind) => sum + byKind[kind].count, 0) > lost.count;
  return (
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
          {lost.count > 0 && <LostTotal lost={lost} hasRepeated={hasRepeated} />}
        </tbody>
      )}
      <tbody>
        {direction === "received" && <GroupTitle>Por resolver: todavía estás a tiempo</GroupTitle>}
        {PENDING_KINDS[direction].map(toRow)}
      </tbody>
    </table>
  );
}

type PanelProps = Props & {
  deadlines: Array<SupplierDeadline>;
  today: string;
  onPickDeadline: (rfc: string) => void;
};

/** How much money is at stake, what can still be done, why, and in which invoices. */
export function RiskPanel({ deadlines, today, onPickDeadline, ...props }: PanelProps) {
  const { risks, direction } = props;
  const [kind, setKind] = useState<RiskKind | null>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const items = kind ? risks.items.filter((risk) => risk.kind === kind) : risks.items;
  const pick = (next: RiskKind) => {
    setKind(next);
    listTitle.current?.focus({ preventScroll: true });
    listTitle.current?.scrollIntoView();
  };
  return (
    <>
      <h2 className="verdict-line">
        <Verdict lost={risks.lost} pending={risks.byKind.unsettled} direction={direction} />
      </h2>
      {deadlines.length > 0 && <Deadlines items={deadlines} today={today} onPick={onPickDeadline} />}
      <div className="split">
        <RiskTable {...props} onPick={pick} />
        <Notes {...props} />
      </div>
      {risks.items.length > 0 && (
        <section className="findings">
          <div className="findings-head">
            <h3 ref={listTitle} tabIndex={-1}>
              {kind ? RISK_NAME[kind] : "Factura por factura"} <span className="count">{count(items.length)}</span>
            </h3>
            {kind && (
              <button type="button" className="link" onClick={() => setKind(null)}>
                Ver todos los riesgos
              </button>
            )}
          </div>
          <RiskList items={items} direction={direction} hasKind={kind === null} />
        </section>
      )}
    </>
  );
}
