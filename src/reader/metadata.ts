/** SAT metadata: a TXT with one line per invoice that, unlike the XML, says whether it was cancelled. */
const HEADER = "Uuid~RfcEmisor~";
const SEPARATOR = "~";
const CANCELLED = "0";
const VALID = "1";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `cancelled`: the date ("2025-03-01"), `UNKNOWN_DATE` when it isn't given, or empty while the invoice is valid. */
export type SatStatus = { uuid: string; cancelled: string };
export const UNKNOWN_DATE = "?";

export const isMetadata = (text: string): boolean => text.startsWith(HEADER);

export function readMetadata(text: string): Array<SatStatus> {
  // When rows end in CRLF, a lone LF is part of a name.
  const lineEnd = text[text.indexOf("\n") - 1] === "\r" ? "\r\n" : "\n";
  const [head = "", ...lines] = text.split(lineEnd);
  const columns = head.split(SEPARATOR);
  const statusColumn = columns.indexOf("Estatus");
  const dateColumn = columns.indexOf("FechaCancelacion");
  if (statusColumn < 0 || dateColumn < 0) {
    throw new Error("Los metadatos no dicen el estatus");
  }
  return lines.filter(Boolean).map((line) => {
    const fields = line.split(SEPARATOR);
    // A name may contain the separator, so the last columns are counted from the end.
    const shift = fields.length - columns.length;
    const uuid = fields[0]?.trim().toUpperCase();
    const status = fields[statusColumn + shift]?.trim();
    if (shift < 0 || !uuid || (status !== CANCELLED && status !== VALID)) {
      throw new Error("Los metadatos están incompletos");
    }
    if (status === VALID) {
      return { uuid, cancelled: "" };
    }
    const date = fields[dateColumn + shift]?.trim().slice(0, 10) ?? "";
    return { uuid, cancelled: DATE.test(date) ? date : UNKNOWN_DATE };
  });
}
