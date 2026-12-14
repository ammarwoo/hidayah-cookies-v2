import { useEffect, useState } from "react";
import { formatRM } from "../lib/money";
import {
  CostDonutChart,
  DailySalesBarChart,
  MonthlySalesBarChart,
  SixMonthLineChart,
  type DailyPoint,
  type TrendPoint,
} from "./DashboardCharts";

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
  daily_series: DailyPoint[];
  six_month_trend: TrendPoint[];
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
  customer_orders: {
    id: number;
    customer_name: string;
    customer_phone: string;
    target_date: string;
    fulfilment: "pickup" | "delivery";
    status: "new" | "in_progress" | "ready" | "completed" | "cancelled";
    total_sen: number;
    total_paid_sen: number;
    balance_sen: number;
    payment_status: "unpaid" | "deposit" | "paid";
    items: { product_name: string; qty: number }[];
  }[];
  negative_alerts: { kind: string; name: string; qty: number; unit: string }[];
};

type YearlyDashboardData = {
  year: string;
  available_years: string[];
  summary: {
    sales_sen: number;
    money_received_sen: number;
    outstanding_sen: number;
    active_orders_count: number;
    matched_profit_sen: number;
    cash_profit_sen: number;
    profit_margin_pct: number;
  };
  expenses: {
    cogs_sen: number;
    ingredients_purchased_sen: number;
    wastage_sen: number;
    labour_sen: number;
    overhead_sen: number;
    order_delivery_cost_sen: number;
    other_selling_sen: number;
  };
  monthly_series: TrendPoint[];
  year_by_year: {
    year: string;
    sales_sen: number;
    money_received_sen: number;
    total_costs_sen: number;
    matched_profit_sen: number;
    profit_margin_pct: number;
  }[];
  products: DashboardData["products"];
};

const STATUS_LABELS: Record<string, string> = {
  new: "New",
  in_progress: "In progress",
  ready: "Ready",
  completed: "Completed",
  cancelled: "Cancelled",
};

const PAYMENT_LABELS: Record<string, string> = {
  unpaid: "Unpaid",
  deposit: "Deposit paid",
  paid: "Paid in full",
};

function currentMonthMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 7);
}

