/**
 * One CSV cell. Values that a spreadsheet would run as a formula (leading = + - @ or a control character)
 * get a leading apostrophe so merchant names typed by someone else cannot execute when opened in Excel or Sheets.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value == null) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && typeof value === "string") text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(",");
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  return [csvRow(header), ...rows.map(csvRow)].join("\r\n") + "\r\n";
}
