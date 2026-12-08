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

describe("Phase 4: Ingredients & Packaging API", () => {
  it("computes flour weighted average (RM0.0022/g), keeps avg unchanged on recount adjustment, and records wastage value", async () => {
    const env = createTestEnv();

    const created = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Flour",
      kind: "ingredient",
      base_unit: "g",
    });
    expect(created.status).toBe(201);
    const flour = created.data.ingredient as { id: number };

    // Buy 25,000g for RM50.00 -> RM0.0020/g
    const p1 = await jsonReq(env, `/api/ingredients/${flour.id}/purchases`, "POST", {
      supplier: "Kedai A",
      purchase_date: "2026-12-01",
      qty: 25000,
      total_price_sen: 5000,
    });
    expect(p1.status).toBe(201);
    const afterP1 = p1.data.ingredient as Record<string, unknown>;
    expect(afterP1.stock_qty).toBe(25000);
    expect(afterP1.avg_cost_rm_per_unit).toBeCloseTo(0.002, 6);

    // Buy 25,000g for RM60.00 -> RM110 / 50,000g = RM0.0022/g
    const p2 = await jsonReq(env, `/api/ingredients/${flour.id}/purchases`, "POST", {
      supplier: "Kedai B",
      purchase_date: "2026-12-05",
      qty: 25000,
      total_price_sen: 6000,
    });
    expect(p2.status).toBe(201);
    const afterP2 = p2.data.ingredient as Record<string, unknown>;
    expect(afterP2.stock_qty).toBe(50000);
    expect(afterP2.stock_value_sen).toBe(11000);
    expect(afterP2.avg_cost_rm_per_unit).toBeCloseTo(0.0022, 6);

    // Recount adjustment: -2,000g -> value -440 sen (-RM4.40), avg stays RM0.0022/g
    const adj = await jsonReq(env, `/api/ingredients/${flour.id}/adjustments`, "POST", {
      qty: -2000,
      reason: "recount",
      moved_at: "2026-12-06",
      note: "Missing 2kg on shelf",
    });
    expect(adj.status).toBe(201);
    expect((adj.data.movement as Record<string, unknown>).value_sen).toBe(-440);
    const afterAdj = adj.data.ingredient as Record<string, unknown>;
    expect(afterAdj.stock_qty).toBe(48000);
    expect(afterAdj.stock_value_sen).toBe(10560);
    expect(afterAdj.avg_cost_rm_per_unit).toBeCloseTo(0.0022, 6);
  });

  it("voids a purchase cleanly, restores previous weighted average, and blocks double-void", async () => {
    const env = createTestEnv();

    const created = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Flour",
      kind: "ingredient",
      base_unit: "g",
    });
    const flourId = (created.data.ingredient as { id: number }).id;

    await jsonReq(env, `/api/ingredients/${flourId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 25000,
      total_price_sen: 5000,
    });
    const p2 = await jsonReq(env, `/api/ingredients/${flourId}/purchases`, "POST", {
      purchase_date: "2026-12-02",
      qty: 25000,
      total_price_sen: 6000,
    });
    const p2Id = (p2.data.purchase as { id: number }).id;
    expect((p2.data.ingredient as Record<string, unknown>).avg_cost_rm_per_unit).toBeCloseTo(
      0.0022,
      6,
    );

    // Void second purchase -> restores RM0.0020/g
    const voided = await jsonReq(env, `/api/ingredients/purchases/${p2Id}/void`, "POST", {
      reason: "Entered wrong bag count",
    });
    expect(voided.status).toBe(200);
    expect((voided.data.purchase as Record<string, unknown>).status).toBe("voided");
    const afterVoid = voided.data.ingredient as Record<string, unknown>;
    expect(afterVoid.stock_qty).toBe(25000);
    expect(afterVoid.stock_value_sen).toBe(5000);
    expect(afterVoid.avg_cost_rm_per_unit).toBeCloseTo(0.002, 6);

    // Voiding again is refused
    const again = await jsonReq(env, `/api/ingredients/purchases/${p2Id}/void`, "POST", {});
    expect(again.status).toBe(400);
  });

  it("supports packaging items, flags negative stock, and keeps last known avg cost", async () => {
    const env = createTestEnv();

    const created = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Cookie Jar",
      kind: "packaging",
      base_unit: "pcs",
    });
    expect(created.status).toBe(201);
    const jarId = (created.data.ingredient as { id: number }).id;

    await jsonReq(env, `/api/ingredients/${jarId}/purchases`, "POST", {
      purchase_date: "2026-12-01",
      qty: 100,
      total_price_sen: 12000,
    });

    // Drop below zero -> flagged negative, keeps RM1.20 fallback avg
    const adj = await jsonReq(env, `/api/ingredients/${jarId}/adjustments`, "POST", {
      qty: -120,
      reason: "spoiled",
      moved_at: "2026-12-03",
    });
    expect(adj.status).toBe(201);
    const ing = adj.data.ingredient as Record<string, unknown>;
    expect(ing.stock_qty).toBe(-20);
    expect(ing.is_negative_stock).toBe(true);
    expect(ing.avg_cost_rm_per_unit).toBeCloseTo(1.2, 4);
  });

  it("enforces validation and deactivates rather than deleting items", async () => {
    const env = createTestEnv();

    expect(
      (await jsonReq(env, "/api/ingredients", "POST", { name: "X", kind: "bad", base_unit: "g" }))
        .status,
    ).toBe(400);
    expect(
      (
        await jsonReq(env, "/api/ingredients", "POST", {
          name: "X",
          kind: "ingredient",
          base_unit: "kg",
        })
      ).status,
    ).toBe(400);

    const created = await jsonReq(env, "/api/ingredients", "POST", {
      name: "Butter",
      kind: "ingredient",
      base_unit: "g",
    });
    const id = (created.data.ingredient as { id: number }).id;

    expect(
      (
        await jsonReq(env, `/api/ingredients/${id}/purchases`, "POST", {
          qty: 0,
          total_price_sen: 1000,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await jsonReq(env, `/api/ingredients/${id}/adjustments`, "POST", {
          qty: 0,
          reason: "recount",
        })
      ).status,
    ).toBe(400);

    // Delete is refused (405); deactivate works
    expect((await jsonReq(env, `/api/ingredients/${id}`, "DELETE")).status).toBe(405);
    const deact = await jsonReq(env, `/api/ingredients/${id}`, "PATCH", { is_active: false });
    expect(deact.status).toBe(200);
    expect((deact.data.ingredient as Record<string, unknown>).is_active).toBe(0);
  });
});
