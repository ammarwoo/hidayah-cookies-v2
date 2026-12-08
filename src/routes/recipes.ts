import { Hono } from "hono";
import { computeAvgCostSenPerUnit, isPositiveNumber, type BaseUnit, type IngredientKind } from "../lib/ingredients";
import { isPositiveInt } from "../lib/money";
import { computeRecipeCosts, isRecipeBasis, type RecipeBasis } from "../lib/recipes";
import type { AppEnv } from "../types";
import type { ProductRow } from "./products";

type RecipeVersionRow = {
  id: number;
  product_id: number;
  version_no: number;
  note: string;
  is_current: number;
  created_at: string;
};

type RecipeItemJoinRow = {
  id: number;
  version_id: number;
  ingredient_id: number;
  ingredient_name: string;
  ingredient_kind: IngredientKind;
  base_unit: BaseUnit;
  qty: number;
  basis: RecipeBasis;
  stock_qty: number;
  stock_value_sen: number;
  last_purchase_unit_cost_sen: number | null;
};

function enrichRecipeItem(row: RecipeItemJoinRow) {
  const avgSen = computeAvgCostSenPerUnit(
    Number(row.stock_qty ?? 0),
    Math.round(Number(row.stock_value_sen ?? 0)),
    row.last_purchase_unit_cost_sen === null ? null : Number(row.last_purchase_unit_cost_sen),
  );
  return {
    id: row.id,
    version_id: row.version_id,
    ingredient_id: row.ingredient_id,
    ingredient_name: row.ingredient_name,
    ingredient_kind: row.ingredient_kind,
    base_unit: row.base_unit,
    qty: Number(row.qty),
    basis: row.basis,
    avg_cost_sen_per_unit: avgSen,
    line_cost_sen: Math.round(Number(row.qty) * avgSen),
  };
}

const ITEMS_FOR_VERSIONS_SQL = (placeholders: string) => `
  SELECT rvi.id,
         rvi.version_id,
         rvi.ingredient_id,
         i.name AS ingredient_name,
         i.kind AS ingredient_kind,
         i.base_unit,
         rvi.qty,
         rvi.basis,
         COALESCE((SELECT SUM(m.qty) FROM ingredient_movements m WHERE m.ingredient_id = i.id), 0) AS stock_qty,
         COALESCE((SELECT SUM(m.value_sen) FROM ingredient_movements m WHERE m.ingredient_id = i.id), 0) AS stock_value_sen,
         (
           SELECT CAST(p.total_price_sen AS REAL) / p.qty
           FROM ingredient_purchases p
           WHERE p.ingredient_id = i.id AND p.status = 'active'
           ORDER BY p.purchase_date DESC, p.id DESC
           LIMIT 1
         ) AS last_purchase_unit_cost_sen
  FROM recipe_version_items rvi
  JOIN ingredients i ON i.id = rvi.ingredient_id
  WHERE rvi.version_id IN (${placeholders})
  ORDER BY rvi.basis ASC, i.name COLLATE NOCASE ASC
`;

export async function fetchProductRecipeDetail(db: D1Database, productId: number) {
  const product = await db
    .prepare("SELECT * FROM products WHERE id = ?")
    .bind(productId)
    .first<ProductRow>();
  if (!product) return null;

  const { results: versions } = await db
    .prepare(
      "SELECT * FROM recipe_versions WHERE product_id = ? ORDER BY version_no DESC",
    )
    .bind(productId)
    .all<RecipeVersionRow>();

  const itemsByVersion = new Map<number, ReturnType<typeof enrichRecipeItem>[]>();
  if (versions.length > 0) {
    const placeholders = versions.map(() => "?").join(",");
    const { results: rawItems } = await db
      .prepare(ITEMS_FOR_VERSIONS_SQL(placeholders))
      .bind(...versions.map((v) => v.id))
      .all<RecipeItemJoinRow>();

    for (const row of rawItems) {
      const list = itemsByVersion.get(row.version_id) ?? [];
      list.push(enrichRecipeItem(row));
      itemsByVersion.set(row.version_id, list);
    }
  }

  const enrichedVersions = versions.map((v) => {
    const items = itemsByVersion.get(v.id) ?? [];
    const costs = computeRecipeCosts(items, product.jars_per_batch, product.price_sen);
    return {
      ...v,
      items,
      costs,
    };
  });

  const currentVersion = enrichedVersions.find((v) => v.is_current === 1) ?? null;

  return {
    product,
    current_version: currentVersion,
    versions: enrichedVersions,
  };
}

export const recipesRoutes = new Hono<AppEnv>();

