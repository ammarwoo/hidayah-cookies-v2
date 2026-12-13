import { Hono } from "hono";
import { isValidDate, todayMY } from "../lib/dates";
import { isNonNegativeInt, isPositiveInt } from "../lib/money";
import type { RecipeBasis } from "../lib/recipes";
import type { AppEnv } from "../types";
import { getProductStockSummary } from "../lib/stock";
import { getIngredientSummary } from "./ingredients";
import { fetchProductRecipeDetail } from "./recipes";

type BatchRow = {
  id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  recipe_version_id: number;
  recipe_version_no: number;
  order_id: number | null;
  batch_date: string;
  status: "planned" | "completed" | "cancelled" | "voided";
  planned_batches: number;
  estimated_cost_sen: number;
  jars_made: number;
  jars_damaged: number;
  jars_saleable: number;
  ingredient_cost_sen: number;
  packaging_cost_sen: number;
  total_cost_sen: number;
  cost_per_jar_sen: number;
  wastage_value_sen: number;
  note: string;
  void_reason: string;
  voided_at: string;
  created_at: string;
  updated_at: string;
};

type BatchItemRow = {
  id: number;
  batch_id: number;
  ingredient_id: number;
  ingredient_name: string;
  base_unit: string;
  basis: RecipeBasis;
  estimated_qty: number;
  actual_qty: number;
  unit_cost_sen: number;
  cost_sen: number;
};

const BATCH_SELECT_SQL = `
  SELECT pb.*,
         p.name AS product_name,
         p.jars_per_batch,
         rv.version_no AS recipe_version_no
  FROM production_batches pb
  JOIN products p ON p.id = pb.product_id
  JOIN recipe_versions rv ON rv.id = pb.recipe_version_id
`;

async function fetchBatchDetail(db: D1Database, batchId: number) {
  const batch = await db
    .prepare(`${BATCH_SELECT_SQL} WHERE pb.id = ?`)
    .bind(batchId)
    .first<BatchRow>();
  if (!batch) return null;

  const { results: items } = await db
    .prepare(
      `SELECT pbi.*, i.name AS ingredient_name, i.base_unit
       FROM production_batch_items pbi
       JOIN ingredients i ON i.id = pbi.ingredient_id
       WHERE pbi.batch_id = ?
       ORDER BY pbi.basis ASC, i.name COLLATE NOCASE ASC`,
    )
    .bind(batchId)
    .all<BatchItemRow>();

  return { ...batch, items };
}

export const productionRoutes = new Hono<AppEnv>();

productionRoutes.get("/", async (c) => {
  const status = (c.req.query("status") ?? "").trim();
  const productIdParam = (c.req.query("product_id") ?? "").trim();

  const where: string[] = [];
  const params: unknown[] = [];

  if (status) {
    if (!["planned", "completed", "cancelled", "voided"].includes(status)) {
      return c.json({ error: "Invalid status filter" }, 400);
    }
    where.push("pb.status = ?");
    params.push(status);
  }

  if (productIdParam) {
    const pid = Number(productIdParam);
    if (!isPositiveInt(pid)) return c.json({ error: "Invalid product_id" }, 400);
    where.push("pb.product_id = ?");
    params.push(pid);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `${BATCH_SELECT_SQL} ${whereSql} ORDER BY pb.batch_date DESC, pb.id DESC`,
  )
    .bind(...params)
    .all<BatchRow>();

  return c.json({ batches: results });
});

