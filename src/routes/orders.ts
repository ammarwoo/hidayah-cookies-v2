import { Hono } from "hono";
import { isValidDate, isValidMonth, todayMY } from "../lib/dates";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import {
  calculateOrderTotalSen,
  derivePaymentStatus,
  isFulfilmentType,
  isOrderChannel,
  isOrderStatus,
  remainingBalanceSen,
  suggestDoughBatches,
  type FulfilmentType,
  type OrderChannel,
  type OrderStatus,
} from "../lib/orders";
import {
  deductStockForCompletedOrder,
  getProductStockSummary,
  restoreStockForCancelledOrder,
} from "../lib/stock";
import type { AppEnv } from "../types";
import { ensureWalkInCustomer } from "./customers";
import { getIngredientSummary } from "./ingredients";
import type { ProductRow } from "./products";
import { fetchProductRecipeDetail } from "./recipes";

type OrderRow = {
  id: number;
  customer_id: number;
  customer_name: string;
  customer_phone: string;
  customer_is_walk_in: number;
  channel: OrderChannel;
  title: string;
  order_date: string;
  target_date: string;
  status: OrderStatus;
  fulfilment: FulfilmentType;
  address: string;
  delivery_date: string;
  delivery_time: string;
  delivery_charge_sen: number;
  delivery_cost_sen: number;
  total_sen: number;
  is_settled: number;
  settled_at: string;
  note: string;
  total_paid_sen: number;
  created_at: string;
  updated_at: string;
};

type OrderItemRow = {
  id: number;
  order_id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  qty: number;
  unit_price_sen: number;
  dough_batches_suggested: number;
  stock_source: "ready_stock" | "new_batch";
  qty_from_ready_stock: number;
  qty_to_bake: number;
  qty_allocated: number;
  production_date: string;
  actual_bottles_produced: number | null;
  excess_to_ready_stock: number;
  dough_batches_baked: number;
  ingredient_cost_sen: number;
  packaging_cost_sen: number;
  production_cost_sen: number;
  cost_per_jar_sen: number;
  qty_sold: number | null;
  qty_tester: number;
  qty_returned: number;
};

function enrichOrderItem(item: OrderItemRow) {
  const qtyToBake = Number(item.qty_to_bake ?? 0);
  return {
    ...item,
    batches_to_bake: qtyToBake > 0 ? Math.ceil(qtyToBake / item.jars_per_batch) : 0,
  };
}

function normalizeChannelInput(raw: unknown): OrderChannel | null {
  if (raw === "ready_stock" || raw === "showroom") return "showroom";
  if (isOrderChannel(raw)) return raw;
  return null;
}

type PaymentRow = {
  id: number;
  order_id: number;
  paid_at: string;
  amount_sen: number;
  note: string;
  created_at: string;
};

function displayNameOf(row: OrderRow): string {
  if (row.channel === "event") return row.title || "Event";
  if (row.channel === "showroom") return row.title || "Ready-stock";
  return row.customer_name;
}

function enrichOrder(row: OrderRow) {
  const totalPaid = Number(row.total_paid_sen ?? 0);
  const isEventOrShowroom = row.channel === "event" || row.channel === "showroom";
  // Revenue is RM0 until settled for Event/Showroom, and RM0 if cancelled
  const revenueSen =
    row.status === "cancelled"
      ? 0
      : isEventOrShowroom && row.is_settled === 0
        ? 0
        : row.total_sen;

  return {
    ...row,
    display_name: displayNameOf(row),
    target_date: row.target_date || row.delivery_date || row.order_date,
    total_paid_sen: totalPaid,
    balance_sen: remainingBalanceSen(totalPaid, row.total_sen),
    payment_status: derivePaymentStatus(totalPaid, row.total_sen),
    revenue_sen: revenueSen,
  };
}

async function fetchOrderDetail(db: D1Database, orderId: number) {
  const row = await db
    .prepare(
      `SELECT o.*,
              c.name AS customer_name,
              c.phone AS customer_phone,
              c.is_walk_in AS customer_is_walk_in,
              COALESCE((SELECT SUM(p.amount_sen) FROM payments p WHERE p.order_id = o.id), 0) AS total_paid_sen
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       WHERE o.id = ?`,
    )
    .bind(orderId)
    .first<OrderRow>();

  if (!row) return null;

  const { results: items } = await db
    .prepare(
      `SELECT oi.*, pr.name AS product_name, pr.jars_per_batch
       FROM order_items oi
       JOIN products pr ON pr.id = oi.product_id
       WHERE oi.order_id = ?
       ORDER BY oi.id ASC`,
    )
    .bind(orderId)
    .all<OrderItemRow>();

  const { results: payments } = await db
    .prepare(`SELECT * FROM payments WHERE order_id = ? ORDER BY paid_at ASC, id ASC`)
    .bind(orderId)
    .all<PaymentRow>();

  return {
    ...enrichOrder(row),
    items: items.map(enrichOrderItem),
    payments,
  };
}

type ParsedItemInput = {
  product_id: number;
  qty: number;
  unit_price_sen?: number;
  stock_source?: "ready_stock" | "new_batch";
};

