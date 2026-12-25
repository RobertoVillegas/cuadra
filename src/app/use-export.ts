import { useCallback, useState } from "react";
import type { WorkbookData } from "../data/workbook.ts";
import { DIRECTION_NAME } from "../data/words.ts";
import { download } from "./files.ts";

type State = "idle" | "working" | "failed";

/** Saves what is on screen as an Excel file. The code that writes it is loaded only when it's needed. */
export function useExport() {
  const [state, setState] = useState<State>("idle");
  const save = async (data: WorkbookData): Promise<void> => {
    setState("working");
    try {
      const [{ workbook }, { xlsx }] = await Promise.all([import("../data/workbook.ts"), import("../data/xlsx.ts")]);
      const { direction, month } = data.report.filter;
      const name = ["cuadra", DIRECTION_NAME[direction].toLowerCase(), month].filter(Boolean).join("-");
      download(await xlsx(workbook(data)), `${name}.xlsx`);
      setState("idle");
    } catch (error) {
      console.error(error);
      setState("failed");
    }
  };
  const clearError = useCallback(() => setState("idle"), []);
  return { isExporting: state === "working", hasExportError: state === "failed", save, clearError };
}
