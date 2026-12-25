import type { Batch, Skipped } from "../reader/collect.ts";
import type { SatStatus } from "../reader/metadata.ts";
import { unpack } from "../reader/row.ts";
import { toInvoice, unreadableReason } from "./invoice.ts";
import type { Invoice } from "./invoice.ts";

export type Unread = { id: number; file: string; reason: string };
export type Duplicate = { id: number; file: string; invoice: Invoice };

/** Everything read so far. It's replaced, never mutated, so React sees the changes. */
export type Library = {
  invoices: Array<Invoice>;
  duplicates: Array<Duplicate>;
  unread: Array<Unread>;
  /** What the SAT metadata says, by UUID: the cancellation date, or empty while it's valid. */
  statuses: ReadonlyMap<string, string>;
};

export const EMPTY_LIBRARY: Library = { invoices: [], duplicates: [], unread: [], statuses: new Map() };

function describeDuplicate(first: Invoice, repeated: Invoice): string {
  const isSame = first.total === repeated.total && first.issuer === repeated.issuer && first.receiver === repeated.receiver;
  return isSame ? `Es la misma que ${first.file}. Se cuenta una vez` : `Tiene el UUID de ${first.file}, pero sus datos son distintos`;
}

/** Puts batches together. Each UUID counts once, even if it arrives in another ZIP. */
export class Collector {
  readonly #invoices: Array<Invoice> = [];
  readonly #duplicates: Array<Duplicate> = [];
  readonly #unread: Array<Unread> = [];
  readonly #statuses = new Map<string, string>();
  readonly #byUuid = new Map<string, Invoice>();
  #nextId = 1;

  add({ names, packed }: Batch): void {
    for (const [i, row] of unpack(packed).entries()) {
      const file = names[i] ?? "";
      const id = this.#nextId++;
      const reason = unreadableReason(row);
      if (reason) {
        this.#unread.push({ id, file, reason });
      } else {
        this.#addInvoice(toInvoice(row, id, file));
      }
    }
  }

  /** A cancelled invoice never becomes valid again: if two files disagree, the cancellation wins. */
  mark(statuses: Array<SatStatus>): void {
    for (const { uuid, cancelled } of statuses) {
      this.#statuses.set(uuid, cancelled || (this.#statuses.get(uuid) ?? ""));
    }
  }

  skip({ name, reason }: Skipped): void {
    this.#unread.push({ id: this.#nextId++, file: name, reason });
  }

  snapshot(): Library {
    return {
      invoices: [...this.#invoices],
      duplicates: [...this.#duplicates],
      unread: [...this.#unread],
      statuses: new Map(this.#statuses),
    };
  }

  #addInvoice(invoice: Invoice): void {
    const { id, file, uuid } = invoice;
    const first = this.#byUuid.get(uuid);
    if (first) {
      const problems = [{ kind: "duplicate" as const, detail: describeDuplicate(first, invoice) }];
      this.#duplicates.push({ id, file, invoice: { ...invoice, problems } });
      return;
    }
    // Unstamped invoices have no UUID, so there's no telling whether they're repeated.
    if (uuid) {
      this.#byUuid.set(uuid, invoice);
    }
    this.#invoices.push(invoice);
  }
}
