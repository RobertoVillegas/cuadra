import { useState } from "react";
import { estimate, fromDeposits, parsePesos } from "../data/estimate.ts";
import type { AverageMonth, Estimate } from "../data/estimate.ts";
import { FLAT_RATE_YEAR } from "../data/flat-rate.ts";
import { HowToChoose, pesos } from "./flat-rate.tsx";
import { HelpTip } from "./help-tip.tsx";

type Mode = "deposits" | "beforeVat";
type FieldId = "withheld" | "others" | "expenses";
type Answers = Record<FieldId, string>;
type Field = { id: FieldId; label: string; hint: string; helpName: string; help: string; example: string };

const MODES: ReadonlyArray<{ id: Mode; name: string; fields: ReadonlyArray<Field> }> = [
  {
    id: "deposits",
    name: "Lo que me depositan",
    fields: [
      {
        id: "withheld",
        label: "¿Cuánto te depositan al mes las empresas que te retienen IVA?",
        hint: "El promedio de lo que cae en tu cuenta. Si nadie te retiene, pon 0.",
        helpName: "Ayuda sobre retenciones",
        help: "Pasa cuando eres persona física y le cobras honorarios, comisiones o renta a una empresa: te paga menos que el total de la factura y le entrega el resto al SAT.",
        example:
          "facturas $10,000 más IVA y te depositan $10,408.33, porque te retienen $1,066.67 de IVA y $125 de ISR. Escribe 10,408.33.",
      },
      {
        id: "others",
        label: "¿Cuánto te depositan los demás clientes?",
        hint: "Los que te pagan la factura completa. Si no tienes, pon 0.",
        helpName: "Ayuda sobre quien no retiene",
        help: "Las personas físicas, y las empresas que no te retienen. No cuentes préstamos ni traspasos entre tus cuentas.",
        example: "facturas $1,000 más IVA y te depositan $1,160. Escribe 1,160.",
      },
      {
        id: "expenses",
        label: "¿Cuánto gastas al mes en compras con factura, con IVA?",
        hint: "Solo los gastos de tu actividad. Si no tienes, pon 0.",
        helpName: "Ayuda sobre gastos",
        help: "Por ejemplo gasolina, internet, software, equipo o la renta de tu local. No cuentes la gasolina pagada en efectivo ni lo que no lleva IVA, como los sueldos.",
        example: "pagas $1,500 de gasolina con tarjeta y $580 de internet. Escribe 2,080.",
      },
    ],
  },
  {
    id: "beforeVat",
    name: "Montos sin IVA",
    fields: [
      {
        id: "withheld",
        label: "¿Cuánto cobras al mes, sin IVA, a empresas que te retienen IVA?",
        hint: "El promedio de lo que de verdad te pagan, no de lo que facturas. Si nadie te retiene, pon 0.",
        helpName: "Ayuda sobre retenciones",
        help: "Es el subtotal de las facturas en las que aparece IVA retenido. Pasa cuando eres persona física y le cobras honorarios, comisiones o renta a una empresa.",
        example: "la factura dice subtotal $10,000, IVA $1,600 e IVA retenido $1,066.67. Escribe 10,000.",
      },
      {
        id: "others",
        label: "¿Cuánto cobras a los demás clientes, sin IVA?",
        hint: "Si no tienes, pon 0.",
        helpName: "Ayuda sobre quien no retiene",
        help: "Es el subtotal de las facturas en las que no aparece IVA retenido.",
        example: "la factura dice subtotal $1,000, IVA $160 y total $1,160. Escribe 1,000.",
      },
      {
        id: "expenses",
        label: "¿Cuánto IVA acreditas de tus gastos al mes?",
        hint: "Solo el IVA: en una compra de $1,160 son $160. Si no acreditas nada, pon 0.",
        helpName: "Ayuda sobre gastos",
        help: "Es el IVA que aparece en las facturas de lo que compras para tu actividad, como gasolina, internet, software o equipo. El de la gasolina es un poco menos del 16 %: cópialo de la factura. Si la pagaste en efectivo, no cuenta.",
        example: "tu factura de gasolina dice $200 de IVA y la de internet, $80. Escribe 280.",
      },
    ],
  },
];
const EMPTY: Answers = { withheld: "", others: "", expenses: "" };

