import type { Source } from "../reader/collect.ts";
import { FileButton } from "./file-button.tsx";

type Props = {
  /** Before the first file there's nothing to act on. */
  hasActions: boolean;
  canExport: boolean;
  isExporting: boolean;
  /** With the made-up invoices on screen, new files replace them. */
  isSample: boolean;
  onRestart: () => void;
  onSources: (sources: Array<Source>) => void;
  onExport: () => void;
};

export function Header({ hasActions, canExport, isExporting, isSample, onRestart, onSources, onExport }: Props) {
  return (
    <header className="top container">
      <a
        href="/"
        className="brand"
        onClick={(event) => {
          event.preventDefault();
          onRestart();
        }}
      >
        <img src="/icon.svg" alt="" width="28" height="28" />
        Cuadra
      </a>
      {hasActions && (
        <div className="actions">
          <button type="button" className="btn btn--quiet" onClick={onRestart}>
            Empezar de nuevo
          </button>
          <FileButton label={isSample ? "Usar mis facturas" : "Agregar archivos"} onSources={onSources} />
          <button type="button" className="btn btn--primary" onClick={onExport} disabled={!canExport} aria-busy={isExporting}>
            {isExporting ? "Preparando el Excel" : "Exportar a Excel"}
          </button>
        </div>
      )}
    </header>
  );
}
