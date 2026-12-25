import { count, plural } from "../data/words.ts";
import type { Progress } from "../reader/collect.ts";

function ReadingProgress({ done, total }: Progress) {
  return (
    <div className="progress">
      <span>{total ? `Leyendo ${count(done)} de ${plural(total, "archivo", "archivos")}` : "Abriendo los archivos"}</span>
      <progress value={total ? done : undefined} max={total || undefined} />
    </div>
  );
}

type Props = { progress: Progress | null; readError: string | null; hasExportError: boolean };

export function Status({ progress, readError, hasExportError }: Props) {
  return (
    <div className="status container" role="status">
      {progress && <ReadingProgress {...progress} />}
      {readError && (
        <p className="alert">La lectura se detuvo: {readError}. Lo que ves abajo es lo que alcanzó a leer. Vuelve a soltar los archivos.</p>
      )}
      {hasExportError && <p className="alert">No se pudo crear el Excel. Prueba con un solo mes para que pese menos.</p>}
    </div>
  );
}
