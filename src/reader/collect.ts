import { crc32 } from "./crc32.ts";
import { isMetadata, readMetadata } from "./metadata.ts";
import type { SatStatus } from "./metadata.ts";
import type { Packed } from "./row.ts";
import { METHOD } from "./stored.ts";
import type { Stored } from "./stored.ts";
import { isZip, zipBytes, zipEntries, ZipError } from "./zip.ts";
import type { ZipEntry } from "./zip.ts";

export type Source = { name: string; blob: Blob };
export type Batch = { names: Array<string>; packed: Packed };
/** A file that never reached the reader: encrypted, incomplete, or a ZIP that won't open. */
export type Skipped = { name: string; reason: string };
export type Progress = { done: number; total: number };

export type Sink = {
  batch: (batch: Batch) => void;
  statuses: (statuses: Array<SatStatus>) => void;
  skipped: (skipped: Skipped) => void;
  progress: (progress: Progress) => void;
};

const MB = 2 ** 20;
const BATCH_FILES = 1000;
const BATCH_BYTES = 8 * MB;
const MAX_DEPTH = 3;
/**
 * An invoice weighs a few KB. Anything bigger isn't one, or is a ZIP made to crash the browser.
 * Metadata for a million invoices weighs about 250 MB.
 */
const MAX_SIZE = { xml: 32 * MB, txt: 400 * MB, zip: 1024 * MB };

const REASON = {
  damaged: "El ZIP está dañado",
  empty: "El ZIP no trae facturas ni metadatos",
  encrypted: "Tiene contraseña",
  tooBig: "Es demasiado grande para ser una factura",
  tooDeep: "Hay demasiados ZIP dentro de otros",
  unknown: "No es XML, ZIP ni metadatos del SAT",
};

type Kind = keyof typeof MAX_SIZE;

function kindOf(name: string): Kind | null {
  const extension = /\.(xml|txt|zip)$/i.exec(name)?.[1]?.toLowerCase();
  return extension === "xml" || extension === "txt" || extension === "zip" ? extension : null;
}

/** What macOS adds to the ZIPs it creates, and folders. */
const isClutter = (name: string) => name.endsWith("/") || name.startsWith("__MACOSX/") || (name.split("/").at(-1) ?? "").startsWith("._");

