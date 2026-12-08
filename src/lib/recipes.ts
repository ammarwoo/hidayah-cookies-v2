export const RECIPE_BASES = ["per_batch", "per_jar"] as const;
export type RecipeBasis = (typeof RECIPE_BASES)[number];

export function isRecipeBasis(v: unknown): v is RecipeBasis {
  return typeof v === "string" && (RECIPE_BASES as readonly string[]).includes(v);
}

export type CostedRecipeLine = {
  ingredient_id: number;
  qty: number;
  basis: RecipeBasis;
  avg_cost_sen_per_unit: number;
  line_cost_sen: number;
};

export type RecipeCostSummary = {
  ingredient_cost_per_batch_sen: number;
  ingredient_cost_per_jar_sen: number;
  packaging_cost_per_jar_sen: number;
  estimated_cost_per_jar_sen: number;
  estimated_margin_sen: number;
};

/**
 * Calculates recipe costs from line items and current weighted average unit costs.
 * - per_batch items sum to ingredient_cost_per_batch_sen
 * - ingredient_cost_per_jar_sen = ROUND(ingredient_cost_per_batch_sen / jars_per_batch)
 * - per_jar items sum to packaging_cost_per_jar_sen
 * - estimated_cost_per_jar_sen = ingredient_cost_per_jar_sen + packaging_cost_per_jar_sen
 */
export function computeRecipeCosts(
  lines: { qty: number; basis: RecipeBasis; avg_cost_sen_per_unit: number }[],
  jarsPerBatch: number,
  sellingPriceSen: number,
): RecipeCostSummary {
  let batchExactSen = 0;
  let jarExactSen = 0;

  for (const line of lines) {
    const cost = line.qty * line.avg_cost_sen_per_unit;
    if (line.basis === "per_batch") {
      batchExactSen += cost;
    } else {
      jarExactSen += cost;
    }
  }

  const ingredientCostPerBatchSen = Math.round(batchExactSen);
  const ingredientCostPerJarSen = Math.round(ingredientCostPerBatchSen / jarsPerBatch);
  const packagingCostPerJarSen = Math.round(jarExactSen);
  const estimatedCostPerJarSen = ingredientCostPerJarSen + packagingCostPerJarSen;
  const estimatedMarginSen = sellingPriceSen - estimatedCostPerJarSen;

  return {
    ingredient_cost_per_batch_sen: ingredientCostPerBatchSen,
    ingredient_cost_per_jar_sen: ingredientCostPerJarSen,
    packaging_cost_per_jar_sen: packagingCostPerJarSen,
    estimated_cost_per_jar_sen: estimatedCostPerJarSen,
    estimated_margin_sen: estimatedMarginSen,
  };
}
