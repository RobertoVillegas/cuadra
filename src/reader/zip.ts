/** Lee el índice de un ZIP sin cargar el archivo completo: solo se piden los pedazos que hacen falta. */
export type ZipEntry = { name: string; method: number; crc: number; packed: number; size: number; offset: number; encrypted: boolean };

export class ZipError extends Error {}

const END = 0x06_05_4b_50;
const END64_LOCATOR = 0x07_06_4b_50;
const END64 = 0x06_06_4b_50;
const CENTRAL = 0x02_01_4b_50;
const LOCAL = 0x04_03_4b_50;
const LOCAL_SIZE = 30;
const MAX32 = 0xff_ff_ff_ff;

async function view(blob: Blob, from: number, size: number): Promise<DataView> {
  if (from < 0 || from + size > blob.size) {
    throw new ZipError("El ZIP está incompleto");
  }
  return new DataView(await blob.slice(from, from + size).arrayBuffer());
}

export async function isZip(blob: Blob): Promise<boolean> {
  if (blob.size < 22) {
    return false;
  }
  const start = (await view(blob, 0, 4)).getUint32(0, true);
  return start === LOCAL || start === END;
}

export async function zipEntries(blob: Blob): Promise<Array<ZipEntry>> {
  const tailSize = Math.min(blob.size, 22 + 0xff_ff);
  const tailAt = blob.size - tailSize;
  const tail = await view(blob, tailAt, tailSize);
  let end = tailSize - 22;
  while (end >= 0 && !(tail.getUint32(end, true) === END && end + 22 + tail.getUint16(end + 20, true) <= tailSize)) {
    end--;
  }
  if (end < 0) {
    throw new ZipError("El ZIP está incompleto");
  }
  let count = tail.getUint16(end + 10, true);
  let size = tail.getUint32(end + 12, true);
  let at = tail.getUint32(end + 16, true);
  if (end >= 20 && tail.getUint32(end - 20, true) === END64_LOCATOR) {
    const big = await view(blob, Number(tail.getBigUint64(end - 12, true)), 56);
    if (big.getUint32(0, true) !== END64) {
      throw new ZipError("El ZIP está dañado");
    }
    count = Number(big.getBigUint64(32, true));
    size = Number(big.getBigUint64(40, true));
    at = Number(big.getBigUint64(48, true));
  }
  const index = await view(blob, at, size);
  const names = new TextDecoder();
  const entries: Array<ZipEntry> = [];
  let i = 0;
  while (entries.length < count) {
    if (i + 46 > size || index.getUint32(i, true) !== CENTRAL) {
      throw new ZipError("El ZIP está dañado");
    }
    const nameSize = index.getUint16(i + 28, true);
    const extraSize = index.getUint16(i + 30, true);
    const next = i + 46 + nameSize + extraSize + index.getUint16(i + 32, true);
    if (next > size) {
      throw new ZipError("El ZIP está dañado");
    }
    const entry: ZipEntry = {
      name: names.decode(new Uint8Array(index.buffer, i + 46, nameSize)).replaceAll("\\", "/"),
      encrypted: (index.getUint16(i + 8, true) & 1) === 1,
      method: index.getUint16(i + 10, true),
      crc: index.getUint32(i + 16, true),
      packed: index.getUint32(i + 20, true),
      size: index.getUint32(i + 24, true),
      offset: index.getUint32(i + 42, true),
    };
    let x = i + 46 + nameSize;
    const extraEnd = x + extraSize;
    while (x + 4 <= extraEnd) {
      const id = index.getUint16(x, true);
      const stop = x + 4 + index.getUint16(x + 2, true);
      if (id === 1 && stop <= extraEnd) {
        let v = x + 4;
        for (const key of ["size", "packed", "offset"] as const) {
          if (entry[key] !== MAX32 || v + 8 > stop) {
            continue;
          }
          entry[key] = Number(index.getBigUint64(v, true));
          v += 8;
        }
      }
      x = stop;
    }
    entries.push(entry);
    i = next;
  }
  return entries;
}

/** Trae los bytes guardados de varias entradas seguidas con una sola lectura. */
export async function zipBytes(blob: Blob, entries: Array<ZipEntry>): Promise<Array<Uint8Array | null>> {
  const from = Math.min(...entries.map((e) => e.offset));
  // El encabezado local puede traer campos extra distintos a los del índice: se deja un margen.
  const to = Math.min(blob.size, Math.max(...entries.map((e) => e.offset + LOCAL_SIZE + e.packed)) + 2 * 0xff_ff);
  if (from >= to) {
    return entries.map(() => null);
  }
  const chunk = await view(blob, from, to - from);
  return entries.map((e) => {
    const at = e.offset - from;
    if (at + LOCAL_SIZE > chunk.byteLength || chunk.getUint32(at, true) !== LOCAL) {
      return null;
    }
    const start = at + LOCAL_SIZE + chunk.getUint16(at + 26, true) + chunk.getUint16(at + 28, true);
    return start + e.packed <= chunk.byteLength ? new Uint8Array(chunk.buffer, start, e.packed) : null;
  });
}
