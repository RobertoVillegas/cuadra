/** Los metadatos del SAT: un TXT con una línea por factura que, a diferencia del XML, dice si se canceló. */
const HEADER = "Uuid~RfcEmisor~";

export const isMetadata = (text: string): boolean => text.startsWith(HEADER);

/** `cancelled` es la fecha, "2025-03-01", `UNKNOWN_DATE` si no la trae, o vacío si la factura está vigente. */
export type SatStatus = { uuid: string; cancelled: string };
export const UNKNOWN_DATE = "?";

export function readMetadata(text: string): Array<SatStatus> {
  // Si los renglones terminan en CRLF, un LF suelto es parte de un nombre.
  const crlf = text[text.indexOf("\n") - 1] === "\r";
  const [head = "", ...lines] = crlf ? text.split("\r\n") : text.split("\n");
  const columns = head.split("~");
  const status = columns.indexOf("Estatus");
  const date = columns.indexOf("FechaCancelacion");
  if (status < 0 || date < 0) {
    throw new Error("Los metadatos no dicen el estatus");
  }
  const rows: Array<SatStatus> = [];
  for (const line of lines) {
    if (!line) {
      continue;
    }
    const fields = line.split("~");
    // Un nombre puede traer "~": las columnas del final se cuentan desde atrás.
    const shift = fields.length - columns.length;
    const uuid = fields[0]!.trim().toUpperCase();
    const value = fields[status + shift]?.trim();
    if (shift < 0 || !uuid || (value !== "0" && value !== "1")) {
      throw new Error("Los metadatos están incompletos");
    }
    const day = fields[date + shift]!.trim().slice(0, 10);
    rows.push({ uuid, cancelled: value === "1" ? "" : /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : UNKNOWN_DATE });
  }
  return rows;
}
