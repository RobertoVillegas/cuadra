import type { ReactNode } from "react";
import { money, wholePesos } from "../data/invoice.ts";
import type { FlatRate } from "../data/flat-rate.ts";
import type { Direction } from "../data/summary.ts";
import { vatDue, vatDueWithoutRisk } from "../data/vat.ts";
import type { Vat, VatMonth } from "../data/vat.ts";
import { monthName, plural } from "../data/words.ts";
import { FlatRateNote, FlatRatePanel } from "./flat-rate.tsx";

const signed = (cents: number) => (cents < 0 ? `−${money(-cents)}` : money(cents));
const verdict = (cents: number) => (cents < 0 ? "a favor" : "por pagar");

const MONTH_COLUMNS: Array<{ title: string; value: (month: VatMonth) => number }> = [
  { title: "Cobraste", value: (m) => m.charged - m.heldFromMe },
  { title: "Acreditable", value: (m) => m.paid - m.heldByMe + m.heldBefore },
  { title: "Si acreditas todo", value: vatDue },
];

function Months({ months, onPick }: { months: Array<VatMonth>; onPick: (month: string) => void }) {
  return (
    <table className="ledger months">
      <thead>
        <tr>
          <th scope="col">Mes</th>
          {[...MONTH_COLUMNS.map(({ title }) => title), "En riesgo", "Sin el riesgo"].map((title) => (
            <th key={title} scope="col" className="num">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {months.map((month) => (
          <tr key={month.month}>
            <th scope="row">
              <button type="button" className="link" onClick={() => onPick(month.month)}>
                {monthName(month.month)}
              </button>
            </th>
            {MONTH_COLUMNS.map(({ title, value }) => (
              <td key={title} className="num" data-label={title}>
                {signed(value(month))}
              </td>
            ))}
            <td className={month.atRisk ? "num off" : "num"} data-label="En riesgo">
              {month.atRisk !== 0 && signed(month.atRisk)}
            </td>
            <td className="num strong" data-label="Sin el riesgo">
              {signed(vatDueWithoutRisk(month))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Step = { name: string; reason?: string; sign: "+" | "−" | "="; cents: number; tone?: "sum" | "risk" | "result" };

/** The calculation, one line at a time. Withholdings only show up when there are any. */
function stepsOf(month: VatMonth): Array<Step> {
  const { charged, heldFromMe, paid, heldByMe, heldBefore, atRisk, riskCount } = month;
  const withholdings: Array<Step> = [
    { name: "IVA que te retuvieron", reason: "Ya lo pagó tu cliente por ti", sign: "−", cents: heldFromMe },
    { name: "IVA que retuviste", reason: "Se paga aparte y se acredita hasta el mes siguiente", sign: "+", cents: heldByMe },
    {
      name: "IVA que retuviste el mes anterior",
      reason: "Se acredita ahora, si ya lo pagaste al SAT",
      sign: "−",
      cents: heldBefore,
    },
  ];
  const [fromMe, ...byMe] = withholdings.map((step) => (step.cents === 0 ? [] : [step]));
  return [
    { name: "IVA que cobraste", reason: "Tus facturas PUE del mes y los pagos que recibiste en él", sign: "+", cents: charged },
    ...(fromMe ?? []),
    { name: "IVA que pagaste", reason: "Facturas PUE del mes y los pagos que hiciste en él", sign: "−", cents: paid },
    ...byMe.flat(),
    { name: "Si acreditas todo", sign: "=", cents: vatDue(month), tone: "sum" },
    {
      name: "IVA en riesgo",
      reason: riskCount
        ? plural(riskCount, "factura que quizá no puedas acreditar", "facturas que quizá no puedas acreditar")
        : "Ninguna factura de este mes",
      sign: "+",
      cents: atRisk,
      tone: "risk",
    },
    { name: "Sin lo que está en riesgo", sign: "=", cents: vatDueWithoutRisk(month), tone: "result" },
  ];
}

function Statement({ month, onBack, children }: { month: VatMonth; onBack: () => void; children: ReactNode }) {
  const due = vatDueWithoutRisk(month);
  return (
    <>
      <button type="button" className="link" onClick={onBack}>
        Ver todos los meses
      </button>
      <h2 className="verdict-line">
        ${wholePesos(Math.abs(due))} de IVA {verdict(due)}
        {month.atRisk > 0 && ", sin contar lo que está en riesgo"}
      </h2>
      <div className="split">
        <table className="ledger statement">
          <caption className="visually-hidden">IVA de {monthName(month.month)}</caption>
          <tbody>
            {stepsOf(month).map(({ name, reason, sign, cents, tone }) => (
              <tr key={name} className={tone && `is-${tone}`}>
                <th scope="row">
                  {name}
                  {reason && <span className="reason">{reason}</span>}
                </th>
                <td className="sign">{sign}</td>
                <td className={tone === "risk" && cents ? "num off" : "num"}>
                  {signed(cents)}
                  {sign === "=" && <span className="reason">{verdict(cents)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {children}
      </div>
    </>
  );
}

type Props = {
  vat: Vat;
  /** Empty for all of them. */
  month: string;
  counts: Record<Direction, number>;
  hasList: boolean;
  hasMetadata: boolean;
  /** `null` outside of RESICO, where there's nothing to choose. */
  flatRate: FlatRate | null;
  onPick: (month: string) => void;
};

function Notes({ vat, month, hasList, hasMetadata, flatRate }: Omit<Props, "counts" | "onPick">) {
  const { months, looseNotes, unknownPayments } = vat;
  const current = months.find((entry) => entry.month === month);
  const unchecked = [!hasList && "si tus proveedores están en la lista 69-B", !hasMetadata && "qué facturas se cancelaron"].filter(Boolean);
  const isAnyInFavor = months.some((m) => vatDue(m) < 0 || vatDueWithoutRisk(m) < 0);
  return (
    <div className="notes">
      {!month && isAnyInFavor && <p>Lo negativo es IVA a favor.</p>}
      {current && flatRate && <FlatRateNote month={current} />}
      <p>
        Es una estimación. Una PUE cuenta en el mes en que se emite, y una PPD, cuando se paga según su complemento. No incluye saldos a
        favor de otros meses, importaciones ni gastos que solo se acreditan en parte.
      </p>
      {unchecked.length > 0 && <p>En el riesgo falta revisar {unchecked.join(" y ")}.</p>}
      {looseNotes > 0 && (
        <p>
          {plural(
            looseNotes,
            "nota de crédito no dice a qué factura se refiere, o esa factura no está aquí. La resté completa.",
            "notas de crédito no dicen a qué factura se refieren, o esa factura no está aquí. Las resté completas.",
          )}
        </p>
      )}
      {unknownPayments > 0 && (
        <p>
          {plural(
            unknownPayments,
            "pago no desglosa su IVA y falta su factura, así que no se cuenta.",
            "pagos no desglosan su IVA y falta su factura, así que no se cuentan.",
          )}
        </p>
      )}
    </div>
  );
}

export function VatPanel({ vat, month, counts, hasList, hasMetadata, flatRate, onPick }: Props) {
  const current = vat.months.find((entry) => entry.month === month);
  if (vat.months.length === 0 || (month && !current)) {
    return <p className="blank">No hay IVA cobrado ni pagado en esta selección.</p>;
  }
  const notes = <Notes vat={vat} month={month} hasList={hasList} hasMetadata={hasMetadata} flatRate={flatRate} />;
  return (
    <div className="vat">
      {counts.issued === 0 && <p className="alert">No hay facturas emitidas por este RFC: falta todo el IVA que cobraste.</p>}
      {counts.received === 0 && <p className="alert">No hay facturas recibidas por este RFC: falta todo el IVA que pagaste.</p>}
      {current ? (
        <Statement month={current} onBack={() => onPick("")}>
          {notes}
        </Statement>
      ) : (
        <>
          {flatRate && <FlatRatePanel flatRate={flatRate} />}
          <Months months={vat.months} onPick={onPick} />
          {notes}
        </>
      )}
    </div>
  );
}
