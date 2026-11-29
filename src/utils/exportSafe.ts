/**
 * Spreadsheet Formula Injection Protection (D-07 / OWASP CSV Injection)
 * Escapes string cells beginning with '=', '+', '-', '@', '\t', or '\r' by prefixing a single quote "'".
 * Plain numbers (including negative numbers in numeric columns) are preserved as numbers.
 */

const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

export function sanitizeCsvCell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'boolean') {
    return value;
  }

  const str = String(value);
  if (str.length === 0) {
    return '';
  }

  const firstChar = str[0];
  if (FORMULA_TRIGGER_CHARS.has(firstChar)) {
    return `'${str}`;
  }

  // Also check if leading whitespace precedes a formula trigger
  const trimmed = str.trimStart();
  if (trimmed.length > 0 && FORMULA_TRIGGER_CHARS.has(trimmed[0])) {
    return `'${str}`;
  }

  return str;
}

export function sanitizeCsvRecord<T extends Record<string, unknown>>(
  record: T
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, val] of Object.entries(record)) {
    safe[key] = sanitizeCsvCell(val);
  }
  return safe;
}

export function sanitizeCsvRows<T extends Record<string, unknown>>(
  rows: T[]
): Record<string, string | number | boolean>[] {
  return rows.map((row) => sanitizeCsvRecord(row));
}
