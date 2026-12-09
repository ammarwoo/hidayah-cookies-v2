import { useEffect, useState } from "react";
import { formatRM } from "../lib/money";

type DashboardData = {
  month: string;
  summary: {
    sales_sen: number;
    money_received_sen: number;
    outstanding_sen: number;
    active_orders_count: number;
    matched_profit_sen: number;
    cash_profit_sen: number;
  };
  expenses: {
    cogs_sen: number;
    order_baking_cost_sen: number;
    ingredients_purchased_sen: number;
    wastage_sen: number;
    tester_wastage_sen: number;
    ingredient_wastage_sen: number;
    finished_goods_wastage_sen: number;
    labour_sen: number;
    overhead_sen: number;
    overhead_breakdown: { category: string; amount_sen: number }[];
    order_delivery_cost_sen: number;
    other_selling_sen: number;
  };
  products: {
    product_id: number;
    product_name: string;
    selling_price_sen: number;
    avg_cost_per_jar_sen: number | null;
    gross_profit_per_jar_sen: number | null;
    gross_margin_pct: number | null;
    jars_sold: number;
    revenue_sen: number;
    cogs_sen: number;
    total_gross_profit_sen: number;
    ready_stock_qty: number;
    inventory_value_sen: number;
  }[];
  negative_alerts: { kind: string; name: string; qty: number; unit: string }[];
  price_trends: {
    id: number;
    purchase_date: string;
    ingredient_name: string;
    base_unit: string;
    supplier: string;
    qty: number;
    total_price_sen: number;
    unit_cost_rm: number;
  }[];
};

function currentMonthMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 7);
}

