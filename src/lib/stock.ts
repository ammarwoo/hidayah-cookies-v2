import { todayMY } from "./dates";

export const STOCK_ADJUSTMENT_REASONS = ["broken", "gift", "sample", "recount"] as const;
export type StockAdjustmentReason = (typeof STOCK_ADJUSTMENT_REASONS)[number];

export function isStockAdjustmentReason(v: unknown): v is StockAdjustmentReason {
  return typeof v === "string" && (STOCK_ADJUSTMENT_REASONS as readonly string[]).includes(v);
}

export type ProductStockSummary = {
  product_id: number;
  product_name: string;
  price_sen: number;
  jars_per_batch: number;
  image_data: string;
  is_active: number;
  stock_qty: number;
  stock_value_sen: number;
  avg_cost_per_jar_sen: number | null;
  is_negative_stock: boolean;
};

type StockQueryRow = {
  product_id: number;
  product_name: string;
  price_sen: number;
  jars_per_batch: number;
  image_data: string;
  is_active: number;
  stock_qty: number;
  stock_value_sen: number;
  last_batch_cost_per_jar_sen: number | null;
};

const STOCK_SUMMARY_SQL = `
  SELECT p.id AS product_id,
         p.name AS product_name,
         p.price_sen,
         p.jars_per_batch,
         p.image_data,
         p.is_active,
         COALESCE((SELECT SUM(sm.qty) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS stock_qty,
         COALESCE((SELECT SUM(sm.value_sen) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS stock_value_sen,
         COALESCE(
           (
             SELECT oi.cost_per_jar_sen
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             WHERE oi.product_id = p.id
               AND oi.actual_bottles_produced IS NOT NULL
               AND oi.cost_per_jar_sen > 0
             ORDER BY o.target_date DESC, oi.id DESC
             LIMIT 1
           ),
           (
             SELECT pb.cost_per_jar_sen
             FROM production_batches pb
             WHERE pb.product_id = p.id AND pb.status = 'completed'
             ORDER BY pb.batch_date DESC, pb.id DESC
             LIMIT 1
           )
         ) AS last_batch_cost_per_jar_sen
  FROM products p
`;

function toStockSummary(row: StockQueryRow): ProductStockSummary {
  const stockQty = Number(row.stock_qty ?? 0);
  const stockValueSen = Math.round(Number(row.stock_value_sen ?? 0));
  let avgCost: number | null = null;
  if (stockQty > 0 && stockValueSen >= 0) {
    avgCost = Math.round(stockValueSen / stockQty);
  } else if (row.last_batch_cost_per_jar_sen !== null) {
    avgCost = Number(row.last_batch_cost_per_jar_sen);
  }

  return {
    product_id: row.product_id,
    product_name: row.product_name,
    price_sen: row.price_sen,
    jars_per_batch: row.jars_per_batch,
    image_data: row.image_data ?? "",
    is_active: row.is_active,
    stock_qty: stockQty,
    stock_value_sen: stockValueSen,
    avg_cost_per_jar_sen: avgCost,
    is_negative_stock: stockQty < 0,
  };
}

export async function getProductStockSummary(
  db: D1Database,
  productId: number,
): Promise<ProductStockSummary | null> {
  const row = await db
    .prepare(`${STOCK_SUMMARY_SQL} WHERE p.id = ?`)
    .bind(productId)
    .first<StockQueryRow>();
  return row ? toStockSummary(row) : null;
}

export async function listProductStockSummaries(db: D1Database): Promise<ProductStockSummary[]> {
  const { results } = await db
    .prepare(`${STOCK_SUMMARY_SQL} ORDER BY p.is_active DESC, p.name COLLATE NOCASE ASC`)
    .all<StockQueryRow>();
  return results.map(toStockSummary);
}

/**
 * Deducts finished-goods stock once when an order is completed.
 * Allows negative stock (never blocks the owner) and returns warnings if stock goes negative
 * or if a product has no production cost history yet.
 */
export async function deductStockForCompletedOrder(
  db: D1Database,
  orderId: number,
  movedAt = todayMY(),
): Promise<string[]> {
  const warnings: string[] = [];

  // Aggregate quantities per product_id that still need stock deduction.
  // Items with actual_bottles_produced recorded came from a fresh batch (already fulfilled outside Ready-stock),
  // and items with qty_from_ready_stock were already deducted immediately when the order was saved.
  const { results: items } = await db
    .prepare(
      `SELECT oi.product_id,
              p.name AS product_name,
              SUM(CASE WHEN oi.actual_bottles_produced IS NOT NULL THEN 0 ELSE oi.qty END) AS total_qty
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = ?
       GROUP BY oi.product_id, p.name`,
    )
    .bind(orderId)
    .all<{ product_id: number; product_name: string; total_qty: number }>();

  for (const item of items) {
    const qty = Number(item.total_qty);
    if (qty <= 0) continue;
    // Idempotency guard: skip if already deducted for this order+product
    const existing = await db
      .prepare(
        "SELECT id FROM stock_movements WHERE order_id = ? AND product_id = ? AND type = 'order_completed'",
      )
      .bind(orderId, item.product_id)
      .first<{ id: number }>();
    if (existing) continue;

    const summary = await getProductStockSummary(db, item.product_id);
    const avgCost = summary?.avg_cost_per_jar_sen ?? null;
    const prevQty = summary?.stock_qty ?? 0;
    const prevVal = summary?.stock_value_sen ?? 0;
    // If this deduction empties stock to exact 0, clear exact remaining stock_value_sen so no 1-sen drift lingers
    const valueSen =
      prevQty === qty && prevVal >= 0
        ? -prevVal
        : avgCost !== null
          ? -Math.round(qty * avgCost)
          : 0;

    if (avgCost === null) {
      warnings.push(`${item.product_name}: no production cost recorded yet (cost flagged as unknown).`);
    }

    const newStock = prevQty - qty;
    if (newStock < 0) {
      warnings.push(`${item.product_name}: stock is now ${newStock} jars (negative stock).`);
    }

    await db
      .prepare(
        `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note, order_id)
         VALUES (?, ?, ?, ?, 'order_completed', ?, ?)`,
      )
      .bind(
        item.product_id,
        movedAt,
        -qty,
        valueSen,
        `Order #${orderId} completed`,
        orderId,
      )
      .run();
  }

  return warnings;
}

/**
 * Restores finished-goods stock once when a previously completed order is cancelled.
 */
export async function restoreStockForCancelledOrder(
  db: D1Database,
  orderId: number,
  movedAt = todayMY(),
): Promise<void> {
  const { results: deducted } = await db
    .prepare(
      `SELECT product_id, qty, value_sen
       FROM stock_movements
       WHERE order_id = ? AND type = 'order_completed'`,
    )
    .bind(orderId)
    .all<{ product_id: number; qty: number; value_sen: number }>();

  for (const row of deducted) {
    const alreadyRestored = await db
      .prepare(
        "SELECT id FROM stock_movements WHERE order_id = ? AND product_id = ? AND type = 'order_cancel_restore'",
      )
      .bind(orderId, row.product_id)
      .first<{ id: number }>();
    if (alreadyRestored) continue;

    await db
      .prepare(
        `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note, order_id)
         VALUES (?, ?, ?, ?, 'order_cancel_restore', ?, ?)`,
      )
      .bind(
        row.product_id,
        movedAt,
        -Number(row.qty),
        -Number(row.value_sen),
        `Order #${orderId} cancelled after completion`,
        orderId,
      )
      .run();
  }
}
