import { Hono } from "hono";
import { isValidMonth, todayMY } from "../lib/dates";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { AppEnv } from "../types";

export const OVERHEAD_CATEGORIES = [
  "electricity",
  "gas",
  "water",
  "oven_usage",
  "depreciation",
  "cleaning",
] as const;

export type OverheadCategory = (typeof OVERHEAD_CATEGORIES)[number];

export function isOverheadCategory(v: unknown): v is OverheadCategory {
  return typeof v === "string" && (OVERHEAD_CATEGORIES as readonly string[]).includes(v);
}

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
  category: OverheadCategory;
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
    "SELECT * FROM monthly_overhead WHERE month = ? ORDER BY category ASC",
  )
    .bind(month)
    .all<OverheadRow>();

  const { results: sellingCosts } = await c.env.DB.prepare(
    "SELECT * FROM monthly_selling_costs WHERE month = ? ORDER BY id DESC",
  )
    .bind(month)
    .all<SellingCostRow>();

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

// Upsert monthly production overhead (replaces existing value for same month + category)
costsRoutes.put("/overhead", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!isValidMonth(body.month)) return c.json({ error: "Month must be YYYY-MM" }, 400);
  if (!isOverheadCategory(body.category)) {
    return c.json(
      { error: "Category must be electricity, gas, water, oven_usage, depreciation, or cleaning" },
      400,
    );
  }
  if (!isNonNegativeInt(body.amount_sen)) {
    return c.json({ error: "Amount must be 0 or more (in sen)" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    `INSERT INTO monthly_overhead (month, category, amount_sen, note)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (month, category) DO UPDATE SET
       amount_sen = excluded.amount_sen,
       note = excluded.note,
       updated_at = datetime('now')`,
  )
    .bind(body.month, body.category, body.amount_sen, note)
    .run();

  const entry = await c.env.DB.prepare(
    "SELECT * FROM monthly_overhead WHERE month = ? AND category = ?",
  )
    .bind(body.month, body.category)
    .first<OverheadRow>();

  return c.json({ entry });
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
  if (!title) return c.json({ error: "Description / title is required" }, 400);
  if (!isNonNegativeInt(body.amount_sen)) {
    return c.json({ error: "Amount must be 0 or more (in sen)" }, 400);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";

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
