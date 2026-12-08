/**
 * CSV helpers with spreadsheet formula-injection protection (CWE-1236).
 * Cells beginning with = + - @ TAB or CR are prefixed with a single quote so
 * Excel/Sheets treat them as text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [headers.map(escapeCsvCell).join(","), ...rows.map((r) => r.map(escapeCsvCell).join(","))];
  // BOM so Excel opens UTF-8 Arabic text correctly.
  return `﻿${lines.join("\r\n")}\r\n`;
}
