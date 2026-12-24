import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { countDirections, months, owners, report, type Direction, type Filter } from "../data/summary.ts";
import { DIRECTION_NAME, integer, monthName, PARTNERS_NAME, plural } from "../data/words.ts";
import type { Source } from "../reader/collect.ts";
import { download, fromDrop, fromList } from "./files.ts";
import { LedgerTable } from "./ledger.tsx";
import { InvoiceList, PartnerList, ReviewList } from "./lists.tsx";
import { useLibrary } from "./use-library.ts";

const SAMPLE_SIZE = 1200;

/** Acepta archivos soltados en cualquier parte de la ventana. */
function useDrop(onSources: (sources: Source[]) => void): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent) => {
      if (hasFiles(event) && ++depth === 1) setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (hasFiles(event) && --depth <= 0) {
        depth = 0;
        setOver(false);
      }
    };
    const move = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      void fromDrop(event.dataTransfer!).then(onSources);
    };
    const listeners = { dragenter: enter, dragleave: leave, dragover: move, drop } as const;
    for (const [name, listener] of Object.entries(listeners)) addEventListener(name as "drop", listener);
    return () => {
      for (const [name, listener] of Object.entries(listeners)) removeEventListener(name as "drop", listener);
    };
  }, [onSources]);
  return over;
}

