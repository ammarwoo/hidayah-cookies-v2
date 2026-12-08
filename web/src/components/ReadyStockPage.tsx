import { useEffect, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";

type StockReason = "broken" | "gift" | "sample" | "recount";
type ViewMode = "cards" | "quick_sale" | "adjust" | "history";

type StockSummary = {
  product_id: number;
  product_name: string;
  price_sen: number;
  jars_per_batch: number;
  image_data: string;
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

export function ReadyStockPage() {
  const [view, setView] = useState<ViewMode>("cards");
  const [items, setItems] = useState<StockSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected product for Quick Sale / Adjust / History
  const [activeProduct, setActiveProduct] = useState<StockSummary | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);

  // Quick Sale form
  const [saleQty, setSaleQty] = useState("1");
  const [salePriceRM, setSalePriceRM] = useState("");
  const [saleDate, setSaleDate] = useState(todayMY);
  const [saleNote, setSaleNote] = useState("");

  // Adjust form
  const [adjDirection, setAdjDirection] = useState<"subtract" | "add">("subtract");
  const [adjQty, setAdjQty] = useState("1");
  const [adjReason, setAdjReason] = useState<StockReason>("broken");
  const [adjDate, setAdjDate] = useState(todayMY);
  const [adjNote, setAdjNote] = useState("");

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadStock() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/stock");
      if (!res.ok) throw new Error(`Failed to load ready-stock (${res.status})`);
      const data = (await res.json()) as { stock: StockSummary[] };
      setItems(data.stock.filter((s) => s.is_active === 1));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load ready-stock");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStock();
  }, []);

  function openQuickSale(product: StockSummary) {
    setActiveProduct(product);
    setSaleQty("1");
    setSalePriceRM(senToInput(product.price_sen));
    setSaleDate(todayMY());
    setSaleNote("");
    setFormError(null);
    setView("quick_sale");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openAdjust(product: StockSummary) {
    setActiveProduct(product);
    setAdjDirection("subtract");
    setAdjQty("1");
    setAdjReason("broken");
    setAdjDate(todayMY());
    setAdjNote("");
    setFormError(null);
    setView("adjust");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function openHistory(product: StockSummary) {
    setError(null);
    const res = await fetch(`/api/stock/${product.product_id}`);
    if (!res.ok) {
      setError("Failed to load stock history.");
      return;
    }
    const data = (await res.json()) as { product: StockSummary; movements: StockMovement[] };
    setActiveProduct(data.product);
    setMovements(data.movements);
    setView("history");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleQuickSaleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeProduct) return;
    setFormError(null);

    const qty = Number(saleQty);
    const priceSen = parseRMToSen(salePriceRM);
    if (!Number.isInteger(qty) || qty < 1) {
      setFormError("Enter a whole number of jars (at least 1).");
      return;
    }
    if (priceSen === null) {
      setFormError("Enter a valid selling price.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/stock/${activeProduct.product_id}/quick-sale`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qty,
          unit_price_sen: priceSen,
          sale_date: saleDate,
          note: saleNote.trim(),
        }),
      });
      const data = (await res.json()) as {
        order_id?: number;
        total_sen?: number;
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setFormError(data.error ?? "Could not record quick sale.");
        return;
      }
      const warn = data.warnings && data.warnings.length > 0 ? ` (${data.warnings.join(" ")})` : "";
      setNotice(
        `Quick sale recorded: ${qty}× ${activeProduct.product_name} = ${formatRM(data.total_sen ?? qty * priceSen)}${warn}`,
      );
      await loadStock();
      setView("cards");
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeProduct) return;
    setFormError(null);

    const rawQty = Number(adjQty);
    if (!Number.isInteger(rawQty) || rawQty < 1) {
      setFormError("Enter a whole number of jars (at least 1).");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/stock/${activeProduct.product_id}/adjustments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qty: adjDirection === "subtract" ? -rawQty : rawQty,
          reason: adjReason,
          moved_at: adjDate,
          note: adjNote.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save adjustment.");
        return;
      }
      await loadStock();
      await openHistory(activeProduct);
    } finally {
      setSaving(false);
    }
  }

  // Dedicated Quick Sale page
  if (view === "quick_sale" && activeProduct) {
    const qtyNum = Number(saleQty);
    const priceSen = parseRMToSen(salePriceRM) ?? activeProduct.price_sen;
    const totalSen = Number.isInteger(qtyNum) && qtyNum > 0 ? qtyNum * priceSen : 0;

    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("cards")}>
            ← Back to Ready-stock
          </button>
          <h2 className="page-title">Quick Sale — {activeProduct.product_name}</h2>
        </div>

        <section className="card">
          <p className="muted" style={{ marginBottom: 12 }}>
            Current Ready-stock: <strong>{activeProduct.stock_qty} jars</strong>. Saving records a{" "}
            <strong>Completed & Paid in full</strong> Walk-in sale and deducts from Ready-stock
            immediately.
          </p>

          <form className="form" onSubmit={handleQuickSaleSubmit}>
            <div className="row-2">
              <label className="field">
                <span>Quantity (jars) *</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={saleQty}
                  onChange={(e) => setSaleQty(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Price per jar (RM) *</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={salePriceRM}
                  onChange={(e) => setSalePriceRM(e.target.value)}
                />
              </label>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Sale date *</span>
                <input
                  type="date"
                  required
                  value={saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. Showroom walk-in"
                  value={saleNote}
                  onChange={(e) => setSaleNote(e.target.value)}
                />
              </label>
            </div>

            <div className="total-bar">
              <span>Total Paid</span>
              <strong>{formatRM(totalSen)}</strong>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Recording..." : `Confirm Quick Sale (${formatRM(totalSen)})`}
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

  // Dedicated Adjust page
  if (view === "adjust" && activeProduct) {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("cards")}>
            ← Back to Ready-stock
          </button>
          <h2 className="page-title">Adjust Ready-stock — {activeProduct.product_name}</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleAdjustSubmit}>
            <div className="segmented" role="radiogroup" aria-label="Direction">
              <button
                type="button"
                className={`seg-btn ${adjDirection === "subtract" ? "seg-btn-active" : ""}`}
                onClick={() => setAdjDirection("subtract")}
              >
                Subtract (−)
              </button>
              <button
                type="button"
                className={`seg-btn ${adjDirection === "add" ? "seg-btn-active" : ""}`}
                onClick={() => setAdjDirection("add")}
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
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Reason *</span>
                <select
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as StockReason)}
                >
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
                <input
                  type="date"
                  required
                  value={adjDate}
                  onChange={(e) => setAdjDate(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. Recount on shelf"
                  value={adjNote}
                  onChange={(e) => setAdjNote(e.target.value)}
                />
              </label>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Adjustment"}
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

  // Dedicated Movement History page
  if (view === "history" && activeProduct) {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("cards")}>
            ← Back to Ready-stock
          </button>
          <h2 className="page-title">{activeProduct.product_name} — Stock History</h2>
        </div>

        <section className="card stack">
          <div className="kpi-grid">
            <div className="kpi-box">
              <span className="kpi-label">Remaining Ready-stock</span>
              <strong>{activeProduct.stock_qty} jars</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Selling Price</span>
              <strong>{formatRM(activeProduct.price_sen)} / jar</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Avg Cost / Jar</span>
              <strong>
                {activeProduct.avg_cost_per_jar_sen !== null
                  ? formatRM(activeProduct.avg_cost_per_jar_sen)
                  : "Unknown"}
              </strong>
            </div>
          </div>

          <div className="toolbar">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openQuickSale(activeProduct)}
            >
              Quick Sale
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => openAdjust(activeProduct)}
            >
              ± Adjust Stock
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Movements ({movements.length})</h2>
          {movements.length === 0 ? (
            <p className="muted">No stock movements yet.</p>
          ) : (
            <ul className="mini-list">
              {movements.map((m) => (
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
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  // Main Visual Product Cards View
  const totalReadyJars = items.reduce((sum, i) => sum + Math.max(0, i.stock_qty), 0);
  const inStockProducts = items.filter((i) => i.stock_qty > 0).length;
  const totalRetailValueSen = items.reduce(
    (sum, i) => sum + Math.max(0, i.stock_qty) * i.price_sen,
    0,
  );
  const negativeItems = items.filter((i) => i.is_negative_stock);

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Inventory</p>
          <h2 className="portal-title">Ready-stock</h2>
          <p className="portal-sub">
            Remaining jars on your shelf ready for showroom walk-in sales or customer orders.
          </p>
        </div>
      </div>

      <div className="kpi-row-4">
        <div className="kpi-card">
          <span className="kpi-card-label">Ready Jars</span>
          <span className="kpi-card-value">{totalReadyJars}</span>
          <span className="kpi-card-sub">available on shelf</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Products In Stock</span>
          <span className="kpi-card-value">
            {inStockProducts} / {items.length}
          </span>
          <span className="kpi-card-sub">active cookie types</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Shelf Retail Value</span>
          <span className="kpi-card-value">{formatRM(totalRetailValueSen)}</span>
          <span className="kpi-card-sub">at selling price</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Out / Negative</span>
          <span className="kpi-card-value">
            {items.filter((i) => i.stock_qty <= 0).length}
          </span>
          <span className="kpi-card-sub">need restock batch</span>
        </div>
      </div>

      {notice && (
        <section className="card" style={{ background: "var(--ok-bg)", color: "var(--ok-text)", borderColor: "#b7e4c7" }}>
          <div className="section-head" style={{ marginBottom: 0 }}>
            <span>{notice}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        </section>
      )}

      {negativeItems.length > 0 && (
        <section className="card card-error">
          <strong>Negative stock alert:</strong>{" "}
          {negativeItems.map((i) => `${i.product_name} (${i.stock_qty} jars)`).join(", ")}.
        </section>
      )}

      {error && <p className="inline-error">{error}</p>}

      {loading ? (
        <section className="card">
          <p className="muted">Loading Ready-stock cards...</p>
        </section>
      ) : items.length === 0 ? (
        <section className="card">
          <p className="muted">
            No products yet. Add products (and upload photos) under <strong>Catalog → Products</strong>.
          </p>
        </section>
      ) : (
        <div className="ready-grid">
          {items.map((item) => (
            <article key={item.product_id} className="ready-card">
              <div className="ready-img-wrap" onClick={() => void openHistory(item)}>
                {item.image_data ? (
                  <img src={item.image_data} alt={item.product_name} className="ready-img" />
                ) : (
                  <div className="ready-img-placeholder">
                    <span>🍪</span>
                    <small>No photo yet</small>
                  </div>
                )}
                <span
                  className={`ready-qty-badge ${
                    item.stock_qty > 0
                      ? "ready-qty-ok"
                      : item.stock_qty < 0
                        ? "ready-qty-neg"
                        : "ready-qty-zero"
                  }`}
                >
                  {item.stock_qty} jars left
                </span>
              </div>

              <div className="ready-card-body">
                <div className="ready-card-head">
                  <h3 className="ready-card-title">{item.product_name}</h3>
                  <strong className="ready-card-price">{formatRM(item.price_sen)}</strong>
                </div>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  {item.jars_per_batch} jars / dough batch
                  {item.avg_cost_per_jar_sen !== null
                    ? ` · Avg cost ${formatRM(item.avg_cost_per_jar_sen)}`
                    : ""}
                </p>

                <div className="ready-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => openQuickSale(item)}
                  >
                    Quick Sale
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => openAdjust(item)}
                  >
                    Adjust
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => void openHistory(item)}
                  >
                    History
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
