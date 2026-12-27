import { record } from "../record.ts";

/** Same order as `Doc.write` in engine/cuadra.blood. */
const TEXT_FIELDS = [
  "version",
  "uuid",
  "date",
  "series",
  "folio",
  "type",
  "method",
  "form",
  "currency",
  "issuer",
  "issuerName",
  /** SAT code of the issuer's tax regime: "626" is RESICO. */
  "issuerRegime",
  "receiver",
  "receiverName",
  "use",
  /**
   * What a payment complement settles, one invoice after another:
   * "UUID,amount,form,payment in pesos,date,VAT,withheld VAT,VAT base,0% base;".
   * The last four are empty when it doesn't itemize taxes.
   */
  "settles",
  /** The invoices this CFDI refers to: "UUID;UUID;". */
  "related",
] as const;

/** Amounts are in millionths of the CFDI's own currency. */
const NUMBER_FIELDS = [
  "status",
  "subtotal",
  "discount",
  "total",
  "rate",
  "vat",
  "ieps",
  "otherTaxes",
  "heldIsr",
  "heldVat",
  "heldIeps",
  "local",
  "heldLocal",
  "charges",
  "items",
  "itemDiscounts",
  "itemCount",
  "paid",
  "paidVat",
  /** Line items that are vehicle fuel. */
  "fuelItems",
  /** What was sold with VAT, before taxes. */
  "vatBase",
  /** What was sold at the 0% rate. Exempt sales are in neither. */
  "zeroBase",
] as const;

type TextField = (typeof TEXT_FIELDS)[number];
type NumberField = (typeof NUMBER_FIELDS)[number];

/** What reading one file yields. */
export type Row = Record<TextField, string> & Record<NumberField, number>;

export const NUMBERS_PER_ROW = NUMBER_FIELDS.length;

export const STATUS = { ok: 0, notCfdi: 1, oldVersion: 2, brokenXml: 3, badAmount: 4, badZip: 5 } as const;

export const emptyRow = (status: number = STATUS.ok): Row => ({
  ...record(TEXT_FIELDS, () => ""),
  ...record(NUMBER_FIELDS, () => 0),
  status,
});

/** A batch of rows the way the engine returns them: cheap to move between threads. */
export type Packed = { count: number; texts: string; numbers: Float64Array };

// Neither character is allowed in XML, so no field can contain them.
const FIELD_END = "\u001F";
const ROW_END = "\u001E";

export const unpack = ({ count, texts, numbers }: Packed): Array<Row> =>
  texts.split(ROW_END, count).map((line, index) => {
    const fields = line.split(FIELD_END);
    const start = index * NUMBERS_PER_ROW;
    return {
      ...record(TEXT_FIELDS, (_, i) => fields[i] ?? ""),
      ...record(NUMBER_FIELDS, (_, i) => numbers[start + i] ?? 0),
    };
  });

export const pack = (rows: Array<Row>): Packed => ({
  count: rows.length,
  texts: rows.map((row) => TEXT_FIELDS.map((field) => row[field]).join(FIELD_END) + ROW_END).join(""),
  numbers: Float64Array.from(rows.flatMap((row) => NUMBER_FIELDS.map((field) => row[field]))),
});