async function validateAndResolveItems(
  db: D1Database,
  rawItems: unknown,
  channel: OrderChannel = "customer",
): Promise<
  | {
      ok: true;
      items: {
        product_id: number;
        product_name: string;
        qty: number;
        unit_price_sen: number;
        dough_batches_suggested: number;
        stock_source: "ready_stock" | "new_batch";
        qty_from_ready_stock: number;
        qty_to_bake: number;
        avg_cost_per_jar_sen: number;
      }[];
    }
  | { ok: false; error: string }
> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: "Order must include at least one product" };
  }

  const resolved: {
    product_id: number;
    product_name: string;
    qty: number;
    unit_price_sen: number;
    dough_batches_suggested: number;
    stock_source: "ready_stock" | "new_batch";
    qty_from_ready_stock: number;
    qty_to_bake: number;
    avg_cost_per_jar_sen: number;
  }[] = [];

  // Track available ready-stock per product within this order so duplicate rows don't double-reserve
  const remainingReady = new Map<number, number>();

  for (const entry of rawItems as ParsedItemInput[]) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "Invalid order item" };
    }
    if (!isPositiveInt(entry.product_id)) {
      return { ok: false, error: "Each item must reference a valid product" };
    }
    if (!isPositiveInt(entry.qty)) {
      return { ok: false, error: "Item quantity must be at least 1" };
    }

    const product = await db
      .prepare("SELECT * FROM products WHERE id = ?")
      .bind(entry.product_id)
      .first<ProductRow>();

    if (!product) {
      return { ok: false, error: `Product #${entry.product_id} not found` };
    }

    let unitPriceSen = product.price_sen;
    if (entry.unit_price_sen !== undefined) {
      if (!isNonNegativeInt(entry.unit_price_sen)) {
        return { ok: false, error: "Unit price must be 0 or more (in sen)" };
      }
      unitPriceSen = entry.unit_price_sen;
    }

    const stockSummary = await getProductStockSummary(db, product.id);
    const avgCost = stockSummary?.avg_cost_per_jar_sen ?? 0;

    // Ready-stock restock orders always bake new jars to fill the shelf
    const requestedSource: "ready_stock" | "new_batch" =
      channel === "showroom"
        ? "new_batch"
        : entry.stock_source === "ready_stock"
          ? "ready_stock"
          : "new_batch";

    let qtyFromReady = 0;
    let qtyToBake = entry.qty;

    if (requestedSource === "ready_stock") {
      const avail = remainingReady.has(product.id)
        ? remainingReady.get(product.id)!
        : Math.max(0, stockSummary?.stock_qty ?? 0);
      qtyFromReady = Math.min(entry.qty, avail);
      qtyToBake = entry.qty - qtyFromReady;
      remainingReady.set(product.id, avail - qtyFromReady);
    }

    resolved.push({
      product_id: product.id,
      product_name: product.name,
      qty: entry.qty,
      unit_price_sen: unitPriceSen,
      dough_batches_suggested: suggestDoughBatches(entry.qty, product.jars_per_batch),
      stock_source: requestedSource,
      qty_from_ready_stock: qtyFromReady,
      qty_to_bake: qtyToBake,
      avg_cost_per_jar_sen: avgCost,
    });
  }

  return { ok: true, items: resolved };
}

function validateFulfilment(input: {
  fulfilment: FulfilmentType;
  address: string;
  delivery_date: string;
  delivery_charge_sen: number;
  delivery_cost_sen: number;
}): string | null {
  if (!isNonNegativeInt(input.delivery_charge_sen)) {
    return "Delivery charge must be 0 or more (in sen)";
  }
  if (!isNonNegativeInt(input.delivery_cost_sen)) {
    return "Real delivery cost must be 0 or more (in sen)";
  }

  if (input.fulfilment === "pickup") {
    if (input.delivery_charge_sen > 0) {
      return "Pickup orders cannot have a delivery charge";
    }
    return null;
  }

  if (!input.address.trim()) {
    return "Delivery orders require an address";
  }
  if (!isValidDate(input.delivery_date)) {
    return "Delivery orders require a valid delivery date (YYYY-MM-DD)";
  }
  return null;
}

export const ordersRoutes = new Hono<AppEnv>();