const isWrong = (text: string) => text.trim() !== "" && parsePesos(text) === null;

/** `null` until the three answers are there. */
function monthFrom(mode: Mode, answers: Answers): AverageMonth | null {
  const [withheld, others, expenses] = [parsePesos(answers.withheld), parsePesos(answers.others), parsePesos(answers.expenses)];
  if (withheld === null || others === null || expenses === null) {
    return null;
  }
  return mode === "deposits"
    ? fromDeposits({ withheld, others, spent: expenses })
    : { collected: withheld + others, withheldOn: withheld, credited: expenses };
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
  const [mode, setMode] = useState<Mode>("deposits");
  /** Each way of answering keeps its own: the same figure means something else in the other. */
  const [allAnswers, setAllAnswers] = useState<Record<Mode, Answers>>({ deposits: EMPTY, beforeVat: EMPTY });
  /** Nobody is corrected while still typing for the first time. */
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [isOver] = useState(() => String(new Date().getFullYear()) > FLAT_RATE_YEAR);
  const answers = allAnswers[mode];
  const fields = MODES.find(({ id }) => id === mode)?.fields ?? [];
  const month = monthFrom(mode, answers);
  const result = month && estimate(month);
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
            <fieldset className="field">
              <legend>¿Qué montos tienes a la mano?</legend>
              <div className="segments">
                {MODES.map(({ id, name }) => (
                  <label key={id}>
                    <input type="radio" name="mode" checked={mode === id} onChange={() => setMode(id)} />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {fields.map(({ id, label, hint, helpName, help, example }) => {
              const isProblem = visited.has(`${mode} ${id}`) && isWrong(answers[id]);
              return (
                <div className="field" key={id}>
                  <div className="asked">
                    <label htmlFor={id}>{label}</label>
                    <HelpTip key={mode} id={`${id}-help`} name={helpName}>
                      <p>{help}</p>
                      <p>
                        <strong>Ejemplo:</strong> {example}
                      </p>
                    </HelpTip>
                  </div>
                  <div className="amount">
                    <span aria-hidden="true">$</span>
                    <input
                      id={id}
                      name={id}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={answers[id]}
                      aria-invalid={isProblem}
                      aria-describedby={isProblem ? `${id}-problem ${id}-hint` : `${id}-hint`}
                      onChange={({ target }) => setAllAnswers({ ...allAnswers, [mode]: { ...answers, [id]: target.value } })}
                      onBlur={() => answers[id] && setVisited(new Set([...visited, `${mode} ${id}`]))}
                    />
                  </div>
                  {isProblem && (
                    <p className="problem" id={`${id}-problem`}>
                      Escribe solo la cantidad, como 25,000 o 25000.50.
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
            {result && <Result result={result} />}
            {result && month && mode === "deposits" && (
              <p>
                Según tus depósitos, cobras unos {pesos(month.collected)} al mes antes de IVA y acreditas unos {pesos(month.credited)} de
                IVA.
              </p>
            )}
            {!result && (
              <p>
                {month
                  ? "Pon cuánto te pagan al mes: con 0 no hay nada que comparar."
                  : "Llena los tres datos y aquí sale cuánto pagarías de cada forma."}
              </p>
            )}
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
            0 % o usas el 8 % de la frontera. Lo que te depositan se convierte como si fueras persona física: te retienen dos terceras
            partes del IVA y 1.25 % de ISR. Si eres una empresa, usa «Montos sin IVA»; además, el IVA que dejes de acreditar quizá se pueda
            deducir del ISR, y eso no está en la cuenta. Decídelo con tu contador.
          </p>
          <p>Ley de Ingresos {FLAT_RATE_YEAR}, artículo 25, fracción XVIII; RMF 2027, reglas 3.13.38 y 3.13.39.</p>
        </div>
      </main>
    </>
  );
}
