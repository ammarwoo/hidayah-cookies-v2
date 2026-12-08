import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { formatRM, toSen } from "../src/lib/money";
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

describe("Phase 2: Money helpers", () => {
  it("converts RM to integer sen and formats RM cleanly", () => {
    expect(toSen(8)).toBe(800);
    expect(toSen("3.67")).toBe(367);
    expect(formatRM(800)).toBe("RM8.00");
    expect(formatRM(-350)).toBe("-RM3.50");
    expect(formatRM(0)).toBe("RM0.00");
  });
});

describe("Phase 2: Products API", () => {
  it("creates, lists, edits, and deactivates products without deleting them", async () => {
    const env = createTestEnv();

    const created = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate (Small)",
      price_sen: 800,
      jars_per_batch: 15,
    });
    expect(created.status).toBe(201);
    const product = created.data.product as Record<string, unknown>;
    expect(product.name).toBe("Chocolate (Small)");
    expect(product.price_sen).toBe(800);
    expect(product.jars_per_batch).toBe(15);
    expect(product.is_active).toBe(1);

    // Edit price and jars per batch
    const updated = await jsonReq(env, `/api/products/${product.id}`, "PATCH", {
      price_sen: 900,
      jars_per_batch: 20,
    });
    expect(updated.status).toBe(200);
    expect((updated.data.product as Record<string, unknown>).price_sen).toBe(900);
    expect((updated.data.product as Record<string, unknown>).jars_per_batch).toBe(20);

    // Deactivate
    const deactivated = await jsonReq(env, `/api/products/${product.id}`, "PATCH", {
      is_active: false,
    });
    expect(deactivated.status).toBe(200);
    expect((deactivated.data.product as Record<string, unknown>).is_active).toBe(0);

    // active_only=1 excludes deactivated products
    const activeList = await jsonReq(env, "/api/products?active_only=1", "GET");
    expect(activeList.data.products).toEqual([]);

    // Default list still includes deactivated products
    const allList = await jsonReq(env, "/api/products", "GET");
    expect((allList.data.products as unknown[]).length).toBe(1);

    // Deleting a product is refused (405)
    const del = await jsonReq(env, `/api/products/${product.id}`, "DELETE");
    expect(del.status).toBe(405);
  });

  it("refuses jars_per_batch of 0, negative price, or empty name", async () => {
    const env = createTestEnv();

    const zeroJars = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: 800,
      jars_per_batch: 0,
    });
    expect(zeroJars.status).toBe(400);

    const negPrice = await jsonReq(env, "/api/products", "POST", {
      name: "Chocolate",
      price_sen: -100,
      jars_per_batch: 15,
    });
    expect(negPrice.status).toBe(400);

    const emptyName = await jsonReq(env, "/api/products", "POST", {
      name: "   ",
      price_sen: 800,
      jars_per_batch: 15,
    });
    expect(emptyName.status).toBe(400);
  });
});

describe("Phase 2: Customers API", () => {
  it("auto-creates Walk-in sale once and refuses deleting or editing it", async () => {
    const env = createTestEnv();

    const list1 = await jsonReq(env, "/api/customers", "GET");
    expect(list1.status).toBe(200);
    const customers1 = list1.data.customers as Record<string, unknown>[];
    expect(customers1.length).toBe(1);
    expect(customers1[0].name).toBe("Walk-in sale");
    expect(customers1[0].is_walk_in).toBe(1);

    // Calling again still only has one Walk-in sale
    const list2 = await jsonReq(env, "/api/customers", "GET");
    expect((list2.data.customers as unknown[]).length).toBe(1);

    const walkInId = customers1[0].id;
    const delRes = await jsonReq(env, `/api/customers/${walkInId}`, "DELETE");
    expect(delRes.status).toBe(400);

    const editRes = await jsonReq(env, `/api/customers/${walkInId}`, "PATCH", {
      name: "Renamed",
    });
    expect(editRes.status).toBe(400);
  });

  it("creates, searches by name or partial phone (e.g. 345), edits, and deletes customers", async () => {
    const env = createTestEnv();

    const created = await jsonReq(env, "/api/customers", "POST", {
      name: "Kak Aminah",
      phone: "012-3456789",
      note: "Always orders for kenduri",
    });
    expect(created.status).toBe(201);
    const customer = created.data.customer as Record<string, unknown>;

    // Search by partial phone "345"
    const byPhone = await jsonReq(env, "/api/customers?q=345", "GET");
    const phoneHits = byPhone.data.customers as Record<string, unknown>[];
    expect(phoneHits.length).toBe(1);
    expect(phoneHits[0].name).toBe("Kak Aminah");

    // Search by digits ignoring dash "012345"
    const byDigits = await jsonReq(env, "/api/customers?q=012345", "GET");
    expect((byDigits.data.customers as Record<string, unknown>[]).length).toBe(1);

    // Search by partial name case-insensitively
    const byName = await jsonReq(env, "/api/customers?q=amin", "GET");
    expect((byName.data.customers as Record<string, unknown>[]).length).toBe(1);

    // Edit customer
    const edited = await jsonReq(env, `/api/customers/${customer.id}`, "PATCH", {
      note: "Prefers delivery",
    });
    expect(edited.status).toBe(200);
    expect((edited.data.customer as Record<string, unknown>).note).toBe("Prefers delivery");

    // Delete normal customer succeeds
    const deleted = await jsonReq(env, `/api/customers/${customer.id}`, "DELETE");
    expect(deleted.status).toBe(200);
  });
});
