import { useState } from "react";
import { estimate, parsePesos } from "../data/estimate.ts";
import type { Estimate } from "../data/estimate.ts";
import { FLAT_RATE_YEAR } from "../data/flat-rate.ts";
import { HowToChoose, pesos } from "./flat-rate.tsx";

const FIELDS = [
  { id: "collected", label: "¿Cuánto cobras al mes, sin IVA?", hint: "El promedio de lo que de verdad te pagan, no de lo que facturas." },
  {
    id: "withheldOn",
    label: "De eso, ¿cuánto te pagan empresas que te retienen IVA?",
    hint: "También sin IVA. Lo ves en tus facturas como IVA retenido. Si nadie te retiene, pon 0.",
  },
  {
    id: "credited",
    label: "¿Cuánto IVA acreditas de tus gastos al mes?",
    hint: "Solo el IVA: en una compra de $1,160 son $160. Si no acreditas nada, pon 0.",
  },
] as const;
type FieldId = (typeof FIELDS)[number]["id"];
type Answers = Record<FieldId, string>;

function problemOf(id: FieldId, answers: Answers): string | null {
  const amount = parsePesos(answers[id]);
  if (amount === null) {
    return answers[id].trim() ? "Escribe solo la cantidad, como 25,000 o 25000.50." : null;
  }
  if (id === "collected" && amount === 0) {
    return "Tiene que ser mayor a 0.";
  }
  const collected = parsePesos(answers.collected);
  return id === "withheldOn" && collected && amount > collected ? "No puede ser más de lo que cobras en total." : null;
}

function estimateFrom(answers: Answers): Estimate | null {
  const [collected, withheldOn, credited] = [parsePesos(answers.collected), parsePesos(answers.withheldOn), parsePesos(answers.credited)];
  const isReady = collected !== null && withheldOn !== null && credited !== null && FIELDS.every(({ id }) => !problemOf(id, answers));
  return isReady ? estimate({ collected, withheldOn, credited }) : null;
}

/** Below zero it isn't paid: it's in your favor. */
const payment = (cents: number) => (cents < 0 ? `${pesos(-cents)} a favor` : pesos(cents));

function headline({ best, difference }: Estimate): string {
  if (best === "unclear") {
    return "No es claro si te conviene el 7 %";
  }
  const isExact = pesos(difference.low) === pesos(difference.high);
  const amount = `${isExact ? "" : "al menos "}${pesos(difference.low)}`;
  return best === "flat"
    ? `Te conviene el 7 %: pagarías ${amount} menos de IVA al año`
    : `No te conviene el 7 %: pagarías ${amount} más de IVA al año`;
}

function Result({ result }: { result: Estimate }) {
  const { best, difference, usual, flat, limit, purchases, excess } = result;
  return (
    <>
      <h2>{headline(result)}</h2>
      {best !== "unclear" && <p>Son unos {pesos(difference.low / 12)} al mes.</p>}
      <table className="ledger">
        <caption className="visually-hidden">IVA que pagarías en el año</caption>
        <tbody>
          <tr>
            <th scope="row">
              Como hasta ahora<span className="reason">En el año, ya sin lo que te retienen ni lo que acreditas</span>
            </th>
            <td className="num">{payment(usual.low)}</td>
          </tr>
          <tr>
            <th scope="row">
              Con el 7 %<span className="reason">En el año, ya sin lo que te retienen</span>
            </th>
            <td className="num">{pesos(flat.high)}</td>
          </tr>
        </tbody>
      </table>
      <ul>
        {best === "unclear" && (
          <li>
            {excess > 0
              ? "Depende de si puedes recuperar lo que te retienen de más, y eso no está definido."
              : "Pagarías lo mismo de las dos formas."}
          </li>
        )}
        {best === "flat" && (
          <li>
            {excess > 0 ? "Ya no es seguro que te convenga" : "Deja de convenirte"} si en el año acreditas {pesos(limit)} de IVA o más, el
            de unos {pesos(purchases)} en compras antes de IVA. Si planeas comprar un auto o equipo, cuéntalo.
          </li>
        )}
        {best === "usual" && <li>Te convendría si en el año acreditaras menos de {pesos(limit)} de IVA.</li>}
        {excess > 0 && (
          <li>
            Te retendrían {pesos(excess)} más que el 7 %. La ley no dice si ese excedente se recupera, así que no lo cuento como ahorro.
          </li>
        )}
      </ul>
    </>
  );
}

/** A page of its own, to be shared: whether the 7% pays off, without any invoices. */
export function Calculator() {
  const [answers, setAnswers] = useState<Answers>({ collected: "", withheldOn: "", credited: "" });
  /** Nobody is corrected while still typing for the first time. */
  const [visited, setVisited] = useState<ReadonlySet<FieldId>>(new Set());
  const [isOver] = useState(() => String(new Date().getFullYear()) > FLAT_RATE_YEAR);
  const result = estimateFrom(answers);
  return (
    <>
      <header className="top container">
        <a href="/" className="brand">
          <img src="/icon.svg" alt="" width="28" height="28" />
          Cuadra
        </a>
      </header>
      <main className="calculator container">
        <div className="pitch">
          <h1>¿Te conviene el IVA al 7 %?</h1>
          <p className="lead">
            En {FLAT_RATE_YEAR}, quien está en RESICO puede pagar el 7 % de lo que cobra en vez del IVA de siempre, pero sin acreditar el de
            sus gastos. A tus clientes les sigues cobrando igual.
          </p>
          {isOver && <p className="demo">Esta opción era solo para {FLAT_RATE_YEAR}. Revisa si la ley la renovó.</p>}
        </div>
        <div className="sums">
          <form onSubmit={(event) => event.preventDefault()} noValidate>
            {FIELDS.map(({ id, label, hint }) => {
              const problem = visited.has(id) ? problemOf(id, answers) : null;
              return (
                <div className="field" key={id}>
                  <label htmlFor={id}>{label}</label>
                  <div className="amount">
                    <span aria-hidden="true">$</span>
                    <input
                      id={id}
                      name={id}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={answers[id]}
                      aria-invalid={problem !== null}
                      aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
                      onChange={({ target }) => setAnswers({ ...answers, [id]: target.value })}
                      onBlur={() => answers[id] && setVisited(new Set([...visited, id]))}
                    />
                  </div>
                  {problem && (
                    <p className="problem" id={`${id}-problem`}>
                      {problem}
                    </p>
                  )}
                  <p className="hint" id={`${id}-hint`}>
                    {hint}
                  </p>
                </div>
              );
            })}
          </form>
          <section className="callout flat-rate" aria-label="Resultado" aria-live="polite">
            {result ? <Result result={result} /> : <p>Llena los tres datos y aquí sale cuánto pagarías de cada forma.</p>}
          </section>
        </div>
        <div className="notes">
          <p>
            <a href="/">Compruébalo con tus facturas en Cuadra.</a> Suelta los XML del SAT y abre «IVA del mes»: compara mes por mes, sin
            que salgan de tu equipo.
          </p>
          <p>
            <HowToChoose />
          </p>
          <p>
            Es una estimación: supone que todos los meses son iguales y que todo lo que cobras lleva IVA al 16 %. No sirve si vendes a tasa
            0 % o usas el 8 % de la frontera. Si eres una empresa, el IVA que dejes de acreditar quizá se pueda deducir del ISR, y eso no
            está en la cuenta. Decídelo con tu contador.
          </p>
          <p>Ley de Ingresos {FLAT_RATE_YEAR}, artículo 25, fracción XVIII; RMF 2027, reglas 3.13.38 y 3.13.39.</p>
        </div>
      </main>
    </>
  );
}
