import { Hono } from "hono";
import { isValidMonth, todayMY } from "../lib/dates";
import { listProductStockSummaries, type ProductStockSummary } from "../lib/stock";
import type { AppEnv } from "../types";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function previousMonths(endMonth: string, count: number): { month: string; label: string }[] {
  const [yStr, mStr] = endMonth.split("-");
  const endY = Number(yStr);
  const endM = Number(mStr) - 1; // 0-indexed
  const out: { month: string; label: string }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(endY, endM - i, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    out.push({
      month: `${y}-${String(m + 1).padStart(2, "0")}`,
      label: SHORT_MONTHS[m],
    });
  }
  return out;
}

function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

async function computeMonthMetrics(
  db: D1Database,
  month: string,
  stockMap: Map<number, ProductStockSummary>,
) {
  const { results: salesOrders } = await db
    .prepare(
      `SELECT o.id, o.channel, o.target_date, o.total_sen, o.delivery_cost_sen, o.is_settled,
              COALESCE((SELECT SUM(p.amount_sen) FROM payments p WHERE p.order_id = o.id), 0) AS total_paid_sen
       FROM orders o
       WHERE o.status != 'cancelled'
         AND substr(o.target_date, 1, 7) = ?`,
    )
    .bind(month)
    .all<{
      id: number;
      channel: string;
      target_date: string;
      total_sen: number;
      delivery_cost_sen: number;
      is_settled: number;
      total_paid_sen: number;
    }>();

  let salesSen = 0;
  let outstandingSen = 0;
  let orderDeliveryCostSen = 0;
  const salesByDay = new Map<string, number>();

  for (const o of salesOrders) {
    orderDeliveryCostSen += Number(o.delivery_cost_sen ?? 0);
    const countsAsSale = o.channel === "customer" || (o.channel === "event" && o.is_settled === 1);
    if (countsAsSale) {
      salesSen += Number(o.total_sen);
      outstandingSen += Math.max(0, Number(o.total_sen) - Number(o.total_paid_sen));
      salesByDay.set(o.target_date, (salesByDay.get(o.target_date) ?? 0) + Number(o.total_sen));
    }
  }

  const { results: monthPayments } = await db
    .prepare("SELECT paid_at, amount_sen FROM payments WHERE substr(paid_at, 1, 7) = ?")
    .bind(month)
    .all<{ paid_at: string; amount_sen: number }>();

  let moneyReceivedSen = 0;
  const receivedByDay = new Map<string, number>();
  for (const p of monthPayments) {
    const amt = Number(p.amount_sen ?? 0);
    moneyReceivedSen += amt;
    receivedByDay.set(p.paid_at, (receivedByDay.get(p.paid_at) ?? 0) + amt);
  }

  const { results: monthItems } = await db
    .prepare(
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

  const prodAggMap = new Map<number, { jars_sold: number; revenue_sen: number; cogs_sen: number }>();
  let totalCogsSen = 0;
  let testerWastageSen = 0;
  let burntBatchWastageSen = 0;
  let orderBakingCostSen = 0;

  for (const it of monthItems) {
    orderBakingCostSen += Number(it.production_cost_sen ?? 0);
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

  const purchaseRow = await db
    .prepare(
      `SELECT COALESCE(SUM(total_price_sen), 0) AS total_sen
       FROM ingredient_purchases
       WHERE status = 'active' AND substr(purchase_date, 1, 7) = ?`,
    )
    .bind(month)
    .first<{ total_sen: number }>();
  const ingredientsPurchasedSen = Number(purchaseRow?.total_sen ?? 0);

  const ingWastageRow = await db
    .prepare(
      `SELECT COALESCE(SUM(-value_sen), 0) AS total_sen
       FROM ingredient_movements
       WHERE type = 'adjustment' AND value_sen < 0 AND substr(moved_at, 1, 7) = ?`,
    )
    .bind(month)
    .first<{ total_sen: number }>();
  const ingredientWastageSen = Number(ingWastageRow?.total_sen ?? 0);

  const fgWastageRow = await db
    .prepare(
      `SELECT COALESCE(SUM(-value_sen), 0) AS total_sen
       FROM stock_movements
       WHERE type = 'adjustment' AND value_sen < 0 AND substr(moved_at, 1, 7) = ?`,
    )
    .bind(month)
    .first<{ total_sen: number }>();
  const finishedGoodsWastageSen = Number(fgWastageRow?.total_sen ?? 0);

  const totalWastageSen =
    testerWastageSen + burntBatchWastageSen + ingredientWastageSen + finishedGoodsWastageSen;

  const labourRow = await db
    .prepare("SELECT COALESCE(SUM(cost_sen), 0) AS total_sen FROM staff_monthly_hours WHERE month = ?")
    .bind(month)
    .first<{ total_sen: number }>();
  const labourSen = Number(labourRow?.total_sen ?? 0);

  const { results: overheadRows } = await db
    .prepare("SELECT category, amount_sen FROM monthly_overhead WHERE month = ? ORDER BY category ASC")
    .bind(month)
    .all<{ category: string; amount_sen: number }>();
  const overheadSen = overheadRows.reduce((s, r) => s + Number(r.amount_sen), 0);

  const sellingRow = await db
    .prepare("SELECT COALESCE(SUM(amount_sen), 0) AS total_sen FROM monthly_selling_costs WHERE month = ?")
    .bind(month)
    .first<{ total_sen: number }>();
  const otherSellingSen = Number(sellingRow?.total_sen ?? 0);

  const totalMatchedCostsSen =
    totalCogsSen +
    totalWastageSen +
    labourSen +
    overheadSen +
    orderDeliveryCostSen +
    otherSellingSen;

  const matchedProfitSen = salesSen - totalMatchedCostsSen;
  const cashProfitSen =
    moneyReceivedSen -
    ingredientsPurchasedSen -
    labourSen -
    overheadSen -
    orderDeliveryCostSen -
    otherSellingSen;

  return {
    salesSen,
    moneyReceivedSen,
    outstandingSen,
    orderDeliveryCostSen,
    totalCogsSen,
    orderBakingCostSen,
    ingredientsPurchasedSen,
    totalWastageSen,
    testerWastageSen,
    ingredientWastageSen,
    finishedGoodsWastageSen,
    labourSen,
    overheadSen,
    overheadRows,
    otherSellingSen,
    totalMatchedCostsSen,
    matchedProfitSen,
    cashProfitSen,
    prodAggMap,
    salesByDay,
    receivedByDay,
  };
}

export const dashboardRoutes = new Hono<AppEnv>();

dashboardRoutes.get("/", async (c) => {
  const monthParam = (c.req.query("month") ?? "").trim();
  const month = monthParam || todayMY().slice(0, 7);
  if (!isValidMonth(month)) {
    return c.json({ error: "Month must be YYYY-MM" }, 400);
  }

  const stockSummaries = await listProductStockSummaries(c.env.DB);
  const stockMap = new Map(stockSummaries.map((s) => [s.product_id, s]));

  const activeRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM orders WHERE status IN ('new', 'in_progress', 'ready')",
  ).first<{ cnt: number }>();
  const activeOrdersCount = Number(activeRow?.cnt ?? 0);

  const cur = await computeMonthMetrics(c.env.DB, month, stockMap);

  // Daily series for Bar Chart (Graph 2)
  const totalDays = daysInMonth(month);
  const dailySeries = Array.from({ length: totalDays }, (_, idx) => {
    const dayStr = String(idx + 1).padStart(2, "0");
    const date = `${month}-${dayStr}`;
    return {
      day: idx + 1,
      date,
      sales_sen: cur.salesByDay.get(date) ?? 0,
      money_received_sen: cur.receivedByDay.get(date) ?? 0,
    };
  });

  // 6-Month Trend for Line Chart (Graph 4)
  const trendMonths = previousMonths(month, 6);
  const sixMonthTrend = [];
  for (const tm of trendMonths) {
    if (tm.month === month) {
      sixMonthTrend.push({
        month: tm.month,
        label: tm.label,
        sales_sen: cur.salesSen,
        total_costs_sen: cur.totalMatchedCostsSen,
        profit_sen: cur.matchedProfitSen,
      });
    } else {
      const m = await computeMonthMetrics(c.env.DB, tm.month, stockMap);
      sixMonthTrend.push({
        month: tm.month,
        label: tm.label,
        sales_sen: m.salesSen,
        total_costs_sen: m.totalMatchedCostsSen,
        profit_sen: m.matchedProfitSen,
      });
    }
  }

  // Per-product profitability & best sellers
  const productProfitability = stockSummaries
    .map((s) => {
      const agg = cur.prodAggMap.get(s.product_id) ?? {
        jars_sold: 0,
        revenue_sen: 0,
        cogs_sen: 0,
      };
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

  // Customer Orders for this month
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

  // Negative stock alerts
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
      sales_sen: cur.salesSen,
      money_received_sen: cur.moneyReceivedSen,
      outstanding_sen: cur.outstandingSen,
      active_orders_count: activeOrdersCount,
      matched_profit_sen: cur.matchedProfitSen,
      cash_profit_sen: cur.cashProfitSen,
    },
    expenses: {
      cogs_sen: cur.totalCogsSen,
      order_baking_cost_sen: cur.orderBakingCostSen,
      ingredients_purchased_sen: cur.ingredientsPurchasedSen,
      wastage_sen: cur.totalWastageSen,
      tester_wastage_sen: cur.testerWastageSen,
      ingredient_wastage_sen: cur.ingredientWastageSen,
      finished_goods_wastage_sen: cur.finishedGoodsWastageSen,
      labour_sen: cur.labourSen,
      overhead_sen: cur.overheadSen,
      overhead_breakdown: cur.overheadRows,
      order_delivery_cost_sen: cur.orderDeliveryCostSen,
      other_selling_sen: cur.otherSellingSen,
    },
    daily_series: dailySeries,
    six_month_trend: sixMonthTrend,
    products: productProfitability,
    customer_orders: customerOrders,
    negative_alerts: negativeAlerts,
  });
});

