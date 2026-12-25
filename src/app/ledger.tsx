import { money } from "../data/invoice.ts";
import type { Invoice } from "../data/invoice.ts";
import { NET_GROUPS } from "../data/summary.ts";
import type { Ledger, Line } from "../data/summary.ts";
import { count, GROUP_NAME, plural } from "../data/words.ts";

const COLUMNS: Array<{ key: Exclude<keyof Line, "count" | "gap">; title: string; sign: string }> = [
  { key: "subtotal", title: "Subtotal", sign: "" },
  { key: "discount", title: "Descuento", sign: "−" },
  { key: "vat", title: "IVA", sign: "+" },
  { key: "ieps", title: "IEPS", sign: "+" },
  { key: "other", title: "Otros", sign: "+" },
  { key: "held", title: "Retenciones", sign: "−" },
  { key: "total", title: "Total", sign: "=" },
];

function LedgerRow({ name, line, isNet = false }: { name: string; line: Line; isNet?: boolean }) {
  return (
    <tr className={isNet ? "is-net" : undefined}>
      <th scope="row">
        {name}
        <span className="count">{count(line.count)}</span>
      </th>
      {COLUMNS.map(({ key, title, sign }) => (
        <td key={key} className={line[key] ? "num" : "num is-zero"} data-label={`${sign} ${title}`.trim()}>
          {money(line[key])}
        </td>
      ))}
      <td className="verdict" data-label="Resultado">
        {line.gap ? <span className="off">Difiere {money(line.gap)}</span> : "Cuadra"}
      </td>
    </tr>
  );
}

/** What is left out of the sum, one phrase each. */
function exclusions({ payments, lines: { payroll }, transfers }: Ledger, cancelled: Array<Invoice>): Array<string> {
  const phrases: Array<string> = [];
  if (cancelled.length > 0) {
    const total = cancelled.reduce((sum, invoice) => sum + invoice.total + invoice.paid, 0);
    phrases.push(`${plural(cancelled.length, "CFDI cancelado", "CFDI cancelados")} por ${money(total)}`);
  }
  if (payments.count) {
    const complements = plural(payments.count, "complemento de pago", "complementos de pago");
    phrases.push(`${complements} por ${money(payments.paid)}, con ${money(payments.vat)} de IVA`);
  }
  if (payroll) {
    phrases.push(`${plural(payroll.count, "recibo de nómina", "recibos de nómina")} por ${money(payroll.total)}`);
  }
  if (transfers) {
    phrases.push(plural(transfers, "carta porte o traslado sin importe", "cartas porte o traslados sin importe"));
  }
  return phrases;
}

/** Each row is a sum that has to close. */
export function LedgerTable({ ledger, cancelled }: { ledger: Ledger; cancelled: Array<Invoice> }) {
  const { lines, net } = ledger;
  const excluded = exclusions(ledger, cancelled);
  return (
    <section aria-labelledby="ledger-title">
      <h2 id="ledger-title" className="visually-hidden">
        Totales del periodo
      </h2>
      <table className="ledger totals">
        <thead>
          <tr>
            <th scope="col">Pesos mexicanos</th>
            {COLUMNS.map(({ key, title, sign }) => (
              <th key={key} scope="col" className="num">
                {sign && <span className="sign">{sign} </span>}
                {title}
              </th>
            ))}
            <th scope="col" className="verdict">
              Resultado
            </th>
          </tr>
        </thead>
        <tbody>
          {NET_GROUPS.map((group) => {
            const line = lines[group];
            return line && <LedgerRow key={group} name={GROUP_NAME[group]} line={line} />;
          })}
        </tbody>
        <tfoot>
          <LedgerRow name={lines.credit ? "Facturas menos notas de crédito" : "Todas las facturas"} line={net} isNet />
        </tfoot>
      </table>
      {(excluded.length > 0 || lines.ppd) && (
        <div className="notes">
          {excluded.length > 0 && <p>No entran en la suma: {excluded.join("; ")}.</p>}
          {lines.ppd && <p>El IVA de una factura PPD se toma en cuenta cuando se paga, no cuando se emite.</p>}
        </div>
      )}
    </section>
  );
}