function addDaysISO(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

type PendingPlanItemRow = {
  order_item_id: number;
  order_id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  customer_name: string;
  channel: string;
  title: string;
  order_status: string;
  target_date: string;
  production_date: string;
  qty: number;
  qty_from_ready_stock: number;
  qty_allocated: number;
};

type DailyRunRow = {
  id: number;
  production_date: string;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  dough_batches_baked: number;
  actual_bottles: number;
  allocated_bottles: number;
  excess_to_ready_stock: number;
  ingredient_cost_sen: number;
  packaging_cost_sen: number;
  total_cost_sen: number;
  cost_per_jar_sen: number;
  note: string;
  created_at: string;
};

type DailyAllocRow = {
  id: number;
  run_id: number;
  order_item_id: number;
  order_id: number;
  customer_name: string;
  title: string;
  channel: string;
  qty_allocated: number;
  cost_per_jar_sen: number;
};

// Daily Production Plan: combines all unallocated orders by flavor for a date
productionRoutes.get("/daily", async (c) => {
  const dateParam = (c.req.query("date") ?? "").trim();
  const date = dateParam || todayMY();
  if (!isValidDate(date)) {
    return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
  }
  const nextDate = addDaysISO(date, 1);

  const { results: pendingRows } = await c.env.DB.prepare(
    `SELECT oi.id AS order_item_id,
            oi.order_id,
            oi.product_id,
            p.name AS product_name,
            p.jars_per_batch,
            c.name AS customer_name,
            o.channel,
            o.title,
            o.status AS order_status,
            o.target_date,
            COALESCE(NULLIF(oi.production_date, ''), o.target_date) AS production_date,
            oi.qty,
            oi.qty_from_ready_stock,
            oi.qty_allocated
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     JOIN customers c ON c.id = o.customer_id
     WHERE o.status IN ('new', 'in_progress', 'ready')
       AND oi.qty > oi.qty_allocated
       AND COALESCE(NULLIF(oi.production_date, ''), o.target_date) <= ?
     ORDER BY COALESCE(NULLIF(oi.production_date, ''), o.target_date) ASC, o.id ASC, oi.id ASC`,
  )
    .bind(date)
    .all<PendingPlanItemRow>();

  // Group pending items by product
  const planMap = new Map<
    number,
    {
      product_id: number;
      product_name: string;
      jars_per_batch: number;
      ready_stock_qty: number;
      total_needed_qty: number;
      suggested_dough_batches: number;
      expected_output_qty: number;
      orders: {
        order_item_id: number;
        order_id: number;
        customer_name: string;
        channel: string;
        title: string;
        target_date: string;
        production_date: string;
        qty: number;
        qty_allocated: number;
        remaining_qty: number;
        is_overdue: boolean;
      }[];
    }
  >();

  for (const row of pendingRows) {
    const remaining = Math.max(0, Number(row.qty) - Number(row.qty_allocated));
    if (remaining <= 0) continue;

    let group = planMap.get(row.product_id);
    if (!group) {
      const stock = await getProductStockSummary(c.env.DB, row.product_id);
      group = {
        product_id: row.product_id,
        product_name: row.product_name,
        jars_per_batch: Number(row.jars_per_batch),
        ready_stock_qty: Number(stock?.stock_qty ?? 0),
        total_needed_qty: 0,
        suggested_dough_batches: 0,
        expected_output_qty: 0,
        orders: [],
      };
      planMap.set(row.product_id, group);
    }

    group.total_needed_qty += remaining;
    group.orders.push({
      order_item_id: row.order_item_id,
      order_id: row.order_id,
      customer_name: row.customer_name,
      channel: row.channel === "showroom" ? "ready_stock" : row.channel,
      title: row.title,
      target_date: row.target_date,
      production_date: row.production_date,
      qty: Number(row.qty),
      qty_allocated: Number(row.qty_allocated),
      remaining_qty: remaining,
      is_overdue: row.production_date < date,
    });
  }

  const plan = Array.from(planMap.values())
    .map((g) => {
      const jpb = Math.max(1, g.jars_per_batch);
      const suggested = Math.ceil(g.total_needed_qty / jpb);
      return {
        ...g,
        suggested_dough_batches: suggested,
        expected_output_qty: suggested * jpb,
      };
    })
    .sort((a, b) => a.product_name.localeCompare(b.product_name));

  // Runs already recorded on this date
  const { results: runRows } = await c.env.DB.prepare(
    `SELECT r.*, p.name AS product_name, p.jars_per_batch
     FROM daily_production_runs r
     JOIN products p ON p.id = r.product_id
     WHERE r.production_date = ?
     ORDER BY r.id DESC`,
  )
    .bind(date)
    .all<DailyRunRow>();

  const runIds = runRows.map((r) => r.id);
  const allocByRun = new Map<number, DailyAllocRow[]>();
  if (runIds.length > 0) {
    const placeholders = runIds.map(() => "?").join(",");
    const { results: allocRows } = await c.env.DB.prepare(
      `SELECT a.id, a.run_id, a.order_item_id, oi.order_id, c.name AS customer_name,
              o.title, o.channel, a.qty_allocated, a.cost_per_jar_sen
       FROM daily_production_allocations a
       JOIN order_items oi ON oi.id = a.order_item_id
       JOIN orders o ON o.id = oi.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE a.run_id IN (${placeholders})
       ORDER BY a.id ASC`,
    )
      .bind(...runIds)
      .all<DailyAllocRow>();
    for (const a of allocRows) {
      const list = allocByRun.get(a.run_id) ?? [];
      list.push({
        ...a,
        channel: a.channel === "showroom" ? "ready_stock" : a.channel,
      });
      allocByRun.set(a.run_id, list);
    }
  }

  const runsToday = runRows.map((r) => ({
    ...r,
    allocations: allocByRun.get(r.id) ?? [],
  }));

  const { results: allProducts } = await c.env.DB.prepare(
    "SELECT id, name, jars_per_batch, price_sen FROM products WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC",
  ).all<{ id: number; name: string; jars_per_batch: number; price_sen: number }>();

  return c.json({
    date,
    next_date: nextDate,
    plan,
    runs_today: runsToday,
    all_products: allProducts,
  });
});

// Record daily baking for a flavor, auto-deduct ingredients/packaging, allocate to orders,
// send excess to Ready-stock, and carry any remaining deficit to tomorrow
productionRoutes.post("/daily/record", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const productionDate =
    body.production_date === undefined ? todayMY() : String(body.production_date).trim();
  if (!isValidDate(productionDate)) {
    return c.json({ error: "production_date must be YYYY-MM-DD" }, 400);
  }

  const productId = Number(body.product_id);
  if (!isPositiveInt(productId)) return c.json({ error: "Valid product_id is required" }, 400);

  const doughBatches = Number(body.dough_batches_baked);
  if (!isPositiveInt(doughBatches)) {
    return c.json({ error: "dough_batches_baked must be at least 1" }, 400);
  }

  const actualBottles = Number(body.actual_bottles);
  if (!isNonNegativeInt(actualBottles)) {
    return c.json({ error: "actual_bottles must be 0 or more" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  const carryDeficit = body.carry_deficit !== false;
  const carryToDate =
    typeof body.carry_deficit_to_date === "string" && isValidDate(body.carry_deficit_to_date)
      ? body.carry_deficit_to_date
      : addDaysISO(productionDate, 1);

  const product = await c.env.DB.prepare("SELECT id, name, jars_per_batch FROM products WHERE id = ?")
    .bind(productId)
    .first<{ id: number; name: string; jars_per_batch: number }>();
  if (!product) return c.json({ error: "Product not found" }, 404);

  // Validate allocations
  const rawAllocs = Array.isArray(body.allocations)
    ? (body.allocations as { order_item_id: unknown; qty: unknown }[])
    : [];

  const cleanAllocs: {
    order_item_id: number;
    order_id: number;
    channel: string;
    qty: number;
    prev_allocated: number;
    ordered_qty: number;
    prev_prod_cost_sen: number;
  }[] = [];

  let totalAllocated = 0;
  const seenItemIds = new Set<number>();

  for (const raw of rawAllocs) {
    const qty = Number(raw?.qty ?? 0);
    if (!Number.isInteger(qty) || qty < 0) {
      return c.json({ error: "Allocation quantities must be 0 or more" }, 400);
    }
    if (qty === 0) continue;

    const oiId = Number(raw?.order_item_id);
    if (!isPositiveInt(oiId) || seenItemIds.has(oiId)) {
      return c.json({ error: "Invalid or duplicate order_item_id in allocations" }, 400);
    }
    seenItemIds.add(oiId);

    const oi = await c.env.DB.prepare(
      `SELECT oi.id, oi.order_id, oi.product_id, oi.qty, oi.qty_allocated, oi.production_cost_sen, o.channel, o.status
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.id = ?`,
    )
      .bind(oiId)
      .first<{
        id: number;
        order_id: number;
        product_id: number;
        qty: number;
        qty_allocated: number;
        production_cost_sen: number;
        channel: string;
        status: string;
      }>();

    if (!oi || oi.product_id !== productId) {
      return c.json({ error: `Order item #${oiId} does not match this product` }, 400);
    }
    if (oi.status === "cancelled" || oi.status === "completed") {
      return c.json({ error: `Order #${oi.order_id} is already ${oi.status}` }, 400);
    }
    const remainingNeeded = Math.max(0, Number(oi.qty) - Number(oi.qty_allocated));
    if (qty > remainingNeeded) {
      return c.json(
        {
          error: `Cannot allocate ${qty} to Order #${oi.order_id} (only ${remainingNeeded} remaining)`,
        },
        400,
      );
    }

    totalAllocated += qty;
    cleanAllocs.push({
      order_item_id: oiId,
      order_id: oi.order_id,
      channel: oi.channel,
      qty,
      prev_allocated: Number(oi.qty_allocated),
      ordered_qty: Number(oi.qty),
      prev_prod_cost_sen: Number(oi.production_cost_sen ?? 0),
    });
  }

  if (totalAllocated > actualBottles) {
    return c.json(
      {
        error: `Allocated total (${totalAllocated}) exceeds actual bottles produced (${actualBottles})`,
      },
      400,
    );
  }

  // Compute exact recipe cost & deduct raw materials & packaging from Inventory
  const recipe = await fetchProductRecipeDetail(c.env.DB, productId);
  let ingredientCostSen = 0;
  let packagingCostSen = 0;
  const ingredientDeductions: { ingredient_id: number; qty: number; value_sen: number }[] = [];

  if (recipe?.current_version) {
    for (const ri of recipe.current_version.items) {
      const usedQty =
        ri.basis === "per_batch" ? ri.qty * doughBatches : ri.qty * actualBottles;
      if (usedQty <= 0) continue;
      const summary = await getIngredientSummary(c.env.DB, ri.ingredient_id);
      const unitCostSen = summary?.avg_cost_sen_per_unit ?? 0;
      const lineCostSen = Math.round(usedQty * unitCostSen);
      if (ri.basis === "per_batch") {
        ingredientCostSen += lineCostSen;
      } else {
        packagingCostSen += lineCostSen;
      }
      ingredientDeductions.push({
        ingredient_id: ri.ingredient_id,
        qty: usedQty,
        value_sen: lineCostSen,
      });
    }
  }

  const totalCostSen = ingredientCostSen + packagingCostSen;
  const costPerJarSen = actualBottles > 0 ? Math.round(totalCostSen / actualBottles) : 0;
  const excessToReadyStock = actualBottles - totalAllocated;

  const insertRun = await c.env.DB.prepare(
    `INSERT INTO daily_production_runs (
       production_date, product_id, dough_batches_baked, actual_bottles,
       allocated_bottles, excess_to_ready_stock,
       ingredient_cost_sen, packaging_cost_sen, total_cost_sen, cost_per_jar_sen, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      productionDate,
      productId,
      doughBatches,
      actualBottles,
      totalAllocated,
      excessToReadyStock,
      ingredientCostSen,
      packagingCostSen,
      totalCostSen,
      costPerJarSen,
      note,
    )
    .run();

  const runId = insertRun.meta.last_row_id;

  // Deduct raw materials & packaging from Inventory
  for (const ded of ingredientDeductions) {
    await c.env.DB.prepare(
      `INSERT INTO ingredient_movements (ingredient_id, moved_at, qty, value_sen, type, note)
       VALUES (?, ?, ?, ?, 'batch_use', ?)`,
    )
      .bind(
        ded.ingredient_id,
        productionDate,
        -ded.qty,
        -ded.value_sen,
        `Daily Production #${runId} (${product.name}, ${doughBatches} dough)`,
      )
      .run();
  }

  // Apply allocations to order_items & track affected orders
  const affectedOrderIds = new Set<number>();
  let readyStockFromShowroomOrders = 0;

  for (const alloc of cleanAllocs) {
    affectedOrderIds.add(alloc.order_id);
    const newAllocated = alloc.prev_allocated + alloc.qty;
    const addedCostSen = Math.round(alloc.qty * costPerJarSen);
    const newProdCostSen = alloc.prev_prod_cost_sen + addedCostSen;
    const blendedCostPerJar =
      newAllocated > 0 ? Math.round(newProdCostSen / newAllocated) : costPerJarSen;

    await c.env.DB.prepare(
      `INSERT INTO daily_production_allocations (run_id, order_item_id, qty_allocated, cost_per_jar_sen)
       VALUES (?, ?, ?, ?)`,
    )
      .bind(runId, alloc.order_item_id, alloc.qty, costPerJarSen)
      .run();

    await c.env.DB.prepare(
      `UPDATE order_items
       SET qty_allocated = ?,
           production_cost_sen = ?,
           cost_per_jar_sen = ?
       WHERE id = ?`,
    )
      .bind(newAllocated, newProdCostSen, blendedCostPerJar, alloc.order_item_id)
      .run();

    if (alloc.channel === "showroom") {
      readyStockFromShowroomOrders += alloc.qty;
    }
  }

  // Auto-update affected orders: if 100% allocated -> Ready (Q5 Option A), else In progress
  const ordersMarkedReady: number[] = [];
  for (const oid of affectedOrderIds) {
    const check = await c.env.DB.prepare(
      `SELECT COUNT(*) AS unfulfilled
       FROM order_items
       WHERE order_id = ? AND qty_allocated < qty`,
    )
      .bind(oid)
      .first<{ unfulfilled: number }>();

    const ord = await c.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
      .bind(oid)
      .first<{ status: string }>();

    if (ord && (ord.status === "new" || ord.status === "in_progress")) {
      if (Number(check?.unfulfilled ?? 0) === 0) {
        await c.env.DB.prepare(
          "UPDATE orders SET status = 'ready', updated_at = datetime('now') WHERE id = ?",
        )
          .bind(oid)
          .run();
        ordersMarkedReady.push(oid);
      } else if (ord.status === "new") {
        await c.env.DB.prepare(
          "UPDATE orders SET status = 'in_progress', updated_at = datetime('now') WHERE id = ?",
        )
          .bind(oid)
          .run();
      }
    }
  }

  // Carry any remaining deficit for this product on <= productionDate into carryToDate (Tomorrow)
  let carriedCount = 0;
  if (carryDeficit) {
    const resCarry = await c.env.DB.prepare(
      `UPDATE order_items
       SET production_date = ?
       WHERE product_id = ?
         AND qty_allocated < qty
         AND order_id IN (SELECT id FROM orders WHERE status IN ('new', 'in_progress', 'ready'))
         AND COALESCE(NULLIF(production_date, ''), (SELECT target_date FROM orders WHERE orders.id = order_items.order_id)) <= ?`,
    )
      .bind(carryToDate, productId, productionDate)
      .run();
    carriedCount = Number(resCarry.meta.changes ?? 0);
  }

  // Send excess bottles + any showroom/ready-stock order bottles into Ready-stock
  const totalAddedToReadyStock = excessToReadyStock + readyStockFromShowroomOrders;
  if (totalAddedToReadyStock > 0) {
    await c.env.DB.prepare(
      `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note)
       VALUES (?, ?, ?, ?, 'production', ?)`,
    )
      .bind(
        productId,
        productionDate,
        totalAddedToReadyStock,
        Math.round(totalAddedToReadyStock * costPerJarSen),
        `Daily Production #${runId} (${excessToReadyStock} excess${readyStockFromShowroomOrders > 0 ? ` + ${readyStockFromShowroomOrders} shelf restock` : ""})`,
      )
      .run();
  }

  return c.json(
    {
      run_id: runId,
      product_id: productId,
      dough_batches_baked: doughBatches,
      actual_bottles: actualBottles,
      allocated_bottles: totalAllocated,
      excess_to_ready_stock: totalAddedToReadyStock,
      ingredient_cost_sen: ingredientCostSen,
      packaging_cost_sen: packagingCostSen,
      total_cost_sen: totalCostSen,
      cost_per_jar_sen: costPerJarSen,
      orders_marked_ready: ordersMarkedReady,
      deficits_carried_to_date: carriedCount > 0 ? carryToDate : null,
      deficits_carried_count: carriedCount,
    },
    201,
  );
});

// Reschedule a specific unallocated order item to another production date
productionRoutes.post("/daily/reschedule", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const oiId = Number(body.order_item_id);
  const nextDate = typeof body.production_date === "string" ? body.production_date.trim() : "";
  if (!isPositiveInt(oiId)) return c.json({ error: "Invalid order_item_id" }, 400);
  if (!isValidDate(nextDate)) return c.json({ error: "production_date must be YYYY-MM-DD" }, 400);

  const existing = await c.env.DB.prepare("SELECT id FROM order_items WHERE id = ?")
    .bind(oiId)
    .first<{ id: number }>();
  if (!existing) return c.json({ error: "Order item not found" }, 404);

  await c.env.DB.prepare("UPDATE order_items SET production_date = ? WHERE id = ?")
    .bind(nextDate, oiId)
    .run();

  return c.json({ ok: true, order_item_id: oiId, production_date: nextDate });
});

productionRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!isPositiveInt(id)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, id);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  return c.json({ batch });
});

