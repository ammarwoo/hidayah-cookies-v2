import { Hono } from "hono";
import { isValidMonth, todayMY } from "../lib/dates";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { AppEnv } from "../types";

export const LEGACY_OVERHEAD_LABELS: Record<string, string> = {
  electricity: "Electricity",
  gas: "Gas",
  water: "Water",
  oven_usage: "Oven usage",
  depreciation: "Equipment depreciation",
  cleaning: "Cleaning supplies",
};

function normalizeOverheadSubcategory(v: unknown): string {
  if (typeof v !== "string") return "";
  const trimmed = v.trim();
  if (!trimmed) return "";
  return LEGACY_OVERHEAD_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

type CostSubcategoryRow = {
  id: number;
  category: "overhead" | "selling";
  name: string;
  is_active: number;
  created_at: string;
};

type StaffRow = {
  id: number;
  name: string;
  default_hourly_rate_sen: number;
  is_active: number;
  created_at: string;
};

type StaffHoursRow = {
  id: number;
  staff_id: number;
  staff_name: string;
  month: string;
  hours: number;
  hourly_rate_sen: number;
  cost_sen: number;
  note: string;
  updated_at: string;
};

type OverheadRow = {
  id: number;
  month: string;
  category: string;
  amount_sen: number;
  note: string;
  updated_at: string;
};

type SellingCostRow = {
  id: number;
  month: string;
  title: string;
  amount_sen: number;
  note: string;
  created_at: string;
};

export const costsRoutes = new Hono<AppEnv>();

costsRoutes.get("/", async (c) => {
  const monthParam = (c.req.query("month") ?? "").trim();
  const month = monthParam || todayMY().slice(0, 7);
  if (!isValidMonth(month)) {
    return c.json({ error: "Month must be YYYY-MM" }, 400);
  }

  const { results: staff } = await c.env.DB.prepare(
    "SELECT * FROM staff ORDER BY is_active DESC, name COLLATE NOCASE ASC",
  ).all<StaffRow>();

  const { results: labour } = await c.env.DB.prepare(
    `SELECT smh.*, s.name AS staff_name
     FROM staff_monthly_hours smh
     JOIN staff s ON s.id = smh.staff_id
     WHERE smh.month = ?
     ORDER BY s.name COLLATE NOCASE ASC`,
  )
    .bind(month)
    .all<StaffHoursRow>();

  const { results: overhead } = await c.env.DB.prepare(
    "SELECT * FROM monthly_overhead WHERE month = ? ORDER BY id DESC",
  )
    .bind(month)
    .all<OverheadRow>();

  const { results: sellingCosts } = await c.env.DB.prepare(
    "SELECT * FROM monthly_selling_costs WHERE month = ? ORDER BY id DESC",
  )
    .bind(month)
    .all<SellingCostRow>();

  const { results: subcategories } = await c.env.DB.prepare(
    "SELECT * FROM cost_subcategories WHERE is_active = 1 ORDER BY category ASC, name COLLATE NOCASE ASC",
  ).all<CostSubcategoryRow>();

  // Auto-total real delivery costs from non-cancelled Delivery orders in this month (no double counting)
  const deliveryRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(delivery_cost_sen), 0) AS total_sen
     FROM orders
     WHERE status != 'cancelled'
       AND fulfilment = 'delivery'
       AND substr(target_date, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();

  // Raw Materials & Packaging monthly summary (cash bought vs used in baking vs unused stock value)
  const materialsBoughtRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(total_price_sen), 0) AS total_sen
     FROM ingredient_purchases
     WHERE status = 'active' AND substr(purchase_date, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();

  const materialsUsedRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(oi.production_cost_sen), 0) AS total_sen
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.status != 'cancelled' AND substr(o.target_date, 1, 7) = ?`,
  )
    .bind(month)
    .first<{ total_sen: number }>();

  const invValueRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(val), 0) AS total_sen FROM (
       SELECT COALESCE(SUM(m.value_sen), 0) AS val
       FROM ingredients i
       LEFT JOIN ingredient_movements m ON m.ingredient_id = i.id
       WHERE i.is_active = 1
       GROUP BY i.id
       HAVING val > 0
     )`,
  ).first<{ total_sen: number }>();

  const totalLabourSen = labour.reduce((s, r) => s + Number(r.cost_sen), 0);
  const totalOverheadSen = overhead.reduce((s, r) => s + Number(r.amount_sen), 0);
  const orderDeliveryCostSen = Number(deliveryRow?.total_sen ?? 0);
  const totalOtherSellingSen = sellingCosts.reduce((s, r) => s + Number(r.amount_sen), 0);

  return c.json({
    month,
    staff,
    labour,
    overhead,
    selling_costs: sellingCosts,
    subcategories,
    materials: {
      bought_sen: Number(materialsBoughtRow?.total_sen ?? 0),
      used_sen: Number(materialsUsedRow?.total_sen ?? 0),
      inventory_value_sen: Math.round(Number(invValueRow?.total_sen ?? 0)),
    },
    totals: {
      labour_sen: totalLabourSen,
      overhead_sen: totalOverheadSen,
      order_delivery_cost_sen: orderDeliveryCostSen,
      other_selling_sen: totalOtherSellingSen,
      grand_total_sen:
        totalLabourSen + totalOverheadSen + orderDeliveryCostSen + totalOtherSellingSen,
    },
  });
});

