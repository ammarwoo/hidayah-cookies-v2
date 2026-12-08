import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM } from "../lib/money";
import type { BaseUnit, IngredientSummary } from "./IngredientsPage";
import type { Product } from "./ProductsPage";

type RecipeBasis = "per_batch" | "per_jar";
type ViewMode = "list" | "detail" | "edit";

type RecipeCosts = {
  ingredient_cost_per_batch_sen: number;
  ingredient_cost_per_jar_sen: number;
  packaging_cost_per_jar_sen: number;
  estimated_cost_per_jar_sen: number;
  estimated_margin_sen: number;
};

type RecipeListRow = {
  product: Product;
  current_version: {
    id: number;
    version_no: number;
    note: string;
    created_at: string;
    item_count: number;
  } | null;
  costs: RecipeCosts;
};

type RecipeItem = {
  id: number;
  ingredient_id: number;
  ingredient_name: string;
  ingredient_kind: "ingredient" | "packaging";
  base_unit: BaseUnit;
  qty: number;
  basis: RecipeBasis;
  avg_cost_sen_per_unit: number;
  line_cost_sen: number;
};

type RecipeVersionDetail = {
  id: number;
  version_no: number;
  note: string;
  is_current: number;
  created_at: string;
  items: RecipeItem[];
  costs: RecipeCosts;
};

type ProductRecipeDetail = {
  product: Product;
  current_version: RecipeVersionDetail | null;
  versions: RecipeVersionDetail[];
};

type DraftRow = {
  key: number;
  ingredient_id: string;
  qty: string;
  basis: RecipeBasis;
};