// Create a Planned batch (no stock moves yet)
productionRoutes.post("/", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const productId = body.product_id;
  if (!isPositiveInt(productId)) {
    return c.json({ error: "Product is required" }, 400);
  }

  const plannedBatches = body.planned_batches;
  if (!isPositiveInt(plannedBatches)) {
    return c.json({ error: "Planned dough batches must be at least 1" }, 400);
  }

  const batchDate = body.batch_date === undefined ? todayMY() : body.batch_date;
  if (!isValidDate(batchDate)) {
    return c.json({ error: "Batch date must be YYYY-MM-DD" }, 400);
  }

  let orderId: number | null = null;
  if (body.order_id !== undefined && body.order_id !== null && body.order_id !== "") {
    if (!isPositiveInt(body.order_id)) {
      return c.json({ error: "Invalid order ID" }, 400);
    }
    const order = await c.env.DB.prepare("SELECT id FROM orders WHERE id = ?")
      .bind(body.order_id)
      .first<{ id: number }>();
    if (!order) return c.json({ error: "Linked order not found" }, 404);
    orderId = order.id;
  }

  const recipeDetail = await fetchProductRecipeDetail(c.env.DB, productId);
  if (!recipeDetail) return c.json({ error: "Product not found" }, 404);
  if (!recipeDetail.current_version) {
    return c.json(
      { error: "This product has no recipe yet. Create a recipe under Costs → Recipes first." },
      400,
    );
  }

  const version = recipeDetail.current_version;
  const plannedJars = plannedBatches * recipeDetail.product.jars_per_batch;
  const note = typeof body.note === "string" ? body.note.trim() : "";

  let estimatedExactSen = 0;
  const plannedItems = version.items.map((item) => {
    const estQty = item.basis === "per_batch" ? item.qty * plannedBatches : item.qty * plannedJars;
    const estLineCost = estQty * item.avg_cost_sen_per_unit;
    estimatedExactSen += estLineCost;
    return {
      ingredient_id: item.ingredient_id,
      basis: item.basis,
      estimated_qty: estQty,
    };
  });

  const estimatedCostSen = Math.round(estimatedExactSen);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO production_batches
       (product_id, recipe_version_id, order_id, batch_date, status, planned_batches, estimated_cost_sen, note)
     VALUES (?, ?, ?, ?, 'planned', ?, ?, ?)`,
  )
    .bind(productId, version.id, orderId, batchDate, plannedBatches, estimatedCostSen, note)
    .run();

  const batchId = inserted.meta.last_row_id;

  if (plannedItems.length > 0) {
    await c.env.DB.batch(
      plannedItems.map((it) =>
        c.env.DB.prepare(
          `INSERT INTO production_batch_items (batch_id, ingredient_id, basis, estimated_qty, actual_qty)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(batchId, it.ingredient_id, it.basis, it.estimated_qty, it.estimated_qty),
      ),
    );
  }

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch }, 201);
});

