import { useCallback, useMemo, useState } from "react";
import type { Standing } from "../data/blacklist.ts";
import { openDeadlines } from "../data/deadline.ts";
import { compareFlatRate, FLAT_RATE_YEAR, isResico } from "../data/flat-rate.ts";
import { countDirections, months, owners, report } from "../data/summary.ts";
import type { Filter } from "../data/summary.ts";
import { vatByMonth } from "../data/vat.ts";
import { PARTNERS_NAME } from "../data/words.ts";
import type { Source } from "../reader/collect.ts";
import { Filters } from "./filters.tsx";
import { Header } from "./header.tsx";
import { LedgerTable } from "./ledger.tsx";
import { InvoiceList } from "./invoice-list.tsx";
import { PartnerList, ReviewList } from "./lists.tsx";
import { RiskPanel } from "./risks.tsx";
import { Alerts, ReadingProgress } from "./status.tsx";
import { Tabs } from "./tabs.tsx";
import type { TabOption } from "./tabs.tsx";
import { useBlacklist } from "./use-blacklist.ts";
import { useDrop } from "./use-drop.ts";
import { useExport } from "./use-export.ts";
import { useLibrary } from "./use-library.ts";
import { VatPanel } from "./vat.tsx";
import { Welcome } from "./welcome.tsx";

const SAMPLE_SIZE = 1200;

