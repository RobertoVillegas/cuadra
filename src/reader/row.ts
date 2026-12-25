/** Lo que sale de leer un archivo. Los importes van en millonésimas de la moneda del CFDI. */
export type Row = {
  status: Status;
  version: string;
  uuid: string;
  date: string;
  series: string;
  folio: string;
  type: string;
  method: string;
  form: string;
  currency: string;
  issuer: string;
  issuerName: string;
  receiver: string;
  receiverName: string;
  use: string;
  subtotal: number;
  discount: number;
  total: number;
  rate: number;
  vat: number;
  ieps: number;
  otherTaxes: number;
  heldIsr: number;
  heldVat: number;
  heldIeps: number;
  local: number;
  heldLocal: number;
  charges: number;
  items: number;
  itemDiscounts: number;
  itemCount: number;
  paid: number;
  paidVat: number;
  /** Conceptos que son combustible para vehículos. */
  fuelItems: number;
  /**
   * Lo que liquida cada complemento de pago, factura por factura:
   * "UUID,importe,forma,pesos del pago,fecha,IVA,IVA retenido;". Los impuestos van vacíos si no los desglosa.
   */
  settles: string;
  /** Las facturas a las que se refiere: "UUID;UUID;". */
  related: string;
};

export const STATUS = { ok: 0, notCfdi: 1, oldVersion: 2, brokenXml: 3, badAmount: 4, badZip: 5 } as const;
export type Status = (typeof STATUS)[keyof typeof STATUS];

/** Mismo orden que `Doc.write` en engine/cuadra.blood. */
const TEXTS = [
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
  "receiver",
  "receiverName",
  "use",
  "settles",
  "related",
] as const satisfies Array<keyof Row>;
const NUMBERS = [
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
  "fuelItems",
] as const satisfies Array<keyof Row>;
export const NUMS = NUMBERS.length;

export function emptyRow(status: Status = STATUS.ok): Row {
  const row: Record<string, string | number> = {};
  for (const key of TEXTS) {
    row[key] = "";
  }
  for (const key of NUMBERS) {
    row[key] = 0;
  }
  row.status = status;
  return row as Row;
}

/** Un lote de filas en la forma en que lo entrega el motor: barato de mover entre hilos. */
export type Packed = { count: number; texts: string; nums: Float64Array };

export function unpack({ count, texts, nums }: Packed): Array<Row> {
  const lines = texts.split("\u001e");
  const rows: Array<Row> = [];
  for (let r = 0; r < count; r++) {
    const fields = lines[r]!.split("\u001f");
    const row: Record<string, string | number> = {};
    for (let i = 0; i < TEXTS.length; i++) {
      row[TEXTS[i]!] = fields[i]!;
    }
    for (let i = 0; i < NUMS; i++) {
      row[NUMBERS[i]!] = nums[r * NUMS + i]!;
    }
    rows.push(row as Row);
  }
  return rows;
}

export function pack(rows: Array<Row>): Packed {
  const nums = new Float64Array(rows.length * NUMS);
  rows.forEach((row, r) => NUMBERS.forEach((key, i) => (nums[r * NUMS + i] = row[key])));
  return { count: rows.length, texts: rows.map((row) => TEXTS.map((key) => row[key]).join("\u001f") + "\u001e").join(""), nums };
}
