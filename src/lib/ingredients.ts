export const INGREDIENT_KINDS = ["ingredient", "packaging"] as const;
export type IngredientKind = (typeof INGREDIENT_KINDS)[number];

export const BASE_UNITS = ["g", "ml", "pcs"] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export const ADJUSTMENT_REASONS = ["spoiled", "spilled", "recount", "other"] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

export function isIngredientKind(v: unknown): v is IngredientKind {
  return typeof v === "string" && (INGREDIENT_KINDS as readonly string[]).includes(v);
}

export function isBaseUnit(v: unknown): v is BaseUnit {
  return typeof v === "string" && (BASE_UNITS as readonly string[]).includes(v);
}

export function isAdjustmentReason(v: unknown): v is AdjustmentReason {
  return typeof v === "string" && (ADJUSTMENT_REASONS as readonly string[]).includes(v);
}

export function isPositiveNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function isNonZeroNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v !== 0;
}

/**
 * Computes weighted average cost in sen per base unit.
 * When stock_qty > 0: stock_value_sen / stock_qty.
 * Otherwise falls back to the last active purchase's unit cost (or 0 if never purchased).
 */
export function computeAvgCostSenPerUnit(
  stockQty: number,
  stockValueSen: number,
  lastPurchaseUnitCostSen: number | null,
): number {
  if (stockQty > 0 && stockValueSen >= 0) {
    return stockValueSen / stockQty;
  }
  return lastPurchaseUnitCostSen ?? 0;
}

/**
 * Formats a unit cost (in sen per base unit) as RM with 4 decimals for g/ml (e.g. RM0.0022)
 * or 2 decimals when >= RM0.10 / pcs so small gram prices stay readable.
 */
export function formatUnitCostRM(senPerUnit: number, unit: BaseUnit): string {
  const rm = senPerUnit / 100;
  const decimals = unit === "pcs" && rm >= 0.1 ? 2 : 4;
  return `RM${rm.toFixed(decimals)} / ${unit}`;
}
