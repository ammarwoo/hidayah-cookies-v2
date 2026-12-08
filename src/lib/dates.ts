/**
 * Date helpers pinned to Malaysia time (UTC+8).
 */

const MY_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export function todayMY(now = new Date()): string {
  const shifted = new Date(now.getTime() + MY_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidMonth(value: unknown): value is string {
  if (typeof value !== "string" || !MONTH_RE.test(value)) return false;
  const m = Number(value.slice(5, 7));
  return m >= 1 && m <= 12;
}

export function monthOf(dateStr: string): string {
  return dateStr.slice(0, 7);
}