ordersRoutes.get("/", async (c) => {
  const channel = (c.req.query("channel") ?? "").trim();
  const status = (c.req.query("status") ?? "").trim();
  const paymentFilter = (c.req.query("payment_status") ?? "").trim();
  const productIdParam = (c.req.query("product_id") ?? "").trim();
  const targetDate = (c.req.query("target_date") ?? "").trim();
  const dateFrom = (c.req.query("date_from") ?? "").trim();
  const dateTo = (c.req.query("date_to") ?? "").trim();
  const month = (c.req.query("month") ?? "").trim();
  const q = (c.req.query("q") ?? "").trim();

  const where: string[] = [];
  const params: unknown[] = [];

  if (channel) {
    const normalized = normalizeChannelInput(channel);
    if (!normalized) {
      return c.json({ error: "Invalid channel filter" }, 400);
    }
    where.push("o.channel = ?");
    params.push(normalized);
  }

  if (status === "active") {
    where.push("o.status IN ('new', 'in_progress', 'ready')");
  } else if (status) {
    if (!isOrderStatus(status)) {
      return c.json({ error: "Invalid status filter" }, 400);
    }
    where.push("o.status = ?");
    params.push(status);
  }

  if (targetDate) {
    if (!isValidDate(targetDate)) return c.json({ error: "target_date must be YYYY-MM-DD" }, 400);
    where.push("o.target_date = ?");
    params.push(targetDate);
  }

  if (dateFrom) {
    if (!isValidDate(dateFrom)) return c.json({ error: "date_from must be YYYY-MM-DD" }, 400);
    where.push("o.target_date >= ?");
    params.push(dateFrom);
  }

  if (dateTo) {
    if (!isValidDate(dateTo)) return c.json({ error: "date_to must be YYYY-MM-DD" }, 400);
    where.push("o.target_date <= ?");
    params.push(dateTo);
  }

  if (month) {
    if (!isValidMonth(month)) {
      return c.json({ error: "Month must be YYYY-MM" }, 400);
    }
    where.push("substr(o.target_date, 1, 7) = ?");
    params.push(month);
  }

  if (productIdParam) {
    const pid = Number(productIdParam);
    if (!isPositiveInt(pid)) return c.json({ error: "Invalid product_id" }, 400);
    where.push("EXISTS (SELECT 1 FROM order_items oi2 WHERE oi2.order_id = o.id AND oi2.product_id = ?)");
    params.push(pid);
  }

  if (q) {
    const pattern = `%${q}%`;
    where.push(
      `(c.name LIKE ? COLLATE NOCASE
        OR c.phone LIKE ? COLLATE NOCASE
        OR o.title LIKE ? COLLATE NOCASE
        OR o.note LIKE ? COLLATE NOCASE
        OR EXISTS (
          SELECT 1 FROM order_items oi3
          JOIN products pr3 ON pr3.id = oi3.product_id
          WHERE oi3.order_id = o.id AND pr3.name LIKE ? COLLATE NOCASE
        ))`,
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const { results: rows } = await c.env.DB.prepare(
    `SELECT o.*,
            c.name AS customer_name,
            c.phone AS customer_phone,
            c.is_walk_in AS customer_is_walk_in,
            COALESCE((SELECT SUM(p.amount_sen) FROM payments p WHERE p.order_id = o.id), 0) AS total_paid_sen
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     ${whereSql}
     ORDER BY o.target_date DESC, o.id DESC`,
  )
    .bind(...params)
    .all<OrderRow>();

  const orderIds = rows.map((r) => r.id);
  const itemsByOrder = new Map<number, OrderItemRow[]>();
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => "?").join(",");
    const { results: allItems } = await c.env.DB.prepare(
      `SELECT oi.*, pr.name AS product_name, pr.jars_per_batch
       FROM order_items oi
       JOIN products pr ON pr.id = oi.product_id
       WHERE oi.order_id IN (${placeholders})
       ORDER BY oi.id ASC`,
    )
      .bind(...orderIds)
      .all<OrderItemRow>();

    for (const item of allItems) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }
  }

  let orders = rows.map((row) => ({
    ...enrichOrder(row),
    items: (itemsByOrder.get(row.id) ?? []).map(enrichOrderItem),
  }));

  if (paymentFilter && ["unpaid", "deposit", "paid"].includes(paymentFilter)) {
    orders = orders.filter((o) => o.payment_status === paymentFilter);
  }

  return c.json({ orders });
});

ordersRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid order ID" }, 400);

  const order = await fetchOrderDetail(c.env.DB, id);
  if (!order) return c.json({ error: "Order not found" }, 404);
  return c.json({ order });
});

ordersRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const channel =
    body.channel === undefined ? "customer" : normalizeChannelInput(body.channel);
  if (!channel) {
    return c.json({ error: "Channel must be customer, event, or ready_stock" }, 400);
  }

  let title = typeof body.title === "string" ? body.title.trim() : "";
  if (channel === "event" && !title) {
    return c.json({ error: "Event name is required for Event / Bazaar orders" }, 400);
  }
  if (channel === "showroom" && !title) {
    title = "Ready-stock";
  }

  let customerId: number;
  if (body.new_customer && typeof body.new_customer === "object") {
    const nc = body.new_customer as Record<string, unknown>;
    const ncName = typeof nc.name === "string" ? nc.name.trim() : "";
    if (!ncName) {
      return c.json({ error: "Customer name is required" }, 400);
    }
    const ncPhone = typeof nc.phone === "string" ? nc.phone.trim() : "";
    const ncNote = typeof nc.note === "string" ? nc.note.trim() : "";
    const insertedCust = await c.env.DB.prepare(
      "INSERT INTO customers (name, phone, note, is_walk_in) VALUES (?, ?, ?, 0)",
    )
      .bind(ncName, ncPhone, ncNote)
      .run();
    customerId = insertedCust.meta.last_row_id;
  } else if (body.customer_id !== undefined && body.customer_id !== null && body.customer_id !== "") {
    if (!isPositiveInt(body.customer_id)) {
      return c.json({ error: "Customer is required" }, 400);
    }
    const customer = await c.env.DB.prepare("SELECT id FROM customers WHERE id = ?")
      .bind(body.customer_id)
      .first<{ id: number }>();
    if (!customer) return c.json({ error: "Customer not found" }, 404);
    customerId = body.customer_id;
  } else if (channel === "event" || channel === "showroom") {
    const walkIn = await ensureWalkInCustomer(c.env.DB);
    customerId = walkIn.id;
  } else {
    return c.json({ error: "Customer is required" }, 400);
  }

  const orderDate = body.order_date === undefined ? todayMY() : body.order_date;
  if (!isValidDate(orderDate)) {
    return c.json({ error: "Order date must be YYYY-MM-DD" }, 400);
  }

  const status: OrderStatus = body.status === undefined ? "new" : (body.status as OrderStatus);
  if (!isOrderStatus(status) || status === "cancelled") {
    return c.json({ error: "Invalid initial order status" }, 400);
  }

  const fulfilment: FulfilmentType =
    body.fulfilment === undefined ? "pickup" : (body.fulfilment as FulfilmentType);
  if (!isFulfilmentType(fulfilment)) {
    return c.json({ error: "Fulfilment must be pickup or delivery" }, 400);
  }

  const address = typeof body.address === "string" ? body.address.trim() : "";
  const deliveryDate = typeof body.delivery_date === "string" ? body.delivery_date.trim() : "";
  const deliveryTime = typeof body.delivery_time === "string" ? body.delivery_time.trim() : "";
  const deliveryChargeSen =
    body.delivery_charge_sen === undefined ? 0 : (body.delivery_charge_sen as number);
  const deliveryCostSen =
    body.delivery_cost_sen === undefined ? 0 : (body.delivery_cost_sen as number);
  const note = typeof body.note === "string" ? body.note.trim() : "";

  const targetDateRaw =
    body.target_date !== undefined && body.target_date !== ""
      ? body.target_date
      : fulfilment === "delivery" && deliveryDate
        ? deliveryDate
        : orderDate;
  if (!isValidDate(targetDateRaw)) {
    return c.json({ error: "Target date must be YYYY-MM-DD" }, 400);
  }

  const fulfilmentErr = validateFulfilment({
    fulfilment,
    address,
    delivery_date: deliveryDate,
    delivery_charge_sen: deliveryChargeSen,
    delivery_cost_sen: deliveryCostSen,
  });
  if (fulfilmentErr) return c.json({ error: fulfilmentErr }, 400);

  const itemsCheck = await validateAndResolveItems(c.env.DB, body.items, channel);
  if (!itemsCheck.ok) return c.json({ error: itemsCheck.error }, 400);

  const totalSen = calculateOrderTotalSen(itemsCheck.items, deliveryChargeSen);

  let initialPaymentSen = 0;
  if (body.pay_in_full === true) {
    initialPaymentSen = totalSen;
  } else if (body.initial_payment_sen !== undefined) {
    if (!isNonNegativeInt(body.initial_payment_sen)) {
      return c.json({ error: "Initial payment must be 0 or more (in sen)" }, 400);
    }
    if (body.initial_payment_sen > totalSen) {
      return c.json({ error: "Initial payment cannot exceed order total" }, 400);
    }
    initialPaymentSen = body.initial_payment_sen;
  }

  const insertOrder = await c.env.DB.prepare(
    `INSERT INTO orders (
       customer_id, channel, title, order_date, target_date, status, fulfilment,
       address, delivery_date, delivery_time,
       delivery_charge_sen, delivery_cost_sen, total_sen, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      customerId,
      channel,
      title,
      orderDate,
      targetDateRaw,
      status,
      fulfilment,
      fulfilment === "delivery" ? address : "",
      fulfilment === "delivery" ? deliveryDate : "",
      fulfilment === "delivery" ? deliveryTime : "",
      fulfilment === "delivery" ? deliveryChargeSen : 0,
      fulfilment === "delivery" ? deliveryCostSen : 0,
      totalSen,
      note,
    )
    .run();

  const orderId = insertOrder.meta.last_row_id;

  const statements = itemsCheck.items.map((item) =>
    c.env.DB.prepare(
      `INSERT INTO order_items
         (order_id, product_id, qty, unit_price_sen, dough_batches_suggested, stock_source, qty_from_ready_stock, qty_to_bake, qty_allocated, production_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      orderId,
      item.product_id,
      item.qty,
      item.unit_price_sen,
      item.dough_batches_suggested,
      item.stock_source,
      item.qty_from_ready_stock,
      item.qty_to_bake,
      item.qty_from_ready_stock,
      targetDateRaw,
    ),
  );

  // Immediately deduct any jars taken from Ready-stock on save (prevents double-selling)
  const readyDeductByProduct = new Map<number, { qty: number; avgCost: number }>();
  for (const item of itemsCheck.items) {
    if (item.qty_from_ready_stock > 0) {
      const prev = readyDeductByProduct.get(item.product_id);
      readyDeductByProduct.set(item.product_id, {
        qty: (prev?.qty ?? 0) + item.qty_from_ready_stock,
        avgCost: item.avg_cost_per_jar_sen,
      });
    }
  }
  for (const [pid, info] of readyDeductByProduct.entries()) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note, order_id)
         VALUES (?, ?, ?, ?, 'order_completed', ?, ?)`,
      ).bind(
        pid,
        orderDate,
        -info.qty,
        -Math.round(info.qty * info.avgCost),
        `Reserved from Ready-stock for Order #${orderId}`,
        orderId,
      ),
    );
  }

  if (initialPaymentSen > 0) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO payments (order_id, paid_at, amount_sen, note) VALUES (?, ?, ?, ?)`,
      ).bind(orderId, orderDate, initialPaymentSen, "Initial payment"),
    );
  }

  await c.env.DB.batch(statements);

  let warnings: string[] = [];
  if (status === "completed" && channel !== "showroom") {
    warnings = await deductStockForCompletedOrder(c.env.DB, orderId, orderDate);
  }

  const order = await fetchOrderDetail(c.env.DB, orderId);
  return c.json({ order, warnings }, 201);
});

ordersRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid order ID" }, 400);

  const existing = await fetchOrderDetail(c.env.DB, id);
  if (!existing) return c.json({ error: "Order not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (existing.status === "cancelled") {
    return c.json({ error: "Cancelled orders cannot be modified or reopened" }, 400);
  }

  let status: OrderStatus = existing.status;
  if (body.status !== undefined) {
    if (!isOrderStatus(body.status)) {
      return c.json({ error: "Invalid order status" }, 400);
    }
    if (body.status === "cancelled" && existing.is_settled === 1) {
      return c.json(
        { error: "Settled Event orders cannot be cancelled (unsold jars were already returned)." },
        400,
      );
    }
    status = body.status;
  }

  const title = typeof body.title === "string" ? body.title.trim() : existing.title;
  const targetDate =
    body.target_date !== undefined && body.target_date !== ""
      ? body.target_date
      : existing.target_date;
  if (!isValidDate(targetDate)) {
    return c.json({ error: "Target date must be YYYY-MM-DD" }, 400);
  }

  const fulfilment: FulfilmentType =
    body.fulfilment === undefined ? existing.fulfilment : (body.fulfilment as FulfilmentType);
  if (!isFulfilmentType(fulfilment)) {
    return c.json({ error: "Fulfilment must be pickup or delivery" }, 400);
  }

  const address = typeof body.address === "string" ? body.address.trim() : existing.address;
  const deliveryDate =
    typeof body.delivery_date === "string" ? body.delivery_date.trim() : existing.delivery_date;
  const deliveryTime =
    typeof body.delivery_time === "string" ? body.delivery_time.trim() : existing.delivery_time;
  const deliveryChargeSen =
    body.delivery_charge_sen === undefined
      ? fulfilment === "pickup"
        ? 0
        : existing.delivery_charge_sen
      : (body.delivery_charge_sen as number);
  const deliveryCostSen =
    body.delivery_cost_sen === undefined
      ? fulfilment === "pickup"
        ? 0
        : existing.delivery_cost_sen
      : (body.delivery_cost_sen as number);
  const note = typeof body.note === "string" ? body.note.trim() : existing.note;

  const fulfilmentErr = validateFulfilment({
    fulfilment,
    address,
    delivery_date: deliveryDate,
    delivery_charge_sen: deliveryChargeSen,
    delivery_cost_sen: deliveryCostSen,
  });
  if (fulfilmentErr) return c.json({ error: fulfilmentErr }, 400);

  let resolvedItems:
    | { product_id: number; qty: number; unit_price_sen: number; dough_batches_suggested: number }[]
    | null = null;
  let totalSen = calculateOrderTotalSen(
    existing.items,
    fulfilment === "delivery" ? deliveryChargeSen : 0,
  );

  if (body.items !== undefined) {
    const itemsCheck = await validateAndResolveItems(c.env.DB, body.items);
    if (!itemsCheck.ok) return c.json({ error: itemsCheck.error }, 400);
    resolvedItems = itemsCheck.items;
    totalSen = calculateOrderTotalSen(
      resolvedItems,
      fulfilment === "delivery" ? deliveryChargeSen : 0,
    );
  }

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE orders
       SET title = ?, target_date = ?, status = ?, fulfilment = ?,
           address = ?, delivery_date = ?, delivery_time = ?,
           delivery_charge_sen = ?, delivery_cost_sen = ?, total_sen = ?, note = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(
      title,
      targetDate,
      status,
      fulfilment,
      fulfilment === "delivery" ? address : "",
      fulfilment === "delivery" ? deliveryDate : "",
      fulfilment === "delivery" ? deliveryTime : "",
      fulfilment === "delivery" ? deliveryChargeSen : 0,
      fulfilment === "delivery" ? deliveryCostSen : 0,
      totalSen,
      note,
      id,
    ),
  ];

  if (resolvedItems) {
    statements.push(c.env.DB.prepare("DELETE FROM order_items WHERE order_id = ?").bind(id));
    for (const item of resolvedItems) {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO order_items (order_id, product_id, qty, unit_price_sen, dough_batches_suggested)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(id, item.product_id, item.qty, item.unit_price_sen, item.dough_batches_suggested),
      );
    }
  }

  await c.env.DB.batch(statements);

  let warnings: string[] = [];
  if (existing.status !== "completed" && status === "completed" && existing.channel !== "showroom") {
    warnings = await deductStockForCompletedOrder(c.env.DB, id);
  } else if (status === "cancelled") {
    // 1. Restore any stock deducted on completion or reserved from Ready-stock on save
    await restoreStockForCancelledOrder(c.env.DB, id);

    // 2. If this Customer/Event order was already freshly baked (actual_bottles_produced recorded)
    //    and had NOT been handed over yet, move those freshly baked bottles into Ready-stock so they don't vanish!
    if (existing.channel !== "showroom" && existing.status !== "completed") {
      for (const it of existing.items) {
        if (it.actual_bottles_produced !== null && it.qty_to_bake > 0) {
          const salvaged = Math.min(it.actual_bottles_produced, it.qty_to_bake);
          if (salvaged > 0) {
            const unitVal = it.cost_per_jar_sen > 0 ? it.cost_per_jar_sen : 0;
            await c.env.DB.prepare(
              `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, reason, note, order_id)
               VALUES (?, ?, ?, ?, 'adjustment', 'recount', ?, ?)`,
            )
              .bind(
                it.product_id,
                todayMY(),
                salvaged,
                Math.round(salvaged * unitVal),
                `Baked bottles moved to Ready-stock after Order #${id} cancelled`,
                id,
              )
              .run();
          }
        }
      }
    }
  }

  const order = await fetchOrderDetail(c.env.DB, id);
  return c.json({ order, warnings });
});

