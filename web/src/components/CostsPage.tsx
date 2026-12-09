import { useEffect, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";

type OverheadCategory =
  | "electricity"
  | "gas"
  | "water"
  | "oven_usage"
  | "depreciation"
  | "cleaning";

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
  category: OverheadCategory;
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

type CostsData = {
  month: string;
  staff: StaffMember[];
  labour: LabourEntry[];
  overhead: OverheadEntry[];
  selling_costs: SellingCostEntry[];
  totals: {
    labour_sen: number;
    overhead_sen: number;
    order_delivery_cost_sen: number;
    other_selling_sen: number;
    grand_total_sen: number;
  };
};

const OVERHEAD_META: { id: OverheadCategory; label: string; hint: string }[] = [
  { id: "electricity", label: "Electricity", hint: "Monthly TNB bill" },
  { id: "gas", label: "Gas", hint: "Cooking / baking gas" },
  { id: "water", label: "Water", hint: "Monthly water bill" },
  { id: "oven_usage", label: "Oven usage", hint: "Dedicated oven energy / maintenance" },
  { id: "depreciation", label: "Equipment depreciation", hint: "Mixer, oven, trays wear" },
  { id: "cleaning", label: "Cleaning supplies", hint: "Detergent, sanitizer, cloths" },
];

function currentMonthMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 7);
}

