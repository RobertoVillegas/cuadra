import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Standing } from "../data/blacklist.ts";
import { vatByMonth } from "../data/vat.ts";
import { countDirections, months, owners, report } from "../data/summary.ts";
import type { Direction, Filter } from "../data/summary.ts";
import { DIRECTION_NAME, integer, longDate, monthName, PARTNERS_NAME, plural } from "../data/words.ts";
import type { Source } from "../reader/collect.ts";
import { download, fromDrop, fromList } from "./files.ts";
import { LedgerTable } from "./ledger.tsx";
import { InvoiceList, PartnerList, ReviewList, RiskList } from "./lists.tsx";
import { RiskTable } from "./risks.tsx";
import { VatPanel } from "./vat.tsx";
import { useBlacklist } from "./use-blacklist.ts";
import type { BlacklistState } from "./use-blacklist.ts";
import { useLibrary } from "./use-library.ts";

const SAMPLE_SIZE = 1200;

/** Acepta archivos soltados en cualquier parte de la ventana. */
function useDrop(onSources: (sources: Array<Source>) => void): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent) => {
      if (hasFiles(event) && ++depth === 1) {
        setOver(true);
      }
    };
    const leave = (event: DragEvent) => {
      if (hasFiles(event) && --depth <= 0) {
        depth = 0;
        setOver(false);
      }
    };
    const move = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
      }
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      depth = 0;
      setOver(false);
      void fromDrop(event.dataTransfer!).then(onSources);
    };
    const listeners = { dragenter: enter, dragleave: leave, dragover: move, drop } as const;
    for (const [name, listener] of Object.entries(listeners)) {
      addEventListener(name as "drop", listener);
    }
    return () => {
      for (const [name, listener] of Object.entries(listeners)) {
        removeEventListener(name as "drop", listener);
      }
    };
  }, [onSources]);
  return over;
}

function FileButton({ label, primary, onSources }: { label: string; primary?: boolean; onSources: (sources: Array<Source>) => void }) {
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
        accept=".zip,.xml,.txt"
        aria-label={label}
        onChange={(event) => {
          onSources(fromList(event.target.files ?? []));
          event.target.value = "";
        }}
      />
    </>
  );
}

function Welcome({
  list,
  onSources,
  onSample,
}: {
  list: BlacklistState;
  onSources: (sources: Array<Source>) => void;
  onSample: () => void;
}) {
  const checked =
    typeof list === "object"
      ? `Compara a tus proveedores con ${integer.format(list.people.size)} contribuyentes de la lista 69-B, con corte al ${longDate(list.cutoff)}.`
      : "Compara a tus proveedores con la lista 69-B, la de empresas que facturan operaciones simuladas.";
  return (
    <main className="welcome container">
      <div className="slot">
        <h1>¿Qué facturas no vas a poder deducir?</h1>
        <p className="lead">
          Suelta el ZIP del SAT y ve cuánto dinero tienes en riesgo: proveedores en la lista negra, pagos en efectivo y complementos que
          faltan.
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
          <dt>Con la lista vigente del SAT</dt>
          <dd>{checked}</dd>
        </div>
        <div>
          <dt>También detecta canceladas</dt>
          <dd>El XML no dice si una factura se canceló. Suelta además los metadatos que descargas del SAT y las marca.</dd>
        </div>
      </dl>
    </main>
  );
}

type Tab = "risks" | "vat" | "partners" | "invoices" | "totals" | "review";
const TABS: Array<Tab> = ["risks", "vat", "partners", "invoices", "totals", "review"];

