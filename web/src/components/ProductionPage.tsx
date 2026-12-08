import { useEffect, useState, type FormEvent } from "react";
import { formatRM } from "../lib/money";
import type { Product } from "./ProductsPage";

type BatchStatus = "planned" | "completed" | "cancelled" | "voided";
type ViewMode = "list" | "plan" | "detail";

type BatchItem = {
  id: number;
  ingredient_id: number;
  ingredient_name: string;
  base_unit: string;
  basis: "per_batch" | "per_jar";
  estimated_qty: number;
  actual_qty: number;
  unit_cost_sen: number;
  cost_sen: number;
};

type Batch = {
  id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  recipe_version_id: number;
  recipe_version_no: number;
  order_id: number | null;
  batch_date: string;
  status: BatchStatus;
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
  items?: BatchItem[];
};

type ActiveOrderOption = {
  id: number;
  customer_name: string;
  order_date: string;
  items: { product_id: number; product_name: string; qty: number; dough_batches_suggested: number }[];
};

const STATUS_LABELS: Record<BatchStatus, string> = {
  planned: "Planned",
  completed: "Completed",
  cancelled: "Cancelled",
  voided: "Voided",
};

function todayMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function ProductionPage() {
  const [view, setView] = useState<ViewMode>("list");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [activeOrders, setActiveOrders] = useState<ActiveOrderOption[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  // Plan form
  const [productId, setProductId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [plannedBatches, setPlannedBatches] = useState("1");
  const [batchDate, setBatchDate] = useState(todayMY);
  const [planNote, setPlanNote] = useState("");

  // Detail & Complete form
  const [detail, setDetail] = useState<Batch | null>(null);
  const [jarsMade, setJarsMade] = useState("");
  const [jarsDamaged, setJarsDamaged] = useState("0");
  const [actualQtys, setActualQtys] = useState<Record<string, string>>({});
  const [completeNote, setCompleteNote] = useState("");

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadMasterData() {
    const [pRes, oRes] = await Promise.all([
      fetch("/api/products?active_only=1"),
      fetch("/api/orders?status=active"),
    ]);
    if (pRes.ok) {
      const pData = (await pRes.json()) as { products: Product[] };
      setProducts(pData.products);
    }
    if (oRes.ok) {
      const oData = (await oRes.json()) as { orders: ActiveOrderOption[] };
      setActiveOrders(oData.orders);
    }
  }

  async function loadBatches() {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter !== "all" ? `?status=${statusFilter}` : "";
      const res = await fetch(`/api/production${qs}`);
      if (!res.ok) throw new Error(`Failed to load batches (${res.status})`);
      const data = (await res.json()) as { batches: Batch[] };
      setBatches(data.batches);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load batches");
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(id: number, incomingWarnings: string[] = []) {
    const res = await fetch(`/api/production/${id}`);
    if (!res.ok) {
      setError("Failed to load batch details.");
      return;
    }
    const data = (await res.json()) as { batch: Batch };
    const b = data.batch;
    setDetail(b);
    setWarnings(incomingWarnings);
    setFormError(null);

    if (b.status === "planned") {
      const expectedJars = b.planned_batches * b.jars_per_batch;
      setJarsMade(String(expectedJars));
      setJarsDamaged("0");
      setCompleteNote(b.note);
      const map: Record<string, string> = {};
      for (const it of b.items ?? []) {
        map[`${it.ingredient_id}:${it.basis}`] = String(it.estimated_qty);
      }
      setActualQtys(map);
    }

    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    void loadMasterData();
  }, []);

  useEffect(() => {
    if (view !== "list") return;
    void loadBatches();
  }, [statusFilter, view]);

  function openPlanPage() {
    setProductId(products[0] ? String(products[0].id) : "");
    setOrderId("");
    setPlannedBatches("1");
    setBatchDate(todayMY());
    setPlanNote("");
    setFormError(null);
    setWarnings([]);
    setView("plan");
  }

  function handleOrderLinkChange(newOrderId: string) {
    setOrderId(newOrderId);
    const ord = activeOrders.find((o) => String(o.id) === newOrderId);
    if (ord && ord.items.length > 0) {
      const firstItem = ord.items[0];
      setProductId(String(firstItem.product_id));
      setPlannedBatches(String(firstItem.dough_batches_suggested));
    }
  }

  async function handlePlanSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const pid = Number(productId);
    const pb = Number(plannedBatches);
    if (!Number.isInteger(pid) || pid < 1) {
      setFormError("Select a product.");
      return;
    }
    if (!Number.isInteger(pb) || pb < 1) {
      setFormError("Planned dough batches must be at least 1.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: pid,
          planned_batches: pb,
          batch_date: batchDate,
          order_id: orderId ? Number(orderId) : null,
          note: planNote.trim(),
        }),
      });
      const data = (await res.json()) as { batch?: Batch; error?: string };
      if (!res.ok || !data.batch) {
        setFormError(data.error ?? "Could not plan batch.");
        return;
      }
      await openDetail(data.batch.id);
    } finally {
      setSaving(false);
    }
  }

  async function handleCompleteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setFormError(null);

    const made = Number(jarsMade);
    const dmg = Number(jarsDamaged);
    if (!Number.isInteger(made) || made < 1) {
      setFormError("Actual jars made must be at least 1.");
      return;
    }
    if (!Number.isInteger(dmg) || dmg < 0) {
      setFormError("Damaged jars must be 0 or more.");
      return;
    }
    if (made - dmg < 1) {
      setFormError("Saleable jars must be at least 1.");
      return;
    }

    const itemsPayload = (detail.items ?? []).map((it) => {
      const key = `${it.ingredient_id}:${it.basis}`;
      return {
        ingredient_id: it.ingredient_id,
        basis: it.basis,
        actual_qty: Number(actualQtys[key] ?? it.estimated_qty),
      };
    });

    setSaving(true);
    try {
      const res = await fetch(`/api/production/${detail.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jars_made: made,
          jars_damaged: dmg,
          note: completeNote.trim(),
          items: itemsPayload,
        }),
      });
      const data = (await res.json()) as { batch?: Batch; warnings?: string[]; error?: string };
      if (!res.ok || !data.batch) {
        setFormError(data.error ?? "Could not complete batch.");
        return;
      }
      await openDetail(data.batch.id, data.warnings ?? []);
    } finally {
      setSaving(false);
    }
  }

  async function handleCancelBatch() {
    if (!detail || !window.confirm("Cancel this planned batch?")) return;
    const res = await fetch(`/api/production/${detail.id}/cancel`, { method: "POST" });
    if (!res.ok) return;
    await openDetail(detail.id);
  }

  async function handleVoidBatch() {
    if (!detail) return;
    const reason = window.prompt(
      "Void this completed batch? All ingredient, packaging, and finished-goods stock movements will be reversed. Reason:",
      "Wrong entry",
    );
    if (reason === null) return;
    const res = await fetch(`/api/production/${detail.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      setFormError("Failed to void batch.");
      return;
    }
    await openDetail(detail.id);
  }

  // Dedicated Plan Batch page
  if (view === "plan") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Batches
          </button>
          <h2 className="page-title">Plan Production Batch</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handlePlanSubmit}>
            {activeOrders.length > 0 && (
              <label className="field">
                <span>Link to active order (optional — pre-fills dough batches)</span>
                <select value={orderId} onChange={(e) => handleOrderLinkChange(e.target.value)}>
                  <option value="">— Not linked to a specific order —</option>
                  {activeOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      #{o.id} {o.customer_name} ({o.items.map((i) => `${i.qty}× ${i.product_name}`).join(", ")})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="field">
              <span>Product *</span>
              <select value={productId} onChange={(e) => setProductId(e.target.value)} required>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.jars_per_batch} jars / dough batch)
                  </option>
                ))}
              </select>
            </label>

            <div className="row-2">
              <label className="field">
                <span>Planned dough batches *</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={plannedBatches}
                  onChange={(e) => setPlannedBatches(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Production date *</span>
                <input
                  type="date"
                  required
                  value={batchDate}
                  onChange={(e) => setBatchDate(e.target.value)}
                />
              </label>
            </div>

            <label className="field">
              <span>Note (optional)</span>
              <input
                type="text"
                placeholder="e.g. Morning bake for weekend bazaar"
                value={planNote}
                onChange={(e) => setPlanNote(e.target.value)}
              />
            </label>

            <p className="muted" style={{ fontSize: "0.8125rem" }}>
              Planning a batch estimates cost from the current recipe. No stock moves until you
              mark it <strong>Completed</strong>.
            </p>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Create Planned Batch"}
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

  // Dedicated Batch Detail / Complete page
  if (view === "detail" && detail) {
    const varianceSen = detail.total_cost_sen - detail.estimated_cost_sen;
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Batches
          </button>
          <h2 className="page-title">
            Batch #{detail.id} · {detail.product_name}
          </h2>
        </div>

        {warnings.length > 0 && (
          <section className="card card-error">
            <strong>Stock warnings:</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </section>
        )}

        <section className="card stack">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div className="item-title">
              <span className={`badge badge-status-${detail.status === "planned" ? "new" : detail.status === "completed" ? "completed" : "cancelled"}`}>
                {STATUS_LABELS[detail.status]}
              </span>
              <span className="badge badge-accent">Recipe v{detail.recipe_version_no}</span>
              <span className="muted" style={{ fontSize: "0.8125rem" }}>
                {detail.batch_date} · {detail.planned_batches} dough batch
                {detail.planned_batches === 1 ? "" : "es"}
                {detail.order_id ? ` · Order #${detail.order_id}` : ""}
              </span>
            </div>
            {detail.status === "completed" && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleVoidBatch()}>
                Void Batch
              </button>
            )}
          </div>

          {detail.status === "voided" && (
            <p className="inline-error" style={{ marginBottom: 0 }}>
              Voided on {detail.voided_at}: {detail.void_reason}
            </p>
          )}

          {detail.status === "planned" ? (
            <form className="form" onSubmit={handleCompleteSubmit}>
              <div className="total-bar">
                <span>Estimated batch cost</span>
                <strong>{formatRM(detail.estimated_cost_sen)}</strong>
              </div>

              <div className="row-2">
                <label className="field">
                  <span>Actual jars made *</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={jarsMade}
                    onChange={(e) => {
                      const val = e.target.value;
                      setJarsMade(val);
                      const madeNum = Number(val);
                      if (Number.isInteger(madeNum) && madeNum > 0) {
                        // Scale default per_jar packaging with jars_made (Q5 decision C)
                        const plannedJars = detail.planned_batches * detail.jars_per_batch;
                        setActualQtys((prev) => {
                          const next = { ...prev };
                          for (const it of detail.items ?? []) {
                            if (it.basis === "per_jar" && plannedJars > 0) {
                              const perJar = it.estimated_qty / plannedJars;
                              next[`${it.ingredient_id}:${it.basis}`] = String(
                                Number((perJar * madeNum).toFixed(4)),
                              );
                            }
                          }
                          return next;
                        });
                      }
                    }}
                  />
                </label>

                <label className="field">
                  <span>Damaged / wasted jars</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={jarsDamaged}
                    onChange={(e) => setJarsDamaged(e.target.value)}
                  />
                </label>
              </div>

              <p className="muted" style={{ fontSize: "0.8125rem" }}>
                Saleable jars added to finished-goods stock:{" "}
                <strong>{Math.max(0, Number(jarsMade || 0) - Number(jarsDamaged || 0))}</strong>
              </p>

              <div className="sub-box stack">
                <strong style={{ fontSize: "0.8125rem" }}>
                  Actual ingredients & packaging used (auto-filled — edit only differences)
                </strong>
                {(detail.items ?? []).map((it) => {
                  const key = `${it.ingredient_id}:${it.basis}`;
                  return (
                    <div key={it.id} className="row-2" style={{ alignItems: "center" }}>
                      <span style={{ fontSize: "0.875rem" }}>
                        <strong>{it.ingredient_name}</strong>{" "}
                        <span className="muted">
                          ({it.basis === "per_jar" ? "packaging" : "ingredient"} · est.{" "}
                          {it.estimated_qty} {it.base_unit})
                        </span>
                      </span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        required
                        value={actualQtys[key] ?? String(it.estimated_qty)}
                        onChange={(e) =>
                          setActualQtys((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                      />
                    </div>
                  );
                })}
              </div>

              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  value={completeNote}
                  onChange={(e) => setCompleteNote(e.target.value)}
                />
              </label>

              {formError && <p className="inline-error">{formError}</p>}

              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? "Completing..." : "Complete Batch"}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void handleCancelBatch()}
                >
                  Cancel Batch
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="kpi-grid">
                <div className="kpi-box">
                  <span className="kpi-label">Saleable / Made</span>
                  <strong>
                    {detail.jars_saleable} / {detail.jars_made} jars
                  </strong>
                  {detail.jars_damaged > 0 && (
                    <span className="bal-due">
                      {detail.jars_damaged} damaged ({formatRM(detail.wastage_value_sen)})
                    </span>
                  )}
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Actual cost / saleable jar</span>
                  <strong>{formatRM(detail.cost_per_jar_sen)}</strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Actual vs Estimated</span>
                  <strong>{formatRM(detail.total_cost_sen)}</strong>
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    Est {formatRM(detail.estimated_cost_sen)} (
                    {varianceSen >= 0 ? "+" : ""}
                    {formatRM(varianceSen)})
                  </span>
                </div>
              </div>

              <div className="sub-box">
                <strong style={{ fontSize: "0.8125rem" }}>
                  Ingredients ({formatRM(detail.ingredient_cost_sen)}) & Packaging (
                  {formatRM(detail.packaging_cost_sen)})
                </strong>
                <ul className="mini-list">
                  {(detail.items ?? []).map((it) => (
                    <li key={it.id}>
                      <span>
                        {it.ingredient_name} — actual {it.actual_qty} {it.base_unit}{" "}
                        <span className="muted">(est. {it.estimated_qty})</span>
                      </span>
                      <strong>{formatRM(it.cost_sen)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </section>
      </div>
    );
  }

  // Main list view
  return (
    <div className="stack">
      <div className="toolbar">
        <button
          type="button"
          className="btn btn-primary"
          onClick={openPlanPage}
          disabled={products.length === 0}
        >
          + Plan Batch
        </button>
      </div>

      <section className="card">
        <h2>Production Batches ({batches.length})</h2>
        <div className="chips">
          {["all", "planned", "completed", "cancelled", "voided"].map((s) => (
            <button
              key={s}
              type="button"
              className={`chip ${statusFilter === s ? "chip-active" : ""}`}
              onClick={() => setStatusFilter(s)}
            >
              {s === "all" ? "All" : STATUS_LABELS[s as BatchStatus]}
            </button>
          ))}
        </div>

        {error && <p className="inline-error">{error}</p>}

        {loading ? (
          <p className="muted">Loading batches...</p>
        ) : batches.length === 0 ? (
          <p className="muted">No production batches yet. Click + Plan Batch to start.</p>
        ) : (
          <ul className="list">
            {batches.map((b) => (
              <li
                key={b.id}
                className={`list-item ${b.status === "voided" || b.status === "cancelled" ? "is-inactive" : ""}`}
                style={{ cursor: "pointer" }}
                onClick={() => void openDetail(b.id)}
              >
                <div className="item-main">
                  <div className="item-title">
                    <strong>
                      #{b.id} · {b.product_name}
                    </strong>
                    <span
                      className={`badge badge-status-${b.status === "planned" ? "new" : b.status === "completed" ? "completed" : "cancelled"}`}
                    >
                      {STATUS_LABELS[b.status]}
                    </span>
                    <span className="badge badge-muted">v{b.recipe_version_no}</span>
                  </div>
                  <p className="item-meta">
                    {b.batch_date} · {b.planned_batches} dough batch
                    {b.planned_batches === 1 ? "" : "es"}
                    {b.status === "completed"
                      ? ` · ${b.jars_saleable} saleable${b.jars_damaged > 0 ? `, ${b.jars_damaged} damaged` : ""}`
                      : ` · Est. ${formatRM(b.estimated_cost_sen)}`}
                  </p>
                </div>
                <div className="order-amounts">
                  {b.status === "completed" ? (
                    <>
                      <strong>{formatRM(b.cost_per_jar_sen)} / jar</strong>
                      <span className="muted" style={{ fontSize: "0.75rem" }}>
                        Total {formatRM(b.total_cost_sen)}
                      </span>
                    </>
                  ) : (
                    <span className="muted" style={{ fontSize: "0.8125rem" }}>
                      {b.status === "planned" ? "Complete →" : "View →"}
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