costsRoutes.post("/staff", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: "Staff name is required" }, 400);

  const defaultRateSen =
    body.default_hourly_rate_sen === undefined ? 0 : body.default_hourly_rate_sen;
  if (!isNonNegativeInt(defaultRateSen)) {
    return c.json({ error: "Default hourly rate must be 0 or more (in sen)" }, 400);
  }

  const inserted = await c.env.DB.prepare(
    "INSERT INTO staff (name, default_hourly_rate_sen) VALUES (?, ?)",
  )
    .bind(name, defaultRateSen)
    .run();

  const staff = await c.env.DB.prepare("SELECT * FROM staff WHERE id = ?")
    .bind(inserted.meta.last_row_id)
    .first<StaffRow>();

  return c.json({ staff }, 201);
});

costsRoutes.patch("/staff/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid staff ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM staff WHERE id = ?")
    .bind(id)
    .first<StaffRow>();
  if (!existing) return c.json({ error: "Staff member not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const name =
    typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name;
  const rateSen =
    body.default_hourly_rate_sen !== undefined
      ? body.default_hourly_rate_sen
      : existing.default_hourly_rate_sen;
  if (!isNonNegativeInt(rateSen)) {
    return c.json({ error: "Default hourly rate must be 0 or more (in sen)" }, 400);
  }

  let isActive = existing.is_active;
  if (body.is_active !== undefined) {
    isActive = body.is_active === true || body.is_active === 1 ? 1 : 0;
  }

  await c.env.DB.prepare(
    "UPDATE staff SET name = ?, default_hourly_rate_sen = ?, is_active = ? WHERE id = ?",
  )
    .bind(name, rateSen, isActive, id)
    .run();

  const staff = await c.env.DB.prepare("SELECT * FROM staff WHERE id = ?")
    .bind(id)
    .first<StaffRow>();
  return c.json({ staff });
});

// Upsert monthly hours x hourly rate for a staff member (rate frozen for that month)
costsRoutes.put("/labour", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isPositiveInt(body.staff_id)) return c.json({ error: "Staff member is required" }, 400);
  if (!isValidMonth(body.month)) return c.json({ error: "Month must be YYYY-MM" }, 400);

  const hours = Number(body.hours);
  if (!Number.isFinite(hours) || hours < 0) {
    return c.json({ error: "Hours must be 0 or more" }, 400);
  }
  if (!isNonNegativeInt(body.hourly_rate_sen)) {
    return c.json({ error: "Hourly rate must be 0 or more (in sen)" }, 400);
  }

  const staff = await c.env.DB.prepare("SELECT id FROM staff WHERE id = ?")
    .bind(body.staff_id)
    .first<{ id: number }>();
  if (!staff) return c.json({ error: "Staff member not found" }, 404);

  const costSen = Math.round(hours * body.hourly_rate_sen);
  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    `INSERT INTO staff_monthly_hours (staff_id, month, hours, hourly_rate_sen, cost_sen, note)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (staff_id, month) DO UPDATE SET
       hours = excluded.hours,
       hourly_rate_sen = excluded.hourly_rate_sen,
       cost_sen = excluded.cost_sen,
       note = excluded.note,
       updated_at = datetime('now')`,
  )
    .bind(body.staff_id, body.month, hours, body.hourly_rate_sen, costSen, note)
    .run();

  const entry = await c.env.DB.prepare(
    `SELECT smh.*, s.name AS staff_name
     FROM staff_monthly_hours smh
     JOIN staff s ON s.id = smh.staff_id
     WHERE smh.staff_id = ? AND smh.month = ?`,
  )
    .bind(body.staff_id, body.month)
    .first<StaffHoursRow>();

  return c.json({ entry });
});

// Create (or return existing) subcategory under overhead or selling
costsRoutes.post("/subcategories", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const category = body.category;
  if (category !== "overhead" && category !== "selling") {
    return c.json({ error: "Category must be 'overhead' or 'selling'" }, 400);
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: "Subcategory name is required" }, 400);

  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO cost_subcategories (category, name) VALUES (?, ?)",
  )
    .bind(category, name)
    .run();

  const subcategory = await c.env.DB.prepare(
    "SELECT * FROM cost_subcategories WHERE category = ? AND name = ? COLLATE NOCASE",
  )
    .bind(category, name)
    .first<CostSubcategoryRow>();

  return c.json({ subcategory }, 201);
});