/**
 * End-of-Day: record actual dough batches baked & actual bottles produced on an order.
 * - Automatically calculates Ingredient Cost (dough_batches_baked x recipe per_batch)
 *   and Packaging Cost (actual_bottles x recipe per_jar), deducts from raw-material stock,
 *   and freezes cost_per_jar_sen on the order item.
 * - For Customer/Event orders: excess bottles (actual - qty_to_bake) go into Ready-stock.
 * - For Ready-stock restock orders: all actual bottles go straight into Ready-stock and order completes.
 */
ordersRoutes.post("/:id/record-output", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid order ID" }, 400);

  const existing = await fetchOrderDetail(c.env.DB, id);
  if (!existing) return c.json({ error: "Order not found" }, 404);
  if (existing.status === "cancelled") {
    return c.json({ error: "Cannot record output on a cancelled order" }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const recordedAt = body.recorded_at === undefined ? todayMY() : body.recorded_at;
  if (!isValidDate(recordedAt)) {
    return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return c.json({ error: "Provide actual bottles produced for each item" }, 400);
  }

  const inputMap = new Map<number, { actual_bottles: number; dough_batches_baked?: number }>();
  for (const raw of body.items as Record<string, unknown>[]) {
    const itemId = Number(raw.order_item_id);
    const actual = Number(raw.actual_bottles);
    if (!isPositiveInt(itemId)) return c.json({ error: "Invalid order_item_id" }, 400);
    if (!isNonNegativeInt(actual)) {
      return c.json({ error: "Actual bottles must be 0 or more" }, 400);
    }
    let batchesBaked: number | undefined;
    if (raw.dough_batches_baked !== undefined) {
      const b = Number(raw.dough_batches_baked);
      if (!isNonNegativeInt(b)) {
        return c.json({ error: "Dough batches baked must be 0 or more" }, 400);
      }
      batchesBaked = b;
    }
    inputMap.set(itemId, { actual_bottles: actual, dough_batches_baked: batchesBaked });
  }

  const statements: D1PreparedStatement[] = [];
  const warnings: string[] = [];
  let totalAddedToReadyStock = 0;

  for (const item of existing.items) {
    if (!inputMap.has(item.id)) continue;
    if (item.actual_bottles_produced !== null) {
      return c.json({ error: `Output already recorded for ${item.product_name}` }, 400);
    }

    const inp = inputMap.get(item.id)!;
    const actual = inp.actual_bottles;
    const batchesBaked = inp.dough_batches_baked ?? item.batches_to_bake;
    const isRestockOrder = existing.channel === "showroom";
    const toReadyStock = isRestockOrder ? actual : Math.max(0, actual - item.qty_to_bake);

    // Calculate Ingredient + Packaging costs from product's current recipe & deduct raw materials
    let ingredientCostSen = 0;
    let packagingCostSen = 0;

    const recipeDetail = await fetchProductRecipeDetail(c.env.DB, item.product_id);
    const currentRecipe = recipeDetail?.current_version ?? null;

    if (currentRecipe && (batchesBaked > 0 || actual > 0)) {
      for (const ri of currentRecipe.items) {
        const qtyUsed = ri.basis === "per_batch" ? ri.qty * batchesBaked : ri.qty * actual;
        if (qtyUsed <= 0) continue;

        const ingSummary = await getIngredientSummary(c.env.DB, ri.ingredient_id);
        const unitCostSen = ingSummary?.avg_cost_sen_per_unit ?? 0;
        const lineCostSen = Math.round(qtyUsed * unitCostSen);

        if (ri.basis === "per_batch") {
          ingredientCostSen += lineCostSen;
        } else {
          packagingCostSen += lineCostSen;
        }

        const projected = (ingSummary?.stock_qty ?? 0) - qtyUsed;
        if (projected < 0) {
          warnings.push(
            `${ri.ingredient_name}: stock is now ${projected} ${ri.base_unit} (negative stock).`,
          );
        }

        statements.push(
          c.env.DB.prepare(
            `INSERT INTO ingredient_movements
               (ingredient_id, moved_at, qty, value_sen, type, note)
             VALUES (?, ?, ?, ?, 'batch_use', ?)`,
          ).bind(
            ri.ingredient_id,
            recordedAt,
            -qtyUsed,
            -lineCostSen,
            `Order #${id} (${item.product_name}: ${batchesBaked}b / ${actual} jars)`,
          ),
        );
      }
    }

    const productionCostSen = ingredientCostSen + packagingCostSen;
    const costPerJarSen = actual > 0 ? Math.round(productionCostSen / actual) : 0;

    statements.push(
      c.env.DB.prepare(
        `UPDATE order_items
         SET actual_bottles_produced = ?,
             excess_to_ready_stock = ?,
             dough_batches_baked = ?,
             ingredient_cost_sen = ?,
             packaging_cost_sen = ?,
             production_cost_sen = ?,
             cost_per_jar_sen = ?
         WHERE id = ?`,
      ).bind(
        actual,
        toReadyStock,
        batchesBaked,
        ingredientCostSen,
        packagingCostSen,
        productionCostSen,
        costPerJarSen,
        item.id,
      ),
    );

    if (toReadyStock > 0) {
      totalAddedToReadyStock += toReadyStock;
      const summary = await getProductStockSummary(c.env.DB, item.product_id);
      const unitValSen = costPerJarSen > 0 ? costPerJarSen : (summary?.avg_cost_per_jar_sen ?? 0);
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, reason, note, order_id)
           VALUES (?, ?, ?, ?, 'production', 'recount', ?, ?)`,
        ).bind(
          item.product_id,
          recordedAt,
          toReadyStock,
          Math.round(toReadyStock * unitValSen),
          isRestockOrder
            ? `Ready-stock batch completed (Order #${id}, ${batchesBaked}b)`
            : `Excess bottles from Order #${id} (${actual} made, ${item.qty_to_bake} for order)`,
          id,
        ),
      );
    }
  }

  if (statements.length === 0) {
    return c.json({ error: "No matching items found to record output" }, 400);
  }

  const nextStatus: OrderStatus =
    existing.channel === "showroom"
      ? "completed"
      : existing.status === "new" || existing.status === "in_progress"
        ? "ready"
        : existing.status;

  statements.push(
    c.env.DB.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(
      nextStatus,
      id,
    ),
  );

  await c.env.DB.batch(statements);

  const order = await fetchOrderDetail(c.env.DB, id);
  return c.json({ order, added_to_ready_stock: totalAddedToReadyStock, warnings });
});

