/**
 * RFC 4180 CSV with spreadsheet formula-injection protection (M4 contract §8, OWASP "CSV Injection").
 * A cell starting with = + - @ (or a tab / carriage return, which some spreadsheets also treat as a
 * formula start) gets a leading apostrophe, so Excel and Sheets show it as text and never evaluate it.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'string'
        ? value
        : String(value as number | boolean | bigint);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

export function csvRow(values: readonly unknown[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}