recipesRoutes.get("/", async (c) => {
  const { results: products } = await c.env.DB.prepare(
    "SELECT * FROM products ORDER BY is_active DESC, name COLLATE NOCASE ASC",
  ).all<ProductRow>();

  const { results: currentVersions } = await c.env.DB.prepare(
    "SELECT * FROM recipe_versions WHERE is_current = 1",
  ).all<RecipeVersionRow>();

  const versionByProduct = new Map<number, RecipeVersionRow>();
  for (const v of currentVersions) versionByProduct.set(v.product_id, v);

  const itemsByVersion = new Map<number, ReturnType<typeof enrichRecipeItem>[]>();
  if (currentVersions.length > 0) {
    const placeholders = currentVersions.map(() => "?").join(",");
    const { results: rawItems } = await c.env.DB.prepare(ITEMS_FOR_VERSIONS_SQL(placeholders))
      .bind(...currentVersions.map((v) => v.id))
      .all<RecipeItemJoinRow>();

    for (const row of rawItems) {
      const list = itemsByVersion.get(row.version_id) ?? [];
      list.push(enrichRecipeItem(row));
      itemsByVersion.set(row.version_id, list);
    }
  }

  const recipes = products.map((product) => {
    const v = versionByProduct.get(product.id) ?? null;
    const items = v ? itemsByVersion.get(v.id) ?? [] : [];
    const costs = computeRecipeCosts(items, product.jars_per_batch, product.price_sen);
    return {
      product,
      current_version: v ? { ...v, item_count: items.length } : null,
      costs,
    };
  });

  return c.json({ recipes });
});

recipesRoutes.get("/product/:productId", async (c) => {
  const productId = Number(c.req.param("productId"));
  if (!isPositiveInt(productId)) return c.json({ error: "Invalid product ID" }, 400);

  const detail = await fetchProductRecipeDetail(c.env.DB, productId);
  if (!detail) return c.json({ error: "Product not found" }, 404);
  return c.json(detail);
});

recipesRoutes.post("/product/:productId", async (c) => {
  const productId = Number(c.req.param("productId"));
  if (!isPositiveInt(productId)) return c.json({ error: "Invalid product ID" }, 400);

  const product = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(productId)
    .first<ProductRow>();
  if (!product) return c.json({ error: "Product not found" }, 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return c.json({ error: "Recipe must contain at least one ingredient or packaging item" }, 400);
  }

  const seenKeys = new Set<string>();
  const parsed: { ingredient_id: number; qty: number; basis: RecipeBasis }[] = [];

  for (const entry of rawItems as Record<string, unknown>[]) {
    if (!entry || typeof entry !== "object") {
      return c.json({ error: "Invalid recipe item" }, 400);
    }
    if (!isPositiveInt(entry.ingredient_id)) {
      return c.json({ error: "Each recipe row must pick a valid item" }, 400);
    }
    if (!isPositiveNumber(entry.qty)) {
      return c.json({ error: "Quantity must be greater than 0" }, 400);
    }
    if (!isRecipeBasis(entry.basis)) {
      return c.json({ error: "Basis must be 'per_batch' or 'per_jar'" }, 400);
    }

    const key = `${entry.ingredient_id}:${entry.basis}`;
    if (seenKeys.has(key)) {
      return c.json({ error: "Duplicate item in the same section of the recipe" }, 400);
    }
    seenKeys.add(key);

    const ing = await c.env.DB.prepare("SELECT id FROM ingredients WHERE id = ?")
      .bind(entry.ingredient_id)
      .first<{ id: number }>();
    if (!ing) {
      return c.json({ error: `Ingredient/packaging #${entry.ingredient_id} not found` }, 404);
    }

    parsed.push({
      ingredient_id: entry.ingredient_id,
      qty: entry.qty,
      basis: entry.basis,
    });
  }

  const latest = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(version_no), 0) AS max_v FROM recipe_versions WHERE product_id = ?",
  )
    .bind(productId)
    .first<{ max_v: number }>();
  const nextVersion = Number(latest?.max_v ?? 0) + 1;

  // Clear previous current version first, then insert the new version
  await c.env.DB.prepare(
    "UPDATE recipe_versions SET is_current = 0 WHERE product_id = ? AND is_current = 1",
  )
    .bind(productId)
    .run();

  const inserted = await c.env.DB.prepare(
    "INSERT INTO recipe_versions (product_id, version_no, note, is_current) VALUES (?, ?, ?, 1)",
  )
    .bind(productId, nextVersion, note)
    .run();

  const versionId = inserted.meta.last_row_id;

  await c.env.DB.batch(
    parsed.map((item) =>
      c.env.DB.prepare(
        "INSERT INTO recipe_version_items (version_id, ingredient_id, qty, basis) VALUES (?, ?, ?, ?)",
      ).bind(versionId, item.ingredient_id, item.qty, item.basis),
    ),
  );

  const detail = await fetchProductRecipeDetail(c.env.DB, productId);
  return c.json(detail, 201);
});
