/**
 * Money helpers. All monetary amounts are stored as integer sen (RM 1.00 = 100 sen).
 */

export function toSen(rm: number | string): number {
  const num = typeof rm === "number" ? rm : Number(rm.trim());
  if (!Number.isFinite(num)) {
    throw new Error("Invalid money amount");
  }
  return Math.round(num * 100);
}

export function formatRM(sen: number): string {
  const sign = sen < 0 ? "-" : "";
  const abs = Math.abs(Math.round(sen));
  const ringgit = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, "0");
  return `${sign}RM${ringgit.toLocaleString("en-MY")}.${cents}`;
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}
