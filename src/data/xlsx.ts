import { strToU8, Zip, ZipDeflate } from "fflate";

// Un XLSX mínimo: hojas con encabezado fijo, filtros, y celdas de texto, dinero, entero o fecha.
// Los textos van como `inlineStr`, así que Excel nunca los toma por fórmulas.

export type Cell = string | number | null;
export type Column = { title: string; width: number; type: "text" | "money" | "integer" | "rate" | "date" };
export type Sheet = { name: string; columns: Array<Column>; rows: Iterable<Array<Cell>>; bold?: (row: Array<Cell>) => boolean };

const STYLE = { text: 0, money: 1, integer: 2, date: 3, rate: 4 } as const;
const HEADER_STYLE = 5;
const BOLD_OFFSET = 6;

// Caracteres que XML 1.0 no admite ni escapados.
const INVALID =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const MAX_TEXT = 32_767;

const escape = (text: string) =>
  text.slice(0, MAX_TEXT).replaceAll(INVALID, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** Número de serie de Excel para "2026-11-05T10:00:00", sin mover la zona horaria. */
export function serial(date: string): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d))?/.exec(date);
  if (!m) {
    return null;
  }
  const [y, mo, d, h, mi, s] = m.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, s) / 86_400_000 + 25_569;
}

function cell(value: Cell, column: Column, bold: boolean): string {
  const style = STYLE[column.type] + (bold ? BOLD_OFFSET : 0);
  if (value === null || value === "") {
    return bold ? `<c s="${style}"/>` : "<c/>";
  }
  if (column.type === "date" && typeof value === "string") {
    const n = serial(value);
    return n === null ? `<c t="inlineStr"><is><t>${escape(value)}</t></is></c>` : `<c s="${style}"><v>${n}</v></c>`;
  }
  if (typeof value === "number") {
    return `<c s="${style}"><v>${value}</v></c>`;
  }
  return `<c s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
}

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

const FORMATS = [0, 4, 3, 164, 165];
const xfs = (font: number) =>
  FORMATS.map((f) => `<xf numFmtId="${f}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`);
const STYLES = `${HEAD}<styleSheet ${NS}><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border/><border><bottom style="medium"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="11">${xfs(0).join("")}<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>${xfs(1).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const CHUNK = 1000;

function* sheetXml({ columns, rows, bold }: Sheet): Generator<string> {
  yield `${HEAD}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join("")}</cols><sheetData><row>${columns.map((c) => `<c s="${HEADER_STYLE}" t="inlineStr"><is><t>${escape(c.title)}</t></is></c>`).join("")}</row>`;
  let text = "";
  let count = 0;
  for (const row of rows) {
    const strong = bold?.(row) ?? false;
    text += `<row>${columns.map((c, i) => cell(row[i] ?? null, c, strong)).join("")}</row>`;
    if (++count % CHUNK === 0) {
      yield text;
      text = "";
    }
  }
  yield `${text}</sheetData><autoFilter ref="A1:${letter(columns.length - 1)}${count + 1}"/></worksheet>`;
}

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

/** Escribe el libro por pedazos y cede el hilo entre uno y otro: la página no se congela. */
export async function xlsx(sheets: Array<Sheet>): Promise<Blob> {
  const chunks: Array<Uint8Array<ArrayBuffer>> = [];
  const failures: Array<Error> = [];
  const zip = new Zip((error, data) => {
    if (error) {
      failures.push(error);
    } else {
      chunks.push(data as Uint8Array<ArrayBuffer>);
    }
  });
  const file = async (name: string, parts: Iterable<string>) => {
    const entry = new ZipDeflate(name, { level: 3 });
    zip.add(entry);
    for (const part of parts) {
      entry.push(strToU8(part));
      await breathe();
    }
    entry.push(new Uint8Array(), true);
    if (failures[0]) {
      throw failures[0];
    }
  };
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  await file("[Content_Types].xml", [
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`,
  ]);
  await file("_rels/.rels", [
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  ]);
  await file("xl/workbook.xml", [
    `${HEAD}<workbook ${NS} xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  ]);
  await file("xl/_rels/workbook.xml.rels", [
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  ]);
  await file("xl/styles.xml", [STYLES]);
  for (const [i, sheet] of sheets.entries()) {
    await file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet));
  }
  zip.end();
  if (failures[0]) {
    throw failures[0];
  }
  return new Blob(chunks, { type: `${type}.sheet` });
}
