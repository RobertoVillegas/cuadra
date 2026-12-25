import { money } from "../data/invoice.ts";
import { vatDue, vatDueWithoutRisk } from "../data/vat.ts";
import type { Vat, VatMonth } from "../data/vat.ts";
import { monthName, plural } from "../data/words.ts";

const signed = (cents: number) => (cents < 0 ? `−${money(-cents)}` : money(cents));
const verdict = (cents: number) => (cents < 0 ? "a favor" : "por pagar");

function Months({ months, onPick }: { months: Array<VatMonth>; onPick: (month: string) => void }) {
  return (
    <table className="ledger months">
      <thead>
        <tr>
          <th scope="col">Mes</th>
          <th scope="col" className="num">
            Cobraste
          </th>
          <th scope="col" className="num">
            Acreditable
          </th>
          <th scope="col" className="num">
            Si acreditas todo
          </th>
          <th scope="col" className="num">
            En riesgo
          </th>
          <th scope="col" className="num">
            Sin el riesgo
          </th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.month}>
            <th scope="row">
              <button type="button" className="link" onClick={() => onPick(m.month)}>
                {monthName(m.month)}
              </button>
            </th>
            <td className="num" data-label="Cobraste">
              {signed(m.charged - m.heldFromMe)}
            </td>
            <td className="num" data-label="Acreditable">
              {signed(m.paid - m.heldByMe + m.heldBefore)}
            </td>
            <td className="num" data-label="Si acreditas todo">
              {signed(vatDue(m))}
            </td>
            <td className={m.atRisk ? "num off" : "num"} data-label="En riesgo">
              {m.atRisk ? signed(m.atRisk) : ""}
            </td>
            <td className="num strong" data-label="Sin el riesgo">
              {signed(vatDueWithoutRisk(m))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Step = { name: string; reason: string; sign: "+" | "−" | "="; cents: number; tone?: "sum" | "risk" | "result" };

function steps(m: VatMonth): Array<Step> {
  const all: Array<Step | false> = [
    { name: "IVA que cobraste", reason: "Tus facturas PUE del mes y los pagos que recibiste en él", sign: "+", cents: m.charged },
    m.heldFromMe !== 0 && { name: "IVA que te retuvieron", reason: "Ya lo pagó tu cliente por ti", sign: "−", cents: m.heldFromMe },
    { name: "IVA que pagaste", reason: "Facturas PUE del mes y los pagos que hiciste en él", sign: "−", cents: m.paid },
    m.heldByMe !== 0 && {
      name: "IVA que retuviste",
      reason: "Se paga aparte y se acredita hasta el mes siguiente",
      sign: "+",
      cents: m.heldByMe,
    },
    m.heldBefore !== 0 && {
      name: "IVA que retuviste el mes anterior",
      reason: "Se acredita ahora, si ya lo pagaste al SAT",
      sign: "−",
      cents: m.heldBefore,
    },
    { name: "Si acreditas todo", reason: "", sign: "=", cents: vatDue(m), tone: "sum" },
    {
      name: "IVA en riesgo",
      reason: plural(m.riskCount, "factura que quizá no puedas acreditar", "facturas que quizá no puedas acreditar"),
      sign: "+",
      cents: m.atRisk,
      tone: "risk",
    },
    { name: "Sin lo que está en riesgo", reason: "", sign: "=", cents: vatDueWithoutRisk(m), tone: "result" },
  ];
  return all.filter((step) => step !== false);
}

function Statement({ month }: { month: VatMonth }) {
  const safe = vatDueWithoutRisk(month);
  return (
    <>
      <h3 className="verdict-line">
        <span className="figure">${money(Math.abs(safe))}</span> de IVA {verdict(safe)}
        {month.atRisk > 0 && ", sin contar lo que está en riesgo"}
      </h3>
      <table className="ledger statement">
        <caption className="visually-hidden">IVA de {monthName(month.month)}</caption>
        <tbody>
          {steps(month).map(({ name, reason, sign, cents, tone }) => (
            <tr key={name} className={tone && `is-${tone}`}>
              <th scope="row">
                {name}
                {reason && <span className="reason">{reason}</span>}
              </th>
              <td className={tone === "risk" && cents ? "num off" : "num"}>
                <span className="sign">{sign}</span> {signed(cents)}
                {sign === "=" && <span className="reason">{verdict(cents)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

type Props = {
  vat: Vat;
  /** Vacío: todos los meses. */
  month: string;
  issued: number;
  received: number;
  unchecked: { list: boolean; status: boolean };
  onPick: (month: string) => void;
};

export function VatPanel({ vat, month, issued, received, unchecked, onPick }: Props) {
  const current = vat.months.find((m) => m.month === month);
  const missing = [unchecked.list && "si tus proveedores están en la lista 69-B", unchecked.status && "qué facturas se cancelaron"].filter(
    Boolean,
  );
  if (!vat.months.length || (month && !current)) {
    return <p className="blank">No hay IVA cobrado ni pagado en esta selección.</p>;
  }
  return (
    <div className="vat">
      {issued === 0 && <p className="alert">No hay facturas emitidas por este RFC: falta todo el IVA que cobraste.</p>}
      {received === 0 && <p className="alert">No hay facturas recibidas por este RFC: falta todo el IVA que pagaste.</p>}
      {current ? <Statement month={current} /> : <Months months={vat.months} onPick={onPick} />}
      <div className="notes">
        {!current && vat.months.some((m) => vatDue(m) < 0 || vatDueWithoutRisk(m) < 0) && <p>Lo negativo es IVA a favor.</p>}
        <p>
          Es una estimación. Una PUE cuenta en el mes en que se emite, y una PPD, cuando se paga según su complemento. No incluye saldos a
          favor de otros meses, importaciones ni gastos que solo se acreditan en parte.
        </p>
        {missing.length > 0 && <p>En el riesgo falta revisar {missing.join(" y ")}.</p>}
        {vat.looseNotes > 0 && (
          <p>
            {plural(vat.looseNotes, "nota de crédito no dice", "notas de crédito no dicen")} a qué factura se refiere
            {vat.looseNotes > 1 && "n"}, o esa factura no está aquí. La{vat.looseNotes > 1 && "s"} resté completa{vat.looseNotes > 1 && "s"}
            .
          </p>
        )}
        {vat.unknownPayments > 0 && (
          <p>
            {plural(vat.unknownPayments, "pago no desglosa", "pagos no desglosan")} su IVA y falta su factura, así que no se cuenta
            {vat.unknownPayments > 1 && "n"}.
          </p>
        )}
      </div>
    </div>
  );
}