// Complete a Planned batch: deducts ingredients & packaging, adds saleable jars to finished goods
productionRoutes.post("/:id/complete", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "planned") {
    return c.json({ error: `Only planned batches can be completed (current: ${batch.status})` }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const jarsMade = body.jars_made;
  if (!isPositiveInt(jarsMade)) {
    return c.json({ error: "Actual jars made must be at least 1" }, 400);
  }

  const jarsDamaged = body.jars_damaged === undefined ? 0 : body.jars_damaged;
  if (!isNonNegativeInt(jarsDamaged)) {
    return c.json({ error: "Damaged jars must be 0 or more" }, 400);
  }

  const jarsSaleable = jarsMade - jarsDamaged;
  if (jarsSaleable < 1) {
    return c.json({ error: "Saleable jars must be at least 1 (cannot complete with 0 saleable jars)" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : batch.note;

  // Map optional per-item actual_qty overrides
  const overrideMap = new Map<string, number>();
  if (Array.isArray(body.items)) {
    for (const raw of body.items as Record<string, unknown>[]) {
      const iid = Number(raw.ingredient_id);
      const basis = String(raw.basis);
      const actualQty = Number(raw.actual_qty);
      if (!Number.isFinite(actualQty) || actualQty < 0) {
        return c.json({ error: "Actual ingredient/packaging quantity must be 0 or more" }, 400);
      }
      overrideMap.set(`${iid}:${basis}`, actualQty);
    }
  }

  // Fetch recipe items so default packaging scales with jars_made (Q5 decision C)
  const { results: recipeItems } = await c.env.DB.prepare(
    "SELECT ingredient_id, basis, qty FROM recipe_version_items WHERE version_id = ?",
  )
    .bind(batch.recipe_version_id)
    .all<{ ingredient_id: number; basis: RecipeBasis; qty: number }>();

  const recipePerJarMap = new Map<number, number>();
  for (const ri of recipeItems) {
    if (ri.basis === "per_jar") recipePerJarMap.set(ri.ingredient_id, Number(ri.qty));
  }

  const warnings: string[] = [];
  let ingredientCostSen = 0;
  let packagingCostSen = 0;

  const updates: {
    item_id: number;
    ingredient_id: number;
    basis: RecipeBasis;
    actual_qty: number;
    unit_cost_sen: number;
    cost_sen: number;
  }[] = [];

  for (const item of batch.items) {
    const key = `${item.ingredient_id}:${item.basis}`;
    let actualQty: number;
    if (overrideMap.has(key)) {
      actualQty = overrideMap.get(key)!;
    } else if (item.basis === "per_jar") {
      const perJar = recipePerJarMap.get(item.ingredient_id) ?? 0;
      actualQty = perJar * jarsMade;
    } else {
      actualQty = Number(item.estimated_qty);
    }

    const ingSummary = await getIngredientSummary(c.env.DB, item.ingredient_id);
    const unitCostSen = ingSummary?.avg_cost_sen_per_unit ?? 0;
    const costSen = Math.round(actualQty * unitCostSen);

    if (item.basis === "per_batch") {
      ingredientCostSen += costSen;
    } else {
      packagingCostSen += costSen;
    }

    const projectedStock = (ingSummary?.stock_qty ?? 0) - actualQty;
    if (projectedStock < 0) {
      warnings.push(
        `${item.ingredient_name}: stock is now ${projectedStock} ${item.base_unit} (negative stock).`,
      );
    }

    updates.push({
      item_id: item.id,
      ingredient_id: item.ingredient_id,
      basis: item.basis,
      actual_qty: actualQty,
      unit_cost_sen: unitCostSen,
      cost_sen: costSen,
    });
  }

  const totalCostSen = ingredientCostSen + packagingCostSen;
  const costPerJarSen = Math.round(totalCostSen / jarsSaleable);
  const wastageValueSen = Math.round((totalCostSen * jarsDamaged) / jarsMade);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE production_batches
       SET status = 'completed',
           jars_made = ?,
           jars_damaged = ?,
           jars_saleable = ?,
           ingredient_cost_sen = ?,
           packaging_cost_sen = ?,
           total_cost_sen = ?,
           cost_per_jar_sen = ?,
           wastage_value_sen = ?,
           note = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(
      jarsMade,
      jarsDamaged,
      jarsSaleable,
      ingredientCostSen,
      packagingCostSen,
      totalCostSen,
      costPerJarSen,
      wastageValueSen,
      note,
      batchId,
    ),
    // Finished-goods stock increases by saleable jars ONLY, valued at total batch cost
    c.env.DB.prepare(
      `INSERT INTO stock_movements (product_id, moved_at, qty, value_sen, type, note, batch_id)
       VALUES (?, ?, ?, ?, 'production', ?, ?)`,
    ).bind(
      batch.product_id,
      batch.batch_date,
      jarsSaleable,
      totalCostSen,
      `Batch #${batchId} (${jarsSaleable} saleable, ${jarsDamaged} damaged)`,
      batchId,
    ),
  ];

  for (const u of updates) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE production_batch_items
         SET actual_qty = ?, unit_cost_sen = ?, cost_sen = ?
         WHERE id = ?`,
      ).bind(u.actual_qty, u.unit_cost_sen, u.cost_sen, u.item_id),
    );
    if (u.actual_qty > 0) {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO ingredient_movements
             (ingredient_id, moved_at, qty, value_sen, type, note, batch_id)
           VALUES (?, ?, ?, ?, 'batch_use', ?, ?)`,
        ).bind(
          u.ingredient_id,
          batch.batch_date,
          -u.actual_qty,
          -u.cost_sen,
          `Batch #${batchId} (${batch.product_name})`,
          batchId,
        ),
      );
    }
  }

  await c.env.DB.batch(statements);

  const completed = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: completed, warnings });
});