function FileButton({ label, primary, onSources }: { label: string; primary?: boolean; onSources: (sources: Source[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={primary ? "btn btn--primary" : "btn"} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".zip,.xml"
        aria-label={label}
        onChange={(event) => {
          onSources(fromList(event.target.files ?? []));
          event.target.value = "";
        }}
      />
    </>
  );
}

function Welcome({ onSources, onSample }: { onSources: (sources: Source[]) => void; onSample: () => void }) {
  return (
    <main className="welcome container">
      <div className="slot">
        <h1>Suelta aquí el ZIP de facturas del SAT</h1>
        <p className="lead">
          Cuadra suma tus CFDI y te dice cuáles no cuadran, cuáles están repetidos y cuánto va con cada proveedor y cliente.
        </p>
        <div className="actions">
          <FileButton label="Elegir archivos" primary onSources={onSources} />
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
          <dt>CFDI 3.3 y 4.0</dt>
          <dd>Lee ZIP, carpetas y XML sueltos. Convierte a pesos con el tipo de cambio de cada factura.</dd>
        </div>
        <div>
          <dt>No consulta al SAT</dt>
          <dd>El XML no dice si una factura se canceló después. Eso se verifica en el portal del SAT.</dd>
        </div>
      </dl>
    </main>
  );
}

type Tab = "review" | "partners" | "invoices";
const TABS: Tab[] = ["review", "partners", "invoices"];

export function App() {
  const { library, progress, error, add, reset } = useLibrary();
  const over = useDrop(add);
  const [chosen, setChosen] = useState<Partial<Filter>>({});
  const [tab, setTab] = useState<Tab>("review");
  const [query, setQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const people = useMemo(() => owners(library.invoices), [library]);
  const me = chosen.me ?? people[0]?.rfc ?? "";
  const counts = useMemo(() => countDirections(library.invoices, me), [library, me]);
  const direction: Direction = chosen.direction ?? (counts.issued > counts.received ? "issued" : "received");
  const month = chosen.month ?? "";
  const periods = useMemo(() => months(library.invoices), [library]);
  const current = useMemo(() => report(library, { me, direction, month }), [library, me, direction, month]);

  const sample = async () => {
    const { sampleZip } = await import("../data/sample.ts");
    add([{ name: "ejemplo.zip", blob: sampleZip(SAMPLE_SIZE) }]);
  };
  const restart = () => {
    reset();
    setChosen({});
    setTab("review");
    setQuery("");
    setExportError(false);
  };
  const save = async () => {
    setExporting(true);
    setExportError(false);
    try {
      const [{ workbook }, { xlsx }] = await Promise.all([import("../data/workbook.ts"), import("../data/xlsx.ts")]);
      const name = ["cuadra", DIRECTION_NAME[direction].toLowerCase(), month].filter(Boolean).join("-");
      download(await xlsx(workbook(current)), `${name}.xlsx`);
    } catch (reason) {
      console.error(reason);
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };
  const pickPartner = useCallback((rfc: string) => {
    setQuery(rfc);
    setTab("invoices");
  }, []);

  const names: Record<Tab, [string, number]> = {
    review: ["Por revisar", current.review.length],
    partners: [PARTNERS_NAME[direction], current.partners.length],
    invoices: ["Facturas", current.invoices.length],
  };
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]!;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const loaded = library.invoices.length > 0;
  const nothing = !loaded && library.unread.length > 0;
  const working = progress !== null;
  return (
    <>
      <header className="top container">
        <a href="/" className="brand" onClick={(event) => (event.preventDefault(), restart())}>
          <img src="/icono.svg" alt="" width="28" height="28" />
          Cuadra
        </a>
        {(loaded || nothing) && (
          <div className="actions">
            <button type="button" className="btn btn--quiet" onClick={restart}>
              Empezar de nuevo
            </button>
            <FileButton label="Agregar archivos" onSources={add} />
            <button
              type="button"
              className="btn btn--primary"
              onClick={save}
              disabled={working || exporting || nothing}
              aria-busy={exporting}
            >
              {exporting ? "Preparando el Excel" : "Exportar a Excel"}
            </button>
          </div>
        )}
      </header>

      <div className="status container" role="status">
        {working && (
          <div className="progress">
            <span>
              {progress.total
                ? `Leyendo ${integer.format(progress.done)} de ${plural(progress.total, "archivo", "archivos")}`
                : "Abriendo los archivos"}
            </span>
            <progress value={progress.total ? progress.done : undefined} max={progress.total || undefined} />
          </div>
        )}
        {error && (
          <p className="alert">La lectura se detuvo: {error}. Lo que ves abajo es lo que alcanzó a leer. Vuelve a soltar los archivos.</p>
        )}
        {exportError && <p className="alert">No se pudo crear el Excel. Prueba con un solo mes para que pese menos.</p>}
      </div>

      {!loaded && !nothing && !working && <Welcome onSources={add} onSample={sample} />}
      {nothing && !working && (
        <main className="container desk">
          <div className="none">
            <h1>No hay facturas en esos archivos</h1>
            <p>Cuadra lee los XML de CFDI 3.3 y 4.0. Los PDF y los metadatos en TXT no traen los importes completos.</p>
          </div>
          <ReviewList items={current.review} direction={direction} />
        </main>
      )}
      {loaded && (
        <main className="container desk">
          <h1 className="visually-hidden">Tus facturas</h1>
          <div className="filters">
            <div className="field">
              <label htmlFor="me">RFC</label>
              <select id="me" name="rfc" value={me} onChange={(e) => setChosen({ month, me: e.target.value })}>
                {people.map((p) => (
                  <option key={p.rfc} value={p.rfc}>
                    {p.rfc} {p.name}
                  </option>
                ))}
              </select>
            </div>
            <fieldset className="field">
              <legend>Facturas</legend>
              <div className="segments">
                {(["received", "issued"] as const).map((d) => (
                  <label key={d}>
                    <input type="radio" name="sentido" checked={direction === d} onChange={() => setChosen({ me, month, direction: d })} />
                    <span>
                      {DIRECTION_NAME[d]} <span className="count">{integer.format(counts[d])}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="field">
              <label htmlFor="month">Periodo</label>
              <select id="month" name="periodo" value={month} onChange={(e) => setChosen({ me, direction, month: e.target.value })}>
                <option value="">Todo</option>
                {periods.map((m) => (
                  <option key={m} value={m}>
                    {monthName(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <LedgerTable ledger={current.ledger} />

          <section>
            <h2 className="visually-hidden">Detalle</h2>
            {/* oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- el foco va en cada pestaña */}
            <div className="tabs" role="tablist" aria-label="Detalle" onKeyDown={onTabKey}>
              {TABS.map((t) => (
                <button
                  key={t}
                  id={`tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls="panel"
                  tabIndex={tab === t ? 0 : -1}
                  onClick={() => setTab(t)}
                >
                  {names[t][0]} <span className="count">{integer.format(names[t][1])}</span>
                </button>
              ))}
            </div>
            <div id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {tab === "review" && <ReviewList items={current.review} direction={direction} />}
              {tab === "partners" && <PartnerList items={current.partners} direction={direction} onPick={pickPartner} />}
              {tab === "invoices" && <InvoiceList items={current.invoices} direction={direction} query={query} onQuery={setQuery} />}
            </div>
          </section>
        </main>
      )}
      {over && (
        <div className="curtain">
          <p>Suéltalos para leerlos</p>
        </div>
      )}
    </>
  );
}
