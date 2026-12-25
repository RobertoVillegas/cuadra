import { useCallback, useState } from "react";
import type { Report } from "../data/summary.ts";
import type { VatMonth } from "../data/vat.ts";
import { DIRECTION_NAME } from "../data/words.ts";
import { download } from "./files.ts";

type State = "idle" | "working" | "failed";

/** Saves what is on screen as an Excel file. The code that writes it is loaded only when it's needed. */
export function useExport() {
  const [state, setState] = useState<State>("idle");
  const save = async (report: Report, statuses: ReadonlyMap<string, string>, months: Array<VatMonth>): Promise<void> => {
    setState("working");
    try {
      const [{ workbook }, { xlsx }] = await Promise.all([import("../data/workbook.ts"), import("../data/xlsx.ts")]);
      const { direction, month } = report.filter;
      const name = ["cuadra", DIRECTION_NAME[direction].toLowerCase(), month].filter(Boolean).join("-");
      download(await xlsx(workbook(report, statuses, months)), `${name}.xlsx`);
      setState("idle");
    } catch (error) {
      console.error(error);
      setState("failed");
    }
  };
  const clearError = useCallback(() => setState("idle"), []);
  return { isExporting: state === "working", hasExportError: state === "failed", save, clearError };
}
