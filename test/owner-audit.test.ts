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

async function seedChocolateRecipe(env: ReturnType<typeof createTestEnv>) {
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
    purchase_date: "2026-12-01",
    qty: 10000,
    total_price_sen: 55000, // RM55 / 1000g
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
    total_price_sen: 15000, // RM1.50 / jar
  });

  await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
    note: "v1",
    items: [
      { ingredient_id: mixId, qty: 1000, basis: "per_batch" },
      { ingredient_id: jarId, qty: 1, basis: "per_jar" },
    ],
  });

  return { productId, mixId, jarId };
}

describe("Owner-Perspective Loophole Audit", () => {
  it("Loophole #1: moves freshly baked bottles into Ready-stock when a customer cancels after baking", async () => {
    const env = createTestEnv();
    const { productId } = await seedChocolateRecipe(env);

    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Flaky Customer" },
      order_date: "2026-12-05",
      items: [{ product_id: productId, qty: 31, stock_source: "new_batch" }],
    });
    const order = ord.data.order as { id: number; items: { id: number }[] };

    // Owner bakes 3 batches -> 45 bottles (+14 excess goes to Ready-stock, 31 held for customer)
    await jsonReq(env, `/api/orders/${order.id}/record-output`, "POST", {
      recorded_at: "2026-12-05",
      items: [{ order_item_id: order.items[0].id, dough_batches_baked: 3, actual_bottles: 45 }],
    });

    // Customer cancels before pickup -> the 31 baked bottles move into Ready-stock (14 + 31 = 45!)
    const canc = await jsonReq(env, `/api/orders/${order.id}`, "PATCH", { status: "cancelled" });
    expect(canc.status).toBe(200);

    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(45);
  });

  it("Loophole #2: blocks cancelling an already-settled Event order so returned jars are never doubled", async () => {
    const env = createTestEnv();
    const { productId } = await seedChocolateRecipe(env);

    await jsonReq(env, `/api/stock/${productId}/adjustments`, "POST", {
      qty: 50,
      reason: "recount",
      moved_at: "2026-12-05",
    });

    const ev = await jsonReq(env, "/api/orders", "POST", {
      channel: "event",
      title: "Bazaar Putrajaya",
      order_date: "2026-12-05",
      target_date: "2026-12-06",
      items: [{ product_id: productId, qty: 50, stock_source: "ready_stock" }],
    });
    const evOrder = ev.data.order as { id: number; items: { id: number }[] };

    await jsonReq(env, `/api/orders/${evOrder.id}/settle`, "POST", {
      settled_at: "2026-12-06",
      items: [{ order_item_id: evOrder.items[0].id, qty_sold: 40, qty_tester: 0 }],
    });

    // Attempting to cancel a settled Event is refused (400)
    const cancelSettled = await jsonReq(env, `/api/orders/${evOrder.id}`, "PATCH", {
      status: "cancelled",
    });
    expect(cancelSettled.status).toBe(400);

    // Ready-stock stays accurately at 10 returned jars
    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(10);
  });

  it("Loophole #3 & #8: keeps last order-baked cost/jar when Ready-stock hits 0 and avoids 1-sen stock value drift", async () => {
    const env = createTestEnv();
    const { productId } = await seedChocolateRecipe(env);

    // Ready-stock restock order: 1 batch -> 15 bottles @ RM5.17/jar
    const rs = await jsonReq(env, "/api/orders", "POST", {
      channel: "ready_stock",
      order_date: "2026-12-05",
      items: [{ product_id: productId, qty: 15 }],
    });
    const rsOrder = rs.data.order as { id: number; items: { id: number }[] };
    await jsonReq(env, `/api/orders/${rsOrder.id}/record-output`, "POST", {
      recorded_at: "2026-12-05",
      items: [{ order_item_id: rsOrder.items[0].id, dough_batches_baked: 1, actual_bottles: 15 }],
    });

    // Sell all 15 jars via Customer Order -> Ready-stock hits 0
    const custOrd = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Sellout Buyer" },
      order_date: "2026-12-06",
      status: "completed",
      items: [{ product_id: productId, qty: 15, stock_source: "new_batch" }],
    });
    expect(custOrd.status).toBe(201);

    // Stock is 0, stock_value_sen is exact 0 (no -RM0.10 drift), and avg_cost_per_jar_sen is STILL remembered (517)
    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    const sp = st.data.product as {
      stock_qty: number;
      stock_value_sen: number;
      avg_cost_per_jar_sen: number | null;
    };
    expect(sp.stock_qty).toBe(0);
    expect(sp.stock_value_sen).toBe(0);
    expect(sp.avg_cost_per_jar_sen).toBe(517);
  });

  it("Loophole #7: counts a burnt batch (0 usable bottles) as wastage in Dashboard Matched Profit", async () => {
    const env = createTestEnv();
    const { productId } = await seedChocolateRecipe(env);

    const rs = await jsonReq(env, "/api/orders", "POST", {
      channel: "ready_stock",
      order_date: "2026-12-05",
      items: [{ product_id: productId, qty: 15 }],
    });
    const rsOrder = rs.data.order as { id: number; items: { id: number }[] };

    // Burnt entire dough batch: 1 batch baked, 0 usable bottles -> RM55 ingredient loss!
    await jsonReq(env, `/api/orders/${rsOrder.id}/record-output`, "POST", {
      recorded_at: "2026-12-05",
      items: [{ order_item_id: rsOrder.items[0].id, dough_batches_baked: 1, actual_bottles: 0 }],
    });

    const dash = await jsonReq(env, "/api/dashboard?month=2026-12", "GET");
    const expenses = dash.data.expenses as Record<string, number>;
    const summary = dash.data.summary as Record<string, number>;
    expect(expenses.wastage_sen).toBe(5500); // RM55 burnt batch captured in wastage
    expect(summary.matched_profit_sen).toBe(-5500);
  });

  it("Loophole #5: prevents over-reserving Ready-stock across duplicate product lines in one order", async () => {
    const env = createTestEnv();
    const { productId } = await seedChocolateRecipe(env);

    await jsonReq(env, `/api/stock/${productId}/adjustments`, "POST", {
      qty: 10,
      reason: "recount",
      moved_at: "2026-12-05",
    });

    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Split Line Buyer" },
      order_date: "2026-12-05",
      items: [
        { product_id: productId, qty: 8, stock_source: "ready_stock" },
        { product_id: productId, qty: 5, stock_source: "ready_stock" },
      ],
    });
    expect(ord.status).toBe(201);
    const items = (ord.data.order as { items: { qty_from_ready_stock: number; qty_to_bake: number }[] }).items;
    expect(items[0].qty_from_ready_stock).toBe(8);
    expect(items[0].qty_to_bake).toBe(0);
    expect(items[1].qty_from_ready_stock).toBe(2);
    expect(items[1].qty_to_bake).toBe(3);

    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(0);
  });
});
