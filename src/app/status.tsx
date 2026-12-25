import { count, plural } from "../data/words.ts";
import type { Progress } from "../reader/collect.ts";

export function ReadingProgress({ done, total }: Progress) {
  const text = total ? `Leyendo ${count(done)} de ${plural(total, "archivo", "archivos")}` : "Abriendo los archivos";
  return (
    <div className="progress">
      <span>{text}</span>
      <progress aria-label={text} value={total ? done : undefined} max={total || undefined} />
    </div>
  );
}

type Props = { readError: string | null; hasExportError: boolean };

export function Alerts({ readError, hasExportError }: Props) {
  return (
    <div className="alerts container" role="status">
      {readError && (
        <p className="alert">La lectura se detuvo: {readError}. Lo que ves abajo es lo que alcanzó a leer. Vuelve a soltar los archivos.</p>
      )}
      {hasExportError && <p className="alert">No se pudo crear el Excel. Prueba con un solo mes para que pese menos.</p>}
    </div>
  );
}