/** In the user's own time zone. */
function todayIso(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

type Tab = "risks" | "vat" | "partners" | "invoices" | "totals" | "review";

export function App() {
  const { library, progress, error, add, reset } = useLibrary();
  const list = useBlacklist();
  const { isExporting, hasExportError, save, clearError } = useExport();
  const [chosen, setChosen] = useState<Partial<Filter>>({});
  const [tab, setTab] = useState<Tab>("risks");
  const [query, setQuery] = useState("");
  const [today] = useState(todayIso);
  /** Entries for the sample's made-up suppliers. Empty with real invoices. */
  const [invented, setInvented] = useState<Array<[rfc: string, standing: Standing]>>([]);

  const { invoices, unread, statuses } = library;
  const people = useMemo(() => owners(invoices), [invoices]);
  const me = chosen.me ?? people[0]?.rfc ?? "";
  const counts = useMemo(() => countDirections(invoices, me), [invoices, me]);
  const direction = chosen.direction ?? (counts.issued > counts.received ? "issued" : "received");
  const month = chosen.month ?? "";
  const periods = useMemo(() => months(invoices), [invoices]);
  const blacklist = useMemo(
    () => (typeof list === "object" ? { ...list, people: new Map([...list.people, ...invented]) } : null),
    [list, invented],
  );
  const current = useMemo(() => report(library, { me, direction, month }, blacklist), [library, me, direction, month, blacklist]);
  const vat = useMemo(() => vatByMonth(library, me, blacklist), [library, me, blacklist]);
  const isFlatRateOpen = today.slice(0, 4) <= FLAT_RATE_YEAR;
  /** Without the invoices received there's no telling what could be credited. */
  const flatRate = useMemo(() => {
    const canChoose = isFlatRateOpen && counts.received > 0 && isResico(invoices, me);
    return canChoose ? compareFlatRate(vat.months, me) : null;
  }, [isFlatRateOpen, counts, invoices, me, vat]);
  /** From every month: a term doesn't depend on the one being looked at. */
  const deadlines = useMemo(() => {
    const everything = report(library, { me, direction: "received", month: "" }, blacklist);
    return openDeadlines(everything.risks.items, blacklist, today);
  }, [library, me, blacklist, today]);

  const change = (next: Partial<Filter>) => setChosen({ me, direction, month, ...next });
  /** Another RFC may be mostly a customer or mostly a supplier: let the direction be guessed again. */
  const changeOwner = (next: string) => setChosen({ me: next, month });

  const isSample = invented.length > 0;
  const restart = useCallback(() => {
    reset();
    clearError();
    setChosen({});
    setInvented([]);
    setTab("risks");
    setQuery("");
  }, [reset, clearError]);
  const openSample = async () => {
    const { sampleZip, sampleBlacklist } = await import("../data/sample.ts");
    setInvented(sampleBlacklist(today));
    add([{ name: "ejemplo.zip", blob: sampleZip(SAMPLE_SIZE) }]);
  };
  /** Real invoices never mix with the made-up ones. */
  const addFiles = useCallback(
    (sources: Array<Source>) => {
      if (isSample && sources.length > 0) {
        restart();
      }
      add(sources);
    },
    [isSample, restart, add],
  );
  const isDragging = useDrop(addFiles);
  const pickPartner = useCallback((rfc: string) => {
    setQuery(rfc);
    setTab("invoices");
  }, []);
  const pickDeadline = (rfc: string) => {
    change({ month: "" });
    pickPartner(rfc);
  };

  const tabs: Array<TabOption<Tab>> = [
    { id: "risks", name: "Riesgos", count: current.risks.items.length },
    { id: "vat", name: "IVA del mes" },
    { id: "partners", name: PARTNERS_NAME[direction], count: current.partners.length },
    { id: "invoices", name: "Facturas", count: current.invoices.length },
    { id: "totals", name: "Totales" },
    { id: "review", name: "Otros problemas", count: current.review.length },
  ];

  const isReading = progress !== null;
  const hasInvoices = invoices.length > 0;
  const hasMetadata = statuses.size > 0;
  const isUseless = !hasInvoices && !isReading && (unread.length > 0 || hasMetadata);
  return (
    <>
      <Header
        hasActions={hasInvoices || isUseless}
        canExport={hasInvoices && !isReading && !isExporting}
        isExporting={isExporting}
        isSample={isSample}
        onRestart={restart}
        onSources={addFiles}
        onExport={() => void save({ report: current, statuses, months: vat.months, deadlines, hasFlatRate: flatRate !== null })}
      />
      <Alerts readError={error} hasExportError={hasExportError} />

      {!hasInvoices && !isUseless && (
        <Welcome list={list} progress={progress} hasFlatRate={isFlatRateOpen} onSources={addFiles} onSample={() => void openSample()} />
      )}
      {isUseless && (
        <main className="container desk">
          <div className="none">
            <h1>{hasMetadata ? "Ahora suelta los XML" : "No hay facturas en esos archivos"}</h1>
            <p>
              {hasMetadata
                ? "Ya tengo los metadatos, que dicen qué se canceló. Faltan las facturas: agrega el ZIP con los XML del mismo periodo."
                : "Cuadra lee los XML de CFDI 3.3 y 4.0, sueltos o en ZIP. Un PDF no trae los datos completos."}
            </p>
          </div>
          {current.review.length > 0 && <ReviewList items={current.review} direction={direction} />}
        </main>
      )}
      {hasInvoices && (
        <main className="container desk">
          <h1 className="visually-hidden">Tus facturas</h1>
          <Filters
            filter={current.filter}
            owners={people}
            months={periods}
            counts={counts}
            isDirectionLocked={tab === "vat"}
            onChange={(next) => (next.me === undefined ? change(next) : changeOwner(next.me))}
          />
          {isSample && <p className="demo">Datos de ejemplo: todo lo que ves es inventado.</p>}
          <Tabs label="Resultados" options={tabs} selected={tab} view={`${tab} ${month}`} onSelect={setTab}>
            {tab === "risks" && (
              <RiskPanel
                key={direction}
                risks={current.risks}
                direction={direction}
                list={list}
                deadlines={direction === "received" ? deadlines : []}
                today={today}
                onPickDeadline={pickDeadline}
                status={{ hasMetadata, checked: current.checkedStatus, total: current.invoices.length }}
              />
            )}
            {tab === "vat" && (
              <VatPanel
                vat={vat}
                month={month}
                counts={counts}
                hasList={blacklist !== null}
                hasMetadata={hasMetadata}
                flatRate={flatRate}
                onPick={(next) => change({ month: next })}
              />
            )}
            {tab === "partners" && <PartnerList items={current.partners} direction={direction} onPick={pickPartner} />}
            {tab === "invoices" && (
              <InvoiceList items={current.invoices} statuses={statuses} direction={direction} query={query} onQuery={setQuery} />
            )}
            {tab === "totals" && <LedgerTable ledger={current.ledger} cancelled={current.cancelled} />}
            {tab === "review" && <ReviewList items={current.review} direction={direction} />}
          </Tabs>
          {progress && (
            <div className="reading">
              <ReadingProgress {...progress} />
            </div>
          )}
        </main>
      )}
      {isDragging && (
        <div className="curtain">
          <p>Suéltalos para leerlos</p>
        </div>
      )}
    </>
  );
}
