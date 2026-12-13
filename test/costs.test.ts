import { describe, expect, it } from "vitest";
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

describe("Order-driven End-of-Day costing & Monthly Costs API", () => {
  it("calculates ingredient & packaging costs on Order record-output, deducts raw materials, and values excess in Ready-stock", async () => {
    const env = createTestEnv();

    const prod = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: 800,
      jars_per_batch: 15,
    });
    const productId = (prod.data.product as { id: number }).id;

    // 1000g mix per batch @ RM55/1000g; 1 jar set per jar @ RM1.50
    const mix = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Dough Mix",
      kind: "ingredient",
      base_unit: "g",
    });
    const mixId = (mix.data.ingredient as { id: number }).id;
    await jsonReq(env, `/api/ingredients/${mixId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 10000,
      total_price_sen: 55000,
    });

    const jar = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Jar Set",
      kind: "packaging",
      base_unit: "pcs",
    });
    const jarId = (jar.data.ingredient as { id: number }).id;
    await jsonReq(env, `/api/ingredients/${jarId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 100,
      total_price_sen: 15000,
    });

    await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
      note: "v1",
      items: [
        { ingredient_id: mixId, qty: 1000, basis: "per_batch" },
        { ingredient_id: jarId, qty: 1, basis: "per_jar" },
      ],
    });

    // Customer orders 31 jars (Create New Batch)
    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Kak Aminah" },
      order_date: "2026-12-05",
      items: [{ product_id: productId, qty: 31, stock_source: "new_batch" }],
    });
    const order = ord.data.order as { id: number; items: { id: number }[] };

    // End-of-day: 3 dough batches baked -> 45 bottles produced
    const out = await jsonReq(env, `/api/orders/${order.id}/record-output`, "POST", {
      recorded_at: "2026-12-05",
      items: [
        {
          order_item_id: order.items[0].id,
          dough_batches_baked: 3,
          actual_bottles: 45,
        },
      ],
    });
    expect(out.status).toBe(200);
    expect(out.data.added_to_ready_stock).toBe(14); // 45 - 31

    const updatedItem = (
      (out.data.order as { items: Record<string, unknown>[] }).items[0]
    );
    expect(updatedItem.dough_batches_baked).toBe(3);
    expect(updatedItem.ingredient_cost_sen).toBe(16500); // 3 * RM55
    expect(updatedItem.packaging_cost_sen).toBe(6750); // 45 * RM1.50
    expect(updatedItem.production_cost_sen).toBe(23250); // RM232.50
    expect(updatedItem.cost_per_jar_sen).toBe(517); // ROUND(23250 / 45) = RM5.17

    // Raw materials & packaging deducted automatically
    const mixAfter = await jsonReq(env, `/api/ingredients/${mixId}`, "GET");
    expect((mixAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(7000);
    const jarAfter = await jsonReq(env, `/api/ingredients/${jarId}`, "GET");
    expect((jarAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(55);

    // Excess 14 bottles added to Ready-stock at frozen RM5.17/jar
    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    const sp = st.data.product as { stock_qty: number; avg_cost_per_jar_sen: number };
    expect(sp.stock_qty).toBe(14);
    expect(sp.avg_cost_per_jar_sen).toBe(517);
  });

  it("tracks monthly direct labour (hours x frozen rate), 6 overhead categories, auto delivery cost, and other selling costs", async () => {
    const env = createTestEnv();

    // Seed a Delivery order with RM20 real delivery cost in 2026-12
    const prod = await jsonReq(env, "/api/products", "POST", {
      name: "Red Velvet",
      price_sen: 900,
      jars_per_batch: 15,
    });
    const productId = (prod.data.product as { id: number }).id;
    await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Buyer A" },
      order_date: "2026-12-05",
      fulfilment: "delivery",
      address: "Shah Alam",
      delivery_date: "2026-12-07",
      delivery_charge_sen: 1500,
      delivery_cost_sen: 2000, // RM20 real cost
      items: [{ product_id: productId, qty: 10 }],
    });

    // Direct Labour: Staff A (100h x RM8 = RM800), Staff B (80h x RM8 = RM640) -> RM1,440
    const sA = await jsonReq(env, "/api/costs/staff", "POST", {
      name: "Staff A",
      default_hourly_rate_sen: 800,
    });
    const sB = await jsonReq(env, "/api/costs/staff", "POST", {
      name: "Staff B",
      default_hourly_rate_sen: 800,
    });
    const idA = (sA.data.staff as { id: number }).id;
    const idB = (sB.data.staff as { id: number }).id;

    await jsonReq(env, "/api/costs/labour", "PUT", {
      staff_id: idA,
      month: "2026-12",
      hours: 100,
      hourly_rate_sen: 800,
    });
    await jsonReq(env, "/api/costs/labour", "PUT", {
      staff_id: idB,
      month: "2026-12",
      hours: 80,
      hourly_rate_sen: 800,
    });

    // Raising Staff A's default rate later does NOT change December's frozen RM800
    await jsonReq(env, `/api/costs/staff/${idA}`, "PATCH", { default_hourly_rate_sen: 950 });

    // Overhead (all 6 categories = RM440)
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "electricity",
      amount_sen: 20000,
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "gas",
      amount_sen: 5000,
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "water",
      amount_sen: 3000,
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "oven_usage",
      amount_sen: 2000,
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "depreciation",
      amount_sen: 10000,
    });
    await jsonReq(env, "/api/costs/overhead", "PUT", {
      month: "2026-12",
      category: "cleaning",
      amount_sen: 4000,
    });

    // Other selling cost: Bazaar booth rental RM150
    const sc = await jsonReq(env, "/api/costs/selling", "POST", {
      month: "2026-12",
      title: "Bazaar booth rental",
      amount_sen: 15000,
    });
    expect(sc.status).toBe(201);

    const summary = await jsonReq(env, "/api/costs?month=2026-12", "GET");
    expect(summary.status).toBe(200);
    const totals = summary.data.totals as Record<string, number>;
    expect(totals.labour_sen).toBe(144000); // RM1,440
    expect(totals.overhead_sen).toBe(44000); // RM440
    expect(totals.order_delivery_cost_sen).toBe(2000); // RM20 auto-pulled from order
    expect(totals.other_selling_sen).toBe(15000); // RM150
    expect(totals.grand_total_sen).toBe(205000); // RM2,050
  });

  it("supports creating custom subcategories and adding/deleting overhead & selling costs", async () => {
    const env = createTestEnv();

    // Add custom overhead subcategory via POST /api/costs/overhead
    const ov = await jsonReq(env, "/api/costs/overhead", "POST", {
      month: "2026-12",
      category: "Kitchen Rent",
      amount_sen: 80000,
      note: "Monthly shop lot",
    });
    expect(ov.status).toBe(201);
    const ovId = (ov.data.entry as { id: number }).id;

    // Add custom selling subcategory via POST /api/costs/selling
    const sc = await jsonReq(env, "/api/costs/selling", "POST", {
      month: "2026-12",
      title: "TikTok Ads",
      amount_sen: 12000,
      note: "Raya teaser",
    });
    expect(sc.status).toBe(201);

    const summary = await jsonReq(env, "/api/costs?month=2026-12", "GET");
    expect(summary.status).toBe(200);
    const subs = summary.data.subcategories as { category: string; name: string }[];
    expect(subs.some((s) => s.category === "overhead" && s.name === "Kitchen Rent")).toBe(true);
    expect(subs.some((s) => s.category === "selling" && s.name === "TikTok Ads")).toBe(true);

    const totals = summary.data.totals as Record<string, number>;
    expect(totals.overhead_sen).toBe(80000);
    expect(totals.other_selling_sen).toBe(12000);

    // Delete overhead entry
    const del = await jsonReq(env, `/api/costs/overhead/${ovId}`, "DELETE");
    expect(del.status).toBe(200);

    const afterDel = await jsonReq(env, "/api/costs?month=2026-12", "GET");
    expect((afterDel.data.totals as Record<string, number>).overhead_sen).toBe(0);
  });
});
