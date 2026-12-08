import { Hono } from "hono";
import { isPositiveInt } from "../lib/money";
import type { AppEnv } from "../types";

export type CustomerRow = {
  id: number;
  name: string;
  phone: string;
  note: string;
  is_walk_in: number;
  created_at: string;
  updated_at: string;
};

/**
 * Guarantees the system "Walk-in sale" customer exists (and only once).
 */
export async function ensureWalkInCustomer(db: D1Database): Promise<CustomerRow> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO customers (name, phone, note, is_walk_in)
       VALUES ('Walk-in sale', '', 'System customer for walk-in and bazaar sales', 1)`,
    )
    .run();

  const row = await db
    .prepare("SELECT * FROM customers WHERE is_walk_in = 1 LIMIT 1")
    .first<CustomerRow>();

  if (!row) throw new Error("Failed to ensure Walk-in sale customer");
  return row;
}

export const customersRoutes = new Hono<AppEnv>();

customersRoutes.get("/", async (c) => {
  await ensureWalkInCustomer(c.env.DB);
  const q = (c.req.query("q") ?? "").trim();

  if (!q) {
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM customers ORDER BY is_walk_in DESC, name COLLATE NOCASE ASC",
    ).all<CustomerRow>();
    return c.json({ customers: results });
  }

  const pattern = `%${q}%`;
  const digitsOnly = q.replace(/[\s-]/g, "");
  const digitPattern = `%${digitsOnly}%`;

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM customers
     WHERE name LIKE ? COLLATE NOCASE
        OR phone LIKE ? COLLATE NOCASE
        OR REPLACE(REPLACE(phone, '-', ''), ' ', '') LIKE ? COLLATE NOCASE
     ORDER BY is_walk_in DESC, name COLLATE NOCASE ASC`,
  )
    .bind(pattern, pattern, digitPattern)
    .all<CustomerRow>();

  return c.json({ customers: results });
});

customersRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: "Customer name is required" }, 400);

  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const note = typeof body.note === "string" ? body.note.trim() : "";

  const result = await c.env.DB.prepare(
    "INSERT INTO customers (name, phone, note, is_walk_in) VALUES (?, ?, ?, 0)",
  )
    .bind(name, phone, note)
    .run();

  const customer = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(result.meta.last_row_id)
    .first<CustomerRow>();

  return c.json({ customer }, 201);
});

customersRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid customer ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(id)
    .first<CustomerRow>();
  if (!existing) return c.json({ error: "Customer not found" }, 404);

  if (existing.is_walk_in === 1) {
    return c.json({ error: "Walk-in sale system customer cannot be modified" }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  let name = existing.name;
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      return c.json({ error: "Customer name cannot be empty" }, 400);
    }
    name = body.name.trim();
  }

  const phone =
    body.phone !== undefined && typeof body.phone === "string"
      ? body.phone.trim()
      : existing.phone;
  const note =
    body.note !== undefined && typeof body.note === "string"
      ? body.note.trim()
      : existing.note;

  await c.env.DB.prepare(
    `UPDATE customers
     SET name = ?, phone = ?, note = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(name, phone, note, id)
    .run();

  const customer = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(id)
    .first<CustomerRow>();

  return c.json({ customer });
});

customersRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid customer ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(id)
    .first<CustomerRow>();
  if (!existing) return c.json({ error: "Customer not found" }, 404);

  if (existing.is_walk_in === 1) {
    return c.json({ error: "Walk-in sale customer cannot be deleted" }, 400);
  }

  const orderCount = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM orders WHERE customer_id = ?",
  )
    .bind(id)
    .first<{ count: number }>();
  if (orderCount && orderCount.count > 0) {
    return c.json({ error: "Cannot delete a customer who already has orders" }, 400);
  }

  await c.env.DB.prepare("DELETE FROM customers WHERE id = ?").bind(id).run();
  return c.json({ deleted: true, id });
});