async function inflate(bytes: Uint8Array<ArrayBuffer>, method: number): Promise<Blob | null> {
  const stored = new Blob([bytes]);
  if (method === METHOD.stored) {
    return stored;
  }
  try {
    return await new Response(stored.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
  } catch {
    return null;
  }
}

const isIntact = async (plain: Blob, crc: number) => crc32(new Uint8Array(await plain.arrayBuffer())) === crc;

/** Splits entries, sorted by position, into runs that are cheap to fetch together. */
function* neighbors(entries: Array<ZipEntry>): Generator<Array<ZipEntry>> {
  let run: Array<ZipEntry> = [];
  let start = 0;
  for (const entry of entries) {
    if (run.length >= BATCH_FILES || (run.length && entry.offset + entry.packedSize - start >= BATCH_BYTES)) {
      yield run;
      run = [];
    }
    if (!run.length) {
      start = entry.offset;
    }
    run.push(entry);
  }
  if (run.length) {
    yield run;
  }
}

class Collection {
  readonly #read: (files: Array<Stored>) => Packed;
  readonly #sink: Sink;
  readonly #progress: Progress = { done: 0, total: 0 };
  #pending: Array<{ name: string; stored: Stored }> = [];
  #pendingBytes = 0;

  constructor(read: (files: Array<Stored>) => Packed, sink: Sink) {
    this.#read = read;
    this.#sink = sink;
  }

  async add({ name, blob }: Source): Promise<void> {
    if (await isZip(blob)) {
      await this.#zip(name, blob, 1);
      return;
    }
    this.#progress.total++;
    const kind = kindOf(name);
    if (kind === "txt" && blob.size <= MAX_SIZE.txt && (await this.#metadata(name, blob))) {
      return;
    }
    if (kind !== "xml") {
      this.#skip(name, REASON.unknown);
    } else if (blob.size > MAX_SIZE.xml) {
      this.#skip(name, REASON.tooBig);
    } else {
      this.#queue(name, { method: METHOD.loose, crc: 0, size: blob.size, bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
  }

  finish(): void {
    this.#flush();
    this.#sink.progress({ ...this.#progress });
  }

  async #zip(name: string, blob: Blob, depth: number): Promise<void> {
    let entries: Array<ZipEntry>;
    try {
      entries = await zipEntries(blob);
    } catch (error) {
      if (!(error instanceof ZipError)) {
        throw error;
      }
      this.#progress.total++;
      this.#skip(name, error.message);
      return;
    }
    const files = entries.filter((entry) => kindOf(entry.name) && !isClutter(entry.name)).toSorted((a, b) => a.offset - b.offset);
    this.#progress.total += files.length;
    let useful = 0;
    for (const run of neighbors(files)) {
      const stored = await zipBytes(blob, run);
      for (const [i, entry] of run.entries()) {
        useful += (await this.#entry(entry, stored[i] ?? null, depth)) ? 1 : 0;
      }
      // The queued bytes point into this run: read them before fetching the next one.
      this.#flush();
    }
    if (!useful) {
      this.#progress.total++;
      this.#skip(name, REASON.empty);
    }
  }

  /** `false` when it's a text file that has nothing to do with the SAT. */
  async #entry(entry: ZipEntry, bytes: Uint8Array<ArrayBuffer> | null, depth: number): Promise<boolean> {
    const { name, method, crc, size } = entry;
    const kind = kindOf(name) ?? "xml";
    if (entry.encrypted) {
      this.#skip(name, REASON.encrypted);
    } else if (!bytes) {
      this.#skip(name, REASON.damaged);
    } else if (size > MAX_SIZE[kind]) {
      this.#skip(name, REASON.tooBig);
    } else if (kind === "xml") {
      this.#queue(name, { method, crc, size, bytes });
    } else if (kind === "zip" && depth >= MAX_DEPTH) {
      this.#skip(name, REASON.tooDeep);
    } else {
      const plain = await inflate(bytes, method);
      // A nested ZIP checks its own entries.
      if (!plain || (kind === "txt" && !(await isIntact(plain, crc)))) {
        this.#skip(name, REASON.damaged);
      } else if (kind === "zip") {
        this.#progress.done++;
        await this.#zip(name, plain, depth + 1);
      } else if (!(await this.#metadata(name, plain))) {
        this.#progress.total--;
        return false;
      }
    }
    return true;
  }

  /** `false` when the text isn't SAT metadata. */
  async #metadata(name: string, blob: Blob): Promise<boolean> {
    if (!isMetadata(await blob.slice(0, 64).text())) {
      return false;
    }
    try {
      this.#sink.statuses(readMetadata(await blob.text()));
      this.#progress.done++;
    } catch (error) {
      this.#skip(name, error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  #queue(name: string, stored: Stored): void {
    this.#pending.push({ name, stored });
    this.#pendingBytes += stored.bytes.length;
    if (this.#pending.length >= BATCH_FILES || this.#pendingBytes >= BATCH_BYTES) {
      this.#flush();
    }
  }

  #flush(): void {
    const pending = this.#pending;
    if (!pending.length) {
      return;
    }
    this.#pending = [];
    this.#pendingBytes = 0;
    this.#sink.batch({ names: pending.map(({ name }) => name), packed: this.#read(pending.map(({ stored }) => stored)) });
    this.#progress.done += pending.length;
    this.#sink.progress({ ...this.#progress });
  }

  #skip(name: string, reason: string): void {
    this.#sink.skipped({ name, reason });
    this.#progress.done++;
  }
}

/** Goes through the dropped files, into ZIPs (and ZIPs inside them), and reads their XMLs in batches. */
export async function collect(sources: Array<Source>, read: (files: Array<Stored>) => Packed, sink: Sink): Promise<void> {
  const collection = new Collection(read, sink);
  for (const source of sources) {
    await collection.add(source);
  }
  collection.finish();
}