export function CostsPage() {
  const [month, setMonth] = useState(currentMonthMY);
  const [data, setData] = useState<CostsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add staff form
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffRateRM, setNewStaffRateRM] = useState("8.00");

  // Labour inputs per staff_id
  const [labourDraft, setLabourDraft] = useState<
    Record<number, { hours: string; rateRM: string; note: string }>
  >({});

  // Overhead inputs per category
  const [overheadDraft, setOverheadDraft] = useState<
    Record<OverheadCategory, { amountRM: string; note: string }>
  >({
    electricity: { amountRM: "", note: "" },
    gas: { amountRM: "", note: "" },
    water: { amountRM: "", note: "" },
    oven_usage: { amountRM: "", note: "" },
    depreciation: { amountRM: "", note: "" },
    cleaning: { amountRM: "", note: "" },
  });

  // Add selling cost form
  const [sellTitle, setSellTitle] = useState("");
  const [sellAmountRM, setSellAmountRM] = useState("");
  const [sellNote, setSellNote] = useState("");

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

      // Hydrate overhead drafts
      const ovMap = {
        electricity: { amountRM: "", note: "" },
        gas: { amountRM: "", note: "" },
        water: { amountRM: "", note: "" },
        oven_usage: { amountRM: "", note: "" },
        depreciation: { amountRM: "", note: "" },
        cleaning: { amountRM: "", note: "" },
      };
      for (const o of json.overhead) {
        ovMap[o.category] = { amountRM: senToInput(o.amount_sen), note: o.note };
      }
      setOverheadDraft(ovMap);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load costs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCosts(month);
  }, [month]);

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

  async function handleSaveOverhead(cat: OverheadCategory) {
    setError(null);
    const d = overheadDraft[cat];
    const amountSen = parseRMToSen(d.amountRM || "0");
    if (amountSen === null) {
      setError("Enter a valid RM amount.");
      return;
    }
    const res = await fetch("/api/costs/overhead", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month,
        category: cat,
        amount_sen: amountSen,
        note: d.note.trim(),
      }),
    });
    if (!res.ok) {
      setError("Failed to save overhead cost.");
      return;
    }
    setNotice("Production overhead saved.");
    await loadCosts(month);
  }

  async function handleAddSellingCost(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const amountSen = parseRMToSen(sellAmountRM);
    if (!sellTitle.trim() || amountSen === null) {
      setError("Enter a description and valid RM amount.");
      return;
    }
    const res = await fetch("/api/costs/selling", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month,
        title: sellTitle.trim(),
        amount_sen: amountSen,
        note: sellNote.trim(),
      }),
    });
    if (!res.ok) {
      setError("Failed to add selling cost.");
      return;
    }
    setSellTitle("");
    setSellAmountRM("");
    setSellNote("");
    setNotice("Selling cost added.");
    await loadCosts(month);
  }

  async function handleDeleteSellingCost(id: number) {
    if (!window.confirm("Delete this selling cost?")) return;
    await fetch(`/api/costs/selling/${id}`, { method: "DELETE" });
    await loadCosts(month);
  }

  const totals = data?.totals ?? {
    labour_sen: 0,
    overhead_sen: 0,
    order_delivery_cost_sen: 0,
    other_selling_sen: 0,
    grand_total_sen: 0,
  };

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
        <label className="field" style={{ minWidth: 160 }}>
          <span>Month</span>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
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
          <span className="kpi-card-sub">excluding raw materials</span>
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
          <p className="muted">Loading monthly costs...</p>
        </section>
      ) : (
        <>
          {/* 1. Direct Labour */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>1. Direct Labour ({formatRM(totals.labour_sen)})</h2>
            </div>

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
              <button type="submit" className="btn btn-sm">
                + Add Staff
              </button>
            </form>

            {data && data.staff.length === 0 ? (
              <p className="muted">Add a staff member above to record monthly working hours.</p>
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

          {/* 2. Production Overhead */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>2. Production Overhead ({formatRM(totals.overhead_sen)})</h2>
            </div>

            <div className="stack">
              {OVERHEAD_META.map((cat) => {
                const d = overheadDraft[cat.id];
                return (
                  <div key={cat.id} className="line-box">
                    <div className="pay-form" style={{ marginTop: 0, alignItems: "center" }}>
                      <div>
                        <strong style={{ fontSize: "0.875rem" }}>{cat.label}</strong>
                        <div className="muted" style={{ fontSize: "0.75rem" }}>
                          {cat.hint}
                        </div>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Amount (RM)"
                        value={d.amountRM}
                        onChange={(e) =>
                          setOverheadDraft((prev) => ({
                            ...prev,
                            [cat.id]: { ...d, amountRM: e.target.value },
                          }))
                        }
                      />
                      <input
                        type="text"
                        placeholder="Note (optional)"
                        value={d.note}
                        onChange={(e) =>
                          setOverheadDraft((prev) => ({
                            ...prev,
                            [cat.id]: { ...d, note: e.target.value },
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleSaveOverhead(cat.id)}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 3. Other Selling Costs (with auto-pulled Order Delivery Costs) */}
          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>
                3. Other Selling Costs (
                {formatRM(totals.order_delivery_cost_sen + totals.other_selling_sen)})
              </h2>
            </div>

            <div className="total-bar">
              <span>
                Order Delivery Costs (auto-totaled from Delivery orders in {month} — no double
                counting)
              </span>
              <strong>{formatRM(totals.order_delivery_cost_sen)}</strong>
            </div>

            <form className="pay-form" style={{ marginTop: 0 }} onSubmit={handleAddSellingCost}>
              <input
                type="text"
                required
                placeholder="e.g. Bazaar booth rental, Ads, Extra courier"
                value={sellTitle}
                onChange={(e) => setSellTitle(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="Amount (RM)"
                value={sellAmountRM}
                onChange={(e) => setSellAmountRM(e.target.value)}
              />
              <input
                type="text"
                placeholder="Note (optional)"
                value={sellNote}
                onChange={(e) => setSellNote(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                + Add Cost
              </button>
            </form>

            {data && data.selling_costs.length > 0 ? (
              <ul className="mini-list">
                {data.selling_costs.map((sc) => (
                  <li key={sc.id}>
                    <span>
                      <strong>{sc.title}</strong>
                      {sc.note ? ` — ${sc.note}` : ""}
                    </span>
                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong>{formatRM(sc.amount_sen)}</strong>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleDeleteSellingCost(sc.id)}
                      >
                        Delete
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No extra selling costs recorded for {month}.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