export function DashboardPage() {
  const [month, setMonth] = useState(currentMonthMY);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Excel export range
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [showExportRange, setShowExportRange] = useState(false);

  async function loadDashboard(m: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard?month=${encodeURIComponent(m)}`);
      if (!res.ok) throw new Error(`Failed to load dashboard (${res.status})`);
      const json = (await res.json()) as DashboardData;
      setData(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard(month);
  }, [month]);

  function handleDownloadExcel() {
    const params = new URLSearchParams();
    if (exportFrom) params.set("from", exportFrom);
    if (exportTo) params.set("to", exportTo);
    const qs = params.toString() ? `?${params.toString()}` : "";
    window.location.href = `/api/export/excel${qs}`;
  }

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Overview</p>
          <h2 className="portal-title">Dashboard</h2>
          <p className="portal-sub">
            Monthly profit, product margins, stock value, and Power BI Excel export ({month}).
          </p>
        </div>

        <div className="toolbar" style={{ alignItems: "end" }}>
          <label className="field" style={{ minWidth: 150 }}>
            <span>Month</span>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" onClick={handleDownloadExcel}>
            Download Excel
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowExportRange((v) => !v)}
          >
            {showExportRange ? "Hide range" : "Date range"}
          </button>
        </div>
      </div>

      {showExportRange && (
        <section className="card">
          <div className="row-2" style={{ alignItems: "end" }}>
            <label className="field">
              <span>Excel From (optional — leave blank for all data)</span>
              <input
                type="date"
                value={exportFrom}
                onChange={(e) => setExportFrom(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Excel To (optional)</span>
              <input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} />
            </label>
          </div>
        </section>
      )}

      {error && <p className="inline-error">{error}</p>}

      {loading || !data ? (
        <section className="card">
          <p className="muted">Loading monthly analytics...</p>
        </section>
      ) : (
        <>
          {data.negative_alerts.length > 0 && (
            <section className="card card-error">
              <strong>Negative stock alert:</strong>{" "}
              {data.negative_alerts
                .map((a) => `${a.name} (${a.qty} ${a.unit})`)
                .join(", ")}
              .
            </section>
          )}

          {/* 4 Headline Summary KPIs */}
          <div className="kpi-row-4">
            <div className="kpi-card">
              <span className="kpi-card-label">Sales</span>
              <span className="kpi-card-value">{formatRM(data.summary.sales_sen)}</span>
              <span className="kpi-card-sub">customer & settled events</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card-label">Money Received</span>
              <span className="kpi-card-value">{formatRM(data.summary.money_received_sen)}</span>
              <span className="kpi-card-sub">by payment date</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card-label">Outstanding</span>
              <span className="kpi-card-value">{formatRM(data.summary.outstanding_sen)}</span>
              <span className="kpi-card-sub">still owed for {month}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card-label">Active Orders</span>
              <span className="kpi-card-value">{data.summary.active_orders_count}</span>
              <span className="kpi-card-sub">New / In progress / Ready</span>
            </div>
          </div>

          {/* Side-by-side Matched (Headline) & Cash-Style Profit */}
          <div className="row-2">
            <section className="card stack">
              <div className="section-head" style={{ marginBottom: 0 }}>
                <div>
                  <span className="badge badge-accent">Headline</span>
                  <h2 style={{ marginTop: 6, marginBottom: 0 }}>Matched Monthly Profit</h2>
                </div>
                <strong
                  style={{
                    fontSize: "1.45rem",
                    color:
                      data.summary.matched_profit_sen >= 0 ? "var(--ok-text)" : "var(--err-text)",
                  }}
                >
                  {formatRM(data.summary.matched_profit_sen)}
                </strong>
              </div>
              <ul className="mini-list">
                <li>
                  <span>Sales ({month})</span>
                  <strong>{formatRM(data.summary.sales_sen)}</strong>
                </li>
                <li>
                  <span>Cost of jars sold (COGS)</span>
                  <span>−{formatRM(data.expenses.cogs_sen)}</span>
                </li>
                <li>
                  <span>Wastage (tester bottles + stock loss)</span>
                  <span>−{formatRM(data.expenses.wastage_sen)}</span>
                </li>
                <li>
                  <span>Direct labour</span>
                  <span>−{formatRM(data.expenses.labour_sen)}</span>
                </li>
                <li>
                  <span>Production overhead</span>
                  <span>−{formatRM(data.expenses.overhead_sen)}</span>
                </li>
                <li>
                  <span>Delivery & other selling costs</span>
                  <span>
                    −{formatRM(data.expenses.order_delivery_cost_sen + data.expenses.other_selling_sen)}
                  </span>
                </li>
              </ul>
            </section>

            <section className="card stack">
              <div className="section-head" style={{ marginBottom: 0 }}>
                <div>
                  <span className="badge badge-muted">Cash View</span>
                  <h2 style={{ marginTop: 6, marginBottom: 0 }}>Cash-Style Monthly Profit</h2>
                </div>
                <strong
                  style={{
                    fontSize: "1.45rem",
                    color: data.summary.cash_profit_sen >= 0 ? "var(--ok-text)" : "var(--err-text)",
                  }}
                >
                  {formatRM(data.summary.cash_profit_sen)}
                </strong>
              </div>
              <ul className="mini-list">
                <li>
                  <span>Money received ({month})</span>
                  <strong>{formatRM(data.summary.money_received_sen)}</strong>
                </li>
                <li>
                  <span>Raw materials & packaging bought</span>
                  <span>−{formatRM(data.expenses.ingredients_purchased_sen)}</span>
                </li>
                <li>
                  <span>Direct labour</span>
                  <span>−{formatRM(data.expenses.labour_sen)}</span>
                </li>
                <li>
                  <span>Production overhead</span>
                  <span>−{formatRM(data.expenses.overhead_sen)}</span>
                </li>
                <li>
                  <span>Delivery & other selling costs</span>
                  <span>
                    −{formatRM(data.expenses.order_delivery_cost_sen + data.expenses.other_selling_sen)}
                  </span>
                </li>
              </ul>
            </section>
          </div>

          {/* Product Profitability & Best Sellers */}
          <section className="table-card">
            <div className="table-toolbar">
              <div>
                <strong style={{ fontSize: "0.95rem" }}>Product Profitability & Best Sellers</strong>
                <div className="muted" style={{ fontSize: "0.75rem" }}>
                  Gross profit per jar reflects ingredients & packaging only; labour & overhead are
                  subtracted monthly above.
                </div>
              </div>
            </div>

            {data.products.length === 0 ? (
              <p className="muted" style={{ padding: 16 }}>
                No products yet.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="td-num">Price</th>
                      <th className="td-num">Avg Cost</th>
                      <th className="td-num">Gross / Jar</th>
                      <th className="td-num">Jars Sold</th>
                      <th className="td-num">Sales</th>
                      <th className="td-num">Ready-stock</th>
                      <th className="td-num">Stock Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.products.map((p) => (
                      <tr key={p.product_id} style={{ cursor: "default" }}>
                        <td>
                          <strong>{p.product_name}</strong>
                        </td>
                        <td className="td-num">{formatRM(p.selling_price_sen)}</td>
                        <td className="td-num">
                          {p.avg_cost_per_jar_sen !== null
                            ? formatRM(p.avg_cost_per_jar_sen)
                            : "—"}
                        </td>
                        <td className="td-num">
                          {p.gross_profit_per_jar_sen !== null ? (
                            <>
                              <strong>{formatRM(p.gross_profit_per_jar_sen)}</strong>
                              {p.gross_margin_pct !== null && (
                                <span className="muted" style={{ fontSize: "0.75rem" }}>
                                  {" "}
                                  ({p.gross_margin_pct}%)
                                </span>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="td-num">
                          <strong>{p.jars_sold}</strong>
                        </td>
                        <td className="td-num">{formatRM(p.revenue_sen)}</td>
                        <td className="td-num">{p.ready_stock_qty} jars</td>
                        <td className="td-num">{formatRM(p.inventory_value_sen)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Recent Ingredient Price Trends */}
          <section className="table-card">
            <div className="table-toolbar">
              <strong style={{ fontSize: "0.95rem" }}>Recent Ingredient & Packaging Price History</strong>
              <span className="muted" style={{ fontSize: "0.8rem" }}>
                Latest {data.price_trends.length} active purchases
              </span>
            </div>

            {data.price_trends.length === 0 ? (
              <p className="muted" style={{ padding: 16 }}>
                No ingredient purchases recorded yet.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Item</th>
                      <th>Supplier</th>
                      <th className="td-num">Qty</th>
                      <th className="td-num">Total Paid</th>
                      <th className="td-num">Unit Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.price_trends.map((t) => (
                      <tr key={t.id} style={{ cursor: "default" }}>
                        <td style={{ whiteSpace: "nowrap" }}>{t.purchase_date}</td>
                        <td>
                          <strong>{t.ingredient_name}</strong>
                        </td>
                        <td>{t.supplier || "—"}</td>
                        <td className="td-num">
                          {t.qty.toLocaleString("en-MY")} {t.base_unit}
                        </td>
                        <td className="td-num">{formatRM(t.total_price_sen)}</td>
                        <td className="td-num">
                          RM{t.unit_cost_rm.toFixed(4)} / {t.base_unit}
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