// Yearly & Year-by-Year Dashboard endpoint
dashboardRoutes.get("/yearly", async (c) => {
  const yearParam = (c.req.query("year") ?? "").trim();
  const currentYear = todayMY().slice(0, 4);
  const year = yearParam || currentYear;
  if (!/^\d{4}$/.test(year)) {
    return c.json({ error: "Year must be YYYY" }, 400);
  }

  const stockSummaries = await listProductStockSummaries(c.env.DB);
  const stockMap = new Map<number, ProductStockSummary>();
  for (const s of stockSummaries) stockMap.set(s.product_id, s);

  // Discover all distinct years with any orders or costs
  const { results: yearRows } = await c.env.DB.prepare(
    `SELECT DISTINCT y FROM (
       SELECT substr(target_date, 1, 4) AS y FROM orders WHERE status != 'cancelled'
       UNION
       SELECT substr(month, 1, 4) AS y FROM staff_monthly_hours
       UNION
       SELECT substr(month, 1, 4) AS y FROM monthly_overhead
       UNION
       SELECT substr(month, 1, 4) AS y FROM monthly_selling_costs
     ) WHERE y GLOB '[0-9][0-9][0-9][0-9]' ORDER BY y DESC`,
  ).all<{ y: string }>();

  const yearSet = new Set<string>(yearRows.map((r) => r.y));
  yearSet.add(currentYear);
  yearSet.add(year);
  const availableYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a));

  async function summarizeFullYear(targetYear: string) {
    const monthsOfYear = Array.from({ length: 12 }, (_, i) => ({
      month: `${targetYear}-${String(i + 1).padStart(2, "0")}`,
      label: SHORT_MONTHS[i],
    }));
    const metrics = await Promise.all(
      monthsOfYear.map((m) => computeMonthMetrics(c.env.DB, m.month, stockMap)),
    );

    let salesSen = 0;
    let moneyReceivedSen = 0;
    let outstandingSen = 0;
    let matchedProfitSen = 0;
    let cashProfitSen = 0;
    let cogsSen = 0;
    let wastageSen = 0;
    let labourSen = 0;
    let overheadSen = 0;
    let orderDeliveryCostSen = 0;
    let otherSellingSen = 0;
    let ingredientsPurchasedSen = 0;

    const prodAgg = new Map<number, { jars_sold: number; revenue_sen: number; cogs_sen: number }>();

    const monthlySeries = monthsOfYear.map((m, idx) => {
      const cur = metrics[idx];
      salesSen += cur.salesSen;
      moneyReceivedSen += cur.moneyReceivedSen;
      outstandingSen += cur.outstandingSen;
      matchedProfitSen += cur.matchedProfitSen;
      cashProfitSen += cur.cashProfitSen;
      cogsSen += cur.totalCogsSen;
      wastageSen += cur.totalWastageSen;
      labourSen += cur.labourSen;
      overheadSen += cur.overheadSen;
      orderDeliveryCostSen += cur.orderDeliveryCostSen;
      otherSellingSen += cur.otherSellingSen;
      ingredientsPurchasedSen += cur.ingredientsPurchasedSen;

      for (const [pid, agg] of cur.prodAggMap.entries()) {
        const prev = prodAgg.get(pid) ?? { jars_sold: 0, revenue_sen: 0, cogs_sen: 0 };
        prev.jars_sold += agg.jars_sold;
        prev.revenue_sen += agg.revenue_sen;
        prev.cogs_sen += agg.cogs_sen;
        prodAgg.set(pid, prev);
      }

      return {
        month: m.month,
        label: m.label,
        sales_sen: cur.salesSen,
        money_received_sen: cur.moneyReceivedSen,
        total_costs_sen: cur.totalMatchedCostsSen,
        profit_sen: cur.matchedProfitSen,
      };
    });

    const totalCostsSen =
      cogsSen + wastageSen + labourSen + overheadSen + orderDeliveryCostSen + otherSellingSen;
    const profitMarginPct =
      salesSen > 0 ? Number(((matchedProfitSen / salesSen) * 100).toFixed(1)) : 0;

    return {
      year: targetYear,
      salesSen,
      moneyReceivedSen,
      outstandingSen,
      matchedProfitSen,
      cashProfitSen,
      totalCostsSen,
      profitMarginPct,
      cogsSen,
      wastageSen,
      labourSen,
      overheadSen,
      orderDeliveryCostSen,
      otherSellingSen,
      ingredientsPurchasedSen,
      monthlySeries,
      prodAgg,
    };
  }

  // Compute selected year + year-by-year comparison for all available years
  const allYearSummaries = await Promise.all(availableYears.map((y) => summarizeFullYear(y)));
  const selected = allYearSummaries.find((s) => s.year === year) ?? allYearSummaries[0];

  const activeRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM orders WHERE status IN ('new', 'in_progress', 'ready')",
  ).first<{ cnt: number }>();
  const activeOrdersCount = Number(activeRow?.cnt ?? 0);

  const productProfitability = stockSummaries
    .map((s) => {
      const agg = selected.prodAgg.get(s.product_id) ?? {
        jars_sold: 0,
        revenue_sen: 0,
        cogs_sen: 0,
      };
      const avgCostPerJar =
        agg.jars_sold > 0
          ? Math.round(agg.cogs_sen / agg.jars_sold)
          : s.avg_cost_per_jar_sen !== null && s.avg_cost_per_jar_sen > 0
            ? s.avg_cost_per_jar_sen
            : null;
      const grossProfitPerJar = avgCostPerJar !== null ? s.price_sen - avgCostPerJar : null;
      const grossMarginPct =
        grossProfitPerJar !== null && s.price_sen > 0
          ? Number(((grossProfitPerJar / s.price_sen) * 100).toFixed(1))
          : null;
      return {
        product_id: s.product_id,
        product_name: s.product_name,
        selling_price_sen: s.price_sen,
        avg_cost_per_jar_sen: avgCostPerJar,
        gross_profit_per_jar_sen: grossProfitPerJar,
        gross_margin_pct: grossMarginPct,
        jars_sold: agg.jars_sold,
        revenue_sen: agg.revenue_sen,
        cogs_sen: agg.cogs_sen,
        total_gross_profit_sen: agg.revenue_sen - agg.cogs_sen,
        ready_stock_qty: s.stock_qty,
        inventory_value_sen: s.stock_qty === 0 ? 0 : s.stock_value_sen,
      };
    })
    .sort((a, b) => b.jars_sold - a.jars_sold || a.product_name.localeCompare(b.product_name));

  const yearByYear = allYearSummaries.map((y) => ({
    year: y.year,
    sales_sen: y.salesSen,
    money_received_sen: y.moneyReceivedSen,
    total_costs_sen: y.totalCostsSen,
    matched_profit_sen: y.matchedProfitSen,
    profit_margin_pct: y.profitMarginPct,
  }));

  return c.json({
    year: selected.year,
    available_years: availableYears,
    summary: {
      sales_sen: selected.salesSen,
      money_received_sen: selected.moneyReceivedSen,
      outstanding_sen: selected.outstandingSen,
      active_orders_count: activeOrdersCount,
      matched_profit_sen: selected.matchedProfitSen,
      cash_profit_sen: selected.cashProfitSen,
      profit_margin_pct: selected.profitMarginPct,
    },
    expenses: {
      cogs_sen: selected.cogsSen,
      ingredients_purchased_sen: selected.ingredientsPurchasedSen,
      wastage_sen: selected.wastageSen,
      labour_sen: selected.labourSen,
      overhead_sen: selected.overheadSen,
      order_delivery_cost_sen: selected.orderDeliveryCostSen,
      other_selling_sen: selected.otherSellingSen,
    },
    monthly_series: selected.monthlySeries,
    year_by_year: yearByYear,
    products: productProfitability,
  });
});
