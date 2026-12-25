import { unpack } from "../reader/row.ts";
import type { Batch, Skipped } from "../reader/collect.ts";
import type { SatStatus } from "../reader/metadata.ts";
import { toInvoice, unreadable } from "./invoice.ts";
import type { Invoice, Problem } from "./invoice.ts";

export type Unread = { id: number; file: string; reason: string };
export type Duplicate = { id: number; file: string; invoice: Invoice };

/** Todo lo leído hasta ahora. Se reemplaza, no se muta, para que React vea los cambios. */
export type Library = {
  invoices: Array<Invoice>;
  duplicates: Array<Duplicate>;
  unread: Array<Unread>;
  /** Lo que dicen los metadatos del SAT, por UUID: fecha de cancelación, o vacío si está vigente. */
  statuses: ReadonlyMap<string, string>;
};

export const EMPTY: Library = { invoices: [], duplicates: [], unread: [], statuses: new Map() };

/** Junta lotes. Cuenta una sola vez cada UUID, aunque llegue en otro ZIP. */
export class Collector {
  #library = {
    invoices: [] as Array<Invoice>,
    duplicates: [] as Array<Duplicate>,
    unread: [] as Array<Unread>,
    statuses: new Map<string, string>(),
  };
  #byUuid = new Map<string, Invoice>();
  #next = 1;

  add({ names, packed }: Batch): void {
    for (const [i, row] of unpack(packed).entries()) {
      const file = names[i]!;
      const id = this.#next++;
      const reason = unreadable(row);
      if (reason) {
        this.#library.unread.push({ id, file, reason });
        continue;
      }
      const invoice = toInvoice(row, id, file);
      const first = invoice.uuid && this.#byUuid.get(invoice.uuid);
      if (first) {
        const same = first.total === invoice.total && first.issuer === invoice.issuer && first.receiver === invoice.receiver;
        const detail = same
          ? `Es la misma que ${first.file}. Se cuenta una vez`
          : `Tiene el UUID de ${first.file}, pero sus datos son distintos`;
        this.#library.duplicates.push({ id, file, invoice: { ...invoice, problems: [{ kind: "duplicate", detail } satisfies Problem] } });
        continue;
      }
      if (invoice.uuid) {
        this.#byUuid.set(invoice.uuid, invoice);
      }
      this.#library.invoices.push(invoice);
    }
  }

  /** Una factura cancelada no vuelve a estar vigente: si dos archivos no coinciden, gana la cancelación. */
  mark(statuses: Array<SatStatus>): void {
    for (const { uuid, cancelled } of statuses) {
      this.#library.statuses.set(uuid, cancelled || (this.#library.statuses.get(uuid) ?? ""));
    }
  }

  skip({ name, reason }: Skipped): void {
    this.#library.unread.push({ id: this.#next++, file: name, reason });
  }

  snapshot(): Library {
    const { invoices, duplicates, unread, statuses } = this.#library;
    return { invoices: invoices.slice(), duplicates: duplicates.slice(), unread: unread.slice(), statuses };
  }
}
