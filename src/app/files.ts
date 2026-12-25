import type { Source } from "../reader/collect.ts";

export const fromList = (files: Iterable<File>): Array<Source> => Array.from(files, (file) => ({ name: file.name, blob: file }));

const isFile = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile;
const isDirectory = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory;

const openFile = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => {
    entry.file(resolve, reject);
  });

async function readDirectory(entry: FileSystemDirectoryEntry): Promise<Array<FileSystemEntry>> {
  const reader = entry.createReader();
  const readSome = () =>
    new Promise<Array<FileSystemEntry>>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
  const children: Array<FileSystemEntry> = [];
  // The browser hands folders over in groups of 100, and an empty group at the end.
  for (let group = await readSome(); group.length > 0; group = await readSome()) {
    children.push(...group);
  }
  return children;
}

async function walk(entry: FileSystemEntry): Promise<Array<Source>> {
  if (isFile(entry)) {
    return [{ name: entry.fullPath.replace(/^\//, ""), blob: await openFile(entry) }];
  }
  if (!isDirectory(entry)) {
    return [];
  }
  const children = await readDirectory(entry);
  const visible = children.filter(({ name }) => !name.startsWith("."));
  return (await Promise.all(visible.map(walk))).flat();
}

/** What was dropped, going into folders. */
export async function fromDrop({ items, files }: DataTransfer): Promise<Array<Source>> {
  const entries = Array.from(items).flatMap((item) => item.webkitGetAsEntry() ?? []);
  return entries.length > 0 ? (await Promise.all(entries.map(walk))).flat() : fromList(files);
}

const REVOKE_MS = 60_000;

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoking right away cancels the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
}
