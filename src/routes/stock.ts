import { Hono } from "hono";
import { isValidDate, todayMY } from "../lib/dates";
import { isPositiveInt } from "../lib/money";
import {
  getProductStockSummary,
  isStockAdjustmentReason,
  listProductStockSummaries,
} from "../lib/stock";
import type { AppEnv } from "../types";

type StockMovementRow = {
  id: number;
  product_id: number;
  moved_at: string;
  qty: number;
  value_sen: number;
  type: string;
  reason: string;
  note: string;
  order_id: number | null;
  batch_id: number | null;
  created_at: string;
};

export const stockRoutes = new Hono<AppEnv>();

stockRoutes.get("/", async (c) => {
  const stock = await listProductStockSummaries(c.env.DB);
  return c.json({ stock });
});

stockRoutes.get("/:productId", async (c) => {
  const productId = Number(c.req.param("productId"));
  if (!isPositiveInt(productId)) return c.json({ error: "Invalid product ID" }, 400);

  const summary = await getProductStockSummary(c.env.DB, productId);
  if (!summary) return c.json({ error: "Product not found" }, 404);

  const { results: movements } = await c.env.DB.prepare(
    `SELECT * FROM stock_movements
     WHERE product_id = ?
     ORDER BY moved_at DESC, id DESC`,
  )
    .bind(productId)
    .all<StockMovementRow>();

  return c.json({ product: summary, movements });
});

stockRoutes.post("/:productId/adjustments", async (c) => {
  const productId = Number(c.req.param("productId"));
  if (!isPositiveInt(productId)) return c.json({ error: "Invalid product ID" }, 400);

  const summary = await getProductStockSummary(c.env.DB, productId);
  if (!summary) return c.json({ error: "Product not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const qty = body.qty;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty === 0) {
    return c.json({ error: "Adjustment quantity must be a non-zero whole number of jars" }, 400);
  }

  if (!isStockAdjustmentReason(body.reason)) {
    return c.json({ error: "Reason must be broken, gift, sample, or recount" }, 400);
  }

  const movedAt = body.moved_at === undefined ? todayMY() : body.moved_at;
  if (!isValidDate(movedAt)) {
    return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  const avgCost = summary.avg_cost_per_jar_sen ?? 0;
  const valueSen = Math.round(qty * avgCost);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, reason, note)
     VALUES (?, ?, ?, ?, 'adjustment', ?, ?)`,
  )
    .bind(productId, movedAt, qty, valueSen, body.reason, note)
    .run();

  const movement = await c.env.DB.prepare("SELECT * FROM stock_movements WHERE id = ?")
    .bind(inserted.meta.last_row_id)
    .first<StockMovementRow>();
  const updated = await getProductStockSummary(c.env.DB, productId);

  return c.json({ movement, product: updated }, 201);
});