/**
 * Settle an Event / Bazaar or Showroom Top-up order:
 * Owner enters Sold qty and Tester bottles per item.
 * Unsold jars (packed - sold - tester) automatically return to finished-goods stock,
 * and final sales total updates to actual jars sold.
 */
ordersRoutes.post("/:id/settle", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid order ID" }, 400);

  const existing = await fetchOrderDetail(c.env.DB, id);
  if (!existing) return c.json({ error: "Order not found" }, 404);
  if (existing.channel !== "event" && existing.channel !== "showroom") {
    return c.json({ error: "Only Event / Bazaar and Showroom orders can be settled" }, 400);
  }
  if (existing.status === "cancelled") {
    return c.json({ error: "Cancelled orders cannot be settled" }, 400);
  }
  if (existing.is_settled === 1) {
    return c.json({ error: "This order is already settled" }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const settledAt = body.settled_at === undefined ? todayMY() : body.settled_at;
  if (!isValidDate(settledAt)) {
    return c.json({ error: "Settlement date must be YYYY-MM-DD" }, 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return c.json({ error: "Provide sold and tester quantities for each item" }, 400);
  }

  const inputByItemId = new Map<number, { qty_sold: number; qty_tester: number }>();
  for (const raw of body.items as Record<string, unknown>[]) {
    const itemId = Number(raw.order_item_id);
    const qtySold = Number(raw.qty_sold);
    const qtyTester = raw.qty_tester === undefined ? 0 : Number(raw.qty_tester);
    if (!isPositiveInt(itemId)) return c.json({ error: "Invalid order_item_id" }, 400);
    if (!isNonNegativeInt(qtySold)) return c.json({ error: "Sold quantity must be 0 or more" }, 400);
    if (!isNonNegativeInt(qtyTester)) {
      return c.json({ error: "Tester bottles must be 0 or more" }, 400);
    }
    inputByItemId.set(itemId, { qty_sold: qtySold, qty_tester: qtyTester });
  }

  const settledItems: {
    item: OrderItemRow;
    qty_sold: number;
    qty_tester: number;
    qty_returned: number;
  }[] = [];

  for (const item of existing.items) {
    const inp = inputByItemId.get(item.id);
    if (!inp) {
      return c.json({ error: `Missing settlement counts for ${item.product_name}` }, 400);
    }
    if (inp.qty_sold + inp.qty_tester > item.qty) {
      return c.json(
        {
          error: `${item.product_name}: sold (${inp.qty_sold}) + tester bottles (${inp.qty_tester}) exceeds packed (${item.qty})`,
        },
        400,
      );
    }
    settledItems.push({
      item,
      qty_sold: inp.qty_sold,
      qty_tester: inp.qty_tester,
      qty_returned: item.qty - inp.qty_sold - inp.qty_tester,
    });
  }

  // Ensure packed stock was deducted if settling directly before marking Completed
  let warnings: string[] = [];
  if (existing.status !== "completed") {
    warnings = await deductStockForCompletedOrder(c.env.DB, id, settledAt);
  }

  const newTotalSen =
    settledItems.reduce((sum, s) => sum + s.qty_sold * s.item.unit_price_sen, 0) +
    existing.delivery_charge_sen;

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE orders
       SET status = 'completed', total_sen = ?, is_settled = 1, settled_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(newTotalSen, settledAt, id),
  ];

  for (const s of settledItems) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE order_items
         SET qty_sold = ?, qty_tester = ?, qty_returned = ?
         WHERE id = ?`,
      ).bind(s.qty_sold, s.qty_tester, s.qty_returned, s.item.id),
    );

    if (s.qty_returned > 0) {
      const summary = await getProductStockSummary(c.env.DB, s.item.product_id);
      const avgCost = summary?.avg_cost_per_jar_sen ?? 0;
      const returnValueSen = Math.round(s.qty_returned * avgCost);
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, reason, note, order_id)
           VALUES (?, ?, ?, ?, 'adjustment', 'recount', ?, ?)`,
        ).bind(
          s.item.product_id,
          settledAt,
          s.qty_returned,
          returnValueSen,
          `Returned unsold from ${existing.display_name} (#${id})`,
          id,
        ),
      );
    }
  }

  if (body.record_payment === true && newTotalSen > existing.total_paid_sen) {
    const due = newTotalSen - existing.total_paid_sen;
    const payNote =
      typeof body.payment_note === "string" && body.payment_note.trim()
        ? body.payment_note.trim()
        : `${existing.channel === "showroom" ? "Showroom" : "Event"} settlement`;
    statements.push(
      c.env.DB.prepare(
        "INSERT INTO payments (order_id, paid_at, amount_sen, note) VALUES (?, ?, ?, ?)",
      ).bind(id, settledAt, due, payNote),
    );
  }

  await c.env.DB.batch(statements);

  const order = await fetchOrderDetail(c.env.DB, id);
  return c.json({ order, warnings });
});