// Add a Production Overhead entry (supports any custom subcategory & multiple entries per month)
costsRoutes.post("/overhead", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isValidMonth(body.month)) return c.json({ error: "Month must be YYYY-MM" }, 400);
  const sub = normalizeOverheadSubcategory(body.category);
  if (!sub) return c.json({ error: "Subcategory is required" }, 400);
  if (!isNonNegativeInt(body.amount_sen)) {
    return c.json({ error: "Amount must be 0 or more (in sen)" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO cost_subcategories (category, name) VALUES ('overhead', ?)",
  )
    .bind(sub)
    .run();

  const inserted = await c.env.DB.prepare(
    "INSERT INTO monthly_overhead (month, category, amount_sen, note) VALUES (?, ?, ?, ?)",
  )
    .bind(body.month, sub, body.amount_sen, note)
    .run();

  const entry = await c.env.DB.prepare("SELECT * FROM monthly_overhead WHERE id = ?")
    .bind(inserted.meta.last_row_id)
    .first<OverheadRow>();

  return c.json({ entry }, 201);
});

// Upsert monthly production overhead (backwards-compatible)
costsRoutes.put("/overhead", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isValidMonth(body.month)) return c.json({ error: "Month must be YYYY-MM" }, 400);
  const sub = normalizeOverheadSubcategory(body.category);
  if (!sub) {
    return c.json({ error: "Subcategory is required" }, 400);
  }
  if (!isNonNegativeInt(body.amount_sen)) {
    return c.json({ error: "Amount must be 0 or more (in sen)" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO cost_subcategories (category, name) VALUES ('overhead', ?)",
  )
    .bind(sub)
    .run();

  const existing = await c.env.DB.prepare(
    "SELECT id FROM monthly_overhead WHERE month = ? AND category = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1",
  )
    .bind(body.month, sub)
    .first<{ id: number }>();

  let entryId: number;
  if (existing) {
    await c.env.DB.prepare(
      "UPDATE monthly_overhead SET amount_sen = ?, note = ?, updated_at = datetime('now') WHERE id = ?",
    )
      .bind(body.amount_sen, note, existing.id)
      .run();
    entryId = existing.id;
  } else {
    const inserted = await c.env.DB.prepare(
      "INSERT INTO monthly_overhead (month, category, amount_sen, note) VALUES (?, ?, ?, ?)",
    )
      .bind(body.month, sub, body.amount_sen, note)
      .run();
    entryId = inserted.meta.last_row_id;
  }

  const entry = await c.env.DB.prepare("SELECT * FROM monthly_overhead WHERE id = ?")
    .bind(entryId)
    .first<OverheadRow>();

  return c.json({ entry });
});

costsRoutes.delete("/overhead/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT id FROM monthly_overhead WHERE id = ?")
    .bind(id)
    .first<{ id: number }>();
  if (!existing) return c.json({ error: "Overhead entry not found" }, 404);

  await c.env.DB.prepare("DELETE FROM monthly_overhead WHERE id = ?").bind(id).run();
  return c.json({ deleted: true, id });
});

// Add an Other Selling Cost entry (booth rental, ads, extra delivery, etc.)
costsRoutes.post("/selling", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isValidMonth(body.month)) return c.json({ error: "Month must be YYYY-MM" }, 400);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return c.json({ error: "Subcategory / description is required" }, 400);
  if (!isNonNegativeInt(body.amount_sen)) {
    return c.json({ error: "Amount must be 0 or more (in sen)" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO cost_subcategories (category, name) VALUES ('selling', ?)",
  )
    .bind(title)
    .run();

  const inserted = await c.env.DB.prepare(
    "INSERT INTO monthly_selling_costs (month, title, amount_sen, note) VALUES (?, ?, ?, ?)",
  )
    .bind(body.month, title, body.amount_sen, note)
    .run();

  const entry = await c.env.DB.prepare("SELECT * FROM monthly_selling_costs WHERE id = ?")
    .bind(inserted.meta.last_row_id)
    .first<SellingCostRow>();

  return c.json({ entry }, 201);
});

costsRoutes.delete("/selling/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT id FROM monthly_selling_costs WHERE id = ?")
    .bind(id)
    .first<{ id: number }>();
  if (!existing) return c.json({ error: "Selling cost entry not found" }, 404);

  await c.env.DB.prepare("DELETE FROM monthly_selling_costs WHERE id = ?").bind(id).run();
  return c.json({ deleted: true, id });
});
