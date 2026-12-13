import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM } from "../lib/money";

type PlanOrderLine = {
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
};

type PlanFlavor = {
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  ready_stock_qty: number;
  total_needed_qty: number;
  suggested_dough_batches: number;
  expected_output_qty: number;
  orders: PlanOrderLine[];
};

type DailyRun = {
  id: number;
  production_date: string;
  product_id: number;
  product_name: string;
  dough_batches_baked: number;
  actual_bottles: number;
  allocated_bottles: number;
  excess_to_ready_stock: number;
  ingredient_cost_sen: number;
  packaging_cost_sen: number;
  total_cost_sen: number;
  cost_per_jar_sen: number;
  note: string;
  allocations: {
    id: number;
    order_id: number;
    customer_name: string;
    title: string;
    channel: string;
    qty_allocated: number;
  }[];
};

type ProductOption = {
  id: number;
  name: string;
  jars_per_batch: number;
  price_sen: number;
};

type DailyPlanResponse = {
  date: string;
  next_date: string;
  plan: PlanFlavor[];
  runs_today: DailyRun[];
  all_products: ProductOption[];
};

function todayMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function shiftDateISO(base: string, days: number): string {
  const [y, m, d] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function autoAllocate(orders: PlanOrderLine[], available: number): Record<number, string> {
  let left = Math.max(0, Math.floor(available));
  const map: Record<number, string> = {};
  for (const o of orders) {
    const give = Math.min(o.remaining_qty, left);
    map[o.order_item_id] = String(give);
    left -= give;
  }
  return map;
}

export function DailyProductionPage() {
  const today = useMemo(() => todayMY(), []);
  const [date, setDate] = useState(today);
  const [data, setData] = useState<DailyPlanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Active recording mode: either baking a planned flavor OR baking directly for Ready-stock
  const [activeFlavor, setActiveFlavor] = useState<PlanFlavor | null>(null);
  const [bakeStockMode, setBakeStockMode] = useState(false);
  const [stockProductId, setStockProductId] = useState("");
  const [doughBaked, setDoughBaked] = useState("1");
  const [actualBottles, setActualBottles] = useState("15");
  const [allocDraft, setAllocDraft] = useState<Record<number, string>>({});
  const [carryDeficit, setCarryDeficit] = useState(true);
  const [carryDate, setCarryDate] = useState("");
  const [runNote, setRunNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadPlan(targetDate: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/production/daily?date=${encodeURIComponent(targetDate)}`);
      if (!res.ok) throw new Error(`Failed to load production plan (${res.status})`);
      const json = (await res.json()) as DailyPlanResponse;
      setData(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load production plan");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPlan(date);
  }, [date]);

  function openFlavorRecord(flavor: PlanFlavor) {
    setError(null);
    setBakeStockMode(false);
    setActiveFlavor(flavor);
    setDoughBaked(String(flavor.suggested_dough_batches));
    setActualBottles(String(flavor.expected_output_qty));
    setAllocDraft(autoAllocate(flavor.orders, flavor.expected_output_qty));
    setCarryDeficit(true);
    setCarryDate(data?.next_date ?? shiftDateISO(date, 1));
    setRunNote("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openBakeForReadyStock() {
    setError(null);
    setActiveFlavor(null);
    const firstProd = data?.all_products[0];
    setStockProductId(firstProd ? String(firstProd.id) : "");
    setDoughBaked("1");
    setActualBottles(String(firstProd?.jars_per_batch ?? 15));
    setRunNote("Ready-stock shelf top-up");
    setBakeStockMode(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleActualBottlesChange(val: string) {
    setActualBottles(val);
    if (activeFlavor) {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) {
        setAllocDraft(autoAllocate(activeFlavor.orders, n));
      }
    }
  }

  async function handleConfirmProduction(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const productId = bakeStockMode ? Number(stockProductId) : activeFlavor?.product_id;
    const dough = Number(doughBaked);
    const bottles = Number(actualBottles);

    if (!productId) {
      setError("Select a product.");
      return;
    }
    if (!Number.isInteger(dough) || dough < 1) {
      setError("Dough batches baked must be at least 1.");
      return;
    }
    if (!Number.isInteger(bottles) || bottles < 0) {
      setError("Actual bottles produced must be 0 or more.");
      return;
    }

    const allocations = activeFlavor
      ? activeFlavor.orders
          .map((o) => ({
            order_item_id: o.order_item_id,
            qty: Number(allocDraft[o.order_item_id] || "0"),
          }))
          .filter((a) => a.qty > 0)
      : [];

    const totalAlloc = allocations.reduce((s, a) => s + a.qty, 0);
    if (totalAlloc > bottles) {
      setError(
        `Total allocated (${totalAlloc}) cannot exceed actual bottles produced (${bottles}).`,
      );
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/production/daily/record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          production_date: date,
          product_id: productId,
          dough_batches_baked: dough,
          actual_bottles: bottles,
          allocations,
          carry_deficit: !bakeStockMode && carryDeficit,
          carry_deficit_to_date: carryDate || data?.next_date,
          note: runNote.trim(),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        actual_bottles?: number;
        allocated_bottles?: number;
        excess_to_ready_stock?: number;
        cost_per_jar_sen?: number;
        orders_marked_ready?: number[];
        deficits_carried_count?: number;
        deficits_carried_to_date?: string | null;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to record production.");
        return;
      }

      const parts = [
        `Recorded ${json.actual_bottles} bottles @ ${formatRM(json.cost_per_jar_sen ?? 0)}/jar.`,
      ];
      if ((json.allocated_bottles ?? 0) > 0) {
        parts.push(`Allocated ${json.allocated_bottles} to orders.`);
      }
      if ((json.orders_marked_ready?.length ?? 0) > 0) {
        parts.push(
          `Marked ${json.orders_marked_ready!.length} order(s) Ready (${json.orders_marked_ready!.map((id) => `#${id}`).join(", ")}).`,
        );
      }
      if ((json.excess_to_ready_stock ?? 0) > 0) {
        parts.push(`Sent ${json.excess_to_ready_stock} excess to Ready-stock.`);
      }
      if ((json.deficits_carried_count ?? 0) > 0 && json.deficits_carried_to_date) {
        parts.push(`Carried remaining deficit to ${json.deficits_carried_to_date}.`);
      }

      setNotice(parts.join(" "));
      setActiveFlavor(null);
      setBakeStockMode(false);
      await loadPlan(date);
    } finally {
      setSaving(false);
    }
  }

  async function handleMoveToTomorrow(orderItemId: number) {
    const nextD = data?.next_date ?? shiftDateISO(date, 1);
    const res = await fetch("/api/production/daily/reschedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_item_id: orderItemId, production_date: nextD }),
    });
    if (res.ok) {
      setNotice(`Moved item to ${nextD} production plan.`);
      await loadPlan(date);
    }
  }

  // Dedicated Record Baking & Allocate view
  if (activeFlavor || bakeStockMode) {
    const bottlesNum = Math.max(0, Number(actualBottles || "0"));
    const totalAllocated = activeFlavor
      ? activeFlavor.orders.reduce((s, o) => s + Math.max(0, Number(allocDraft[o.order_item_id] || "0")), 0)
      : 0;
    const excessPreview = Math.max(0, bottlesNum - totalAllocated);
    const totalRemainingDeficit = activeFlavor
      ? activeFlavor.orders.reduce(
          (s, o) =>
            s + Math.max(0, o.remaining_qty - Math.max(0, Number(allocDraft[o.order_item_id] || "0"))),
          0,
        )
      : 0;

    return (
      <div className="stack">
        <div className="toolbar">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setActiveFlavor(null);
              setBakeStockMode(false);
            }}
          >
            ← Back to Production Plan
          </button>
          <h2 style={{ margin: 0 }}>
            {bakeStockMode
              ? `Bake for Ready-stock (${date})`
              : `Record Baking & Allocate: ${activeFlavor!.product_name}`}
          </h2>
        </div>

        {error && <p className="inline-error">{error}</p>}

        <form className="stack" onSubmit={handleConfirmProduction}>
          <section className="card stack">
            <h3 style={{ margin: 0 }}>1. Staff Baking Output ({date})</h3>

            {bakeStockMode && (
              <label className="field">
                <span>Product *</span>
                <select
                  value={stockProductId}
                  onChange={(e) => {
                    setStockProductId(e.target.value);
                    const p = data?.all_products.find((x) => x.id === Number(e.target.value));
                    if (p) {
                      const d = Math.max(1, Number(doughBaked || "1"));
                      setActualBottles(String(d * p.jars_per_batch));
                    }
                  }}
                >
                  {(data?.all_products ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.jars_per_batch} bottles / dough)
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="row-2">
              <label className="field">
                <span>Dough Batches Baked *</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={doughBaked}
                  onChange={(e) => setDoughBaked(e.target.value)}
                />
                {activeFlavor && (
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    Suggested: {activeFlavor.suggested_dough_batches} dough (
                    {activeFlavor.jars_per_batch} bottles/dough)
                  </span>
                )}
              </label>

              <label className="field">
                <span>Actual Bottles Produced *</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={actualBottles}
                  onChange={(e) => handleActualBottlesChange(e.target.value)}
                />
                <span className="muted" style={{ fontSize: "0.75rem" }}>
                  Auto-deducts recipe ingredients & packaging from Inventory
                </span>
              </label>
            </div>

            <label className="field">
              <span>Note (optional)</span>
              <input
                type="text"
                placeholder="e.g. Morning batch by Aina"
                value={runNote}
                onChange={(e) => setRunNote(e.target.value)}
              />
            </label>
          </section>

          {activeFlavor && (
            <section className="card stack">
              <div className="section-head" style={{ marginBottom: 0 }}>
                <div>
                  <h3 style={{ margin: 0 }}>2. Allocate Bottles to Orders</h3>
                  <p className="muted" style={{ fontSize: "0.78rem", marginTop: 2 }}>
                    Auto-filled by order priority — adjust any customer if someone picks up earlier.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setAllocDraft(autoAllocate(activeFlavor.orders, bottlesNum))}
                >
                  Auto-fill
                </button>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Order / Customer</th>
                      <th>Target Date</th>
                      <th className="td-num">Ordered</th>
                      <th className="td-num">Still Needed</th>
                      <th className="td-num">Allocate Now</th>
                      <th className="td-num">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFlavor.orders.map((o) => {
                      const give = Math.max(0, Number(allocDraft[o.order_item_id] || "0"));
                      const leftAfter = Math.max(0, o.remaining_qty - give);
                      return (
                        <tr key={o.order_item_id} style={{ cursor: "default" }}>
                          <td>
                            <strong>
                              {o.title ? `${o.title} (${o.customer_name})` : o.customer_name}
                            </strong>
                            <div className="muted" style={{ fontSize: "0.75rem" }}>
                              #{o.order_id}
                              {o.is_overdue ? " · Carried over" : ""}
                            </div>
                          </td>
                          <td style={{ whiteSpace: "nowrap" }}>{o.target_date}</td>
                          <td className="td-num">
                            {o.qty_allocated}/{o.qty}
                          </td>
                          <td className="td-num">
                            <strong>{o.remaining_qty}</strong>
                          </td>
                          <td className="td-num" style={{ width: 110 }}>
                            <input
                              type="number"
                              min="0"
                              max={o.remaining_qty}
                              step="1"
                              value={allocDraft[o.order_item_id] ?? "0"}
                              onChange={(e) =>
                                setAllocDraft((prev) => ({
                                  ...prev,
                                  [o.order_item_id]: e.target.value,
                                }))
                              }
                              style={{ width: 84, textAlign: "right" }}
                            />
                          </td>
                          <td className="td-num">
                            {leftAfter === 0 ? (
                              <span className="badge badge-status-ready">Full</span>
                            ) : (
                              <span className="badge badge-pay-unpaid">−{leftAfter} short</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="kpi-grid">
                <div className="kpi-box">
                  <span className="kpi-label">Allocated to Orders</span>
                  <strong>
                    {totalAllocated} / {bottlesNum}
                  </strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Excess → Ready-stock</span>
                  <strong style={{ color: excessPreview > 0 ? "var(--ok-text)" : undefined }}>
                    +{excessPreview} bottles
                  </strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Remaining Deficit</span>
                  <strong
                    style={{ color: totalRemainingDeficit > 0 ? "var(--err-text)" : undefined }}
                  >
                    {totalRemainingDeficit} bottles
                  </strong>
                </div>
              </div>

              {totalRemainingDeficit > 0 && (
                <div className="line-box row-2" style={{ alignItems: "center" }}>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={carryDeficit}
                      onChange={(e) => setCarryDeficit(e.target.checked)}
                    />
                    <span>
                      <strong>Plan remaining {totalRemainingDeficit} deficit bottle(s) for next production</strong>
                    </span>
                  </label>
                  {carryDeficit && (
                    <label className="field">
                      <span>Carry to date</span>
                      <input
                        type="date"
                        value={carryDate}
                        onChange={(e) => setCarryDate(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              )}
            </section>
          )}

          <div className="toolbar">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving & Calculating Costs..." : "Confirm Baking & Allocate"}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setActiveFlavor(null);
                setBakeStockMode(false);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  const plan = data?.plan ?? [];
  const runs = data?.runs_today ?? [];
  const totalBottlesNeeded = plan.reduce((s, p) => s + p.total_needed_qty, 0);
  const totalDoughSuggested = plan.reduce((s, p) => s + p.suggested_dough_batches, 0);
  const totalBakedToday = runs.reduce((s, r) => s + r.actual_bottles, 0);

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Daily Baking Plan</p>
          <h2 className="portal-title">Production</h2>
          <p className="portal-sub">
            Combined dough batches needed by flavor for {date}. Brief staff, record output, and
            allocate to orders.
          </p>
        </div>

        <div className="toolbar" style={{ alignItems: "end" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setDate(shiftDateISO(today, -1))}
          >
            Yesterday
          </button>
          <button
            type="button"
            className={`btn btn-sm ${date === today ? "btn-primary" : ""}`}
            onClick={() => setDate(today)}
          >
            Today
          </button>
          <button
            type="button"
            className={`btn btn-sm ${date === shiftDateISO(today, 1) ? "btn-primary" : ""}`}
            onClick={() => setDate(shiftDateISO(today, 1))}
          >
            Tomorrow
          </button>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button
            type="button"
            className="btn btn-primary"
            onClick={openBakeForReadyStock}
            disabled={(data?.all_products.length ?? 0) === 0}
          >
            + Bake for Ready-stock
          </button>
        </div>
      </div>

      <div className="kpi-row-4">
        <div className="kpi-card">
          <span className="kpi-card-label">Flavors to Bake</span>
          <span className="kpi-card-value">{plan.length}</span>
          <span className="kpi-card-sub">with pending orders on {date}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Bottles Needed</span>
          <span className="kpi-card-value">{totalBottlesNeeded}</span>
          <span className="kpi-card-sub">unallocated across orders</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Suggested Dough</span>
          <span className="kpi-card-value">{totalDoughSuggested}</span>
          <span className="kpi-card-sub">total dough batches to brief staff</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Baked Today</span>
          <span className="kpi-card-value">{totalBakedToday}</span>
          <span className="kpi-card-sub">{runs.length} batch run(s) recorded</span>
        </div>
      </div>

      {notice && (
        <section
          className="card"
          style={{ background: "var(--ok-bg)", color: "var(--ok-text)", borderColor: "#b7e4c7" }}
        >
          <div className="section-head" style={{ marginBottom: 0 }}>
            <span>{notice}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        </section>
      )}
      {error && <p className="inline-error">{error}</p>}

      {loading ? (
        <section className="card">
          <p className="muted">Loading daily production plan...</p>
        </section>
      ) : (
        <>
          {/* Pending Baking Plan Grouped by Flavor */}
          <section className="stack">
            <h3 style={{ margin: 0 }}>To Bake for {date}</h3>

            {plan.length === 0 ? (
              <section className="card">
                <p className="muted" style={{ margin: 0 }}>
                  All orders for {date} are covered! Click <strong>+ Bake for Ready-stock</strong>{" "}
                  above if you want to top up shelves, or switch to <strong>Tomorrow</strong>.
                </p>
              </section>
            ) : (
              plan.map((flavor) => (
                <section key={flavor.product_id} className="card stack">
                  <div className="section-head" style={{ marginBottom: 0, flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <h2 style={{ margin: 0 }}>{flavor.product_name}</h2>
                        <span className="badge badge-accent">
                          Suggest {flavor.suggested_dough_batches} dough
                        </span>
                        <span className="badge badge-muted">
                          Need {flavor.total_needed_qty} bottles
                        </span>
                      </div>
                      <p className="muted" style={{ fontSize: "0.78rem", marginTop: 4 }}>
                        Expected output: {flavor.expected_output_qty} bottles ({flavor.jars_per_batch}
                        /dough) · Current Ready-stock: {flavor.ready_stock_qty} jars
                      </p>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => openFlavorRecord(flavor)}
                    >
                      Record Baking & Allocate →
                    </button>
                  </div>

                  <ul className="mini-list" style={{ marginTop: 0 }}>
                    {flavor.orders.map((o) => (
                      <li key={o.order_item_id}>
                        <span>
                          <strong>
                            {o.title ? `${o.title} (${o.customer_name})` : o.customer_name}
                          </strong>{" "}
                          <span className="muted" style={{ fontSize: "0.78rem" }}>
                            #{o.order_id} · Target {o.target_date}
                          </span>
                          {o.is_overdue && (
                            <span
                              className="badge badge-pay-unpaid"
                              style={{ marginLeft: 8, fontSize: "0.7rem" }}
                            >
                              Carried over
                            </span>
                          )}
                        </span>
                        <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span>
                            <strong>{o.remaining_qty}</strong> needed{" "}
                            <span className="muted" style={{ fontSize: "0.75rem" }}>
                              ({o.qty_allocated}/{o.qty} allocated)
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => void handleMoveToTomorrow(o.order_item_id)}
                          >
                            Move to Tomorrow
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </section>

          {/* Completed Runs Today */}
          {runs.length > 0 && (
            <section className="table-card">
              <div className="table-toolbar">
                <div>
                  <strong style={{ fontSize: "0.95rem" }}>
                    Baked on {date} ({runs.length})
                  </strong>
                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                    Raw materials & packaging already deducted from Inventory.
                  </div>
                </div>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Flavor</th>
                      <th className="td-num">Dough</th>
                      <th className="td-num">Produced</th>
                      <th>Allocated To</th>
                      <th className="td-num">To Ready-stock</th>
                      <th className="td-num">Cost / Jar</th>
                      <th className="td-num">Total Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id} style={{ cursor: "default" }}>
                        <td>
                          <strong>{r.product_name}</strong>
                          {r.note && (
                            <div className="muted" style={{ fontSize: "0.75rem" }}>
                              {r.note}
                            </div>
                          )}
                        </td>
                        <td className="td-num">{r.dough_batches_baked}</td>
                        <td className="td-num">
                          <strong>{r.actual_bottles}</strong>
                        </td>
                        <td>
                          {r.allocations.length === 0 ? (
                            <span className="muted">Ready-stock only</span>
                          ) : (
                            r.allocations
                              .map((a) => `${a.customer_name} (${a.qty_allocated})`)
                              .join(", ")
                          )}
                        </td>
                        <td className="td-num">
                          {r.excess_to_ready_stock > 0 ? `+${r.excess_to_ready_stock}` : "0"}
                        </td>
                        <td className="td-num">{formatRM(r.cost_per_jar_sen)}</td>
                        <td className="td-num">
                          <strong>{formatRM(r.total_cost_sen)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
