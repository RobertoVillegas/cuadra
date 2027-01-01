import { FLAT_RATE_YEAR, flatDue } from "../data/flat-rate.ts";
import type { Doubt, FlatRate, Range } from "../data/flat-rate.ts";
import { wholePesos } from "../data/invoice.ts";
import type { VatMonth } from "../data/vat.ts";
import { monthName } from "../data/words.ts";

export const pesos = (cents: number) => `${cents < 0 ? "−" : ""}$${wholePesos(Math.abs(cents))}`;
const range = ({ low, high }: Range) => (pesos(low) === pesos(high) ? pesos(low) : `${pesos(low)} a ${pesos(high)}`);
const percent = (fraction: number) => `${(fraction * 100).toFixed(1).replace(/\.0$/, "")} %`;

const DOUBT: Record<Doubt, string> = {
  partial: "Es preliminar: no hay movimientos en los 12 meses. La decisión es por todo el año, así que suelta las facturas que falten.",
  noBase: "Algunas facturas no dicen sobre qué monto se calculó su IVA.",
  border: "Cobras IVA a una tasa menor al 16 %, y no sé si ese estímulo se puede combinar con el 7 %.",
  zeroRate: "Vendes a tasa 0 %, y la ley no aclara si esas ventas también pagan el 7 %.",
  withheld: "Hubo meses en que te retuvieron más del 7 %, y la ley no dice si ese excedente se recupera.",
  risk: "Lo que pagas como hasta ahora depende de si puedes acreditar las facturas en riesgo.",
};

/** What choosing it takes, and what the rules leave open about it. */
export const HowToChoose = () => (
  <>
    Si la eliges, no puedes cambiarla durante el año. Se elige respondiendo «SI» a la pregunta del IVA al 7 % en tu declaración de ISR de
    RESICO. La ley también pide un aviso dentro de los 30 días siguientes a tu primer cobro, y las reglas no dicen si esa respuesta lo
    sustituye: confírmalo.
  </>
);

/** The VAT alone says no, but what a company saves in income tax could make up for it. */
const mayPayOff = ({ best, difference, incomeTaxRelief }: FlatRate) => best === "usual" && incomeTaxRelief > difference.low;

function headline(flatRate: FlatRate): string {
  const { best, difference } = flatRate;
  if (best === "unclear") {
    return "No es claro si te conviene el IVA al 7 %";
  }
  const amount = `${pesos(difference.low) === pesos(difference.high) ? "" : "al menos "}${pesos(difference.low)}`;
  const verdict = `Con el 7 % habrías pagado ${amount} ${best === "flat" ? "menos" : "más"} de IVA`;
  return mayPayOff(flatRate) ? `${verdict}, pero quizá menos ISR` : verdict;
}

const period = ({ first, last }: FlatRate) => (first === last ? `de ${monthName(first)}` : `de ${monthName(first)} a ${monthName(last)}`);

/** Whether someone in RESICO should choose the 7% VAT for the year. It can't be undone, so it never says more than it knows. */
export function FlatRatePanel({ flatRate }: { flatRate: FlatRate }) {
  const { best, base, usual, flat, credited, limit, incomeTaxRelief, doubts } = flatRate;
  const hasRelief = best !== "flat" && incomeTaxRelief > 0;
  return (
    <section className="callout flat-rate" aria-labelledby="flat-rate-title">
      <h2 id="flat-rate-title">{headline(flatRate)}</h2>
      <p>
        En {FLAT_RATE_YEAR}, quien está en RESICO puede pagar el 7 % de lo que cobra, sin acreditar el IVA de sus gastos. Comparé las dos
        formas con tus facturas {period(flatRate)}.
      </p>
      <table className="ledger">
        <tbody>
          <tr>
            <th scope="row">
              Como hasta ahora
              <span className="reason">El IVA que cobraste, menos el que te retuvieron y el que acreditas</span>
            </th>
            <td className="num">{range(usual)}</td>
          </tr>
          <tr>
            <th scope="row">
              Con el 7 %<span className="reason">El 7 % de los {pesos(base)} que cobraste antes de IVA, menos lo que te retuvieron</span>
            </th>
            <td className="num">{range(flat)}</td>
          </tr>
        </tbody>
      </table>
      {best !== "unclear" && (
        <p>
          El IVA que acreditas es el {percent(credited)} de lo que cobras. Contando solo el IVA, el 7 % conviene cuando es menor al{" "}
          {percent(limit)}.
        </p>
      )}
      {(hasRelief || doubts.length > 0) && (
        <ul>
          {hasRelief && (
            <li>
              Como eres una empresa, el IVA que ya no acredites quizá se pueda deducir. Serían hasta {pesos(incomeTaxRelief)} menos de ISR,
              y no están en esta cuenta.
            </li>
          )}
          {doubts.map((doubt) => (
            <li key={doubt}>{DOUBT[doubt]}</li>
          ))}
        </ul>
      )}
      <p className="fine">
        <HowToChoose /> El IVA de equipo o inversiones que compres tampoco se acredita. Es una estimación con lo que ya pasó: decídelo con
        tu contador. (Ley de Ingresos {FLAT_RATE_YEAR}, artículo 25, fracción XVIII; RMF 2027, reglas 3.13.38 y 3.13.39; LISR 28, fracción
        XV)
      </p>
    </section>
  );
}

/** For the months in which the 7% may already be in use. */
export const FlatRateNote = ({ month }: { month: VatMonth }) =>
  month.month.startsWith(FLAT_RATE_YEAR) && <p>Si elegiste pagar el 7 %, este mes serían {range(flatDue(month))}, sin acreditar nada.</p>;
