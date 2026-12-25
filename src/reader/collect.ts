import { crc32 } from "./fallback.ts";
import { isMetadata, readMetadata } from "./metadata.ts";
import type { SatStatus } from "./metadata.ts";
import type { Packed } from "./row.ts";
import { LOOSE } from "./stored.ts";
import type { Stored } from "./stored.ts";
import { isZip, zipBytes, zipEntries, ZipError } from "./zip.ts";
import type { ZipEntry } from "./zip.ts";

export type Source = { name: string; blob: Blob };
export type Batch = { names: Array<string>; packed: Packed };
/** Archivo que no llegó al lector: cifrado, incompleto o un ZIP que no abre. */
export type Skipped = { name: string; reason: string };
export type Progress = { done: number; total: number };

export type Sink = {
  batch: (batch: Batch) => void;
  statuses: (statuses: Array<SatStatus>) => void;
  skipped: (skipped: Skipped) => void;
  progress: (progress: Progress) => void;
};

const MAX_FILES = 1000;
const MAX_BYTES = 8 << 20;
/** Una factura pesa unos KB. Con más de esto no es una, o es un ZIP hecho para tronar el navegador. */
const MAX_XML = 32 << 20;
const MAX_NESTED = 1 << 30;
/** Los metadatos de un millón de facturas pesan unos 250 MB. */
const MAX_METADATA = 400 << 20;
const MAX_DEPTH = 3;

const isXml = (name: string) => /\.xml$/i.test(name);
const isZipName = (name: string) => /\.zip$/i.test(name);
const isTxt = (name: string) => /\.txt$/i.test(name);
const isHidden = (name: string) => name.startsWith("__MACOSX/") || name.split("/").at(-1)!.startsWith("._");

async function inflate(bytes: Uint8Array, method: number): Promise<Blob> {
  if (method === 0) {
    return new Blob([bytes as Uint8Array<ArrayBuffer>]);
  }
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).blob();
}

/** Recorre los archivos soltados, entra a los ZIP (también a los que vienen dentro de otro) y lee los XML por lotes. */
export async function collect(sources: Array<Source>, read: (files: Array<Stored>) => Packed, sink: Sink): Promise<void> {
  const progress: Progress = { done: 0, total: 0 };
  let pending: Array<{ name: string; stored: Stored }> = [];
  let bytes = 0;

  const flush = () => {
    if (!pending.length) {
      return;
    }
    sink.batch({ names: pending.map((p) => p.name), packed: read(pending.map((p) => p.stored)) });
    progress.done += pending.length;
    pending = [];
    bytes = 0;
    sink.progress({ ...progress });
  };
  const add = (name: string, stored: Stored) => {
    pending.push({ name, stored });
    bytes += stored.bytes.length;
    if (pending.length >= MAX_FILES || bytes >= MAX_BYTES) {
      flush();
    }
  };
  const skip = (name: string, reason: string) => {
    sink.skipped({ name, reason });
    progress.done++;
  };

  /** Regresa `false` si el TXT no es de metadatos. */
  const metadata = async (name: string, blob: Blob): Promise<boolean> => {
    if (!isMetadata(await blob.slice(0, 64).text())) {
      return false;
    }
    try {
      sink.statuses(readMetadata(await blob.text()));
      progress.done++;
    } catch (error) {
      skip(name, error instanceof Error ? error.message : String(error));
    }
    return true;
  };

  const zip = async (name: string, blob: Blob, depth: number): Promise<void> => {
    let entries: Array<ZipEntry>;
    try {
      entries = await zipEntries(blob);
    } catch (error) {
      if (!(error instanceof ZipError)) {
        throw error;
      }
      progress.total++;
      return skip(name, error.message);
    }
    const files = entries.filter(
      (e) => !e.name.endsWith("/") && !isHidden(e.name) && (isXml(e.name) || isZipName(e.name) || isTxt(e.name)),
    );
    files.sort((a, b) => a.offset - b.offset);
    progress.total += files.length;
    // Un TXT cualquiera no cuenta como archivo por leer.
    let useful = files.length;
    for (let i = 0; i < files.length;) {
      const first = files[i]!;
      let j = i + 1;
      while (j < files.length && j - i < MAX_FILES && files[j]!.offset + files[j]!.packed - first.offset < MAX_BYTES) {
        j++;
      }
      const group = files.slice(i, j);
      i = j;
      const stored = await zipBytes(blob, group);
      for (const [k, entry] of group.entries()) {
        const data = stored[k];
        const limit = isXml(entry.name) ? MAX_XML : isTxt(entry.name) ? MAX_METADATA : MAX_NESTED;
        if (entry.encrypted) {
          skip(entry.name, "Tiene contraseña");
        } else if (!data) {
          skip(entry.name, "El ZIP está dañado");
        } else if (entry.size > limit) {
          skip(entry.name, "Es demasiado grande para ser una factura");
        } else if (isXml(entry.name)) {
          add(entry.name, { method: entry.method, crc: entry.crc, size: entry.size, bytes: data });
        } else if (isTxt(entry.name)) {
          const inner = await inflate(data, entry.method).catch(() => null);
          if (!inner || crc32(new Uint8Array(await inner.arrayBuffer())) !== entry.crc) {
            skip(entry.name, "El ZIP está dañado");
          } else if (!(await metadata(entry.name, inner))) {
            useful--;
            progress.total--;
          }
        } else if (depth >= MAX_DEPTH) {
          skip(entry.name, "Hay demasiados ZIP dentro de otros");
        } else {
          const inner = await inflate(data, entry.method).catch(() => null);
          if (inner) {
            progress.done++;
            await zip(entry.name, inner, depth + 1);
          } else {
            skip(entry.name, "El ZIP está dañado");
          }
        }
      }
      // `data` apunta al pedazo leído: se vacía antes de pedir el siguiente.
      flush();
    }
    if (!useful) {
      progress.total++;
      skip(name, "El ZIP no trae facturas ni metadatos");
    }
  };

  for (const { name, blob } of sources) {
    if (await isZip(blob)) {
      await zip(name, blob, 1);
      continue;
    }
    progress.total++;
    if (isTxt(name) && blob.size <= MAX_METADATA && (await metadata(name, blob))) {
      continue;
    }
    if (!isXml(name)) {
      skip(name, "No es XML, ZIP ni metadatos del SAT");
    } else if (blob.size > MAX_XML) {
      skip(name, "Es demasiado grande para ser una factura");
    } else {
      add(name, { method: LOOSE, crc: 0, size: blob.size, bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
  }
  flush();
  sink.progress({ ...progress });
}
