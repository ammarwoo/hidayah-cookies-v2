import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";
import type { BaseUnit, IngredientSummary } from "./IngredientsPage";

export type Product = {
  id: number;
  name: string;
  price_sen: number;
  jars_per_batch: number;
  image_data?: string;
  is_active: number;
};

type RecipeBasis = "per_batch" | "per_jar";
type ViewMode = "cards" | "add" | "detail";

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

function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas not supported"));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ProductsPage({
  onViewChange,
}: {
  onViewChange?: (view: ViewMode) => void;
} = {}) {
  const [view, setView] = useState<ViewMode>("cards");
  const [rows, setRows] = useState<RecipeListRow[]>([]);
  const [catalog, setCatalog] = useState<IngredientSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    onViewChange?.(view);
  }, [view, onViewChange]);

  // Add Product form state
  const [newName, setNewName] = useState("");
  const [newPriceRM, setNewPriceRM] = useState("8.00");
  const [newJarsPerBatch, setNewJarsPerBatch] = useState("15");
  const [newImageData, setNewImageData] = useState("");

  // Unified Product + Recipe Detail Editor state
  const [detail, setDetail] = useState<ProductRecipeDetail | null>(null);
  const [editName, setEditName] = useState("");
  const [editPriceRM, setEditPriceRM] = useState("");
  const [editJarsPerBatch, setEditJarsPerBatch] = useState("15");
  const [editImageData, setEditImageData] = useState("");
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
      if (!rRes.ok) throw new Error(`Failed to load products (${rRes.status})`);
      const rData = (await rRes.json()) as { recipes: RecipeListRow[] };
      setRows(rData.recipes);
      if (iRes.ok) {
        const iData = (await iRes.json()) as { ingredients: IngredientSummary[] };
        setCatalog(iData.ingredients);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function openDetail(productId: number) {
    setError(null);
    setFormError(null);
    setNotice(null);
    const res = await fetch(`/api/recipes/product/${productId}`);
    if (!res.ok) {
      setError("Failed to load product details.");
      return;
    }
    const data = (await res.json()) as ProductRecipeDetail;
    setDetail(data);
    setEditName(data.product.name);
    setEditPriceRM(senToInput(data.product.price_sen));
    setEditJarsPerBatch(String(data.product.jars_per_batch));
    setEditImageData(data.product.image_data ?? "");
    setVersionNote("");

    const existing = data.current_version?.items ?? [];
    setDraftRows(
      existing.map((it, idx) => ({
        key: Date.now() + idx,
        ingredient_id: String(it.ingredient_id),
        qty: String(it.qty),
        basis: it.basis,
      })),
    );
    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openAddPage() {
    setNewName("");
    setNewPriceRM("8.00");
    setNewJarsPerBatch("15");
    setNewImageData("");
    setFormError(null);
    setView("add");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handlePhotoUpload(
    e: ChangeEvent<HTMLInputElement>,
    setter: (data: string) => void,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await compressImageFile(file);
      setter(compressed);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Could not process image");
    }
  }

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const priceSen = parseRMToSen(newPriceRM);
    const jars = Number(newJarsPerBatch);
    if (!newName.trim()) {
      setFormError("Product name is required.");
      return;
    }
    if (priceSen === null) {
      setFormError("Enter a valid selling price in RM.");
      return;
    }
    if (!Number.isInteger(jars) || jars < 1) {
      setFormError("Bottles per dough batch must be at least 1.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          price_sen: priceSen,
          jars_per_batch: jars,
          image_data: newImageData,
        }),
      });
      const data = (await res.json()) as { product?: Product; error?: string };
      if (!res.ok || !data.product) {
        setFormError(data.error ?? "Could not add product.");
        return;
      }
      await loadAll();
      await openDetail(data.product.id);
    } finally {
      setSaving(false);
    }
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

  // Live profit-per-bottle calculation as the owner edits selling price, bottles/batch, or recipe
  const liveCalc = useMemo(() => {
    const priceSen = parseRMToSen(editPriceRM) ?? 0;
    const jars = Math.max(1, Number(editJarsPerBatch) || 1);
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
    const batchIngSen = Math.round(batchExact);
    const ingPerBottleSen = Math.round(batchIngSen / jars);
    const pkgPerBottleSen = Math.round(jarExact);
    const costPerBottleSen = ingPerBottleSen + pkgPerBottleSen;
    const profitPerBottleSen = priceSen - costPerBottleSen;
    const marginPct =
      priceSen > 0 ? Number(((profitPerBottleSen / priceSen) * 100).toFixed(1)) : 0;

    return {
      priceSen,
      batchIngSen,
      ingPerBottleSen,
      pkgPerBottleSen,
      costPerBottleSen,
      profitPerBottleSen,
      marginPct,
    };
  }, [editPriceRM, editJarsPerBatch, draftRows, catalogMap]);

  async function handleSaveProductAndRecipe(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setFormError(null);
    setNotice(null);

    const priceSen = parseRMToSen(editPriceRM);
    const jars = Number(editJarsPerBatch);
    if (!editName.trim()) {
      setFormError("Product name is required.");
      return;
    }
    if (priceSen === null) {
      setFormError("Enter a valid selling price in RM.");
      return;
    }
    if (!Number.isInteger(jars) || jars < 1) {
      setFormError("Bottles per dough batch must be at least 1.");
      return;
    }

    // Validate recipe rows if any exist
    const parsedItems: { ingredient_id: number; qty: number; basis: RecipeBasis }[] = [];
    for (const r of draftRows) {
      const iid = Number(r.ingredient_id);
      const qty = Number(r.qty);
      if (!Number.isInteger(iid) || iid < 1) {
        setFormError("Select an ingredient or packaging item for every row.");
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        setFormError("Every recipe quantity must be greater than 0.");
        return;
      }
      parsedItems.push({ ingredient_id: iid, qty, basis: r.basis });
    }

    setSaving(true);
    try {
      // 1. Save Product details (name, selling price, bottles/dough batch, photo)
      const pRes = await fetch(`/api/products/${detail.product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          price_sen: priceSen,
          jars_per_batch: jars,
          image_data: editImageData,
        }),
      });
      const pData = (await pRes.json()) as { error?: string };
      if (!pRes.ok) {
        setFormError(pData.error ?? "Could not save product.");
        return;
      }

      // 2. Save a new recipe version if recipe rows exist and changed (or note entered)
      const prevItems = detail.current_version?.items ?? [];
      const recipeChanged =
        parsedItems.length > 0 &&
        (versionNote.trim().length > 0 ||
          parsedItems.length !== prevItems.length ||
          parsedItems.some((item, idx) => {
            const old = prevItems[idx];
            return (
              !old ||
              old.ingredient_id !== item.ingredient_id ||
              old.basis !== item.basis ||
              Number(old.qty) !== Number(item.qty)
            );
          }));

      if (recipeChanged) {
        const rRes = await fetch(`/api/recipes/product/${detail.product.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: versionNote.trim(), items: parsedItems }),
        });
        const rData = (await rRes.json()) as { error?: string };
        if (!rRes.ok) {
          setFormError(rData.error ?? "Product saved, but recipe could not be saved.");
          return;
        }
      }

      await loadAll();
      await openDetail(detail.product.id);
      setNotice(
        recipeChanged
          ? "Product & new recipe version saved."
          : "Product details & selling price saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    if (!detail) return;
    await fetch(`/api/products/${detail.product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: detail.product.is_active === 1 ? 0 : 1 }),
    });
    await loadAll();
    await openDetail(detail.product.id);
  }

  // Dedicated + Add Product page
  if (view === "add") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("cards")}>
            ← Back to Products
          </button>
          <h2 className="page-title">Add New Product</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleCreateProduct}>
            <label className="field">
              <span>Product name *</span>
              <input
                type="text"
                required
                placeholder="e.g. Red Velvet, Chocolate (Small)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>

            <div className="row-2">
              <label className="field">
                <span>Selling price (RM / bottle) *</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={newPriceRM}
                  onChange={(e) => setNewPriceRM(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Bottles per 1 dough batch *</span>
                <input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={newJarsPerBatch}
                  onChange={(e) => setNewJarsPerBatch(e.target.value)}
                />
              </label>
            </div>

            <label className="field">
              <span>Product photo (optional)</span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoUpload(e, setNewImageData)}
              />
            </label>
            {newImageData && (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <img
                  src={newImageData}
                  alt="Preview"
                  style={{
                    width: 64,
                    height: 64,
                    objectFit: "cover",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setNewImageData("")}
                >
                  Remove photo
                </button>
              </div>
            )}

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Creating..." : "Create & Set Up Recipe →"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("cards")}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  // Unified Product + 1-Dough-Batch Recipe + Profit Calculator page
  if (view === "detail" && detail) {
    const batchRows = draftRows.filter((r) => r.basis === "per_batch");
    const jarRows = draftRows.filter((r) => r.basis === "per_jar");

    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("cards")}>
            ← Back to Products
          </button>
          <h2 className="page-title">{detail.product.name}</h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ marginLeft: "auto" }}
            onClick={() => void toggleActive()}
          >
            {detail.product.is_active === 1 ? "Deactivate" : "Reactivate"}
          </button>
        </div>

        {notice && (
          <section
            className="card"
            style={{ background: "var(--ok-bg)", color: "var(--ok-text)", borderColor: "#b7e4c7" }}
          >
            {notice}
          </section>
        )}

        {/* Live Profit-per-Bottle Calculator KPI Bar */}
        <div className="kpi-row-4">
          <div className="kpi-card">
            <span className="kpi-card-label">1 Dough Batch</span>
            <span className="kpi-card-value">{formatRM(liveCalc.batchIngSen)}</span>
            <span className="kpi-card-sub">
              ingredients ({editJarsPerBatch || 1} bottles)
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card-label">Cost / Bottle</span>
            <span className="kpi-card-value">{formatRM(liveCalc.costPerBottleSen)}</span>
            <span className="kpi-card-sub">
              Ing {formatRM(liveCalc.ingPerBottleSen)} + Pkg {formatRM(liveCalc.pkgPerBottleSen)}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card-label">Selling Price</span>
            <span className="kpi-card-value">{formatRM(liveCalc.priceSen)}</span>
            <span className="kpi-card-sub">per bottle</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card-label">Profit / Bottle</span>
            <span
              className="kpi-card-value"
              style={{
                color:
                  liveCalc.profitPerBottleSen >= 0 ? "var(--ok-text)" : "var(--err-text)",
              }}
            >
              {formatRM(liveCalc.profitPerBottleSen)}
            </span>
            <span className="kpi-card-sub">{liveCalc.marginPct}% gross margin</span>
          </div>
        </div>

        <form className="stack" onSubmit={handleSaveProductAndRecipe}>
          {/* 1. Product Info, Selling Price & Photo */}
          <section className="card stack">
            <h2 style={{ marginBottom: 0 }}>1. Product Details & Selling Price</h2>
            <div className="row-2">
              <label className="field">
                <span>Product name *</span>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Product photo</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handlePhotoUpload(e, setEditImageData)}
                />
              </label>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Selling price (RM / bottle) *</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={editPriceRM}
                  onChange={(e) => setEditPriceRM(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Bottles per 1 dough batch *</span>
                <input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={editJarsPerBatch}
                  onChange={(e) => setEditJarsPerBatch(e.target.value)}
                />
              </label>
            </div>

            {editImageData && (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <img
                  src={editImageData}
                  alt={editName}
                  style={{
                    width: 64,
                    height: 64,
                    objectFit: "cover",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setEditImageData("")}
                >
                  Remove photo
                </button>
              </div>
            )}
          </section>

          {/* 2. Ingredients for 1 Dough Batch */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <div>
                <h2>2. Ingredients for 1 Dough Batch</h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Total ingredients for 1 dough batch: <strong>{formatRM(liveCalc.batchIngSen)}</strong>{" "}
                  ({formatRM(liveCalc.ingPerBottleSen)} / bottle)
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => addDraftRow("per_batch")}
                disabled={activeIngredients.length === 0}
              >
                + Add ingredient
              </button>
            </div>

            {activeIngredients.length === 0 && (
              <p className="muted">
                Add raw ingredients first under <strong>Raw Materials & Packaging</strong> above.
              </p>
            )}

            {batchRows.map((row) => {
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
                      <span>Qty for 1 dough batch ({item?.base_unit ?? "unit"})</span>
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
                    <span className="muted" style={{ fontSize: "0.8rem" }}>
                      Cost: <strong>{formatRM(lineSen)}</strong>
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
            })}
          </section>

          {/* 3. Packaging per 1 Bottle */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <div>
                <h2>3. Packaging per 1 Bottle</h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Total packaging per bottle: <strong>{formatRM(liveCalc.pkgPerBottleSen)}</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => addDraftRow("per_jar")}
                disabled={activePackaging.length === 0}
              >
                + Add packaging
              </button>
            </div>

            {activePackaging.length === 0 && (
              <p className="muted">
                Add jars, lids, stickers, or ribbons under <strong>Raw Materials & Packaging</strong>{" "}
                above.
              </p>
            )}

            {jarRows.map((row) => {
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
                      <span>Qty per bottle ({item?.base_unit ?? "pcs"})</span>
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
                    <span className="muted" style={{ fontSize: "0.8rem" }}>
                      Cost: <strong>{formatRM(lineSen)} / bottle</strong>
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
            })}
          </section>

          {/* Save bar */}
          <section className="card stack">
            <label className="field">
              <span>Recipe change note (optional — saved with version history)</span>
              <input
                type="text"
                placeholder="e.g. Added butter & ribbon cost"
                value={versionNote}
                onChange={(e) => setVersionNote(e.target.value)}
              />
            </label>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Product & Recipe"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("cards")}>
                Cancel
              </button>
            </div>
          </section>
        </form>

        {/* Recipe Version History */}
        {detail.versions.length > 0 && (
          <section className="card">
            <h2>Recipe Version History ({detail.versions.length})</h2>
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
                    <strong>{formatRM(v.costs.estimated_cost_per_jar_sen)} / bottle</strong>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      Profit {formatRM(v.costs.estimated_margin_sen)}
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

  // Main Visual Product Cards Grid (matching Ready-stock style!)
  const visible = showInactive ? rows : rows.filter((r) => r.product.is_active === 1);
  const inactiveCount = rows.filter((r) => r.product.is_active === 0).length;

  return (
    <div className="stack">
      <div className="section-head" style={{ marginBottom: 0 }}>
        <button type="button" className="btn btn-primary" onClick={openAddPage}>
          + Add Product
        </button>
        {inactiveCount > 0 && (
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            <span>Show inactive ({inactiveCount})</span>
          </label>
        )}
      </div>

      {error && <p className="inline-error">{error}</p>}

      {loading ? (
        <section className="card">
          <p className="muted">Loading products...</p>
        </section>
      ) : visible.length === 0 ? (
        <section className="card">
          <p className="muted">No products yet. Click + Add Product to add your first cookie.</p>
        </section>
      ) : (
        <div className="ready-grid">
          {visible.map(({ product, current_version, costs }) => (
            <article
              key={product.id}
              className={`ready-card ${product.is_active === 0 ? "is-inactive" : ""}`}
              style={{ cursor: "pointer" }}
              onClick={() => void openDetail(product.id)}
            >
              <div className="ready-img-wrap">
                {product.image_data ? (
                  <img src={product.image_data} alt={product.name} className="ready-img" />
                ) : (
                  <div className="ready-img-placeholder">
                    <span>🍪</span>
                    <small>Click to add photo & recipe</small>
                  </div>
                )}
                <span
                  className={`ready-qty-badge ${
                    current_version ? "ready-qty-ok" : "ready-qty-zero"
                  }`}
                >
                  {current_version ? `Recipe v${current_version.version_no}` : "No recipe yet"}
                </span>
              </div>

              <div className="ready-card-body">
                <div className="ready-card-head">
                  <h3 className="ready-card-title">{product.name}</h3>
                  <strong className="ready-card-price">{formatRM(product.price_sen)}</strong>
                </div>

                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  {product.jars_per_batch} bottles / dough batch
                  {current_version
                    ? ` · Cost ${formatRM(costs.estimated_cost_per_jar_sen)} / bottle`
                    : ""}
                </p>

                {current_version ? (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      paddingTop: 6,
                      borderTop: "1px solid var(--border)",
                      fontSize: "0.82rem",
                    }}
                  >
                    <span className="muted">Profit / bottle</span>
                    <strong
                      style={{
                        color:
                          costs.estimated_margin_sen >= 0 ? "var(--ok-text)" : "var(--err-text)",
                      }}
                    >
                      {formatRM(costs.estimated_margin_sen)}
                    </strong>
                  </div>
                ) : (
                  <div
                    style={{
                      paddingTop: 6,
                      borderTop: "1px solid var(--border)",
                      fontSize: "0.8rem",
                      color: "var(--accent)",
                      fontWeight: 600,
                    }}
                  >
                    Click to set recipe & calculate profit →
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
