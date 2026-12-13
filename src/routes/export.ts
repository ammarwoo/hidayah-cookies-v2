import { Hono } from "hono";
import * as XLSX from "xlsx";
import { isValidDate, todayMY } from "../lib/dates";
import type { AppEnv } from "../types";

const senToRM = (sen: unknown): number => {
  const n = Number(sen ?? 0);
  return Number((n / 100).toFixed(2));
};

export const exportRoutes = new Hono<AppEnv>();

exportRoutes.get("/excel", async (c) => {
  const from = (c.req.query("from") ?? "").trim();
  const to = (c.req.query("to") ?? "").trim();

  if (from && !isValidDate(from)) return c.json({ error: "from must be YYYY-MM-DD" }, 400);
  if (to && !isValidDate(to)) return c.json({ error: "to must be YYYY-MM-DD" }, 400);

  const dateFilter = (col: string) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (from) {
      clauses.push(`${col} >= ?`);
      params.push(from);
    }
    if (to) {
      clauses.push(`${col} <= ?`);
      params.push(to);
    }
    return {
      where: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
      params,
    };
  };

  const monthFilter = (col: string) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (from) {
      clauses.push(`${col} >= ?`);
      params.push(from.slice(0, 7));
    }
    if (to) {
      clauses.push(`${col} <= ?`);
      params.push(to.slice(0, 7));
    }
    return {
      where: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
      params,
    };
  };

  // Query all 12 relational sheets for Power BI
  const { results: customers } = await c.env.DB.prepare(
    "SELECT id, name, phone, note, is_walk_in, created_at FROM customers ORDER BY id ASC",
  ).all<Record<string, unknown>>();

  const { results: products } = await c.env.DB.prepare(
    "SELECT id, name, price_sen, jars_per_batch, is_active, created_at FROM products ORDER BY id ASC",
  ).all<Record<string, unknown>>();

  const { results: ingredients } = await c.env.DB.prepare(
    "SELECT id, name, kind, base_unit, is_active, created_at FROM ingredients ORDER BY id ASC",
  ).all<Record<string, unknown>>();

  const pF = dateFilter("purchase_date");
  const { results: purchases } = await c.env.DB.prepare(
    `SELECT id, ingredient_id, supplier, receipt_no, purchase_date, qty, total_price_sen, status, void_reason
     FROM ingredient_purchases ${pF.where} ORDER BY purchase_date ASC, id ASC`,
  )
    .bind(...pF.params)
    .all<Record<string, unknown>>();

  const { results: recipes } = await c.env.DB.prepare(
    `SELECT rv.id AS version_id, rv.product_id, rv.version_no, rv.is_current, rv.note, rv.created_at,
            rvi.ingredient_id, rvi.qty, rvi.basis
     FROM recipe_versions rv
     JOIN recipe_version_items rvi ON rvi.version_id = rv.id
     ORDER BY rv.product_id ASC, rv.version_no ASC`,
  ).all<Record<string, unknown>>();

  const oF = dateFilter("target_date");
  const { results: orders } = await c.env.DB.prepare(
    `SELECT id, customer_id, channel, title, order_date, target_date, status, fulfilment,
            address, delivery_date, delivery_time, delivery_charge_sen, delivery_cost_sen,
            total_sen, is_settled, settled_at, note
     FROM orders ${oF.where} ORDER BY target_date ASC, id ASC`,
  )
    .bind(...oF.params)
    .all<Record<string, unknown>>();

  const oiF = dateFilter("o.target_date");
  const { results: orderItems } = await c.env.DB.prepare(
    `SELECT oi.id, oi.order_id, o.target_date, oi.product_id, oi.qty, oi.unit_price_sen,
            oi.stock_source, oi.qty_from_ready_stock, oi.qty_to_bake,
            oi.dough_batches_baked, oi.actual_bottles_produced, oi.excess_to_ready_stock,
            oi.ingredient_cost_sen, oi.packaging_cost_sen, oi.production_cost_sen, oi.cost_per_jar_sen,
            oi.qty_sold, oi.qty_tester, oi.qty_returned
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     ${oiF.where}
     ORDER BY oi.id ASC`,
  )
    .bind(...oiF.params)
    .all<Record<string, unknown>>();

  const payF = dateFilter("paid_at");
  const { results: payments } = await c.env.DB.prepare(
    `SELECT id, order_id, paid_at, amount_sen, note
     FROM payments ${payF.where} ORDER BY paid_at ASC, id ASC`,
  )
    .bind(...payF.params)
    .all<Record<string, unknown>>();

  const smF = dateFilter("moved_at");
  const { results: stockMovements } = await c.env.DB.prepare(
    `SELECT id, product_id, moved_at, qty, value_sen, type, reason, note, order_id, batch_id
     FROM stock_movements ${smF.where} ORDER BY moved_at ASC, id ASC`,
  )
    .bind(...smF.params)
    .all<Record<string, unknown>>();

  const labF = monthFilter("smh.month");
  const { results: labour } = await c.env.DB.prepare(
    `SELECT smh.id, smh.staff_id, s.name AS staff_name, smh.month, smh.hours,
            smh.hourly_rate_sen, smh.cost_sen, smh.note
     FROM staff_monthly_hours smh
     JOIN staff s ON s.id = smh.staff_id
     ${labF.where}
     ORDER BY smh.month ASC, s.name ASC`,
  )
    .bind(...labF.params)
    .all<Record<string, unknown>>();

  const ovF = monthFilter("month");
  const { results: overhead } = await c.env.DB.prepare(
    `SELECT id, month, category, amount_sen, note
     FROM monthly_overhead ${ovF.where} ORDER BY month ASC, category ASC`,
  )
    .bind(...ovF.params)
    .all<Record<string, unknown>>();

  const scF = monthFilter("month");
  const { results: sellingCosts } = await c.env.DB.prepare(
    `SELECT id, month, title, amount_sen, note, created_at
     FROM monthly_selling_costs ${scF.where} ORDER BY month ASC, id ASC`,
  )
    .bind(...scF.params)
    .all<Record<string, unknown>>();

  const wb = XLSX.utils.book_new();

  const addSheet = (name: string, rows: Record<string, unknown>[], fallbackHeaders: string[]) => {
    const ws =
      rows.length > 0
        ? XLSX.utils.json_to_sheet(rows)
        : XLSX.utils.aoa_to_sheet([fallbackHeaders]);
    XLSX.utils.book_append_sheet(wb, ws, name);
  };

  addSheet("customers", customers, ["id", "name", "phone", "note", "is_walk_in", "created_at"]);

  addSheet(
    "products",
    products.map((r) => ({
      id: r.id,
      name: r.name,
      price_rm: senToRM(r.price_sen),
      jars_per_batch: r.jars_per_batch,
      is_active: r.is_active,
      created_at: r.created_at,
    })),
    ["id", "name", "price_rm", "jars_per_batch", "is_active", "created_at"],
  );

  addSheet("ingredients", ingredients, ["id", "name", "kind", "base_unit", "is_active", "created_at"]);

  addSheet(
    "ingredient_purchases",
    purchases.map((r) => ({
      id: r.id,
      ingredient_id: r.ingredient_id,
      supplier: r.supplier,
      receipt_no: r.receipt_no ?? "",
      purchase_date: r.purchase_date,
      qty: r.qty,
      total_price_rm: senToRM(r.total_price_sen),
      status: r.status,
      void_reason: r.void_reason,
    })),
    [
      "id",
      "ingredient_id",
      "supplier",
      "receipt_no",
      "purchase_date",
      "qty",
      "total_price_rm",
      "status",
      "void_reason",
    ],
  );

  addSheet("recipe_versions", recipes, [
    "version_id",
    "product_id",
    "version_no",
    "is_current",
    "note",
    "created_at",
    "ingredient_id",
    "qty",
    "basis",
  ]);

  addSheet(
    "orders",
    orders.map((r) => ({
      id: r.id,
      customer_id: r.customer_id,
      channel: r.channel === "showroom" ? "ready_stock" : r.channel,
      title: r.title,
      order_date: r.order_date,
      target_date: r.target_date,
      status: r.status,
      fulfilment: r.fulfilment,
      address: r.address,
      delivery_date: r.delivery_date,
      delivery_time: r.delivery_time,
      delivery_charge_rm: senToRM(r.delivery_charge_sen),
      delivery_cost_rm: senToRM(r.delivery_cost_sen),
      total_rm: senToRM(r.total_sen),
      is_settled: r.is_settled,
      settled_at: r.settled_at,
      note: r.note,
    })),
    [
      "id",
      "customer_id",
      "channel",
      "title",
      "order_date",
      "target_date",
      "status",
      "fulfilment",
      "delivery_charge_rm",
      "delivery_cost_rm",
      "total_rm",
      "is_settled",
      "settled_at",
      "note",
    ],
  );

  addSheet(
    "order_items",
    orderItems.map((r) => ({
      id: r.id,
      order_id: r.order_id,
      target_date: r.target_date,
      product_id: r.product_id,
      qty: r.qty,
      unit_price_rm: senToRM(r.unit_price_sen),
      stock_source: r.stock_source,
      qty_from_ready_stock: r.qty_from_ready_stock,
      qty_to_bake: r.qty_to_bake,
      dough_batches_baked: r.dough_batches_baked,
      actual_bottles_produced: r.actual_bottles_produced,
      excess_to_ready_stock: r.excess_to_ready_stock,
      ingredient_cost_rm: senToRM(r.ingredient_cost_sen),
      packaging_cost_rm: senToRM(r.packaging_cost_sen),
      production_cost_rm: senToRM(r.production_cost_sen),
      cost_per_jar_rm: senToRM(r.cost_per_jar_sen),
      qty_sold: r.qty_sold,
      qty_tester: r.qty_tester,
      qty_returned: r.qty_returned,
    })),
    [
      "id",
      "order_id",
      "target_date",
      "product_id",
      "qty",
      "unit_price_rm",
      "dough_batches_baked",
      "actual_bottles_produced",
      "production_cost_rm",
      "cost_per_jar_rm",
    ],
  );

  addSheet(
    "payments",
    payments.map((r) => ({
      id: r.id,
      order_id: r.order_id,
      paid_at: r.paid_at,
      amount_rm: senToRM(r.amount_sen),
      note: r.note,
    })),
    ["id", "order_id", "paid_at", "amount_rm", "note"],
  );

  addSheet(
    "stock_movements",
    stockMovements.map((r) => ({
      id: r.id,
      product_id: r.product_id,
      moved_at: r.moved_at,
      qty: r.qty,
      value_rm: senToRM(r.value_sen),
      type: r.type,
      reason: r.reason,
      note: r.note,
      order_id: r.order_id,
      batch_id: r.batch_id,
    })),
    ["id", "product_id", "moved_at", "qty", "value_rm", "type", "reason", "note", "order_id"],
  );

  addSheet(
    "staff_monthly_hours",
    labour.map((r) => ({
      id: r.id,
      staff_id: r.staff_id,
      staff_name: r.staff_name,
      month: r.month,
      hours: r.hours,
      hourly_rate_rm: senToRM(r.hourly_rate_sen),
      cost_rm: senToRM(r.cost_sen),
      note: r.note,
    })),
    ["id", "staff_id", "staff_name", "month", "hours", "hourly_rate_rm", "cost_rm", "note"],
  );

  addSheet(
    "monthly_overhead",
    overhead.map((r) => ({
      id: r.id,
      month: r.month,
      category: r.category,
      amount_rm: senToRM(r.amount_sen),
      note: r.note,
    })),
    ["id", "month", "category", "amount_rm", "note"],
  );

  addSheet(
    "monthly_selling_costs",
    sellingCosts.map((r) => ({
      id: r.id,
      month: r.month,
      title: r.title,
      amount_rm: senToRM(r.amount_sen),
      note: r.note,
      created_at: r.created_at,
    })),
    ["id", "month", "title", "amount_rm", "note", "created_at"],
  );

  const buffer = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const suffix = from || to ? `${from || "start"}_to_${to || "end"}` : todayMY();
  const filename = `hidayah-cookies-${suffix}.xlsx`;

  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
});