ordersRoutes.post("/:id/payments", async (c) => {
  const orderId = Number(c.req.param("id"));
  if (!isPositiveInt(orderId)) return c.json({ error: "Invalid order ID" }, 400);

  const order = await fetchOrderDetail(c.env.DB, orderId);
  if (!order) return c.json({ error: "Order not found" }, 404);

  if (order.status === "cancelled") {
    return c.json({ error: "Cannot record a new payment on a cancelled order" }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const amountSen = body.amount_sen;
  if (!isPositiveInt(amountSen)) {
    return c.json({ error: "Payment amount must be greater than RM0.00" }, 400);
  }

  if (amountSen > order.balance_sen) {
    return c.json({ error: "Payment cannot exceed the remaining balance" }, 400);
  }

  const paidAt = body.paid_at === undefined ? todayMY() : body.paid_at;
  if (!isValidDate(paidAt)) {
    return c.json({ error: "Payment date must be YYYY-MM-DD" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";

  await c.env.DB.prepare(
    "INSERT INTO payments (order_id, paid_at, amount_sen, note) VALUES (?, ?, ?, ?)",
  )
    .bind(orderId, paidAt, amountSen, note)
    .run();

  const updated = await fetchOrderDetail(c.env.DB, orderId);
  return c.json({ order: updated }, 201);
});

ordersRoutes.delete("/:id/payments/:paymentId", async (c) => {
  const orderId = Number(c.req.param("id"));
  const paymentId = Number(c.req.param("paymentId"));
  if (!isPositiveInt(orderId) || !isPositiveInt(paymentId)) {
    return c.json({ error: "Invalid ID" }, 400);
  }

  const payment = await c.env.DB.prepare(
    "SELECT id FROM payments WHERE id = ? AND order_id = ?",
  )
    .bind(paymentId, orderId)
    .first<{ id: number }>();
  if (!payment) return c.json({ error: "Payment not found" }, 404);

  await c.env.DB.prepare("DELETE FROM payments WHERE id = ?").bind(paymentId).run();
  const updated = await fetchOrderDetail(c.env.DB, orderId);
  return c.json({ order: updated });
});