export function RecipesPage() {
  const [view, setView] = useState<ViewMode>("list");
  const [rows, setRows] = useState<RecipeListRow[]>([]);
  const [catalog, setCatalog] = useState<IngredientSummary[]>([]);
  const [detail, setDetail] = useState<ProductRecipeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Editor state
  const [draftRows, setDraftRows] = useState<DraftRow[]>([]);
  const [versionNote, setVersionNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const catalogMap = useMemo(() => {
    const map = new Map<number, IngredientSummary>();
    for (const i of catalog) map.set(i.id, i);
    return map;
  }, [catalog]);

  const activeIngredients = useMemo(
    () => catalog.filter((i) => i.is_active === 1 && i.kind === "ingredient"),
    [catalog],
  );
  const activePackaging = useMemo(
    () => catalog.filter((i) => i.is_active === 1 && i.kind === "packaging"),
    [catalog],
  );

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [rRes, iRes] = await Promise.all([
        fetch("/api/recipes"),
        fetch("/api/ingredients"),
      ]);
      if (!rRes.ok) throw new Error(`Failed to load recipes (${rRes.status})`);
      const rData = (await rRes.json()) as { recipes: RecipeListRow[] };
      setRows(rData.recipes);
      if (iRes.ok) {
        const iData = (await iRes.json()) as { ingredients: IngredientSummary[] };
        setCatalog(iData.ingredients);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load recipes");
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(productId: number) {
    setError(null);
    const res = await fetch(`/api/recipes/product/${productId}`);
    if (!res.ok) {
      setError("Failed to load recipe details.");
      return;
    }
    const data = (await res.json()) as ProductRecipeDetail;
    setDetail(data);
    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function openEditor(target: ProductRecipeDetail) {
    const existing = target.current_version?.items ?? [];
    if (existing.length > 0) {
      setDraftRows(
        existing.map((it, idx) => ({
          key: Date.now() + idx,
          ingredient_id: String(it.ingredient_id),
          qty: String(it.qty),
          basis: it.basis,
        })),
      );
    } else {
      const firstIng = activeIngredients[0];
      setDraftRows(
        firstIng
          ? [{ key: Date.now(), ingredient_id: String(firstIng.id), qty: "", basis: "per_batch" }]
          : [],
      );
    }
    setVersionNote("");
    setFormError(null);
    setView("edit");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function addDraftRow(basis: RecipeBasis) {
    const pool = basis === "per_batch" ? activeIngredients : activePackaging;
    const first = pool[0] ?? catalog.find((c) => c.is_active === 1);
    if (!first) return;
    setDraftRows((prev) => [
      ...prev,
      {
        key: Date.now() + Math.random(),
        ingredient_id: String(first.id),
        qty: basis === "per_jar" ? "1" : "",
        basis,
      },
    ]);
  }

  function updateDraftRow(key: number, patch: Partial<DraftRow>) {
    setDraftRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function removeDraftRow(key: number) {
    setDraftRows((prev) => prev.filter((r) => r.key !== key));
  }

  const liveDraftCosts = useMemo(() => {
    if (!detail) return null;
    let batchExact = 0;
    let jarExact = 0;
    for (const r of draftRows) {
      const item = catalogMap.get(Number(r.ingredient_id));
      const qty = Number(r.qty);
      if (item && Number.isFinite(qty) && qty > 0) {
        const c = qty * item.avg_cost_sen_per_unit;
        if (r.basis === "per_batch") batchExact += c;
        else jarExact += c;
      }
    }
    const batchSen = Math.round(batchExact);
    const ingPerJarSen = Math.round(batchSen / detail.product.jars_per_batch);
    const pkgPerJarSen = Math.round(jarExact);
    const totalPerJarSen = ingPerJarSen + pkgPerJarSen;
    return {
      batchSen,
      ingPerJarSen,
      pkgPerJarSen,
      totalPerJarSen,
      marginSen: detail.product.price_sen - totalPerJarSen,
    };
  }, [draftRows, catalogMap, detail]);

  async function handleSaveVersion(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setFormError(null);

    if (draftRows.length === 0) {
      setFormError("Add at least one ingredient or packaging item.");
      return;
    }

    const items: { ingredient_id: number; qty: number; basis: RecipeBasis }[] = [];
    for (const r of draftRows) {
      const iid = Number(r.ingredient_id);
      const qty = Number(r.qty);
      if (!Number.isInteger(iid) || iid < 1) {
        setFormError("Select an item for every row.");
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        setFormError("Every quantity must be greater than 0.");
        return;
      }
      items.push({ ingredient_id: iid, qty, basis: r.basis });
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/recipes/product/${detail.product.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: versionNote.trim(), items }),
      });
      const data = (await res.json()) as ProductRecipeDetail & { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save recipe version.");
        return;
      }
      setDetail(data);
      await loadAll();
      setView("detail");
    } finally {
      setSaving(false);
    }
  }

  // Dedicated Edit / New Version page
  if (view === "edit" && detail) {
    const nextVersionNo = (detail.current_version?.version_no ?? 0) + 1;
    const batchRows = draftRows.filter((r) => r.basis === "per_batch");
    const jarRows = draftRows.filter((r) => r.basis === "per_jar");

    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("detail")}>
            ← Back
          </button>
          <h2 className="page-title">
            {detail.product.name} — Save as v{nextVersionNo}
          </h2>
        </div>

        {catalog.length === 0 && (
          <section className="card">
            <p className="muted">
              Add ingredients and packaging under <strong>Ingredients & Packaging</strong> first.
            </p>
          </section>
        )}

        <form className="stack" onSubmit={handleSaveVersion}>
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Ingredients (per 1 dough batch)</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => addDraftRow("per_batch")}
                disabled={activeIngredients.length === 0}
              >
                + Add ingredient
              </button>
            </div>

            {batchRows.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.875rem" }}>
                No ingredients added yet for 1 dough batch ({detail.product.jars_per_batch} jars).
              </p>
            ) : (
              batchRows.map((row) => {
                const item = catalogMap.get(Number(row.ingredient_id));
                const qty = Number(row.qty);
                const lineSen =
                  item && Number.isFinite(qty) && qty > 0
                    ? Math.round(qty * item.avg_cost_sen_per_unit)
                    : 0;
                return (
                  <div key={row.key} className="line-box">
                    <div className="row-2">
                      <label className="field">
                        <span>Ingredient</span>
                        <select
                          value={row.ingredient_id}
                          onChange={(e) => updateDraftRow(row.key, { ingredient_id: e.target.value })}
                          required
                        >
                          {activeIngredients.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.base_unit})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Qty ({item?.base_unit ?? "unit"})</span>
                        <input
                          type="number"
                          step="any"
                          min="0.0001"
                          required
                          placeholder="e.g. 1000"
                          value={row.qty}
                          onChange={(e) => updateDraftRow(row.key, { qty: e.target.value })}
                        />
                      </label>
                    </div>
                    <div className="line-foot">
                      <span className="muted" style={{ fontSize: "0.8125rem" }}>
                        Est. line cost: <strong>{formatRM(lineSen)}</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => removeDraftRow(row.key)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Packaging (per 1 jar)</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => addDraftRow("per_jar")}
                disabled={activePackaging.length === 0}
              >
                + Add packaging
              </button>
            </div>

            {jarRows.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.875rem" }}>
                No per-jar packaging added yet (e.g. jar, lid, sticker, ribbon).
              </p>
            ) : (
              jarRows.map((row) => {
                const item = catalogMap.get(Number(row.ingredient_id));
                const qty = Number(row.qty);
                const lineSen =
                  item && Number.isFinite(qty) && qty > 0
                    ? Math.round(qty * item.avg_cost_sen_per_unit)
                    : 0;
                return (
                  <div key={row.key} className="line-box">
                    <div className="row-2">
                      <label className="field">
                        <span>Packaging item</span>
                        <select
                          value={row.ingredient_id}
                          onChange={(e) => updateDraftRow(row.key, { ingredient_id: e.target.value })}
                          required
                        >
                          {activePackaging.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.base_unit})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Qty per jar ({item?.base_unit ?? "pcs"})</span>
                        <input
                          type="number"
                          step="any"
                          min="0.0001"
                          required
                          placeholder="1"
                          value={row.qty}
                          onChange={(e) => updateDraftRow(row.key, { qty: e.target.value })}
                        />
                      </label>
                    </div>
                    <div className="line-foot">
                      <span className="muted" style={{ fontSize: "0.8125rem" }}>
                        Est. line cost: <strong>{formatRM(lineSen)} / jar</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => removeDraftRow(row.key)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="card stack">
            {liveDraftCosts && (
              <div className="kpi-grid">
                <div className="kpi-box">
                  <span className="kpi-label">1 dough batch (ingredients)</span>
                  <strong>{formatRM(liveDraftCosts.batchSen)}</strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Est. cost / jar</span>
                  <strong>{formatRM(liveDraftCosts.totalPerJarSen)}</strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Est. margin / jar</span>
                  <strong>{formatRM(liveDraftCosts.marginSen)}</strong>
                </div>
              </div>
            )}

            <label className="field">
              <span>Version note (optional)</span>
              <input
                type="text"
                placeholder="e.g. Butter reduced from 500g to 450g"
                value={versionNote}
                onChange={(e) => setVersionNote(e.target.value)}
              />
            </label>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : `Save as v${nextVersionNo}`}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("detail")}>
                Cancel
              </button>
            </div>
          </section>
        </form>
      </div>
    );
  }

  // Dedicated Product Recipe Detail & Version History page
  if (view === "detail" && detail) {
    const cur = detail.current_version;
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Recipes
          </button>
          <h2 className="page-title">{detail.product.name}</h2>
        </div>

        <section className="card stack">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div>
              <strong>
                {cur ? `Current Recipe: v${cur.version_no}` : "No recipe saved yet"}
              </strong>
              <p className="item-meta">
                Selling price {formatRM(detail.product.price_sen)} · {detail.product.jars_per_batch}{" "}
                jars / dough batch
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openEditor(detail)}
            >
              {cur ? `Edit (creates v${cur.version_no + 1})` : "+ Create Recipe"}
            </button>
          </div>

          {cur && (
            <>
              <div className="kpi-grid">
                <div className="kpi-box">
                  <span className="kpi-label">Ingredients / dough batch</span>
                  <strong>{formatRM(cur.costs.ingredient_cost_per_batch_sen)}</strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Est. cost / jar</span>
                  <strong>{formatRM(cur.costs.estimated_cost_per_jar_sen)}</strong>
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    Ing {formatRM(cur.costs.ingredient_cost_per_jar_sen)} + Pkg{" "}
                    {formatRM(cur.costs.packaging_cost_per_jar_sen)}
                  </span>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Est. margin / jar</span>
                  <strong>{formatRM(cur.costs.estimated_margin_sen)}</strong>
                </div>
              </div>

              <p className="muted" style={{ fontSize: "0.75rem" }}>
                Margin reflects ingredients & packaging only. Direct labour and utilities are
                subtracted monthly.
              </p>

              <div className="sub-box">
                <strong style={{ fontSize: "0.8125rem" }}>Ingredients (per 1 dough batch)</strong>
                <ul className="mini-list">
                  {cur.items
                    .filter((i) => i.basis === "per_batch")
                    .map((i) => (
                      <li key={i.id}>
                        <span>
                          {i.ingredient_name} — {i.qty.toLocaleString("en-MY")} {i.base_unit}
                        </span>
                        <strong>{formatRM(i.line_cost_sen)}</strong>
                      </li>
                    ))}
                </ul>
              </div>

              {cur.items.some((i) => i.basis === "per_jar") && (
                <div className="sub-box">
                  <strong style={{ fontSize: "0.8125rem" }}>Packaging (per 1 jar)</strong>
                  <ul className="mini-list">
                    {cur.items
                      .filter((i) => i.basis === "per_jar")
                      .map((i) => (
                        <li key={i.id}>
                          <span>
                            {i.ingredient_name} — {i.qty.toLocaleString("en-MY")} {i.base_unit}
                          </span>
                          <strong>{formatRM(i.line_cost_sen)}</strong>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        {detail.versions.length > 0 && (
          <section className="card">
            <h2>Version History ({detail.versions.length})</h2>
            <ul className="list">
              {detail.versions.map((v) => (
                <li key={v.id} className="list-item" style={{ alignItems: "flex-start" }}>
                  <div className="item-main">
                    <div className="item-title">
                      <strong>v{v.version_no}</strong>
                      {v.is_current === 1 && <span className="badge badge-accent">Current</span>}
                      <span className="muted" style={{ fontSize: "0.75rem" }}>
                        {v.created_at.slice(0, 10)}
                      </span>
                    </div>
                    {v.note && <p className="item-meta">Note: {v.note}</p>}
                    <p className="item-meta">
                      {v.items
                        .map((i) => `${i.ingredient_name} ${i.qty}${i.base_unit}`)
                        .join(", ")}
                    </p>
                  </div>
                  <div className="order-amounts">
                    <strong>{formatRM(v.costs.estimated_cost_per_jar_sen)} / jar</strong>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      Batch: {formatRM(v.costs.ingredient_cost_per_batch_sen)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  // Main list view
  return (
    <div className="stack">
      <section className="card">
        <h2>Product Recipes ({rows.length})</h2>
        {error && <p className="inline-error">{error}</p>}

        {loading ? (
          <p className="muted">Loading recipes...</p>
        ) : rows.length === 0 ? (
          <p className="muted">
            Add products under <strong>More → Products</strong> first, then define their recipes
            here.
          </p>
        ) : (
          <ul className="list">
            {rows.map(({ product, current_version, costs }) => (
              <li
                key={product.id}
                className={`list-item ${product.is_active === 0 ? "is-inactive" : ""}`}
                style={{ cursor: "pointer" }}
                onClick={() => void openDetail(product.id)}
              >
                <div className="item-main">
                  <div className="item-title">
                    <strong>{product.name}</strong>
                    {current_version ? (
                      <span className="badge badge-accent">v{current_version.version_no}</span>
                    ) : (
                      <span className="badge badge-muted">No recipe</span>
                    )}
                    {product.is_active === 0 && <span className="badge badge-muted">Inactive</span>}
                  </div>
                  <p className="item-meta">
                    Price {formatRM(product.price_sen)} · {product.jars_per_batch} jars / batch
                    {current_version
                      ? ` · Batch ${formatRM(costs.ingredient_cost_per_batch_sen)} · Pkg ${formatRM(
                          costs.packaging_cost_per_jar_sen,
                        )}/jar`
                      : ""}
                  </p>
                </div>
                <div className="order-amounts">
                  {current_version ? (
                    <>
                      <strong>{formatRM(costs.estimated_cost_per_jar_sen)} / jar</strong>
                      <span className="muted" style={{ fontSize: "0.75rem" }}>
                        Margin {formatRM(costs.estimated_margin_sen)}
                      </span>
                    </>
                  ) : (
                    <span className="muted" style={{ fontSize: "0.8125rem" }}>
                      Set up →
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
