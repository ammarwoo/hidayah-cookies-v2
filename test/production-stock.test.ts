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

async function setupChocolateWithRecipe(env: ReturnType<typeof createTestEnv>) {
  const prodRes = await jsonReq(env, "/api/products", "POST", {
    name: "Chocolate",
    price_sen: 800,
    jars_per_batch: 15,
  });
  const productId = (prodRes.data.product as { id: number }).id;

  // Dough mix: 1000g per batch @ RM0.055/g = RM55.00 per batch
  const mixRes = await jsonReq(env, "/api/ingredients", "POST", {
    name: "Cookie Mix",
    kind: "ingredient",
    base_unit: "g",
  });
  const mixId = (mixRes.data.ingredient as { id: number }).id;
  await jsonReq(env, `/api/ingredients/${mixId}/purchases`, "POST", {
    purchase_date: "2026-12-01",
    qty: 10000,
    total_price_sen: 55000, // RM550 for 10,000g => RM55 / 1000g
  });

  // Packaging: 1 jar set @ RM1.50 per jar
  const jarRes = await jsonReq(env, "/api/ingredients", "POST", {
    name: "Jar Set",
    kind: "packaging",
    base_unit: "pcs",
  });
  const jarId = (jarRes.data.ingredient as { id: number }).id;
  await jsonReq(env, `/api/ingredients/${jarId}/purchases`, "POST", {
    purchase_date: "2026-12-01",
    qty: 200,
    total_price_sen: 30000, // RM300 for 200 pcs => RM1.50/pcs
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

describe("Phase 6: Production Batches & Finished-Goods Stock", () => {
  it("runs the Q&A batch example: 3 dough batches, 45 made, 2 damaged -> +43 saleable @ RM5.41, and void reverses everything", async () => {
    const env = createTestEnv();
    const { productId, mixId, jarId } = await setupChocolateWithRecipe(env);

    // 1. Plan 3 dough batches -> NO stock moves yet
    const planned = await jsonReq(env, "/api/production", "POST", {
      product_id: productId,
      planned_batches: 3,
      batch_date: "2026-12-05",
    });
    expect(planned.status).toBe(201);
    const batchId = (planned.data.batch as { id: number; estimated_cost_sen: number }).id;
    expect((planned.data.batch as { estimated_cost_sen: number }).estimated_cost_sen).toBe(23250);

    const stockBefore = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((stockBefore.data.product as { stock_qty: number }).stock_qty).toBe(0);

    // 2. Refuses completing with 0 saleable jars
    const zeroSaleable = await jsonReq(env, `/api/production/${batchId}/complete`, "POST", {
      jars_made: 5,
      jars_damaged: 5,
    });
    expect(zeroSaleable.status).toBe(400);

    // 3. Complete batch: 45 made, 2 damaged -> 43 saleable
    const completed = await jsonReq(env, `/api/production/${batchId}/complete`, "POST", {
      jars_made: 45,
      jars_damaged: 2,
    });
    expect(completed.status).toBe(200);
    const b = completed.data.batch as Record<string, unknown>;
    expect(b.status).toBe("completed");
    expect(b.jars_saleable).toBe(43);
    expect(b.ingredient_cost_sen).toBe(16500); // 3 * RM55
    expect(b.packaging_cost_sen).toBe(6750); // 45 * RM1.50
    expect(b.total_cost_sen).toBe(23250); // RM232.50
    expect(b.cost_per_jar_sen).toBe(541); // ROUND(23250 / 43) = RM5.41

    // Ingredients & packaging deducted
    const mixAfter = await jsonReq(env, `/api/ingredients/${mixId}`, "GET");
    expect((mixAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(7000); // 10000 - 3000
    const jarAfter = await jsonReq(env, `/api/ingredients/${jarId}`, "GET");
    expect((jarAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(155); // 200 - 45

    // Finished goods stock is +43 (saleable ONLY)
    const stockAfter = await jsonReq(env, `/api/stock/${productId}`, "GET");
    const sp = stockAfter.data.product as { stock_qty: number; stock_value_sen: number; avg_cost_per_jar_sen: number };
    expect(sp.stock_qty).toBe(43);
    expect(sp.stock_value_sen).toBe(23250);
    expect(sp.avg_cost_per_jar_sen).toBe(541);

    // 4. Void batch reverses all ingredient, packaging, and finished-goods movements
    const voided = await jsonReq(env, `/api/production/${batchId}/void`, "POST", {
      reason: "Entered wrong jar count",
    });
    expect(voided.status).toBe(200);
    expect((voided.data.batch as { status: string }).status).toBe("voided");

    const mixReverted = await jsonReq(env, `/api/ingredients/${mixId}`, "GET");
    expect((mixReverted.data.ingredient as { stock_qty: number }).stock_qty).toBe(10000);
    const jarReverted = await jsonReq(env, `/api/ingredients/${jarId}`, "GET");
    expect((jarReverted.data.ingredient as { stock_qty: number }).stock_qty).toBe(200);
    const stockReverted = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((stockReverted.data.product as { stock_qty: number }).stock_qty).toBe(0);

    // Double-void refused
    const again = await jsonReq(env, `/api/production/${batchId}/void`, "POST", {});
    expect(again.status).toBe(400);
  });

  it("tracks finished-goods stock across production, order completion, cancel-restore, walk-in, and adjustments", async () => {
    const env = createTestEnv();
    const { productId } = await setupChocolateWithRecipe(env);

    // Complete batch of 45 saleable jars
    const p = await jsonReq(env, "/api/production", "POST", {
      product_id: productId,
      planned_batches: 3,
      batch_date: "2026-12-05",
    });
    const batchId = (p.data.batch as { id: number }).id;
    await jsonReq(env, `/api/production/${batchId}/complete`, "POST", {
      jars_made: 45,
      jars_damaged: 0,
    });

    // Order 31 jars -> Complete -> stock 45 - 31 = 14
    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Kak Aminah" },
      order_date: "2026-12-05",
      items: [{ product_id: productId, qty: 31 }],
    });
    const orderId = (ord.data.order as { id: number }).id;
    await jsonReq(env, `/api/orders/${orderId}`, "PATCH", { status: "completed" });

    let st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(14);

    // Walk-in sale of 3 jars (immediately Completed) -> stock 14 - 3 = 11
    const custs = await jsonReq(env, "/api/customers", "GET");
    const walkIn = (custs.data.customers as { id: number; is_walk_in: number }[]).find(
      (c) => c.is_walk_in === 1,
    )!;
    await jsonReq(env, "/api/orders", "POST", {
      customer_id: walkIn.id,
      order_date: "2026-12-12",
      status: "completed",
      items: [{ product_id: productId, qty: 3 }],
      pay_in_full: true,
    });

    st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(11);

    // Sample adjustment -1 -> stock 10
    await jsonReq(env, `/api/stock/${productId}/adjustments`, "POST", {
      qty: -1,
      reason: "sample",
      moved_at: "2026-12-12",
    });
    st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(10);

    // Cancel the completed 31-jar order -> restores +31 once -> stock 41
    await jsonReq(env, `/api/orders/${orderId}`, "PATCH", { status: "cancelled" });
    st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(41);
  });

  it("allows negative stock with a warning when completing an order without enough finished goods", async () => {
    const env = createTestEnv();
    const { productId } = await setupChocolateWithRecipe(env);

    const ord = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Urgent Buyer" },
      order_date: "2026-12-06",
      status: "completed",
      items: [{ product_id: productId, qty: 5 }],
    });
    expect(ord.status).toBe(201);
    expect((ord.data.warnings as string[]).length).toBeGreaterThan(0);

    const st = await jsonReq(env, `/api/stock/${productId}`, "GET");
    expect((st.data.product as { stock_qty: number; is_negative_stock: boolean }).stock_qty).toBe(-5);
    expect((st.data.product as { is_negative_stock: boolean }).is_negative_stock).toBe(true);
  });
});
