import { Hono } from "hono";
import { isValidDate, isValidMonth, todayMY } from "../lib/dates";
import {
  computeAvgCostSenPerUnit,
  isAdjustmentReason,
  isBaseUnit,
  isIngredientKind,
  isNonZeroNumber,
  isPositiveNumber,
  type BaseUnit,
  type IngredientKind,
} from "../lib/ingredients";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { AppEnv } from "../types";

export type IngredientRow = {
  id: number;
  name: string;
  kind: IngredientKind;
  base_unit: BaseUnit;
  is_active: number;
  created_at: string;
  updated_at: string;
};

type IngredientSummaryQueryRow = IngredientRow & {
  stock_qty: number;
  stock_value_sen: number;
  last_purchase_unit_cost_sen: number | null;
};

export type IngredientSummary = IngredientRow & {
  stock_qty: number;
  stock_value_sen: number;
  avg_cost_sen_per_unit: number;
  avg_cost_rm_per_unit: number;
  is_negative_stock: boolean;
};

export type PurchaseRow = {
  id: number;
  ingredient_id: number;
  supplier: string;
  receipt_no: string;
  purchase_date: string;
  qty: number;
  total_price_sen: number;
  status: "active" | "voided";
  void_reason: string;
  voided_at: string;
  created_at: string;
};

export type MovementRow = {
  id: number;
  ingredient_id: number;
  moved_at: string;
  qty: number;
  value_sen: number;
  type: "purchase" | "batch_use" | "adjustment" | "void_reversal";
  reason: string;
  note: string;
  purchase_id: number | null;
  batch_id: number | null;
  created_at: string;
};

const SUMMARY_SQL = `
  SELECT i.*,
         COALESCE((SELECT SUM(m.qty) FROM ingredient_movements m WHERE m.ingredient_id = i.id), 0) AS stock_qty,
         COALESCE((SELECT SUM(m.value_sen) FROM ingredient_movements m WHERE m.ingredient_id = i.id), 0) AS stock_value_sen,
         (
           SELECT CAST(p.total_price_sen AS REAL) / p.qty
           FROM ingredient_purchases p
           WHERE p.ingredient_id = i.id AND p.status = 'active'
           ORDER BY p.purchase_date DESC, p.id DESC
           LIMIT 1
         ) AS last_purchase_unit_cost_sen
  FROM ingredients i
`;

function toSummary(row: IngredientSummaryQueryRow): IngredientSummary {
  const stockQty = Number(row.stock_qty ?? 0);
  const stockValueSen = Math.round(Number(row.stock_value_sen ?? 0));
  const avgSen = computeAvgCostSenPerUnit(
    stockQty,
    stockValueSen,
    row.last_purchase_unit_cost_sen === null ? null : Number(row.last_purchase_unit_cost_sen),
  );
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    base_unit: row.base_unit,
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at,
    stock_qty: stockQty,
    stock_value_sen: stockValueSen,
    avg_cost_sen_per_unit: avgSen,
    avg_cost_rm_per_unit: Number((avgSen / 100).toFixed(6)),
    is_negative_stock: stockQty < 0,
  };
}

export async function getIngredientSummary(
  db: D1Database,
  id: number,
): Promise<IngredientSummary | null> {
  const row = await db
    .prepare(`${SUMMARY_SQL} WHERE i.id = ?`)
    .bind(id)
    .first<IngredientSummaryQueryRow>();
  return row ? toSummary(row) : null;
}

export const ingredientsRoutes = new Hono<AppEnv>();

ingredientsRoutes.get("/", async (c) => {
  const kind = (c.req.query("kind") ?? "").trim();
  const activeOnly = c.req.query("active_only") === "1";
  const monthParam = (c.req.query("month") ?? "").trim();
  const month = monthParam || todayMY().slice(0, 7);
  if (!isValidMonth(month)) {
    return c.json({ error: "Month must be YYYY-MM" }, 400);
  }

  const where: string[] = [];
  const params: unknown[] = [];

  if (kind) {
    if (!isIngredientKind(kind)) return c.json({ error: "Invalid kind filter" }, 400);
    where.push("i.kind = ?");
    params.push(kind);
  }
  if (activeOnly) {
    where.push("i.is_active = 1");
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `${SUMMARY_SQL} ${whereSql} ORDER BY i.is_active DESC, i.kind ASC, i.name COLLATE NOCASE ASC`,
  )
    .bind(...params)
    .all<IngredientSummaryQueryRow>();

  const monthlyRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(total_price_sen), 0) AS total_sen, COUNT(*) AS receipt_count
     FROM ingredient_purchases
     WHERE status = 'active' AND substr(purchase_date, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number; receipt_count: number }>();

  const { results: supplierRows } = await c.env.DB.prepare(
    `SELECT DISTINCT TRIM(supplier) AS supplier
     FROM ingredient_purchases
     WHERE TRIM(supplier) != ''
     ORDER BY supplier COLLATE NOCASE ASC`,
  ).all<{ supplier: string }>();

  const summaries = results.map(toSummary);
  const totalInventoryValueSen = summaries
    .filter((s) => s.is_active === 1 && s.stock_value_sen > 0)
    .reduce((sum, s) => sum + s.stock_value_sen, 0);

  return c.json({
    month,
    monthly_purchases_sen: Number(monthlyRow?.total_sen ?? 0),
    monthly_receipt_count: Number(monthlyRow?.receipt_count ?? 0),
    total_inventory_value_sen: totalInventoryValueSen,
    suppliers: supplierRows.map((r) => r.supplier),
    ingredients: summaries,
  });
});

ingredientsRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid ingredient ID" }, 400);

  const ingredient = await getIngredientSummary(c.env.DB, id);
  if (!ingredient) return c.json({ error: "Ingredient not found" }, 404);

  const { results: purchases } = await c.env.DB.prepare(
    `SELECT * FROM ingredient_purchases
     WHERE ingredient_id = ?
     ORDER BY purchase_date DESC, id DESC`,
  )
    .bind(id)
    .all<PurchaseRow>();

  const { results: movements } = await c.env.DB.prepare(
    `SELECT * FROM ingredient_movements
     WHERE ingredient_id = ?
     ORDER BY moved_at DESC, id DESC`,
  )
    .bind(id)
    .all<MovementRow>();

  return c.json({ ingredient, purchases, movements });
});

ingredientsRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: "Item name is required" }, 400);

  if (!isIngredientKind(body.kind)) {
    return c.json({ error: "Kind must be 'ingredient' or 'packaging'" }, 400);
  }
  if (!isBaseUnit(body.base_unit)) {
    return c.json({ error: "Base unit must be 'g', 'ml', or 'pcs'" }, 400);
  }

  const result = await c.env.DB.prepare(
    "INSERT INTO ingredients (name, kind, base_unit) VALUES (?, ?, ?)",
  )
    .bind(name, body.kind, body.base_unit)
    .run();

  const ingredient = await getIngredientSummary(c.env.DB, result.meta.last_row_id);
  return c.json({ ingredient }, 201);
});

ingredientsRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid ingredient ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM ingredients WHERE id = ?")
    .bind(id)
    .first<IngredientRow>();
  if (!existing) return c.json({ error: "Ingredient not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  let name = existing.name;
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      return c.json({ error: "Item name cannot be empty" }, 400);
    }
    name = body.name.trim();
  }

  let isActive = existing.is_active;
  if (body.is_active !== undefined) {
    if (typeof body.is_active === "boolean") {
      isActive = body.is_active ? 1 : 0;
    } else if (body.is_active === 0 || body.is_active === 1) {
      isActive = body.is_active;
    } else {
      return c.json({ error: "is_active must be boolean or 0/1" }, 400);
    }
  }

  await c.env.DB.prepare(
    "UPDATE ingredients SET name = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(name, isActive, id)
    .run();

  const ingredient = await getIngredientSummary(c.env.DB, id);
  return c.json({ ingredient });
});

// Ingredients & packaging are deactivated, never deleted.
ingredientsRoutes.delete("/:id", (c) =>
  c.json({ error: "Items cannot be deleted. Deactivate the item instead." }, 405),
);

