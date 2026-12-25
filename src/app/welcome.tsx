import { count, longDate } from "../data/words.ts";
import type { Progress, Source } from "../reader/collect.ts";
import { FileButton } from "./file-button.tsx";
import { ReadingProgress } from "./status.tsx";
import type { BlacklistState } from "./use-blacklist.ts";

const SAT_PORTAL = "https://wwwmat.sat.gob.mx/consultas/42968/consulta-y-recuperacion-de-comprobantes-(nuevo)";
const REPOSITORY = "https://github.com/RobertoVillegas/cuadra";

const Sources = () => (
  <section className="sources" aria-labelledby="sources-title">
    <h2 id="sources-title">De dónde sacar los archivos</h2>
    <ol>
      <li>
        <strong>Los XML.</strong> Descárgalos del{" "}
        <a href={SAT_PORTAL} target="_blank" rel="noreferrer">
          portal del SAT
        </a>
        . También sirve el ZIP que ya tengas guardado.
      </li>
      <li>
        <strong>Los metadatos, si puedes.</strong> En el mismo portal, elige Descargar Metadata. Son lo único que dice qué facturas se
        cancelaron.
      </li>
      <li>
        <strong>Los meses siguientes,</strong> si tienes facturas PPD. El complemento de pago suele llegar después.
      </li>
    </ol>
  </section>
);

type Props = {
  list: BlacklistState;
  /** While the first files are being read. */
  progress: Progress | null;
  onSources: (sources: Array<Source>) => void;
  onSample: () => void;
};

export function Welcome({ list, progress, onSources, onSample }: Props) {
  return (
    <main className="welcome container">
      <div className="slot">
        <div className="pitch">
          <h1>¿Qué facturas no vas a poder deducir?</h1>
          <p className="lead">
            Suelta aquí el ZIP del SAT y ve cuánto dinero tienes en riesgo: proveedores en la lista negra, pagos en efectivo y complementos
            que faltan.
          </p>
          {progress ? (
            <ReadingProgress {...progress} />
          ) : (
            <div className="actions">
              <FileButton label="Elegir archivos" isPrimary onSources={onSources} />
              <button type="button" className="btn" onClick={onSample}>
                Ver un ejemplo
              </button>
            </div>
          )}
        </div>
        <Sources />
      </div>
      <dl className="facts">
        <div>
          <dt>Nada sale de tu equipo</dt>
          <dd>Tus facturas se leen dentro del navegador. Al cerrar la pestaña no queda nada guardado.</dd>
        </div>
        <div>
          <dt>Con la lista vigente del SAT</dt>
          <dd>
            {typeof list === "object"
              ? `Compara a tus proveedores con ${count(list.people.size)} contribuyentes de la lista 69-B, con corte al ${longDate(list.cutoff)}.`
              : "Compara a tus proveedores con la lista 69-B, la de empresas que facturan operaciones simuladas."}
          </dd>
        </div>
        <div>
          <dt>Gratis y de código abierto</dt>
          <dd>
            Cualquiera puede revisar en{" "}
            <a href={REPOSITORY} target="_blank" rel="noreferrer">
              GitHub
            </a>{" "}
            cómo funciona y comprobar que no envía nada.
          </dd>
        </div>
      </dl>
    </main>
  );
}
