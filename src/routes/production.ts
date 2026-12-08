import { Hono } from "hono";
import { isValidDate, todayMY } from "../lib/dates";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { RecipeBasis } from "../lib/recipes";
import type { AppEnv } from "../types";
import { getIngredientSummary } from "./ingredients";
import { fetchProductRecipeDetail } from "./recipes";

type BatchRow = {
  id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  recipe_version_id: number;
  recipe_version_no: number;
  order_id: number | null;
  batch_date: string;
  status: "planned" | "completed" | "cancelled" | "voided";
  planned_batches: number;
  estimated_cost_sen: number;
  jars_made: number;
  jars_damaged: number;
  jars_saleable: number;
  ingredient_cost_sen: number;
  packaging_cost_sen: number;
  total_cost_sen: number;
  cost_per_jar_sen: number;
  wastage_value_sen: number;
  note: string;
  void_reason: string;
  voided_at: string;
  created_at: string;
  updated_at: string;
};

type BatchItemRow = {
  id: number;
  batch_id: number;
  ingredient_id: number;
  ingredient_name: string;
  base_unit: string;
  basis: RecipeBasis;
  estimated_qty: number;
  actual_qty: number;
  unit_cost_sen: number;
  cost_sen: number;
};

const BATCH_SELECT_SQL = `
  SELECT pb.*,
         p.name AS product_name,
         p.jars_per_batch,
         rv.version_no AS recipe_version_no
  FROM production_batches pb
  JOIN products p ON p.id = pb.product_id
  JOIN recipe_versions rv ON rv.id = pb.recipe_version_id
`;

async function fetchBatchDetail(db: D1Database, batchId: number) {
  const batch = await db
    .prepare(`${BATCH_SELECT_SQL} WHERE pb.id = ?`)
    .bind(batchId)
    .first<BatchRow>();
  if (!batch) return null;

  const { results: items } = await db
    .prepare(
      `SELECT pbi.*, i.name AS ingredient_name, i.base_unit
       FROM production_batch_items pbi
       JOIN ingredients i ON i.id = pbi.ingredient_id
       WHERE pbi.batch_id = ?
       ORDER BY pbi.basis ASC, i.name COLLATE NOCASE ASC`,
    )
    .bind(batchId)
    .all<BatchItemRow>();

  return { ...batch, items };
}

export const productionRoutes = new Hono<AppEnv>();

productionRoutes.get("/", async (c) => {
  const status = (c.req.query("status") ?? "").trim();
  const productIdParam = (c.req.query("product_id") ?? "").trim();

  const where: string[] = [];
  const params: unknown[] = [];

  if (status) {
    if (!["planned", "completed", "cancelled", "voided"].includes(status)) {
      return c.json({ error: "Invalid status filter" }, 400);
    }
    where.push("pb.status = ?");
    params.push(status);
  }

  if (productIdParam) {
    const pid = Number(productIdParam);
    if (!isPositiveInt(pid)) return c.json({ error: "Invalid product_id" }, 400);
    where.push("pb.product_id = ?");
    params.push(pid);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `${BATCH_SELECT_SQL} ${whereSql} ORDER BY pb.batch_date DESC, pb.id DESC`,
  )
    .bind(...params)
    .all<BatchRow>();

  return c.json({ batches: results });
});

productionRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, id);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  return c.json({ batch });
});

