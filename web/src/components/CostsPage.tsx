import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";

type CostCategory = "overhead" | "selling";

type StaffMember = {
  id: number;
  name: string;
  default_hourly_rate_sen: number;
  is_active: number;
};

type LabourEntry = {
  id: number;
  staff_id: number;
  staff_name: string;
  month: string;
  hours: number;
  hourly_rate_sen: number;
  cost_sen: number;
  note: string;
};

type OverheadEntry = {
  id: number;
  month: string;
  category: string;
  amount_sen: number;
  note: string;
};

type SellingCostEntry = {
  id: number;
  month: string;
  title: string;
  amount_sen: number;
  note: string;
};

type CostSubcategory = {
  id: number;
  category: CostCategory;
  name: string;
};

type CostsData = {
  month: string;
  staff: StaffMember[];
  labour: LabourEntry[];
  overhead: OverheadEntry[];
  selling_costs: SellingCostEntry[];
  subcategories: CostSubcategory[];
  materials?: {
    bought_sen: number;
    used_sen: number;
    inventory_value_sen: number;
  };
  totals: {
    labour_sen: number;
    overhead_sen: number;
    order_delivery_cost_sen: number;
    other_selling_sen: number;
    grand_total_sen: number;
  };
};

const CREATE_NEW_SUB = "__create_new__";

function currentMonthMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 7);
}

