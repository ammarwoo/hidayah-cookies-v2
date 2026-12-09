import { Hono } from "hono";
import { isValidMonth, todayMY } from "../lib/dates";
import { listProductStockSummaries } from "../lib/stock";
import type { AppEnv } from "../types";

export const dashboardRoutes = new Hono<AppEnv>();

dashboardRoutes.get("/", async (c) => {
  const monthParam = (c.req.query("month") ?? "").trim();
  const month = monthParam || todayMY().slice(0, 7);
  if (!isValidMonth(month)) {
    return c.json({ error: "Month must be YYYY-MM" }, 400);
  }

  // 1. Finished-goods stock summaries (gives ready stock qty, inventory value, and weighted avg cost/jar)
  const stockSummaries = await listProductStockSummaries(c.env.DB);
  const stockMap = new Map(stockSummaries.map((s) => [s.product_id, s]));

  // 2. Active orders count (overall currently open)
  const activeRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM orders WHERE status IN ('new', 'in_progress', 'ready')",
  ).first<{ cnt: number }>();
  const activeOrdersCount = Number(activeRow?.cnt ?? 0);

  // 3. Monthly sales orders (non-cancelled customer orders OR settled events in this month)
  const { results: salesOrders } = await c.env.DB.prepare(
    `SELECT o.id, o.channel, o.total_sen, o.delivery_cost_sen, o.is_settled,
            COALESCE((SELECT SUM(p.amount_sen) FROM payments p WHERE p.order_id = o.id), 0) AS total_paid_sen
     FROM orders o
     WHERE o.status != 'cancelled'
       AND substr(o.target_date, 1, 7) = ?`,
  )
    .bind(month)
    .all<{
      id: number;
      channel: string;
      total_sen: number;
      delivery_cost_sen: number;
      is_settled: number;
      total_paid_sen: number;
    }>();

  let salesSen = 0;
  let outstandingSen = 0;
  let orderDeliveryCostSen = 0;

  for (const o of salesOrders) {
    orderDeliveryCostSen += Number(o.delivery_cost_sen ?? 0);
    const countsAsSale = o.channel === "customer" || (o.channel === "event" && o.is_settled === 1);
    if (countsAsSale) {
      salesSen += Number(o.total_sen);
      outstandingSen += Math.max(0, Number(o.total_sen) - Number(o.total_paid_sen));
    }
  }

  // 4. Money received (by payment date in Malaysia month)
  const payRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(amount_sen), 0) AS total_sen FROM payments WHERE substr(paid_at, 1, 7) = ?",
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const moneyReceivedSen = Number(payRow?.total_sen ?? 0);

  // 5. Sold items & COGS + tester wastage for this month
    const { results: monthItems } = await c.env.DB.prepare(
    `SELECT oi.product_id,
            o.channel,
            o.is_settled,
            oi.qty,
            oi.qty_sold,
            oi.qty_tester,
            oi.unit_price_sen,
            oi.cost_per_jar_sen,
            oi.production_cost_sen,
            oi.actual_bottles_produced
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.status != 'cancelled'
       AND substr(o.target_date, 1, 7) = ?`,
  )
    .bind(month)
    .all<{
      product_id: number;
      channel: string;
      is_settled: number;
      qty: number;
      qty_sold: number | null;
      qty_tester: number;
      unit_price_sen: number;
      cost_per_jar_sen: number;
      production_cost_sen: number;
      actual_bottles_produced: number | null;
    }>();

  type ProdAgg = {
    jars_sold: number;
    revenue_sen: number;
    cogs_sen: number;
  };
  const prodAggMap = new Map<number, ProdAgg>();

  let totalCogsSen = 0;
  let testerWastageSen = 0;
  let burntBatchWastageSen = 0;
  let orderBakingCostSen = 0;

  for (const it of monthItems) {
    orderBakingCostSen += Number(it.production_cost_sen ?? 0);

    // If an entire batch produced 0 usable bottles (e.g. burnt), count its full production cost as wastage
    if (it.actual_bottles_produced === 0 && Number(it.production_cost_sen ?? 0) > 0) {
      burntBatchWastageSen += Number(it.production_cost_sen);
    }

    const stock = stockMap.get(it.product_id);
    const unitCostSen =
      Number(it.cost_per_jar_sen ?? 0) > 0
        ? Number(it.cost_per_jar_sen)
        : (stock?.avg_cost_per_jar_sen ?? 0);

    if (it.channel === "event" && it.is_settled === 1 && Number(it.qty_tester ?? 0) > 0) {
      testerWastageSen += Math.round(Number(it.qty_tester) * unitCostSen);
    }

    const countsAsSale =
      it.channel === "customer" || (it.channel === "event" && it.is_settled === 1);
    if (!countsAsSale) continue;

    const soldQty =
      it.channel === "event" && it.qty_sold !== null ? Number(it.qty_sold) : Number(it.qty);
    const lineRev = soldQty * Number(it.unit_price_sen);
    const lineCogs = Math.round(soldQty * unitCostSen);

    totalCogsSen += lineCogs;

    const prev = prodAggMap.get(it.product_id) ?? { jars_sold: 0, revenue_sen: 0, cogs_sen: 0 };
    prev.jars_sold += soldQty;
    prev.revenue_sen += lineRev;
    prev.cogs_sen += lineCogs;
    prodAggMap.set(it.product_id, prev);
  }

  // 6. Raw material purchases (cash out) & ingredient/finished-goods wastage in this month
  const purchaseRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(total_price_sen), 0) AS total_sen
     FROM ingredient_purchases
     WHERE status = 'active' AND substr(purchase_date, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const ingredientsPurchasedSen = Number(purchaseRow?.total_sen ?? 0);

  const ingWastageRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(-value_sen), 0) AS total_sen
     FROM ingredient_movements
     WHERE type = 'adjustment' AND value_sen < 0 AND substr(moved_at, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const ingredientWastageSen = Number(ingWastageRow?.total_sen ?? 0);

  const fgWastageRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(-value_sen), 0) AS total_sen
     FROM stock_movements
     WHERE type = 'adjustment' AND value_sen < 0 AND substr(moved_at, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const finishedGoodsWastageSen = Number(fgWastageRow?.total_sen ?? 0);

  const totalWastageSen =
    testerWastageSen + burntBatchWastageSen + ingredientWastageSen + finishedGoodsWastageSen;

  // 7. Monthly direct labour, production overhead, and other selling costs
  const labourRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(cost_sen), 0) AS total_sen FROM staff_monthly_hours WHERE month = ?",
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const labourSen = Number(labourRow?.total_sen ?? 0);

  const { results: overheadRows } = await c.env.DB.prepare(
    "SELECT category, amount_sen FROM monthly_overhead WHERE month = ? ORDER BY category ASC",
  )
    .bind(month)
    .all<{ category: string; amount_sen: number }>();
  const overheadSen = overheadRows.reduce((s, r) => s + Number(r.amount_sen), 0);

  const sellingRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(amount_sen), 0) AS total_sen FROM monthly_selling_costs WHERE month = ?",
  )
    .bind(month)
    .first<{ total_sen: number }>();
  const otherSellingSen = Number(sellingRow?.total_sen ?? 0);

  // 8. Two Monthly Profit Views
  const matchedProfitSen =
    salesSen -
    totalCogsSen -
    totalWastageSen -
    labourSen -
    overheadSen -
    orderDeliveryCostSen -
    otherSellingSen;

  const cashProfitSen =
    moneyReceivedSen -
    ingredientsPurchasedSen -
    labourSen -
    overheadSen -
    orderDeliveryCostSen -
    otherSellingSen;

  // 9. Per-product profitability & best sellers
  const productProfitability = stockSummaries
    .map((s) => {
      const agg = prodAggMap.get(s.product_id) ?? { jars_sold: 0, revenue_sen: 0, cogs_sen: 0 };
      const avgCost = s.avg_cost_per_jar_sen;
      const grossPerJar = avgCost !== null ? s.price_sen - avgCost : null;
      const marginPct =
        grossPerJar !== null && s.price_sen > 0
          ? Number(((grossPerJar / s.price_sen) * 100).toFixed(1))
          : null;
      return {
        product_id: s.product_id,
        product_name: s.product_name,
        selling_price_sen: s.price_sen,
        avg_cost_per_jar_sen: avgCost,
        gross_profit_per_jar_sen: grossPerJar,
        gross_margin_pct: marginPct,
        jars_sold: agg.jars_sold,
        revenue_sen: agg.revenue_sen,
        cogs_sen: agg.cogs_sen,
        total_gross_profit_sen: agg.revenue_sen - agg.cogs_sen,
        ready_stock_qty: s.stock_qty,
        inventory_value_sen: s.stock_qty === 0 ? 0 : s.stock_value_sen,
      };
    })
    .sort((a, b) => b.jars_sold - a.jars_sold || a.product_name.localeCompare(b.product_name));

  // 10. Customer Orders for this month (so owner sees customer orders right on the Dashboard)
  const { results: custOrderRows } = await c.env.DB.prepare(
    `SELECT o.id,
            c.name AS customer_name,
            c.phone AS customer_phone,
            o.target_date,
            o.fulfilment,
            o.status,
            o.total_sen,
            COALESCE((SELECT SUM(p.amount_sen) FROM payments p WHERE p.order_id = o.id), 0) AS total_paid_sen
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.channel = 'customer'
       AND o.status != 'cancelled'
       AND substr(o.target_date, 1, 7) = ?
     ORDER BY o.target_date DESC, o.id DESC`,
  )
    .bind(month)
    .all<{
      id: number;
      customer_name: string;
      customer_phone: string;
      target_date: string;
      fulfilment: string;
      status: string;
      total_sen: number;
      total_paid_sen: number;
    }>();

  const custOrderIds = custOrderRows.map((r) => r.id);
  const custItemsByOrder = new Map<number, { product_name: string; qty: number }[]>();
  if (custOrderIds.length > 0) {
    const placeholders = custOrderIds.map(() => "?").join(",");
    const { results: cItems } = await c.env.DB.prepare(
      `SELECT oi.order_id, pr.name AS product_name, oi.qty
       FROM order_items oi
       JOIN products pr ON pr.id = oi.product_id
       WHERE oi.order_id IN (${placeholders})
       ORDER BY oi.id ASC`,
    )
      .bind(...custOrderIds)
      .all<{ order_id: number; product_name: string; qty: number }>();

    for (const it of cItems) {
      const list = custItemsByOrder.get(it.order_id) ?? [];
      list.push({ product_name: it.product_name, qty: Number(it.qty) });
      custItemsByOrder.set(it.order_id, list);
    }
  }

  const customerOrders = custOrderRows.map((o) => {
    const paid = Number(o.total_paid_sen ?? 0);
    const total = Number(o.total_sen ?? 0);
    const paymentStatus = paid <= 0 ? "unpaid" : paid < total ? "deposit" : "paid";
    return {
      ...o,
      total_paid_sen: paid,
      balance_sen: Math.max(0, total - paid),
      payment_status: paymentStatus,
      items: custItemsByOrder.get(o.id) ?? [],
    };
  });

  // 11. Negative stock alerts (both raw materials and finished goods)
  const { results: negIngredients } = await c.env.DB.prepare(
    `SELECT i.id, i.name, i.base_unit,
            COALESCE((SELECT SUM(m.qty) FROM ingredient_movements m WHERE m.ingredient_id = i.id), 0) AS stock_qty
     FROM ingredients i
     WHERE i.is_active = 1`,
  ).all<{ id: number; name: string; base_unit: string; stock_qty: number }>();

  const negativeAlerts = [
    ...negIngredients
      .filter((i) => Number(i.stock_qty) < 0)
      .map((i) => ({ kind: "raw_material", name: i.name, qty: Number(i.stock_qty), unit: i.base_unit })),
    ...stockSummaries
      .filter((s) => s.is_active === 1 && s.stock_qty < 0)
      .map((s) => ({ kind: "ready_stock", name: s.product_name, qty: s.stock_qty, unit: "jars" })),
  ];

  return c.json({
    month,
    summary: {
      sales_sen: salesSen,
      money_received_sen: moneyReceivedSen,
      outstanding_sen: outstandingSen,
      active_orders_count: activeOrdersCount,
      matched_profit_sen: matchedProfitSen,
      cash_profit_sen: cashProfitSen,
    },
    expenses: {
      cogs_sen: totalCogsSen,
      order_baking_cost_sen: orderBakingCostSen,
      ingredients_purchased_sen: ingredientsPurchasedSen,
      wastage_sen: totalWastageSen,
      tester_wastage_sen: testerWastageSen,
      ingredient_wastage_sen: ingredientWastageSen,
      finished_goods_wastage_sen: finishedGoodsWastageSen,
      labour_sen: labourSen,
      overhead_sen: overheadSen,
      overhead_breakdown: overheadRows,
      order_delivery_cost_sen: orderDeliveryCostSen,
      other_selling_sen: otherSellingSen,
    },
    products: productProfitability,
    customer_orders: customerOrders,
    negative_alerts: negativeAlerts,
  });
});