// Cancel a Planned batch (no stock moved)
productionRoutes.post("/:id/cancel", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "planned") {
    return c.json({ error: "Only planned batches can be cancelled" }, 400);
  }

  await c.env.DB.prepare(
    "UPDATE production_batches SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?",
  )
    .bind(batchId)
    .run();

  const updated = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: updated });
});

// Void a Completed batch: reverses all ingredient, packaging, and finished-goods movements
productionRoutes.post("/:id/void", async (c) => {
  const batchId = Number(c.req.param("id"));
  if (!isPositiveInt(batchId)) return c.json({ error: "Invalid batch ID" }, 400);

  const batch = await fetchBatchDetail(c.env.DB, batchId);
  if (!batch) return c.json({ error: "Production batch not found" }, 404);
  if (batch.status !== "completed") {
    return c.json({ error: "Only completed batches can be voided" }, 400);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    // optional body
  }
  const voidReason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim()
      : "Voided by owner";
  const voidDate = todayMY();

  const { results: ingMoves } = await c.env.DB.prepare(
    "SELECT ingredient_id, qty, value_sen FROM ingredient_movements WHERE batch_id = ? AND type = 'batch_use'",
  )
    .bind(batchId)
    .all<{ ingredient_id: number; qty: number; value_sen: number }>();

  const { results: stockMoves } = await c.env.DB.prepare(
    "SELECT product_id, qty, value_sen FROM stock_movements WHERE batch_id = ? AND type = 'production'",
  )
    .bind(batchId)
    .all<{ product_id: number; qty: number; value_sen: number }>();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE production_batches
       SET status = 'voided', void_reason = ?, voided_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(voidReason, voidDate, batchId),
  ];

  for (const m of ingMoves) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO ingredient_movements
           (ingredient_id, moved_at, qty, value_sen, type, reason, note, batch_id)
         VALUES (?, ?, ?, ?, 'void_reversal', 'void_batch', ?, ?)`,
      ).bind(m.ingredient_id, voidDate, -Number(m.qty), -Number(m.value_sen), voidReason, batchId),
    );
  }

  for (const sm of stockMoves) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements
           (product_id, moved_at, qty, value_sen, type, reason, note, batch_id)
         VALUES (?, ?, ?, ?, 'production_void', 'void_batch', ?, ?)`,
      ).bind(sm.product_id, voidDate, -Number(sm.qty), -Number(sm.value_sen), voidReason, batchId),
    );
  }

  await c.env.DB.batch(statements);

  const voided = await fetchBatchDetail(c.env.DB, batchId);
  return c.json({ batch: voided });
});