export function DashboardPage() {
  const [periodMode, setPeriodMode] = useState<"month" | "year">("month");
  const [month, setMonth] = useState(currentMonthMY);
  const [year, setYear] = useState(() => currentMonthMY().slice(0, 4));
  const [data, setData] = useState<DashboardData | null>(null);
  const [yearlyData, setYearlyData] = useState<YearlyDashboardData | null>(null);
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

  async function loadYearly(y: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/yearly?year=${encodeURIComponent(y)}`);
      if (!res.ok) throw new Error(`Failed to load yearly dashboard (${res.status})`);
      const json = (await res.json()) as YearlyDashboardData;
      setYearlyData(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load yearly dashboard");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (periodMode === "month") {
      void loadDashboard(month);
    } else {
      void loadYearly(year);
    }
  }, [periodMode, month, year]);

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
            {periodMode === "month"
              ? `Monthly profit, cost breakdown, trends, and Power BI Excel export (${month}).`
              : `Full-year & year-by-year profit, cost breakdown, and 12-month trends (${year}).`}
          </p>
        </div>

        <div className="toolbar" style={{ alignItems: "end" }}>
          <div className="mode-pills" role="tablist" aria-label="Dashboard period">
            <button
              type="button"
              className={`mode-pill ${periodMode === "month" ? "mode-pill-active" : ""}`}
              onClick={() => setPeriodMode("month")}
            >
              Month
            </button>
            <button
              type="button"
              className={`mode-pill ${periodMode === "year" ? "mode-pill-active" : ""}`}
              onClick={() => setPeriodMode("year")}
            >
              Year
            </button>
          </div>

          {periodMode === "month" ? (
            <label className="field" style={{ minWidth: 150 }}>
              <span>Month</span>
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          ) : (
            <label className="field" style={{ minWidth: 110 }}>
              <span>Year</span>
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                {(yearlyData?.available_years ?? [year]).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          )}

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

      {periodMode === "year" ? (
        loading || !yearlyData ? (
          <section className="card">
            <p className="muted">Loading annual analytics...</p>
          </section>
        ) : (
          <>
            {/* 4 Headline Annual KPIs */}
            <div className="kpi-row-4">
              <div className="kpi-card">
                <span className="kpi-card-label">Annual Sales ({yearlyData.year})</span>
                <span className="kpi-card-value">{formatRM(yearlyData.summary.sales_sen)}</span>
                <span className="kpi-card-sub">customer & settled events</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-card-label">Money Received</span>
                <span className="kpi-card-value">
                  {formatRM(yearlyData.summary.money_received_sen)}
                </span>
                <span className="kpi-card-sub">total cash received in {yearlyData.year}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-card-label">Outstanding</span>
                <span className="kpi-card-value">
                  {formatRM(yearlyData.summary.outstanding_sen)}
                </span>
                <span className="kpi-card-sub">still owed for {yearlyData.year}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-card-label">Net Profit Margin</span>
                <span className="kpi-card-value">{yearlyData.summary.profit_margin_pct}%</span>
                <span className="kpi-card-sub">
                  {yearlyData.summary.active_orders_count} active orders now
                </span>
              </div>
            </div>

            {/* Matched Annual Profit + Annual Cost Breakdown Donut */}
            <div className="row-2">
              <section className="card stack">
                <div className="section-head" style={{ marginBottom: 0 }}>
                  <div>
                    <span className="badge badge-accent">Full Year {yearlyData.year}</span>
                    <h2 style={{ marginTop: 6, marginBottom: 0 }}>Matched Annual Profit</h2>
                  </div>
                  <strong
                    style={{
                      fontSize: "1.45rem",
                      color:
                        yearlyData.summary.matched_profit_sen >= 0
                          ? "var(--ok-text)"
                          : "var(--err-text)",
                    }}
                  >
                    {formatRM(yearlyData.summary.matched_profit_sen)}
                  </strong>
                </div>
                <ul className="mini-list">
                  <li>
                    <span>Total Sales ({yearlyData.year})</span>
                    <strong>{formatRM(yearlyData.summary.sales_sen)}</strong>
                  </li>
                  <li>
                    <span>Cost of jars sold (COGS)</span>
                    <span>−{formatRM(yearlyData.expenses.cogs_sen)}</span>
                  </li>
                  <li>
                    <span>Wastage (tester bottles + stock loss)</span>
                    <span>−{formatRM(yearlyData.expenses.wastage_sen)}</span>
                  </li>
                  <li>
                    <span>Direct labour</span>
                    <span>−{formatRM(yearlyData.expenses.labour_sen)}</span>
                  </li>
                  <li>
                    <span>Production overhead</span>
                    <span>−{formatRM(yearlyData.expenses.overhead_sen)}</span>
                  </li>
                  <li>
                    <span>Delivery & other selling costs</span>
                    <span>
                      −
                      {formatRM(
                        yearlyData.expenses.order_delivery_cost_sen +
                          yearlyData.expenses.other_selling_sen,
                      )}
                    </span>
                  </li>
                </ul>
              </section>

              <section className="card stack">
                <div>
                  <h2 style={{ marginBottom: 2 }}>Annual Cost Breakdown</h2>
                  <p className="muted" style={{ fontSize: "0.78rem" }}>
                    Where your costs went across {yearlyData.year}
                  </p>
                </div>
                <CostDonutChart
                  slices={[
                    {
                      label: "Ingredients & Packaging (COGS)",
                      valueSen: yearlyData.expenses.cogs_sen,
                      color: "#2563eb",
                    },
                    {
                      label: "Direct Labour",
                      valueSen: yearlyData.expenses.labour_sen,
                      color: "#0ea5e9",
                    },
                    {
                      label: "Production Overhead",
                      valueSen: yearlyData.expenses.overhead_sen,
                      color: "#f59e0b",
                    },
                    {
                      label: "Delivery & Selling",
                      valueSen:
                        yearlyData.expenses.order_delivery_cost_sen +
                        yearlyData.expenses.other_selling_sen,
                      color: "#8b5cf6",
                    },
                    {
                      label: "Wastage",
                      valueSen: yearlyData.expenses.wastage_sen,
                      color: "#ef4444",
                    },
                  ]}
                />
              </section>
            </div>

            {/* 12-Month Bar Chart + 12-Month Line Chart */}
            <div className="row-2">
              <section className="card stack">
                <div>
                  <h2 style={{ marginBottom: 2 }}>12-Month Sales vs. Money Received</h2>
                  <p className="muted" style={{ fontSize: "0.78rem" }}>
                    Jan – Dec {yearlyData.year} (hover bars for exact RM)
                  </p>
                </div>
                <MonthlySalesBarChart data={yearlyData.monthly_series} />
              </section>

              <section className="card stack">
                <div>
                  <h2 style={{ marginBottom: 2 }}>12-Month Sales, Costs & Profit Trend</h2>
                  <p className="muted" style={{ fontSize: "0.78rem" }}>
                    Full-year curve for {yearlyData.year}
                  </p>
                </div>
                <SixMonthLineChart data={yearlyData.monthly_series} />
              </section>
            </div>

            {/* Year-by-Year Comparison Table */}
            <section className="table-card">
              <div className="table-toolbar">
                <div>
                  <strong style={{ fontSize: "0.95rem" }}>Year-by-Year Performance</strong>
                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                    Click any year row to view its 12-month breakdown above.
                  </div>
                </div>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Year</th>
                      <th className="td-num">Sales</th>
                      <th className="td-num">Money Received</th>
                      <th className="td-num">Total Costs</th>
                      <th className="td-num">Matched Profit</th>
                      <th className="td-num">Profit Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearlyData.year_by_year.map((row) => (
                      <tr
                        key={row.year}
                        onClick={() => setYear(row.year)}
                        style={{
                          cursor: "pointer",
                          background: row.year === yearlyData.year ? "var(--accent-soft)" : undefined,
                        }}
                      >
                        <td>
                          <strong>{row.year}</strong>
                        </td>
                        <td className="td-num">{formatRM(row.sales_sen)}</td>
                        <td className="td-num">{formatRM(row.money_received_sen)}</td>
                        <td className="td-num">{formatRM(row.total_costs_sen)}</td>
                        <td
                          className="td-num"
                          style={{
                            color: row.matched_profit_sen >= 0 ? "var(--ok-text)" : "var(--err-text)",
                          }}
                        >
                          <strong>{formatRM(row.matched_profit_sen)}</strong>
                        </td>
                        <td className="td-num">{row.profit_margin_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Full-Year Product Profitability */}
            <section className="table-card">
              <div className="table-toolbar">
                <div>
                  <strong style={{ fontSize: "0.95rem" }}>
                    Product Profitability & Best Sellers ({yearlyData.year})
                  </strong>
                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                    Full-year jars sold, revenue, and gross profit per jar.
                  </div>
                </div>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="td-num">Price</th>
                      <th className="td-num">Avg Cost</th>
                      <th className="td-num">Gross / Jar</th>
                      <th className="td-num">Jars Sold ({yearlyData.year})</th>
                      <th className="td-num">Annual Sales</th>
                      <th className="td-num">Ready-stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearlyData.products.map((p) => (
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
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )
      ) : loading || !data ? (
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

          {/* Matched Monthly Profit + Graph 1: Monthly Cost Breakdown (Donut) */}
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
                    −
                    {formatRM(
                      data.expenses.order_delivery_cost_sen + data.expenses.other_selling_sen,
                    )}
                  </span>
                </li>
              </ul>
            </section>

            <section className="card stack">
              <div>
                <h2 style={{ marginBottom: 2 }}>Monthly Cost Breakdown</h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Where your costs went in {month}
                </p>
              </div>
              <CostDonutChart
                slices={[
                  {
                    label: "Ingredients & Packaging (COGS)",
                    valueSen: data.expenses.cogs_sen,
                    color: "#2563eb",
                  },
                  {
                    label: "Direct Labour",
                    valueSen: data.expenses.labour_sen,
                    color: "#0ea5e9",
                  },
                  {
                    label: "Production Overhead",
                    valueSen: data.expenses.overhead_sen,
                    color: "#f59e0b",
                  },
                  {
                    label: "Delivery & Selling",
                    valueSen:
                      data.expenses.order_delivery_cost_sen + data.expenses.other_selling_sen,
                    color: "#8b5cf6",
                  },
                  {
                    label: "Wastage",
                    valueSen: data.expenses.wastage_sen,
                    color: "#ef4444",
                  },
                ]}
              />
            </section>
          </div>

          {/* Graph 2: Daily Sales vs Money Received (Bar) + Graph 4: 6-Month Trend (Line) */}
          <div className="row-2">
            <section className="card stack">
              <div>
                <h2 style={{ marginBottom: 2 }}>Daily Sales vs. Money Received</h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Day-by-day view for {month} (hover bars for exact RM)
                </p>
              </div>
              <DailySalesBarChart data={data.daily_series} />
            </section>

            <section className="card stack">
              <div>
                <h2 style={{ marginBottom: 2 }}>6-Month Sales, Costs & Profit Trend</h2>
                <p className="muted" style={{ fontSize: "0.78rem" }}>
                  Month-over-month line chart ending {month}
                </p>
              </div>
              <SixMonthLineChart data={data.six_month_trend} />
            </section>
          </div>

          {/* Customer Orders for this month */}
          <section className="table-card">
            <div className="table-toolbar">
              <div>
                <strong style={{ fontSize: "0.95rem" }}>
                  Customer Orders ({data.customer_orders.length})
                </strong>
                <div className="muted" style={{ fontSize: "0.75rem" }}>
                  Non-cancelled customer orders for {month}.
                </div>
              </div>
            </div>

            {data.customer_orders.length === 0 ? (
              <p className="muted" style={{ padding: 16 }}>
                No customer orders in {month}.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Products</th>
                      <th>Fulfilment</th>
                      <th>Target Date</th>
                      <th className="td-num">Total</th>
                      <th>Payment</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.customer_orders.map((o) => (
                      <tr key={o.id} style={{ cursor: "default" }}>
                        <td>
                          <strong>{o.customer_name}</strong>
                          <div className="muted" style={{ fontSize: "0.75rem" }}>
                            #{o.id}
                            {o.customer_phone ? ` · ${o.customer_phone}` : ""}
                          </div>
                        </td>
                        <td>
                          {o.items.map((it) => `${it.qty}× ${it.product_name}`).join(", ")}
                        </td>
                        <td>{o.fulfilment === "delivery" ? "Delivery" : "Pickup"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{o.target_date}</td>
                        <td className="td-num">
                          <strong>{formatRM(o.total_sen)}</strong>
                          {o.balance_sen > 0 && (
                            <div className="bal-due" style={{ fontSize: "0.7rem" }}>
                              Due {formatRM(o.balance_sen)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`badge badge-pay-${o.payment_status}`}>
                            {PAYMENT_LABELS[o.payment_status]}
                          </span>
                        </td>
                        <td>
                          <span className={`badge badge-status-${o.status}`}>
                            {STATUS_LABELS[o.status]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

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
        </>
      )}
    </div>
  );
}
