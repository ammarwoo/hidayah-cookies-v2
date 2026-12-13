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

describe("Daily Production Plan, Allocation, Excess & Deficit Carry-Forward", () => {
  it("combines orders by flavor, deducts inventory, allocates bottles, sends excess to Ready-stock, marks full orders Ready, and carries deficits to tomorrow", async () => {
    const env = createTestEnv();

    // Products: Chocolate (15/dough) & Red Velvet (15/dough)
    const chocRes = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: 1800,
      jars_per_batch: 15,
    });
    const rvRes = await jsonReq(env, "/api/products", "POST", {
      name: "Red Velvet",
      price_sen: 2000,
      jars_per_batch: 15,
    });
    const chocId = (chocRes.data.product as { id: number }).id;
    const rvId = (rvRes.data.product as { id: number }).id;

    // Ingredients: Flour (1000g/batch @ RM0.05/g = RM50/batch) + Jar (1/jar @ RM1.00/jar)
    const flour = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Flour",
      kind: "ingredient",
      base_unit: "g",
    });
    const jar = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Cookie Jar",
      kind: "packaging",
      base_unit: "pcs",
    });
    const flourId = (flour.data.ingredient as { id: number }).id;
    const jarId = (jar.data.ingredient as { id: number }).id;

    await jsonReq(env, `/api/ingredients/${flourId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 10000,
      total_price_sen: 50000, // RM50 per 1000g
    });
    await jsonReq(env, `/api/ingredients/${jarId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 200,
      total_price_sen: 20000, // RM1.00 per jar
    });

    for (const pid of [chocId, rvId]) {
      await jsonReq(env, `/api/recipes/product/${pid}`, "POST", {
        note: "v1",
        items: [
          { ingredient_id: flourId, qty: 1000, basis: "per_batch" },
          { ingredient_id: jarId, qty: 1, basis: "per_jar" },
        ],
      });
    }

    // Aiman: 20 Chocolate + 15 Red Velvet; Aisyah: 10 Chocolate + 10 Red Velvet on 2026-12-14
    const aimanOrd = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Aiman" },
      order_date: "2026-12-14",
      target_date: "2026-12-14",
      items: [
        { product_id: chocId, qty: 20, stock_source: "new_batch" },
        { product_id: rvId, qty: 15, stock_source: "new_batch" },
      ],
    });
    const aisyahOrd = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Aisyah" },
      order_date: "2026-12-14",
      target_date: "2026-12-14",
      items: [
        { product_id: chocId, qty: 10, stock_source: "new_batch" },
        { product_id: rvId, qty: 10, stock_source: "new_batch" },
      ],
    });

    const aiman = aimanOrd.data.order as { id: number; items: { id: number; product_id: number }[] };
    const aisyah = aisyahOrd.data.order as { id: number; items: { id: number; product_id: number }[] };

    // 1. Daily Production Plan combines orders by flavor
    const planRes = await jsonReq(env, "/api/production/daily?date=2026-12-14", "GET");
    expect(planRes.status).toBe(200);
    const plan = planRes.data.plan as {
      product_id: number;
      total_needed_qty: number;
      suggested_dough_batches: number;
      orders: { order_item_id: number; remaining_qty: number }[];
    }[];

    const chocPlan = plan.find((p) => p.product_id === chocId)!;
    const rvPlan = plan.find((p) => p.product_id === rvId)!;
    expect(chocPlan.total_needed_qty).toBe(30); // 20 + 10
    expect(chocPlan.suggested_dough_batches).toBe(2); // 30 / 15 = 2 dough
    expect(rvPlan.total_needed_qty).toBe(25); // 15 + 10
    expect(rvPlan.suggested_dough_batches).toBe(2); // ceil(25 / 15) = 2 dough

    // 2. Record Chocolate: 2 dough baked -> 28 bottles (2 short). Allocate Aiman 20, Aisyah 8.
    const aimanChocItem = aiman.items.find((i) => i.product_id === chocId)!;
    const aisyahChocItem = aisyah.items.find((i) => i.product_id === chocId)!;

    const recChoc = await jsonReq(env, "/api/production/daily/record", "POST", {
      production_date: "2026-12-14",
      product_id: chocId,
      dough_batches_baked: 2,
      actual_bottles: 28,
      allocations: [
        { order_item_id: aimanChocItem.id, qty: 20 },
        { order_item_id: aisyahChocItem.id, qty: 8 },
      ],
      carry_deficit: true,
      carry_deficit_to_date: "2026-12-15",
    });
    expect(recChoc.status).toBe(201);
    expect(recChoc.data.excess_to_ready_stock).toBe(0);
    expect(recChoc.data.deficits_carried_count).toBe(1);
    expect(recChoc.data.deficits_carried_to_date).toBe("2026-12-15");

    // 3. Record Red Velvet: 2 dough baked -> 30 bottles (5 extra). Allocate Aiman 15, Aisyah 10.
    const aimanRvItem = aiman.items.find((i) => i.product_id === rvId)!;
    const aisyahRvItem = aisyah.items.find((i) => i.product_id === rvId)!;

    const recRv = await jsonReq(env, "/api/production/daily/record", "POST", {
      production_date: "2026-12-14",
      product_id: rvId,
      dough_batches_baked: 2,
      actual_bottles: 30,
      allocations: [
        { order_item_id: aimanRvItem.id, qty: 15 },
        { order_item_id: aisyahRvItem.id, qty: 10 },
      ],
    });
    expect(recRv.status).toBe(201);
    expect(recRv.data.excess_to_ready_stock).toBe(5);
    expect(recRv.data.orders_marked_ready).toEqual([aiman.id]);

    // 4. Verify Aiman is automatically marked Ready, while Aisyah stays In progress
    const aimanAfter = await jsonReq(env, `/api/orders/${aiman.id}`, "GET");
    expect((aimanAfter.data.order as { status: string }).status).toBe("ready");

    const aisyahAfter = await jsonReq(env, `/api/orders/${aisyah.id}`, "GET");
    expect((aisyahAfter.data.order as { status: string }).status).toBe("in_progress");

    // 5. Verify 5 excess Red Velvet went into Ready-stock
    const rvStock = await jsonReq(env, `/api/stock/${rvId}`, "GET");
    expect((rvStock.data.product as { stock_qty: number }).stock_qty).toBe(5);

    // 6. Verify Tomorrow's Production Plan (2026-12-15) automatically shows Aisyah's 2 Chocolate deficit
    const tmrRes = await jsonReq(env, "/api/production/daily?date=2026-12-15", "GET");
    const tmrPlan = tmrRes.data.plan as { product_id: number; total_needed_qty: number }[];
    expect(tmrPlan).toHaveLength(1);
    expect(tmrPlan[0].product_id).toBe(chocId);
    expect(tmrPlan[0].total_needed_qty).toBe(2);

    // 7. Verify Inventory deducted 4000g flour (4 dough) and 58 jars (28 + 30)
    const flourAfter = await jsonReq(env, `/api/ingredients/${flourId}`, "GET");
    expect((flourAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(6000);
    const jarAfter = await jsonReq(env, `/api/ingredients/${jarId}`, "GET");
    expect((jarAfter.data.ingredient as { stock_qty: number }).stock_qty).toBe(142);
  });
});
