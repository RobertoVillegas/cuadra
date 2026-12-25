import type { Source } from "../reader/collect.ts";

export const fromList = (files: Iterable<File>): Array<Source> => [...files].map((file) => ({ name: file.name, blob: file }));

async function walk(entry: FileSystemEntry): Promise<Array<Source>> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    return [{ name: entry.fullPath.replace(/^\//, ""), blob: file }];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const found: Array<Source> = [];
  for (;;) {
    // El navegador entrega las carpetas de 100 en 100.
    const entries = await new Promise<Array<FileSystemEntry>>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!entries.length) {
      return found;
    }
    for (const child of entries) {
      if (!child.name.startsWith(".")) {
        found.push(...(await walk(child)));
      }
    }
  }
}

/** Lo que se soltó, entrando a las carpetas. */
export async function fromDrop(data: DataTransfer): Promise<Array<Source>> {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  if (!entries.length) {
    return fromList(data.files);
  }
  return (await Promise.all(entries.map(walk))).flat();
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
