import { money } from "../data/invoice.ts";
import type { Group, Invoice } from "../data/invoice.ts";
import type { Ledger, Line } from "../data/summary.ts";
import { GROUP_NAME, integer, plural } from "../data/words.ts";

const COLUMNS: Array<{ key: Exclude<keyof Line, "count" | "gap">; title: string; sign: string }> = [
  { key: "subtotal", title: "Subtotal", sign: "" },
  { key: "discount", title: "Descuento", sign: "−" },
  { key: "vat", title: "IVA", sign: "+" },
  { key: "ieps", title: "IEPS", sign: "+" },
  { key: "other", title: "Otros", sign: "+" },
  { key: "held", title: "Retenciones", sign: "−" },
  { key: "total", title: "Total", sign: "=" },
];
const ROWS: Array<Group> = ["pue", "ppd", "noMethod", "credit"];

function LedgerRow({ name, line, strong }: { name: string; line: Line; strong?: boolean }) {
  return (
    <tr className={strong ? "is-net" : undefined}>
      <th scope="row">
        {name}
        <span className="count">{integer.format(line.count)}</span>
      </th>
      {COLUMNS.map((c) => (
        <td key={c.key} className={line[c.key] ? "num" : "num is-zero"} data-label={`${c.sign} ${c.title}`.trim()}>
          {money(line[c.key])}
        </td>
      ))}
      <td className="verdict" data-label="Resultado">
        {line.gap ? <span className="off">Difiere {money(line.gap)}</span> : "Cuadra"}
      </td>
    </tr>
  );
}

/** El libro: cada renglón es una suma que tiene que cerrar. */
export function LedgerTable({ ledger, cancelled }: { ledger: Ledger; cancelled: Array<Invoice> }) {
  const { lines, net, payments, transfers } = ledger;
  const aside = [
    cancelled.length > 0 &&
      `${plural(cancelled.length, "CFDI cancelado", "CFDI cancelados")} por ${money(cancelled.reduce((sum, v) => sum + v.total + v.paid, 0))}`,
    payments.count > 0 &&
      `${plural(payments.count, "complemento de pago", "complementos de pago")} por ${money(payments.paid)}, con ${money(payments.vat)} de IVA`,
    lines.payroll && `${plural(lines.payroll.count, "recibo de nómina", "recibos de nómina")} por ${money(lines.payroll.total)}`,
    transfers > 0 && plural(transfers, "carta porte o traslado sin importe", "cartas porte o traslados sin importe"),
  ].filter((text) => typeof text === "string");

  return (
    <section aria-labelledby="ledger-title">
      <h2 id="ledger-title" className="visually-hidden">
        Totales del periodo
      </h2>
      <table className="ledger totals">
        <thead>
          <tr>
            <th scope="col">Pesos mexicanos</th>
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" className="num">
                {c.sign && <span className="sign">{c.sign} </span>}
                {c.title}
              </th>
            ))}
            <th scope="col" className="verdict">
              Resultado
            </th>
          </tr>
        </thead>
        <tbody>{ROWS.map((g) => lines[g] && <LedgerRow key={g} name={GROUP_NAME[g]} line={lines[g]} />)}</tbody>
        <tfoot>
          <LedgerRow name={lines.credit ? "Facturas menos notas de crédito" : "Todas las facturas"} line={net} strong />
        </tfoot>
      </table>
      {(aside.length > 0 || lines.ppd) && (
        <div className="notes">
          {aside.length > 0 && <p>No entran en la suma: {aside.join("; ")}.</p>}
          {lines.ppd && <p>El IVA de una factura PPD se toma en cuenta cuando se paga, no cuando se emite.</p>}
        </div>
      )}
    </section>
  );
}
