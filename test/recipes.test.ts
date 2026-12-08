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

async function addItemAndBuy(
  env: ReturnType<typeof createTestEnv>,
  name: string,
  kind: "ingredient" | "packaging",
  baseUnit: "g" | "ml" | "pcs",
  qty: number,
  totalPriceSen: number,
) {
  const created = await jsonReq(env, "/api/ingredients", "POST", {
    name,
    kind,
    base_unit: baseUnit,
  });
  const id = (created.data.ingredient as { id: number }).id;
  await jsonReq(env, `/api/ingredients/${id}/purchases`, "POST", {
    purchase_date: "2026-12-01",
    qty,
    total_price_sen: totalPriceSen,
  });
  return id;
}

describe("Phase 5: Recipes & Automatic Versioning API", () => {
  it("computes Chocolate worked example (RM40.90/batch + RM1.50/jar packaging) and creates v2 while keeping v1 intact", async () => {
    const env = createTestEnv();

    const prodRes = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: 800,
      jars_per_batch: 15,
    });
    const productId = (prodRes.data.product as { id: number }).id;

    // Ingredients matching Q&A worked example
    const flour = await addItemAndBuy(env, "Flour", "ingredient", "g", 50000, 11000); // RM0.0022/g
    const butter = await addItemAndBuy(env, "Butter", "ingredient", "g", 1000, 3000); // RM0.0300/g
    const sugar = await addItemAndBuy(env, "Sugar", "ingredient", "g", 1000, 400); // RM0.0040/g
    const chips = await addItemAndBuy(env, "Chocolate chips", "ingredient", "g", 1000, 5000); // RM0.0500/g
    const eggs = await addItemAndBuy(env, "Eggs", "ingredient", "pcs", 30, 1500); // RM0.50/pcs

    // Packaging matching Q&A worked example (RM1.50/jar)
    const jar = await addItemAndBuy(env, "Jar", "packaging", "pcs", 100, 12000); // RM1.20
    const lid = await addItemAndBuy(env, "Lid", "packaging", "pcs", 100, 1500); // RM0.15
    const sticker = await addItemAndBuy(env, "Sticker", "packaging", "pcs", 100, 1000); // RM0.10
    const ribbon = await addItemAndBuy(env, "Ribbon", "packaging", "pcs", 100, 500); // RM0.05

    // Save v1
    const v1Res = await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
      note: "Initial recipe",
      items: [
        { ingredient_id: flour, qty: 1000, basis: "per_batch" },
        { ingredient_id: butter, qty: 500, basis: "per_batch" },
        { ingredient_id: sugar, qty: 300, basis: "per_batch" },
        { ingredient_id: chips, qty: 400, basis: "per_batch" },
        { ingredient_id: eggs, qty: 5, basis: "per_batch" },
        { ingredient_id: jar, qty: 1, basis: "per_jar" },
        { ingredient_id: lid, qty: 1, basis: "per_jar" },
        { ingredient_id: sticker, qty: 1, basis: "per_jar" },
        { ingredient_id: ribbon, qty: 1, basis: "per_jar" },
      ],
    });
    expect(v1Res.status).toBe(201);

    const v1 = v1Res.data.current_version as {
      version_no: number;
      costs: Record<string, number>;
    };
    expect(v1.version_no).toBe(1);
    expect(v1.costs.ingredient_cost_per_batch_sen).toBe(4090); // RM40.90
    expect(v1.costs.ingredient_cost_per_jar_sen).toBe(273); // ROUND(4090 / 15) = RM2.73
    expect(v1.costs.packaging_cost_per_jar_sen).toBe(150); // RM1.50
    expect(v1.costs.estimated_cost_per_jar_sen).toBe(423); // RM4.23
    expect(v1.costs.estimated_margin_sen).toBe(377); // RM8.00 - RM4.23 = RM3.77

    // Edit recipe: reduce butter from 500g to 450g -> automatically creates v2, keeps v1 untouched
    const v2Res = await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
      note: "Butter reduced to save cost",
      items: [
        { ingredient_id: flour, qty: 1000, basis: "per_batch" },
        { ingredient_id: butter, qty: 450, basis: "per_batch" },
        { ingredient_id: sugar, qty: 300, basis: "per_batch" },
        { ingredient_id: chips, qty: 400, basis: "per_batch" },
        { ingredient_id: eggs, qty: 5, basis: "per_batch" },
        { ingredient_id: jar, qty: 1, basis: "per_jar" },
        { ingredient_id: lid, qty: 1, basis: "per_jar" },
        { ingredient_id: sticker, qty: 1, basis: "per_jar" },
        { ingredient_id: ribbon, qty: 1, basis: "per_jar" },
      ],
    });
    expect(v2Res.status).toBe(201);

    const versions = v2Res.data.versions as {
      version_no: number;
      is_current: number;
      note: string;
      costs: Record<string, number>;
    }[];
    expect(versions.length).toBe(2);
    expect(versions[0].version_no).toBe(2);
    expect(versions[0].is_current).toBe(1);
    expect(versions[0].note).toBe("Butter reduced to save cost");
    expect(versions[0].costs.ingredient_cost_per_batch_sen).toBe(3940); // -RM1.50

    // v1 is preserved intact
    expect(versions[1].version_no).toBe(1);
    expect(versions[1].is_current).toBe(0);
    expect(versions[1].costs.ingredient_cost_per_batch_sen).toBe(4090);
  });

  it("refuses empty items, non-positive quantities, and duplicate items in the same basis", async () => {
    const env = createTestEnv();
    const prodRes = await jsonReq(env, "/api/products", "POST", {
      name: "Vanilla",
      price_sen: 800,
      jars_per_batch: 15,
    });
    const productId = (prodRes.data.product as { id: number }).id;
    const flour = await addItemAndBuy(env, "Flour", "ingredient", "g", 10000, 2000);

    expect(
      (await jsonReq(env, `/api/recipes/product/${productId}`, "POST", { items: [] })).status,
    ).toBe(400);

    expect(
      (
        await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
          items: [{ ingredient_id: flour, qty: 0, basis: "per_batch" }],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await jsonReq(env, `/api/recipes/product/${productId}`, "POST", {
          items: [
            { ingredient_id: flour, qty: 500, basis: "per_batch" },
            { ingredient_id: flour, qty: 200, basis: "per_batch" },
          ],
        })
      ).status,
    ).toBe(400);
  });
});