// Create a Planned batch (no stock moves yet)
productionRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const productId = body.product_id;
  if (!isPositiveInt(productId)) {
    return c.json({ error: "Product is required" }, 400);
  }

  const plannedBatches = body.planned_batches;
  if (!isPositiveInt(plannedBatches)) {
    return c.json({ error: "Planned dough batches must be at least 1" }, 400);
  }

  const batchDate = body.batch_date === undefined ? todayMY() : body.batch_date;
  if (!isValidDate(batchDate)) {
    return c.json({ error: "Batch date must be YYYY-MM-DD" }, 400);
  }

  let orderId: number | null = null;
  if (body.order_id !== undefined && body.order_id !== null && body.order_id !== "") {
    if (!isPositiveInt(body.order_id)) {
      return c.json({ error: "Invalid order ID" }, 400);
    }
    const order = await c.env.DB.prepare("SELECT id FROM orders WHERE id = ?")
      .bind(body.order_id)
      .first<{ id: number }>();
    if (!order) return c.json({ error: "Linked order not found" }, 404);
    orderId = order.id;
  }

  const recipeDetail = await fetchProductRecipeDetail(c.env.DB, productId);
  if (!recipeDetail) return c.json({ error: "Product not found" }, 404);
  if (!recipeDetail.current_version) {
    return c.json(
      { error: "This product has no recipe yet. Create a recipe under Costs → Recipes first." },
      400,
    );
  }

  const version = recipeDetail.current_version;
  const plannedJars = plannedBatches * recipeDetail.product.jars_per_batch;
  const note = typeof body.note === "string" ? body.note.trim() : "";

  let estimatedExactSen = 0;
  const plannedItems = version.items.map((item) => {
    const estQty = item.basis === "per_batch" ? item.qty * plannedBatches : item.qty * plannedJars;
    const estLineCost = estQty * item.avg_cost_sen_per_unit;
    estimatedExactSen += estLineCost;
    return {
      ingredient_id: item.ingredient_id,
      basis: item.basis,
      estimated_qty: estQty,
    };
  });

  const estimatedCostSen = Math.round(estimatedExactSen);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO production_batches
       (product_id, recipe_version_id, order_id, batch_date, status, planned_batches, estimated_cost_sen, note)
     VALUES (?, ?, ?, ?, 'planned', ?, ?, ?)`,
  )
    .bind(productId, version.id, orderId, batchDate, plannedBatches, estimatedCostSen, note)
    .run();

  const batchId = inserted.meta.last_row_id;

  if (plannedItems.length > 0) {
    await c.env.DB.batch(
      plannedItems.map((it) =>
        c.env.DB.prepare(
          `INSERT INTO production_batch_items (batch_id, ingredient_id, basis, estimated_qty, actual_qty)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(batchId, it.ingredient_id, it.basis, it.estimated_qty, it.estimated_qty),
      ),
    );
  }

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch }, 201);
});

// Complete a Planned batch: deducts ingredients & packaging, adds saleable jars to finished goods
productionRoutes.post("/:id/complete", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "planned") {
    return c.json({ error: `Only planned batches can be completed (current: ${batch.status})` }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const jarsMade = body.jars_made;
  if (!isPositiveInt(jarsMade)) {
    return c.json({ error: "Actual jars made must be at least 1" }, 400);
  }

  const jarsDamaged = body.jars_damaged === undefined ? 0 : body.jars_damaged;
  if (!isNonNegativeInt(jarsDamaged)) {
    return c.json({ error: "Damaged jars must be 0 or more" }, 400);
  }

  const jarsSaleable = jarsMade - jarsDamaged;
  if (jarsSaleable < 1) {
    return c.json({ error: "Saleable jars must be at least 1 (cannot complete with 0 saleable jars)" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : batch.note;

  // Map optional per-item actual_qty overrides
  const overrideMap = new Map<string, number>();
  if (Array.isArray(body.items)) {
    for (const raw of body.items as Record<string, unknown>[]) {
      const iid = Number(raw.ingredient_id);
      const basis = String(raw.basis);
      const actualQty = Number(raw.actual_qty);
      if (!Number.isFinite(actualQty) || actualQty < 0) {
        return c.json({ error: "Actual ingredient/packaging quantity must be 0 or more" }, 400);
      }
      overrideMap.set(`${iid}:${basis}`, actualQty);
    }
  }

  // Fetch recipe items so default packaging scales with jars_made (Q5 decision C)
  const { results: recipeItems } = await c.env.DB.prepare(
    "SELECT ingredient_id, basis, qty FROM recipe_version_items WHERE version_id = ?",
  )
    .bind(batch.recipe_version_id)
    .all<{ ingredient_id: number; basis: RecipeBasis; qty: number }>();

  const recipePerJarMap = new Map<number, number>();
  for (const ri of recipeItems) {
    if (ri.basis === "per_jar") recipePerJarMap.set(ri.ingredient_id, Number(ri.qty));
  }

  const warnings: string[] = [];
  let ingredientCostSen = 0;
  let packagingCostSen = 0;

  const updates: {
    item_id: number;
    ingredient_id: number;
    basis: RecipeBasis;
    actual_qty: number;
    unit_cost_sen: number;
    cost_sen: number;
  }[] = [];

  for (const item of batch.items) {
    const key = `${item.ingredient_id}:${item.basis}`;
    let actualQty: number;
    if (overrideMap.has(key)) {
      actualQty = overrideMap.get(key)!;
    } else if (item.basis === "per_jar") {
      const perJar = recipePerJarMap.get(item.ingredient_id) ?? 0;
      actualQty = perJar * jarsMade;
    } else {
      actualQty = Number(item.estimated_qty);
    }

    const ingSummary = await getIngredientSummary(c.env.DB, item.ingredient_id);
    const unitCostSen = ingSummary?.avg_cost_sen_per_unit ?? 0;
    const costSen = Math.round(actualQty * unitCostSen);

    if (item.basis === "per_batch") {
      ingredientCostSen += costSen;
    } else {
      packagingCostSen += costSen;
    }

    const projectedStock = (ingSummary?.stock_qty ?? 0) - actualQty;
    if (projectedStock < 0) {
      warnings.push(
        `${item.ingredient_name}: stock is now ${projectedStock} ${item.base_unit} (negative stock).`,
      );
    }

    updates.push({
      item_id: item.id,
      ingredient_id: item.ingredient_id,
      basis: item.basis,
      actual_qty: actualQty,
      unit_cost_sen: unitCostSen,
      cost_sen: costSen,
    });
  }

  const totalCostSen = ingredientCostSen + packagingCostSen;
  const costPerJarSen = Math.round(totalCostSen / jarsSaleable);
  const wastageValueSen = Math.round((totalCostSen * jarsDamaged) / jarsMade);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE production_batches
       SET status = 'completed',
           jars_made = ?,
           jars_damaged = ?,
           jars_saleable = ?,
           ingredient_cost_sen = ?,
           packaging_cost_sen = ?,
           total_cost_sen = ?,
           cost_per_jar_sen = ?,
           wastage_value_sen = ?,
           note = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(
      jarsMade,
      jarsDamaged,
      jarsSaleable,
      ingredientCostSen,
      packagingCostSen,
      totalCostSen,
      costPerJarSen,
      wastageValueSen,
      note,
      batchId,
    ),
    // Finished-goods stock increases by saleable jars ONLY, valued at total batch cost
    c.env.DB.prepare(
      `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note, batch_id)
       VALUES (?, ?, ?, ?, 'production', ?, ?)`,
    ).bind(
      batch.product_id,
      batch.batch_date,
      jarsSaleable,
      totalCostSen,
      `Batch #${batchId} (${jarsSaleable} saleable, ${jarsDamaged} damaged)`,
      batchId,
    ),
  ];

  for (const u of updates) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE production_batch_items
         SET actual_qty = ?, unit_cost_sen = ?, cost_sen = ?
         WHERE id = ?`,
      ).bind(u.actual_qty, u.unit_cost_sen, u.cost_sen, u.item_id),
    );
    if (u.actual_qty > 0) {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO ingredient_movements
             (ingredient_id, moved_at, qty, value_sen, type, note, batch_id)
           VALUES (?, ?, ?, ?, 'batch_use', ?, ?)`,
        ).bind(
          u.ingredient_id,
          batch.batch_date,
          -u.actual_qty,
          -u.cost_sen,
          `Batch #${batchId} (${batch.product_name})`,
          batchId,
        ),
      );
    }
  }

  await c.env.DB.batch(statements);

  const completed = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: completed, warnings });
});

