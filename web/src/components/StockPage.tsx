import { useEffect, useState, type FormEvent } from "react";
import { formatRM } from "../lib/money";

type StockReason = "broken" | "gift" | "sample" | "recount";
type ViewMode = "list" | "adjust" | "detail";

type StockSummary = {
  product_id: number;
  product_name: string;
  price_sen: number;
  jars_per_batch: number;
  is_active: number;
  stock_qty: number;
  stock_value_sen: number;
  avg_cost_per_jar_sen: number | null;
  is_negative_stock: boolean;
};

type StockMovement = {
  id: number;
  moved_at: string;
  qty: number;
  value_sen: number;
  type: string;
  reason: string;
  note: string;
};

const REASON_LABELS: Record<StockReason, string> = {
  broken: "Broken",
  gift: "Gift",
  sample: "Sample",
  recount: "Recount",
};

function todayMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function StockPage() {
  const [view, setView] = useState<ViewMode>("list");
  const [items, setItems] = useState<StockSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Detail
  const [detailProduct, setDetailProduct] = useState<StockSummary | null>(null);
  const [detailMovements, setDetailMovements] = useState<StockMovement[]>([]);

  // Adjust form
  const [selectedId, setSelectedId] = useState("");
  const [direction, setDirection] = useState<"subtract" | "add">("subtract");
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState<StockReason>("broken");
  const [movedAt, setMovedAt] = useState(todayMY);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadStock() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/stock");
      if (!res.ok) throw new Error(`Failed to load stock (${res.status})`);
      const data = (await res.json()) as { stock: StockSummary[] };
      setItems(data.stock);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load stock");
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(productId: number) {
    const res = await fetch(`/api/stock/${productId}`);
    if (!res.ok) {
      setError("Failed to load stock movements.");
      return;
    }
    const data = (await res.json()) as { product: StockSummary; movements: StockMovement[] };
    setDetailProduct(data.product);
    setDetailMovements(data.movements);
    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    void loadStock();
  }, []);

  function openAdjust(prefillId?: number) {
    setSelectedId(String(prefillId ?? items[0]?.product_id ?? ""));
    setDirection("subtract");
    setQty("1");
    setReason("broken");
    setMovedAt(todayMY());
    setNote("");
    setFormError(null);
    setView("adjust");
  }

  async function handleAdjustSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const pid = Number(selectedId);
    const rawQty = Number(qty);
    if (!Number.isInteger(pid) || pid < 1) {
      setFormError("Select a product.");
      return;
    }
    if (!Number.isInteger(rawQty) || rawQty < 1) {
      setFormError("Enter a whole number of jars (at least 1).");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/stock/${pid}/adjustments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qty: direction === "subtract" ? -rawQty : rawQty,
          reason,
          moved_at: movedAt,
          note: note.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save adjustment.");
        return;
      }
      await loadStock();
      await openDetail(pid);
    } finally {
      setSaving(false);
    }
  }

  if (view === "adjust") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Stock
          </button>
          <h2 className="page-title">Adjust Finished-Goods Stock</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleAdjustSubmit}>
            <label className="field">
              <span>Product *</span>
              <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} required>
                {items.map((p) => (
                  <option key={p.product_id} value={p.product_id}>
                    {p.product_name} (Current: {p.stock_qty} jars)
                  </option>
                ))}
              </select>
            </label>

            <div className="segmented" role="radiogroup" aria-label="Adjustment direction">
              <button
                type="button"
                className={`seg-btn ${direction === "subtract" ? "seg-btn-active" : ""}`}
                onClick={() => setDirection("subtract")}
              >
                Subtract (−)
              </button>
              <button
                type="button"
                className={`seg-btn ${direction === "add" ? "seg-btn-active" : ""}`}
                onClick={() => setDirection("add")}
              >
                Add (+)
              </button>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Quantity (jars) *</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Reason *</span>
                <select value={reason} onChange={(e) => setReason(e.target.value as StockReason)}>
                  {Object.entries(REASON_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Date *</span>
                <input type="date" required value={movedAt} onChange={(e) => setMovedAt(e.target.value)} />
              </label>
              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. 2 jars broken on the way to bazaar"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Adjustment"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  if (view === "detail" && detailProduct) {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Stock
          </button>
          <h2 className="page-title">{detailProduct.product_name}</h2>
        </div>

        <section className="card stack">
          <div className="kpi-grid">
            <div className="kpi-box">
              <span className="kpi-label">Stock balance</span>
              <strong>{detailProduct.stock_qty} jars</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Weighted avg cost / jar</span>
              <strong>
                {detailProduct.avg_cost_per_jar_sen !== null
                  ? formatRM(detailProduct.avg_cost_per_jar_sen)
                  : "Unknown"}
              </strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Inventory value</span>
              <strong>{formatRM(detailProduct.stock_value_sen)}</strong>
            </div>
          </div>

          <div className="toolbar">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => openAdjust(detailProduct.product_id)}
            >
              ± Adjust Stock
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Stock Movements ({detailMovements.length})</h2>
          {detailMovements.length === 0 ? (
            <p className="muted">No movements yet.</p>
          ) : (
            <ul className="mini-list">
              {detailMovements.map((m) => (
                <li key={m.id}>
                  <span>
                    {m.moved_at} · <strong>{m.type.replaceAll("_", " ")}</strong>
                    {m.reason ? ` (${m.reason})` : ""}
                    {m.note ? ` — ${m.note}` : ""}
                  </span>
                  <span>
                    <strong>
                      {m.qty > 0 ? "+" : ""}
                      {m.qty} jars
                    </strong>{" "}
                    <span className="muted">({formatRM(m.value_sen)})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  const negative = items.filter((i) => i.is_negative_stock);

  return (
    <div className="stack">
      <div className="toolbar">
        <button
          type="button"
          className="btn"
          onClick={() => openAdjust()}
          disabled={items.length === 0}
        >
          ± Adjust Stock
        </button>
      </div>

      {negative.length > 0 && (
        <section className="card card-error">
          <strong>Negative finished-goods stock:</strong>{" "}
          {negative.map((i) => `${i.product_name} (${i.stock_qty} jars)`).join(", ")}. Record a
          production batch or recount adjustment.
        </section>
      )}

      <section className="card">
        <h2>Finished-Goods Stock ({items.length})</h2>
        {error && <p className="inline-error">{error}</p>}
        {loading ? (
          <p className="muted">Loading stock...</p>
        ) : items.length === 0 ? (
          <p className="muted">No products yet.</p>
        ) : (
          <ul className="list">
            {items.map((p) => (
              <li
                key={p.product_id}
                className={`list-item ${p.is_active === 0 ? "is-inactive" : ""}`}
                style={{ cursor: "pointer" }}
                onClick={() => void openDetail(p.product_id)}
              >
                <div className="item-main">
                  <div className="item-title">
                    <strong>{p.product_name}</strong>
                    {p.is_negative_stock && (
                      <span className="badge badge-pay-unpaid">Negative</span>
                    )}
                  </div>
                  <p className="item-meta">
                    Balance: <strong>{p.stock_qty} jars</strong> · Avg cost:{" "}
                    {p.avg_cost_per_jar_sen !== null
                      ? formatRM(p.avg_cost_per_jar_sen)
                      : "Unknown"}
                  </p>
                </div>
                <div className="order-amounts">
                  <strong>{formatRM(p.stock_value_sen)}</strong>
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    History →
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
