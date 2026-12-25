/** Reads a ZIP's index without loading the whole file: it only asks for the pieces it needs. */
export type ZipEntry = {
  name: string;
  method: number;
  crc: number;
  packedSize: number;
  size: number;
  offset: number;
  encrypted: boolean;
};

/** Its message is shown to the user. */
export class ZipError extends Error {}

const DAMAGED = "El ZIP está dañado";
const INCOMPLETE = "El ZIP está incompleto";

const SIGNATURE = {
  local: 0x04_03_4b_50,
  central: 0x02_01_4b_50,
  end: 0x06_05_4b_50,
  end64: 0x06_06_4b_50,
  end64Locator: 0x07_06_4b_50,
};
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
const END64_SIZE = 56;
const END64_LOCATOR_SIZE = 20;
const MAX_UINT16 = 0xff_ff;
/** In a ZIP64, the real value is in the entry's extra field. */
const SEE_EXTRA = 0xff_ff_ff_ff;
const ZIP64_EXTRA = 1;
const ENCRYPTED_FLAG = 1;

async function view(blob: Blob, from: number, size: number): Promise<DataView> {
  if (from < 0 || from + size > blob.size) {
    throw new ZipError(INCOMPLETE);
  }
  return new DataView(await blob.slice(from, from + size).arrayBuffer());
}

export async function isZip(blob: Blob): Promise<boolean> {
  if (blob.size < END_SIZE) {
    return false;
  }
  const signature = (await view(blob, 0, 4)).getUint32(0, true);
  return signature === SIGNATURE.local || signature === SIGNATURE.end;
}

type Directory = { count: number; size: number; at: number };

/** The end record is the last thing in the file, but a comment of up to 64 KB may follow it. */
async function findDirectory(blob: Blob): Promise<Directory> {
  const tailSize = Math.min(blob.size, END_SIZE + MAX_UINT16);
  const tail = await view(blob, blob.size - tailSize, tailSize);
  const isEnd = (at: number) => tail.getUint32(at, true) === SIGNATURE.end && at + END_SIZE + tail.getUint16(at + 20, true) <= tailSize;
  let end = tailSize - END_SIZE;
  while (end >= 0 && !isEnd(end)) {
    end--;
  }
  if (end < 0) {
    throw new ZipError(INCOMPLETE);
  }
  const locator = end - END64_LOCATOR_SIZE;
  if (locator < 0 || tail.getUint32(locator, true) !== SIGNATURE.end64Locator) {
    return { count: tail.getUint16(end + 10, true), size: tail.getUint32(end + 12, true), at: tail.getUint32(end + 16, true) };
  }
  const end64 = await view(blob, Number(tail.getBigUint64(locator + 8, true)), END64_SIZE);
  if (end64.getUint32(0, true) !== SIGNATURE.end64) {
    throw new ZipError(DAMAGED);
  }
  return {
    count: Number(end64.getBigUint64(32, true)),
    size: Number(end64.getBigUint64(40, true)),
    at: Number(end64.getBigUint64(48, true)),
  };
}

/** Fills in the sizes that didn't fit in 32 bits. */
function applyZip64(entry: ZipEntry, index: DataView, from: number, to: number): void {
  let at = from;
  while (at + 4 <= to) {
    const id = index.getUint16(at, true);
    const end = at + 4 + index.getUint16(at + 2, true);
    if (id === ZIP64_EXTRA && end <= to) {
      let value = at + 4;
      for (const key of ["size", "packedSize", "offset"] as const) {
        if (entry[key] === SEE_EXTRA && value + 8 <= end) {
          entry[key] = Number(index.getBigUint64(value, true));
          value += 8;
        }
      }
    }
    at = end;
  }
}

export async function zipEntries(blob: Blob): Promise<Array<ZipEntry>> {
  const { count, size, at: directory } = await findDirectory(blob);
  const index = await view(blob, directory, size);
  const names = new TextDecoder();
  const entries: Array<ZipEntry> = [];
  let at = 0;
  while (entries.length < count) {
    if (at + CENTRAL_SIZE > size || index.getUint32(at, true) !== SIGNATURE.central) {
      throw new ZipError(DAMAGED);
    }
    const extra = at + CENTRAL_SIZE + index.getUint16(at + 28, true);
    const comment = extra + index.getUint16(at + 30, true);
    const next = comment + index.getUint16(at + 32, true);
    if (next > size) {
      throw new ZipError(DAMAGED);
    }
    const nameBytes = new Uint8Array(index.buffer, at + CENTRAL_SIZE, extra - at - CENTRAL_SIZE);
    const entry: ZipEntry = {
      name: names.decode(nameBytes).replaceAll("\\", "/"),
      encrypted: (index.getUint16(at + 8, true) & ENCRYPTED_FLAG) !== 0,
      method: index.getUint16(at + 10, true),
      crc: index.getUint32(at + 16, true),
      packedSize: index.getUint32(at + 20, true),
      size: index.getUint32(at + 24, true),
      offset: index.getUint32(at + 42, true),
    };
    applyZip64(entry, index, extra, comment);
    entries.push(entry);
    at = next;
  }
  return entries;
}

/** Fetches the stored bytes of neighboring entries with a single read. `null` for an entry that isn't where the index says. */
export async function zipBytes(blob: Blob, entries: Array<ZipEntry>): Promise<Array<Uint8Array<ArrayBuffer> | null>> {
  const from = Math.min(...entries.map(({ offset }) => offset));
  // The local header may carry different extra fields than the index, so leave some room.
  const to = Math.min(blob.size, Math.max(...entries.map((e) => e.offset + LOCAL_SIZE + e.packedSize)) + 2 * MAX_UINT16);
  if (from >= to) {
    return entries.map(() => null);
  }
  const buffer = await blob.slice(from, to).arrayBuffer();
  const chunk = new DataView(buffer);
  return entries.map(({ offset, packedSize }) => {
    const at = offset - from;
    if (at + LOCAL_SIZE > buffer.byteLength || chunk.getUint32(at, true) !== SIGNATURE.local) {
      return null;
    }
    const start = at + LOCAL_SIZE + chunk.getUint16(at + 26, true) + chunk.getUint16(at + 28, true);
    return start + packedSize <= buffer.byteLength ? new Uint8Array(buffer, start, packedSize) : null;
  });
}
