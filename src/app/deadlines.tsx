import { daysBetween } from "../data/deadline.ts";
import type { SupplierDeadline, Term } from "../data/deadline.ts";
import { money } from "../data/invoice.ts";
import { countdown, longDate, plural, shortDate } from "../data/words.ts";
import { PartyName } from "./party.tsx";

function DateCell({ label, date, today }: { label: string; date: string; today: string }) {
  const days = daysBetween(today, date);
  return (
    <td className={days < 0 ? "is-past" : undefined} data-label={label}>
      <time dateTime={date}>{longDate(date)}</time>
      <span className="reason">{countdown(days)}</span>
    </td>
  );
}

const TermCells = ({ term, today }: { term: Term | null; today: string }) =>
  term ? (
    <>
      <DateCell label="Para corregir" date={term.correct} today={today} />
      <DateCell label="Para demostrar" date={term.prove} today={today} />
    </>
  ) : (
    <td colSpan={2} data-label="Plazo">
      Empieza cuando salga en el Diario Oficial
      <span className="reason">Al corte solo estaba en el portal del SAT</span>
    </td>
  );

type Props = { items: Array<SupplierDeadline>; today: string; onPick: (rfc: string) => void };

/** Blacklisted suppliers whose 30 days haven't run out: the one risk where every day counts. */
export function Deadlines({ items, today, onPick }: Props) {
  return (
    <section className="callout deadlines" aria-labelledby="deadlines-title">
      <h3 id="deadlines-title">Todavía estás a tiempo con {plural(items.length, "proveedor", "proveedores")} de la lista negra</h3>
      <p>
        La publicación es reciente: tienes 30 días hábiles para demostrarle al SAT que la compra fue real, o para corregir tus
        declaraciones.
      </p>
      <table className="ledger">
        <thead>
          <tr>
            <th scope="col">Proveedor</th>
            <th scope="col" className="num">
              Deducción
            </th>
            <th scope="col" className="num">
              IVA
            </th>
            <th scope="col">Para corregir</th>
            <th scope="col">Para demostrar</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ rfc, name, published, term, count: invoices, deduction, vat }) => (
            <tr key={rfc}>
              <th scope="row">
                <button type="button" className="pick" onClick={() => onPick(rfc)}>
                  <PartyName rfc={rfc} name={name} />
                </button>
                <span className="reason">
                  {plural(invoices, "factura", "facturas")}. Publicado el {shortDate(published)}
                </span>
              </th>
              <td className="num" data-label="Deducción">
                {money(deduction)}
              </td>
              <td className="num" data-label="IVA">
                {money(vat)}
              </td>
              <TermCells term={term} today={today} />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fine">
        Cuenta tus facturas de todos los meses. El plazo para demostrar no incluye las vacaciones ni los días inhábiles que ha publicado el
        SAT. El plazo para corregir sí incluye las vacaciones, porque la ley las cuenta como hábiles para declarar. Confirma las fechas con
        tu contador. (CFF 69-B y 12)
      </p>
    </section>
  );
}