export function CostsPage({ onOpenInventory }: { onOpenInventory?: () => void } = {}) {
  const [month, setMonth] = useState(currentMonthMY);
  const [data, setData] = useState<CostsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // View mode: main overview or dedicated Add Cost screen
  const [view, setView] = useState<"list" | "add">("list");
  const [costFilter, setCostFilter] = useState<"all" | CostCategory>("all");

  // Add staff toggle & form (kept subtle since staff rarely changes)
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffRateRM, setNewStaffRateRM] = useState("8.00");

  // Labour inputs per staff_id
  const [labourDraft, setLabourDraft] = useState<
    Record<number, { hours: string; rateRM: string; note: string }>
  >({});

  // Add New Cost form state
  const [costMonth, setCostMonth] = useState(currentMonthMY);
  const [costCategory, setCostCategory] = useState<CostCategory>("overhead");
  const [selectedSub, setSelectedSub] = useState("");
  const [customSubName, setCustomSubName] = useState("");
  const [costAmountRM, setCostAmountRM] = useState("");
  const [costNote, setCostNote] = useState("");
  const [savingCost, setSavingCost] = useState(false);

  async function loadCosts(targetMonth: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/costs?month=${encodeURIComponent(targetMonth)}`);
      if (!res.ok) throw new Error(`Failed to load costs (${res.status})`);
      const json = (await res.json()) as CostsData;
      setData(json);

      // Hydrate labour drafts
      const labMap: Record<number, { hours: string; rateRM: string; note: string }> = {};
      for (const s of json.staff) {
        const existing = json.labour.find((l) => l.staff_id === s.id);
        labMap[s.id] = {
          hours: existing ? String(existing.hours) : "",
          rateRM: existing
            ? senToInput(existing.hourly_rate_sen)
            : senToInput(s.default_hourly_rate_sen),
          note: existing?.note ?? "",
        };
      }
      setLabourDraft(labMap);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load costs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCosts(month);
  }, [month]);

  const filteredSubcategories = useMemo(() => {
    return (data?.subcategories ?? []).filter((s) => s.category === costCategory);
  }, [data?.subcategories, costCategory]);

  function openAddCost() {
    setError(null);
    setCostMonth(month);
    setCostCategory("overhead");
    const firstOv = (data?.subcategories ?? []).find((s) => s.category === "overhead");
    setSelectedSub(firstOv ? firstOv.name : CREATE_NEW_SUB);
    setCustomSubName("");
    setCostAmountRM("");
    setCostNote("");
    setView("add");
  }

  function handleCategoryChange(nextCat: CostCategory) {
    setCostCategory(nextCat);
    const first = (data?.subcategories ?? []).find((s) => s.category === nextCat);
    setSelectedSub(first ? first.name : CREATE_NEW_SUB);
    setCustomSubName("");
  }

  async function handleSaveNewCost(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const subName = selectedSub === CREATE_NEW_SUB ? customSubName.trim() : selectedSub.trim();
    if (!subName) {
      setError("Please choose or enter a subcategory name.");
      return;
    }
    const amountSen = parseRMToSen(costAmountRM);
    if (amountSen === null || amountSen <= 0) {
      setError("Enter a valid RM amount greater than 0.");
      return;
    }

    setSavingCost(true);
    try {
      const endpoint = costCategory === "overhead" ? "/api/costs/overhead" : "/api/costs/selling";
      const payload =
        costCategory === "overhead"
          ? { month: costMonth, category: subName, amount_sen: amountSen, note: costNote.trim() }
          : { month: costMonth, title: subName, amount_sen: amountSen, note: costNote.trim() };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Failed to save cost.");
      }

      setNotice(
        `Saved ${costCategory === "overhead" ? "Production Overhead" : "Other Selling"}: ${subName} (${formatRM(amountSen)}).`,
      );
      setView("list");
      if (costMonth !== month) {
        setMonth(costMonth);
      } else {
        await loadCosts(month);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save cost.");
    } finally {
      setSavingCost(false);
    }
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const rateSen = parseRMToSen(newStaffRateRM) ?? 0;
    if (!newStaffName.trim()) return;
    const res = await fetch("/api/costs/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newStaffName.trim(), default_hourly_rate_sen: rateSen }),
    });
    if (!res.ok) {
      setError("Could not add staff member.");
      return;
    }
    setNewStaffName("");
    setShowAddStaff(false);
    setNotice("Staff member added.");
    await loadCosts(month);
  }

  async function handleSaveLabour(staffId: number) {
    setError(null);
    const d = labourDraft[staffId];
    if (!d) return;
    const hours = Number(d.hours || "0");
    const rateSen = parseRMToSen(d.rateRM);
    if (!Number.isFinite(hours) || hours < 0) {
      setError("Enter valid working hours (0 or more).");
      return;
    }
    if (rateSen === null) {
      setError("Enter a valid hourly rate in RM.");
      return;
    }
    const res = await fetch("/api/costs/labour", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        staff_id: staffId,
        month,
        hours,
        hourly_rate_sen: rateSen,
        note: d.note.trim(),
      }),
    });
    if (!res.ok) {
      setError("Failed to save labour hours.");
      return;
    }
    setNotice("Direct labour saved.");
    await loadCosts(month);
  }

  async function handleDeleteCost(kind: CostCategory, id: number, label: string) {
    if (!window.confirm(`Delete "${label}"?`)) return;
    const url = kind === "overhead" ? `/api/costs/overhead/${id}` : `/api/costs/selling/${id}`;
    await fetch(url, { method: "DELETE" });
    setNotice(`Deleted "${label}".`);
    await loadCosts(month);
  }

  const unifiedCosts = useMemo(() => {
    const ov = (data?.overhead ?? []).map((o) => ({
      key: `ov-${o.id}`,
      id: o.id,
      kind: "overhead" as CostCategory,
      categoryLabel: "Production Overhead",
      subcategory: o.category,
      note: o.note,
      amount_sen: o.amount_sen,
    }));
    const sc = (data?.selling_costs ?? []).map((s) => ({
      key: `sc-${s.id}`,
      id: s.id,
      kind: "selling" as CostCategory,
      categoryLabel: "Other Selling",
      subcategory: s.title,
      note: s.note,
      amount_sen: s.amount_sen,
    }));
    const all = [...ov, ...sc];
    if (costFilter === "all") return all;
    return all.filter((c) => c.kind === costFilter);
  }, [data?.overhead, data?.selling_costs, costFilter]);

  const totals = data?.totals ?? {
    labour_sen: 0,
    overhead_sen: 0,
    order_delivery_cost_sen: 0,
    other_selling_sen: 0,
    grand_total_sen: 0,
  };

  if (view === "add") {
    return (
      <div className="stack">
        <div className="toolbar">
          <button type="button" className="btn btn-sm" onClick={() => setView("list")}>
            ← Back to Costs
          </button>
          <h2 style={{ margin: 0 }}>Add New Cost</h2>
        </div>

        {error && <p className="inline-error">{error}</p>}

        <form className="card stack" onSubmit={handleSaveNewCost}>
          <div className="row-2">
            <label className="field">
              <span>Month *</span>
              <input
                type="month"
                required
                value={costMonth}
                onChange={(e) => setCostMonth(e.target.value)}
              />
            </label>

            <label className="field">
              <span>Category *</span>
              <select
                value={costCategory}
                onChange={(e) => handleCategoryChange(e.target.value as CostCategory)}
              >
                <option value="overhead">Production Overhead</option>
                <option value="selling">Other Selling Costs</option>
              </select>
            </label>
          </div>

          <div className="row-2">
            <label className="field">
              <span>Subcategory *</span>
              <select
                value={selectedSub}
                onChange={(e) => setSelectedSub(e.target.value)}
              >
                {filteredSubcategories.map((sub) => (
                  <option key={sub.id} value={sub.name}>
                    {sub.name}
                  </option>
                ))}
                <option value={CREATE_NEW_SUB}>+ Create new subcategory...</option>
              </select>
            </label>

            <label className="field">
              <span>Amount (RM) *</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="e.g. 150.00"
                value={costAmountRM}
                onChange={(e) => setCostAmountRM(e.target.value)}
              />
            </label>
          </div>

          {selectedSub === CREATE_NEW_SUB && (
            <label className="field">
              <span>New Subcategory Name *</span>
              <input
                type="text"
                required
                autoFocus
                placeholder={
                  costCategory === "overhead"
                    ? "e.g. Kitchen Rent, Oven Repair, Internet"
                    : "e.g. TikTok Ads, Bazaar Permit, Extra Courier"
                }
                value={customSubName}
                onChange={(e) => setCustomSubName(e.target.value)}
              />
              <span className="muted" style={{ fontSize: "0.75rem" }}>
                This subcategory will be saved so you can select it again next month.
              </span>
            </label>
          )}

          <label className="field">
            <span>Note (optional)</span>
            <input
              type="text"
              placeholder="e.g. TNB bill December, Booth at Shah Alam"
              value={costNote}
              onChange={(e) => setCostNote(e.target.value)}
            />
          </label>

          <div className="toolbar">
            <button type="submit" className="btn btn-primary" disabled={savingCost}>
              {savingCost ? "Saving..." : "Save Cost"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Monthly Costs</p>
          <h2 className="portal-title">Costs</h2>
          <p className="portal-sub">
            Direct labour (hours × rate), production overhead, and selling costs for {month}.
          </p>
        </div>
        <div className="toolbar" style={{ alignItems: "end" }}>
          <label className="field" style={{ minWidth: 160 }}>
            <span>Month</span>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" onClick={openAddCost}>
            + Add New Cost
          </button>
        </div>
      </div>

      <div className="kpi-row-4">
        <div className="kpi-card">
          <span className="kpi-card-label">Direct Labour</span>
          <span className="kpi-card-value">{formatRM(totals.labour_sen)}</span>
          <span className="kpi-card-sub">hours × hourly wage</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Production Overhead</span>
          <span className="kpi-card-value">{formatRM(totals.overhead_sen)}</span>
          <span className="kpi-card-sub">utilities, oven, cleaning</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Delivery & Selling</span>
          <span className="kpi-card-value">
            {formatRM(totals.order_delivery_cost_sen + totals.other_selling_sen)}
          </span>
          <span className="kpi-card-sub">
            orders {formatRM(totals.order_delivery_cost_sen)} + other{" "}
            {formatRM(totals.other_selling_sen)}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Total Monthly Costs</span>
          <span className="kpi-card-value">{formatRM(totals.grand_total_sen)}</span>
          <span className="kpi-card-sub">labour + overhead + selling</span>
        </div>
      </div>

      {data?.materials && (
        <section className="card">
          <div className="section-head" style={{ marginBottom: 10 }}>
            <div>
              <h2 style={{ marginBottom: 2 }}>Raw Materials & Packaging ({month})</h2>
              <p className="muted" style={{ fontSize: "0.78rem" }}>
                Tracked separately in Inventory so unused stock isn't double-counted in profit.
              </p>
            </div>
            {onOpenInventory && (
              <button type="button" className="btn btn-sm" onClick={onOpenInventory}>
                Open Inventory / Record Receipt →
              </button>
            )}
          </div>
          <div className="kpi-grid">
            <div className="kpi-box">
              <span className="kpi-label">Materials Bought (Cash Out)</span>
              <strong>{formatRM(data.materials.bought_sen)}</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Materials Used in Baking</span>
              <strong>{formatRM(data.materials.used_sen)}</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Unused Stock on Shelf</span>
              <strong>{formatRM(data.materials.inventory_value_sen)}</strong>
            </div>
          </div>
        </section>
      )}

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
          <p className="muted">Loading monthly costs...</p>
        </section>
      ) : (
        <>
          {/* 1. Direct Labour (same staff each month) */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <div>
                <h2 style={{ marginBottom: 2 }}>
                  Direct Labour ({formatRM(totals.labour_sen)})
                </h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Enter monthly hours × hourly rate for your staff.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAddStaff((v) => !v)}
              >
                {showAddStaff ? "Close" : "+ Add Staff"}
              </button>
            </div>

            {showAddStaff && (
              <form className="pay-form" style={{ marginTop: 0 }} onSubmit={handleAddStaff}>
                <input
                  type="text"
                  required
                  placeholder="New staff name (e.g. Aina)"
                  value={newStaffName}
                  onChange={(e) => setNewStaffName(e.target.value)}
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Default RM/hr"
                  value={newStaffRateRM}
                  onChange={(e) => setNewStaffRateRM(e.target.value)}
                />
                <span className="muted" style={{ fontSize: "0.78rem", alignSelf: "center" }}>
                  Saved rate freezes per month
                </span>
                <button type="submit" className="btn btn-primary btn-sm">
                  Save Staff
                </button>
              </form>
            )}

            {data && data.staff.length === 0 ? (
              <p className="muted">Click "+ Add Staff" above to add your first staff member.</p>
            ) : (
              <ul className="list">
                {(data?.staff ?? []).map((s) => {
                  const d = labourDraft[s.id] ?? { hours: "", rateRM: "0.00", note: "" };
                  const h = Number(d.hours || "0");
                  const rSen = parseRMToSen(d.rateRM) ?? 0;
                  const previewSen = Number.isFinite(h) && h >= 0 ? Math.round(h * rSen) : 0;
                  return (
                    <li key={s.id} className="line-box stack" style={{ gap: 8 }}>
                      <div className="section-head" style={{ marginBottom: 0 }}>
                        <strong>{s.name}</strong>
                        <strong>{formatRM(previewSen)}</strong>
                      </div>
                      <div className="pay-form" style={{ marginTop: 0 }}>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          placeholder="Hours worked"
                          value={d.hours}
                          onChange={(e) =>
                            setLabourDraft((prev) => ({
                              ...prev,
                              [s.id]: { ...d, hours: e.target.value },
                            }))
                          }
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="RM / hour"
                          value={d.rateRM}
                          onChange={(e) =>
                            setLabourDraft((prev) => ({
                              ...prev,
                              [s.id]: { ...d, rateRM: e.target.value },
                            }))
                          }
                        />
                        <input
                          type="text"
                          placeholder="Note (optional)"
                          value={d.note}
                          onChange={(e) =>
                            setLabourDraft((prev) => ({
                              ...prev,
                              [s.id]: { ...d, note: e.target.value },
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void handleSaveLabour(s.id)}
                        >
                          Save
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 2. Monthly Overhead & Selling Costs */}
          <section className="table-card">
            <div className="table-toolbar" style={{ flexWrap: "wrap", gap: 10 }}>
              <div>
                <strong style={{ fontSize: "0.95rem" }}>
                  Overhead & Selling Costs (
                  {formatRM(
                    totals.overhead_sen +
                      totals.other_selling_sen +
                      totals.order_delivery_cost_sen,
                  )}
                  )
                </strong>
                <div className="muted" style={{ fontSize: "0.75rem" }}>
                  Click "+ Add New Cost" to record overhead or selling expenses with custom
                  subcategories.
                </div>
              </div>

              <div className="toolbar" style={{ gap: 6 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${costFilter === "all" ? "btn-primary" : ""}`}
                  onClick={() => setCostFilter("all")}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${costFilter === "overhead" ? "btn-primary" : ""}`}
                  onClick={() => setCostFilter("overhead")}
                >
                  Production Overhead
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${costFilter === "selling" ? "btn-primary" : ""}`}
                  onClick={() => setCostFilter("selling")}
                >
                  Other Selling
                </button>
              </div>
            </div>

            <div style={{ padding: "10px 16px 0" }}>
              <div className="total-bar">
                <span>
                  Order Delivery Costs (auto-totaled from Delivery orders in {month} — no double
                  counting)
                </span>
                <strong>{formatRM(totals.order_delivery_cost_sen)}</strong>
              </div>
            </div>

            {unifiedCosts.length === 0 ? (
              <p className="muted" style={{ padding: 16 }}>
                No costs recorded in this category for {month}. Click "+ Add New Cost" to add one.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Subcategory</th>
                      <th>Note</th>
                      <th className="td-num">Amount</th>
                      <th className="td-num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unifiedCosts.map((c) => (
                      <tr key={c.key} style={{ cursor: "default" }}>
                        <td>
                          <span
                            className={`badge ${
                              c.kind === "overhead" ? "badge-accent" : "badge-status-ready"
                            }`}
                          >
                            {c.categoryLabel}
                          </span>
                        </td>
                        <td>
                          <strong>{c.subcategory}</strong>
                        </td>
                        <td className="muted">{c.note || "—"}</td>
                        <td className="td-num">
                          <strong>{formatRM(c.amount_sen)}</strong>
                        </td>
                        <td className="td-num">
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => void handleDeleteCost(c.kind, c.id, c.subcategory)}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