// Record a purchase (in base units: g, ml, or pcs)
ingredientsRoutes.post("/:id/purchases", async (c) => {
  const ingredientId = Number(c.req.param("id"));
  if (!isPositiveInt(ingredientId)) return c.json({ error: "Invalid ingredient ID" }, 400);

  const existing = await getIngredientSummary(c.env.DB, ingredientId);
  if (!existing) return c.json({ error: "Ingredient not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isPositiveNumber(body.qty)) {
    return c.json({ error: "Purchase quantity must be greater than 0" }, 400);
  }
  if (!isNonNegativeInt(body.total_price_sen)) {
    return c.json({ error: "Total price must be 0 or more (in sen)" }, 400);
  }

  const purchaseDate = body.purchase_date === undefined ? todayMY() : body.purchase_date;
  if (!isValidDate(purchaseDate)) {
    return c.json({ error: "Purchase date must be YYYY-MM-DD" }, 400);
  }

  const supplier = typeof body.supplier === "string" ? body.supplier.trim() : "";
  const receiptNo = typeof body.receipt_no === "string" ? body.receipt_no.trim() : "";

  const inserted = await c.env.DB.prepare(
    `INSERT INTO ingredient_purchases (ingredient_id, supplier, receipt_no, purchase_date, qty, total_price_sen)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(ingredientId, supplier, receiptNo, purchaseDate, body.qty, body.total_price_sen)
    .run();

  const purchaseId = inserted.meta.last_row_id;

  const moveNote = [
    supplier ? `Purchase from ${supplier}` : "Purchase",
    receiptNo ? `(${receiptNo})` : "",
  ]
    .filter(Boolean)
    .join(" ");

  await c.env.DB.prepare(
    `INSERT INTO ingredient_movements (ingredient_id, moved_at, qty, value_sen, type, note, purchase_id)
     VALUES (?, ?, ?, ?, 'purchase', ?, ?)`,
  )
    .bind(
      ingredientId,
      purchaseDate,
      body.qty,
      body.total_price_sen,
      moveNote,
      purchaseId,
    )
    .run();

  const purchase = await c.env.DB.prepare("SELECT * FROM ingredient_purchases WHERE id = ?")
    .bind(purchaseId)
    .first<PurchaseRow>();
  const ingredient = await getIngredientSummary(c.env.DB, ingredientId);

  return c.json({ purchase, ingredient }, 201);
});

// Void a wrong purchase (reverses stock & recalculates weighted average, keeps audit trail)
ingredientsRoutes.post("/purchases/:purchaseId/void", async (c) => {
  const purchaseId = Number(c.req.param("purchaseId"));
  if (!isPositiveInt(purchaseId)) return c.json({ error: "Invalid purchase ID" }, 400);

  const purchase = await c.env.DB.prepare("SELECT * FROM ingredient_purchases WHERE id = ?")
    .bind(purchaseId)
    .first<PurchaseRow>();
  if (!purchase) return c.json({ error: "Purchase not found" }, 404);
  if (purchase.status === "voided") {
    return c.json({ error: "Purchase is already voided" }, 400);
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

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE ingredient_purchases
       SET status = 'voided', void_reason = ?, voided_at = ?
       WHERE id = ?`,
    ).bind(voidReason, voidDate, purchaseId),
    c.env.DB.prepare(
      `INSERT INTO ingredient_movements
         (ingredient_id, moved_at, qty, value_sen, type, reason, note, purchase_id)
       VALUES (?, ?, ?, ?, 'void_reversal', 'void_purchase', ?, ?)`,
    ).bind(
      purchase.ingredient_id,
      voidDate,
      -purchase.qty,
      -purchase.total_price_sen,
      voidReason,
      purchaseId,
    ),
  ]);

  const updatedPurchase = await c.env.DB.prepare("SELECT * FROM ingredient_purchases WHERE id = ?")
    .bind(purchaseId)
    .first<PurchaseRow>();
  const ingredient = await getIngredientSummary(c.env.DB, purchase.ingredient_id);

  return c.json({ purchase: updatedPurchase, ingredient });
});

// Stock adjustment (spoiled, spilled, recount, other) — preserves weighted average cost
ingredientsRoutes.post("/:id/adjustments", async (c) => {
  const ingredientId = Number(c.req.param("id"));
  if (!isPositiveInt(ingredientId)) return c.json({ error: "Invalid ingredient ID" }, 400);

  const existing = await getIngredientSummary(c.env.DB, ingredientId);
  if (!existing) return c.json({ error: "Ingredient not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isNonZeroNumber(body.qty)) {
    return c.json({ error: "Adjustment quantity must be a non-zero number" }, 400);
  }
  if (!isAdjustmentReason(body.reason)) {
    return c.json({ error: "Reason must be spoiled, spilled, recount, or other" }, 400);
  }

  const movedAt = body.moved_at === undefined ? todayMY() : body.moved_at;
  if (!isValidDate(movedAt)) {
    return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

  // Value change uses current weighted average so average cost per unit does not shift
  const valueSen = Math.round(body.qty * existing.avg_cost_sen_per_unit);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO ingredient_movements
       (ingredient_id, moved_at, qty, value_sen, type, reason, note)
     VALUES (?, ?, ?, ?, 'adjustment', ?, ?)`,
  )
    .bind(ingredientId, movedAt, body.qty, valueSen, body.reason, note)
    .run();

  const movement = await c.env.DB.prepare("SELECT * FROM ingredient_movements WHERE id = ?")
    .bind(inserted.meta.last_row_id)
    .first<MovementRow>();
  const ingredient = await getIngredientSummary(c.env.DB, ingredientId);

  return c.json({ movement, ingredient }, 201);
});
