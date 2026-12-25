import { useEffect, useState } from "react";
import type { Source } from "../reader/collect.ts";
import { fromDrop } from "./files.ts";

const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes("Files") ?? false;

/** Accepts files dropped anywhere on the window. Returns whether something is being dragged over it. */
export function useDrop(onSources: (sources: Array<Source>) => void): boolean {
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Entering a child fires before leaving its parent, so count how deep the pointer is.
    let depth = 0;
    const listen = (type: "dragenter" | "dragleave" | "dragover" | "drop", handle: (event: DragEvent) => void) =>
      addEventListener(type, (event) => hasFiles(event) && handle(event), { signal });

    listen("dragenter", () => {
      depth++;
      setIsOver(true);
    });
    listen("dragleave", () => {
      depth = Math.max(0, depth - 1);
      setIsOver(depth > 0);
    });
    listen("dragover", (event) => event.preventDefault());
    listen("drop", (event) => {
      event.preventDefault();
      depth = 0;
      setIsOver(false);
      if (event.dataTransfer) {
        void fromDrop(event.dataTransfer).then(onSources);
      }
    });
    return () => controller.abort();
  }, [onSources]);
  return isOver;
}
