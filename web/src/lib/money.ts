export function formatRM(sen: number): string {
  const sign = sen < 0 ? "-" : "";
  const abs = Math.abs(Math.round(sen));
  const ringgit = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, "0");
  return `${sign}RM${ringgit.toLocaleString("en-MY")}.${cents}`;
}

export function senToInput(sen: number): string {
  return (sen / 100).toFixed(2);
}

export function parseRMToSen(input: string): number | null {
  const cleaned = input.trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}
