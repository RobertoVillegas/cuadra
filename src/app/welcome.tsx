import { count, longDate } from "../data/words.ts";
import type { Source } from "../reader/collect.ts";
import { FileButton } from "./file-button.tsx";
import type { BlacklistState } from "./use-blacklist.ts";

type Props = { list: BlacklistState; onSources: (sources: Array<Source>) => void; onSample: () => void };

export function Welcome({ list, onSources, onSample }: Props) {
  return (
    <main className="welcome container">
      <div className="slot">
        <h1>¿Qué facturas no vas a poder deducir?</h1>
        <p className="lead">
          Suelta el ZIP del SAT y ve cuánto dinero tienes en riesgo: proveedores en la lista negra, pagos en efectivo y complementos que
          faltan.
        </p>
        <div className="actions">
          <FileButton label="Elegir archivos" isPrimary onSources={onSources} />
          <button type="button" className="btn" onClick={onSample}>
            Ver un ejemplo
          </button>
        </div>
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
          <dt>También detecta canceladas</dt>
          <dd>El XML no dice si una factura se canceló. Suelta además los metadatos que descargas del SAT y las marca.</dd>
        </div>
      </dl>
    </main>
  );
}