// Cancel a Planned batch (no stock moved)
productionRoutes.post("/:id/cancel", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "planned") {
    return c.json({ error: "Only planned batches can be cancelled" }, 400);
  }

  await c.env.DB.prepare(
    "UPDATE production_batches SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?",
  )
    .bind(batchId)
    .run();

  const updated = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: updated });
});

// Void a Completed batch: reverses all ingredient, packaging, and finished-goods movements
productionRoutes.post("/:id/void", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "completed") {
    return c.json({ error: "Only completed batches can be voided" }, 400);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    // optional body
  }
  const voidReason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim()
      : "Voided by owner";
  const voidDate = todayMY();

  const { results: ingMoves } = await c.env.DB.prepare(
    "SELECT ingredient_id, qty, value_sen FROM ingredient_movements WHERE batch_id = ? AND type = 'batch_use'",
  )
    .bind(batchId)
    .all<{ ingredient_id: number; qty: number; value_sen: number }>();

  const { results: stockMoves } = await c.env.DB.prepare(
    "SELECT product_id, qty, value_sen FROM stock_movements WHERE batch_id = ? AND type = 'production'",
  )
    .bind(batchId)
    .all<{ product_id: number; qty: number; value_sen: number }>();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE production_batches
       SET status = 'voided', void_reason = ?, voided_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(voidReason, voidDate, batchId),
  ];

  for (const m of ingMoves) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO ingredient_movements
           (ingredient_id, moved_at, qty, value_sen, type, reason, note, batch_id)
         VALUES (?, ?, ?, ?, 'void_reversal', 'void_batch', ?, ?)`,
      ).bind(m.ingredient_id, voidDate, -Number(m.qty), -Number(m.value_sen), voidReason, batchId),
    );
  }

  for (const sm of stockMoves) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements
           (product_id, moved_at, qty, value_sen, type, reason, note, batch_id)
         VALUES (?, ?, ?, ?, 'production_void', 'void_batch', ?, ?)`,
      ).bind(sm.product_id, voidDate, -Number(sm.qty), -Number(sm.value_sen), voidReason, batchId),
    );
  }

  await c.env.DB.batch(statements);

  const voided = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: voided });
});