export function App() {
  const { library, progress, error, add, reset } = useLibrary();
  const over = useDrop(add);
  const [chosen, setChosen] = useState<Partial<Filter>>({});
  const [tab, setTab] = useState<Tab>("risks");
  const list = useBlacklist();
  const [invented, setInvented] = useState<Array<[string, Standing]>>([]);
  const [query, setQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const people = useMemo(() => owners(library.invoices), [library]);
  const me = chosen.me ?? people[0]?.rfc ?? "";
  const counts = useMemo(() => countDirections(library.invoices, me), [library, me]);
  const direction: Direction = chosen.direction ?? (counts.issued > counts.received ? "issued" : "received");
  const month = chosen.month ?? "";
  const periods = useMemo(() => months(library.invoices), [library]);
  const blacklist = useMemo(
    () => (typeof list === "object" ? { ...list, people: invented.length ? new Map([...list.people, ...invented]) : list.people } : null),
    [list, invented],
  );
  const current = useMemo(() => report(library, { me, direction, month }, blacklist), [library, me, direction, month, blacklist]);

  const vat = useMemo(() => vatByMonth(library, me, blacklist), [library, me, blacklist]);

  const sample = async () => {
    const { sampleZip, SAMPLE_BLACKLIST } = await import("../data/sample.ts");
    setInvented(SAMPLE_BLACKLIST);
    add([{ name: "ejemplo.zip", blob: sampleZip(SAMPLE_SIZE) }]);
  };
  const restart = () => {
    reset();
    setChosen({});
    setInvented([]);
    setTab("risks");
    setQuery("");
    setExportError(false);
  };
  const save = async () => {
    setExporting(true);
    setExportError(false);
    try {
      const [{ workbook }, { xlsx }] = await Promise.all([import("../data/workbook.ts"), import("../data/xlsx.ts")]);
      const name = ["cuadra", DIRECTION_NAME[direction].toLowerCase(), month].filter(Boolean).join("-");
      download(await xlsx(workbook(current, library.statuses, vat)), `${name}.xlsx`);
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

  const names: Record<Tab, [string, number?]> = {
    risks: ["Riesgos", current.risks.items.length],
    vat: ["IVA del mes"],
    partners: [PARTNERS_NAME[direction], current.partners.length],
    invoices: ["Facturas", current.invoices.length],
    totals: ["Totales"],
    review: ["Otros problemas", current.review.length],
  };
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) {
      return;
    }
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]!;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const loaded = library.invoices.length > 0;
  const onlyMetadata = library.statuses.size > 0;
  const nothing = !loaded && (library.unread.length > 0 || onlyMetadata);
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

      {!loaded && !nothing && !working && <Welcome list={list} onSources={add} onSample={sample} />}
      {nothing && !working && (
        <main className="container desk">
          <div className="none">
            <h1>{onlyMetadata ? "Ahora suelta los XML" : "No hay facturas en esos archivos"}</h1>
            <p>
              {onlyMetadata
                ? "Ya tengo los metadatos, que dicen qué se canceló. Faltan las facturas: agrega el ZIP con los XML del mismo periodo."
                : "Cuadra lee los XML de CFDI 3.3 y 4.0, sueltos o en ZIP. Un PDF no trae los datos completos."}
            </p>
          </div>
          {current.review.length > 0 && <ReviewList items={current.review} direction={direction} />}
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

          {invented.length > 0 && (
            <p className="demo">Estás viendo un ejemplo: las facturas, los proveedores y sus problemas son inventados.</p>
          )}
          <RiskTable
            risks={current.risks}
            direction={direction}
            list={list}
            status={{ loaded: library.statuses.size > 0, checked: current.checkedStatus, total: current.invoices.length }}
          />

          <section>
            <h2 className="visually-hidden">Detalle</h2>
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
                  {names[t][0]}
                  {names[t][1] !== undefined && <span className="count"> {integer.format(names[t][1])}</span>}
                </button>
              ))}
            </div>
            <div id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {tab === "risks" && <RiskList items={current.risks.items} direction={direction} />}
              {tab === "totals" && <LedgerTable ledger={current.ledger} cancelled={current.cancelled} />}
              {tab === "review" && <ReviewList items={current.review} direction={direction} />}
              {tab === "vat" && (
                <VatPanel
                  vat={vat}
                  month={month}
                  issued={counts.issued}
                  received={counts.received}
                  unchecked={{ list: !blacklist, status: library.statuses.size === 0 }}
                  onPick={(m) => setChosen({ me, direction, month: m })}
                />
              )}
              {tab === "partners" && <PartnerList items={current.partners} direction={direction} onPick={pickPartner} />}
              {tab === "invoices" && (
                <InvoiceList statuses={library.statuses} items={current.invoices} direction={direction} query={query} onQuery={setQuery} />
              )}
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
