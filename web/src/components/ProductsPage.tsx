import { useEffect, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";

export type Product = {
  id: number;
  name: string;
  price_sen: number;
  jars_per_batch: number;
  is_active: number;
};

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  // Form state (create or edit)
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [priceRM, setPriceRM] = useState("");
  const [jarsPerBatch, setJarsPerBatch] = useState("15");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadProducts() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/products");
      if (!res.ok) throw new Error(`Failed to load products (${res.status})`);
      const data = (await res.json()) as { products: Product[] };
      setProducts(data.products);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProducts();
  }, []);

  function resetForm() {
    setEditingId(null);
    setName("");
    setPriceRM("");
    setJarsPerBatch("15");
    setFormError(null);
  }

  function startEdit(p: Product) {
    setEditingId(p.id);
    setName(p.name);
    setPriceRM(senToInput(p.price_sen));
    setJarsPerBatch(String(p.jars_per_batch));
    setFormError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const priceSen = parseRMToSen(priceRM);
    if (priceSen === null) {
      setFormError("Enter a valid selling price in RM (0 or more).");
      return;
    }

    const jars = Number(jarsPerBatch);
    if (!Number.isInteger(jars) || jars < 1) {
      setFormError("Jars per dough batch must be a whole number of at least 1.");
      return;
    }

    setSaving(true);
    try {
      const url = editingId ? `/api/products/${editingId}` : "/api/products";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          price_sen: priceSen,
          jars_per_batch: jars,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save product.");
        return;
      }
      resetForm();
      await loadProducts();
    } catch {
      setFormError("Network error while saving product.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(p: Product) {
    setError(null);
    const res = await fetch(`/api/products/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: p.is_active === 1 ? 0 : 1 }),
    });
    if (!res.ok) {
      setError("Failed to update product status.");
      return;
    }
    await loadProducts();
  }

  const visible = showInactive ? products : products.filter((p) => p.is_active === 1);
  const inactiveCount = products.filter((p) => p.is_active === 0).length;

  return (
    <div className="stack">
      <section className="card">
        <h2>{editingId ? "Edit Product" : "Add Product"}</h2>
        <form className="form" onSubmit={handleSubmit}>
          <label className="field">
            <span>Product name</span>
            <input
              type="text"
              required
              placeholder="e.g. Chocolate (Small)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <div className="row-2">
            <label className="field">
              <span>Selling price (RM / jar)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="8.00"
                value={priceRM}
                onChange={(e) => setPriceRM(e.target.value)}
              />
            </label>

            <label className="field">
              <span>Jars per dough batch</span>
              <input
                type="number"
                step="1"
                min="1"
                required
                placeholder="15"
                value={jarsPerBatch}
                onChange={(e) => setJarsPerBatch(e.target.value)}
              />
            </label>
          </div>

          {formError && <p className="inline-error">{formError}</p>}

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : editingId ? "Save changes" : "Add product"}
            </button>
            {editingId && (
              <button type="button" className="btn btn-ghost" onClick={resetForm}>
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <div className="section-head">
          <h2>Products ({visible.length})</h2>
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
          <p className="muted">Loading products...</p>
        ) : visible.length === 0 ? (
          <p className="muted">No products yet. Add your first cookie product above.</p>
        ) : (
          <ul className="list">
            {visible.map((p) => (
              <li key={p.id} className={`list-item ${p.is_active === 0 ? "is-inactive" : ""}`}>
                <div className="item-main">
                  <div className="item-title">
                    <strong>{p.name}</strong>
                    {p.is_active === 0 && <span className="badge badge-muted">Inactive</span>}
                  </div>
                  <p className="item-meta">
                    {formatRM(p.price_sen)} / jar · {p.jars_per_batch} jars / dough batch
                  </p>
                </div>
                <div className="item-actions">
                  <button type="button" className="btn btn-sm" onClick={() => startEdit(p)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => void toggleActive(p)}
                  >
                    {p.is_active === 1 ? "Deactivate" : "Reactivate"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
