import { Hono } from "hono";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { AppEnv } from "../types";

export type ProductRow = {
  id: number;
  name: string;
  price_sen: number;
  jars_per_batch: number;
  is_active: number;
  created_at: string;
  updated_at: string;
};

export const productsRoutes = new Hono<AppEnv>();

productsRoutes.get("/", async (c) => {
  const activeOnly = c.req.query("active_only") === "1";
  const sql = activeOnly
    ? "SELECT * FROM products WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC"
    : "SELECT * FROM products ORDER BY is_active DESC, name COLLATE NOCASE ASC";

  const { results } = await c.env.DB.prepare(sql).all<ProductRow>();
  return c.json({ products: results });
});

productsRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid product ID" }, 400);

  const product = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(id)
    .first<ProductRow>();
  if (!product) return c.json({ error: "Product not found" }, 404);
  return c.json({ product });
});

productsRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: "Product name is required" }, 400);

  const priceSen = body.price_sen;
  if (!isNonNegativeInt(priceSen)) {
    return c.json({ error: "Selling price must be 0 or more (in sen)" }, 400);
  }

  const jarsPerBatch = body.jars_per_batch;
  if (!isPositiveInt(jarsPerBatch)) {
    return c.json({ error: "Jars per dough batch must be at least 1" }, 400);
  }

  const result = await c.env.DB.prepare(
    "INSERT INTO products (name, price_sen, jars_per_batch) VALUES (?, ?, ?)",
  )
    .bind(name, priceSen, jarsPerBatch)
    .run();

  const id = result.meta.last_row_id;
  const product = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(id)
    .first<ProductRow>();

  return c.json({ product }, 201);
});

productsRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid product ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(id)
    .first<ProductRow>();
  if (!existing) return c.json({ error: "Product not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  let name = existing.name;
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      return c.json({ error: "Product name cannot be empty" }, 400);
    }
    name = body.name.trim();
  }

  let priceSen = existing.price_sen;
  if (body.price_sen !== undefined) {
    if (!isNonNegativeInt(body.price_sen)) {
      return c.json({ error: "Selling price must be 0 or more (in sen)" }, 400);
    }
    priceSen = body.price_sen;
  }

  let jarsPerBatch = existing.jars_per_batch;
  if (body.jars_per_batch !== undefined) {
    if (!isPositiveInt(body.jars_per_batch)) {
      return c.json({ error: "Jars per dough batch must be at least 1" }, 400);
    }
    jarsPerBatch = body.jars_per_batch;
  }

  let isActive = existing.is_active;
  if (body.is_active !== undefined) {
    if (typeof body.is_active === "boolean") {
      isActive = body.is_active ? 1 : 0;
    } else if (body.is_active === 0 || body.is_active === 1) {
      isActive = body.is_active;
    } else {
      return c.json({ error: "is_active must be a boolean or 0/1" }, 400);
    }
  }

  await c.env.DB.prepare(
    `UPDATE products
     SET name = ?, price_sen = ?, jars_per_batch = ?, is_active = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(name, priceSen, jarsPerBatch, isActive, id)
    .run();

  const product = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(id)
    .first<ProductRow>();

  return c.json({ product });
});

// Products are deactivated, never deleted, so old orders and batches stay valid.
productsRoutes.delete("/:id", (c) =>
  c.json({ error: "Products cannot be deleted. Deactivate the product instead." }, 405),
);
