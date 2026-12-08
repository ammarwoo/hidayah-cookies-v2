import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";

export type Product = {
  id: number;
  name: string;
  price_sen: number;
  jars_per_batch: number;
  image_data?: string;
  is_active: number;
};

/**
 * Resizes an uploaded image file to max 480px and compresses to JPEG (~25KB)
 * so it stores cleanly in D1 without extra storage setup.
 */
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
  const [imageData, setImageData] = useState("");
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
    setImageData("");
    setFormError(null);
  }

  function startEdit(p: Product) {
    setEditingId(p.id);
    setName(p.name);
    setPriceRM(senToInput(p.price_sen));
    setJarsPerBatch(String(p.jars_per_batch));
    setImageData(p.image_data ?? "");
    setFormError(null);
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await compressImageFile(file);
      setImageData(compressed);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Could not process image");
    }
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
          image_data: imageData,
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

          <label className="field">
            <span>Product photo (shown on Ready-stock cards, optional)</span>
            <input type="file" accept="image/*" onChange={(e) => void handlePhotoChange(e)} />
          </label>
          {imageData && (
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <img
                src={imageData}
                alt="Preview"
                style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, border: "1px solid var(--border)" }}
              />
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setImageData("")}
              >
                Remove photo
              </button>
            </div>
          )}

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
