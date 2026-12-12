import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { createApp } from "../src/index";
import { createTestEnv } from "./helpers/d1";

const app = createApp();

async function jsonReq(
  env: ReturnType<typeof createTestEnv>,
  path: string,
  method: string,
  body?: unknown,
) {
  const res = await app.request(
    path,
    {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe("Dashboard & Power BI Excel Export", () => {
  it("returns clean zeros for an empty month without error", async () => {
    const env = createTestEnv();
    const res = await jsonReq(env, "/api/dashboard?month=2025-01", "GET");
    expect(res.status).toBe(200);
    const summary = res.data.summary as Record<string, number>;
    expect(summary.sales_sen).toBe(0);
    expect(summary.money_received_sen).toBe(0);
    expect(summary.matched_profit_sen).toBe(0);
    expect(summary.cash_profit_sen).toBe(0);
  });

  it("computes Matched Profit, Cash-Style Profit, Product Profitability, and exports a valid 12-sheet .xlsx for Power BI", async () => {
    const env = createTestEnv();

    // 1. Setup product, raw materials, purchases (RM700 total bought in Dec), and recipe
    const prod = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: 800,
      jars_per_batch: 15,
    });
    const productId = (prod.data.product as { id: number }).id;

    const mix = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Dough Mix",
      kind: "ingredient",
      base_unit: "g",
    });
    const mixId = (mix.data.ingredient as { id: number }).id;
    await jsonReq(env, `/api/ingredients/${mixId}/purchases`, "POST", {
      supplier: "Supplier A",
      purchase_date: "2026-12-01",
      qty: 10000,
      total_price_sen: 55000, // RM550
    });

    const jar = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Jar Set",
      kind: "packaging",
      base_unit: "pcs",
    });
    const jarId = (jar.data.ingredient as { id: number }).id;
    await jsonReq(env, `/api/ingredients/${jarId}/purchases`, "POST", {
      supplier: "Supplier B",
      purchase_date: "2026-12-01",
      qty: 100,
      total_price_sen: 15000, // RM150
    });

    await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
      note: "v1",
      items: [
        { ingredient_id: mixId, qty: 1000, basis: "per_batch" },
        { ingredient_id: jarId, qty: 1, basis: "per_jar" },
      ],
    });

    // 2. Customer order: 31 jars @ RM7 + RM15 delivery = RM232 (real delivery cost RM20)
    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Kak Aminah", phone: "012-3456789" },
      order_date: "2026-12-05",
      fulfilment: "delivery",
      address: "Shah Alam",
      delivery_date: "2026-12-07",
      delivery_charge_sen: 1500,
      delivery_cost_sen: 2000,
      items: [{ product_id: productId, qty: 31, unit_price_sen: 700, stock_source: "new_batch" }],
    });
    const order = ord.data.order as { id: number; items: { id: number }[] };

    // End-of-day: 3 batches -> 45 bottles (cost_per_jar = 517 sen, +14 excess to Ready-stock)
    await jsonReq(env, `/api/orders/${order.id}/record-output`, "POST", {
      recorded_at: "2026-12-05",
      items: [{ order_item_id: order.items[0].id, dough_batches_baked: 3, actual_bottles: 45 }],
    });

    // Payments: RM50 + RM182 = RM232
    await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 5000,
      paid_at: "2026-12-05",
    });
    await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 18200,
      paid_at: "2026-12-10",
    });
    await jsonReq(env, `/api/orders/${order.id}`, "PATCH", { status: "completed" });

    // 3. Quick Sale of 3 jars @ RM8 = RM24 (from Ready-stock: 14 -> 11)
    await jsonReq(env, `/api/stock/${productId}/quick-sale`, "POST", {
      qty: 3,
      sale_date: "2026-12-12",
    });

    // 4. Monthly Costs: Labour RM1,440 + Overhead RM300 + Other Selling RM100
    const s = await jsonReq(env, "/api/costs/staff", "POST", {
      name: "Aina",
      default_hourly_rate_sen: 800,
    });
    await jsonReq(env, "/api/costs/labour", "PUT", {
      staff_id: (s.data.staff as { id: number }).id,
      month: "2026-12",
      hours: 180,
      hourly_rate_sen: 800, // RM1,440
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "electricity",
      amount_sen: 30000, // RM300
    });
    await jsonReq(env, "/api/costs/selling", "POST", {
      month: "2026-12",
      title: "Ads",
      amount_sen: 10000, // RM100
    });

    // 5. Verify Dashboard
    const dash = await jsonReq(env, "/api/dashboard?month=2026-12", "GET");
    expect(dash.status).toBe(200);
    const summary = dash.data.summary as Record<string, number>;
    const expenses = dash.data.expenses as Record<string, number>;

    expect(summary.sales_sen).toBe(25600); // RM232 + RM24
    expect(summary.money_received_sen).toBe(25600);
    expect(summary.outstanding_sen).toBe(0);
    expect(expenses.cogs_sen).toBe(34 * 517); // 31 + 3 = 34 jars @ 517 sen = 17578
    expect(expenses.ingredients_purchased_sen).toBe(70000); // RM700
    expect(expenses.labour_sen).toBe(144000);
    expect(expenses.overhead_sen).toBe(30000);
    expect(expenses.order_delivery_cost_sen).toBe(2000);
    expect(expenses.other_selling_sen).toBe(10000);

    // Matched Profit = 25600 - 17578 - 0 - 144000 - 30000 - 2000 - 10000 = -177978
    expect(summary.matched_profit_sen).toBe(25600 - 17578 - 144000 - 30000 - 2000 - 10000);
    // Cash Profit = 25600 - 70000 - 144000 - 30000 - 2000 - 10000 = -230400
    expect(summary.cash_profit_sen).toBe(25600 - 70000 - 144000 - 30000 - 2000 - 10000);

    const prods = dash.data.products as Record<string, unknown>[];
    expect(prods[0].jars_sold).toBe(34);
    expect(prods[0].ready_stock_qty).toBe(11);

    // Daily bar series (31 days in Dec) & 6-month line trend (Jul..Dec)
    const daily = dash.data.daily_series as { day: number; sales_sen: number; money_received_sen: number }[];
    expect(daily.length).toBe(31);
    expect(daily[6].sales_sen).toBe(23200); // Dec 7 delivery target_date
    expect(daily[4].money_received_sen).toBe(5000); // Dec 5 deposit
    expect(daily[9].money_received_sen).toBe(18200); // Dec 10 balance
    expect(daily[11].sales_sen).toBe(2400); // Dec 12 quick sale

    const trend = dash.data.six_month_trend as { month: string; sales_sen: number; profit_sen: number }[];
    expect(trend.length).toBe(6);
    expect(trend[0].month).toBe("2026-07");
    expect(trend[5].month).toBe("2026-12");
    expect(trend[5].sales_sen).toBe(25600);
    expect(trend[5].profit_sen).toBe(summary.matched_profit_sen);

    // 6. Verify Power BI Excel Export (.xlsx)
    const xlRes = await app.request("/api/export/excel", {}, env);
    expect(xlRes.status).toBe(200);
    expect(xlRes.headers.get("content-type")).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );

    const buf = await xlRes.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    expect(wb.SheetNames).toEqual([
      "customers",
      "products",
      "ingredients",
      "ingredient_purchases",
      "recipe_versions",
      "orders",
      "order_items",
      "payments",
      "stock_movements",
      "staff_monthly_hours",
      "monthly_overhead",
      "monthly_selling_costs",
    ]);

    const orderRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets["orders"]);
    expect(orderRows.length).toBe(2);
    expect(orderRows[0].total_rm).toBe(232);
    expect(orderRows[1].total_rm).toBe(24);
  });
});
