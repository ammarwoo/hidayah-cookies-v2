import { formatRM } from "../lib/money";

export type CostSlice = {
  label: string;
  valueSen: number;
  color: string;
};

export function CostDonutChart({ slices }: { slices: CostSlice[] }) {
  const nonZero = slices.filter((s) => s.valueSen > 0);
  const total = nonZero.reduce((sum, s) => sum + s.valueSen, 0);

  const radius = 56;
  const strokeWidth = 20;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const segments = nonZero.map((s) => {
    const frac = total > 0 ? s.valueSen / total : 0;
    const dash = frac * circumference;
    const seg = { ...s, dash, offset, pct: Math.round(frac * 100) };
    offset += dash;
    return seg;
  });

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
      <svg
        viewBox="0 0 156 156"
        width="156"
        height="156"
        role="img"
        aria-label="Monthly cost breakdown donut chart"
        style={{ flexShrink: 0 }}
      >
        <circle
          cx="78"
          cy="78"
          r={radius}
          fill="none"
          stroke="#e2eaf3"
          strokeWidth={strokeWidth}
        />
        {segments.map((seg) => (
          <circle
            key={seg.label}
            cx="78"
            cy="78"
            r={radius}
            fill="none"
            stroke={seg.color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${seg.dash} ${circumference - seg.dash}`}
            strokeDashoffset={-seg.offset}
            transform="rotate(-90 78 78)"
          >
            <title>
              {seg.label}: {formatRM(seg.valueSen)} ({seg.pct}%)
            </title>
          </circle>
        ))}
        <text
          x="78"
          y="73"
          textAnchor="middle"
          fontSize="10"
          fill="#60758c"
          fontWeight="600"
        >
          TOTAL COSTS
        </text>
        <text
          x="78"
          y="90"
          textAnchor="middle"
          fontSize="13"
          fill="#0f253d"
          fontWeight="700"
        >
          {formatRM(total)}
        </text>
      </svg>

      <div style={{ flex: 1, minWidth: 170 }}>
        {total === 0 ? (
          <p className="muted">No costs recorded for this month yet.</p>
        ) : (
          <ul className="mini-list" style={{ marginTop: 0 }}>
            {slices.map((s) => {
              const pct = total > 0 ? Math.round((s.valueSen / total) * 100) : 0;
              return (
                <li key={s.label}>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 3,
                        background: s.color,
                        display: "inline-block",
                        flexShrink: 0,
                      }}
                    />
                    <span>{s.label}</span>
                  </span>
                  <span style={{ whiteSpace: "nowrap" }}>
                    <strong>{formatRM(s.valueSen)}</strong>{" "}
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      ({pct}%)
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export type DailyPoint = {
  day: number;
  date: string;
  sales_sen: number;
  money_received_sen: number;
};

export function DailySalesBarChart({ data }: { data: DailyPoint[] }) {
  const maxVal = Math.max(
    100,
    ...data.map((d) => Math.max(d.sales_sen, d.money_received_sen)),
  );
  const hasAny = data.some((d) => d.sales_sen > 0 || d.money_received_sen > 0);

  const W = 520;
  const H = 200;
  const padL = 48;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const slotW = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(7, slotW * 0.38));

  const ticks = [0, 0.5, 1];

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div style={{ display: "flex", gap: 14, fontSize: "0.78rem", color: "var(--muted)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "#3b82f6" }} />
          Sales
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "#10b981" }} />
          Money Received
        </span>
      </div>

      {!hasAny ? (
        <p className="muted" style={{ padding: "24px 0" }}>
          No daily sales or payments recorded in this month yet.
        </p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label="Daily sales vs money received bar chart"
          style={{ display: "block", overflow: "visible" }}
        >
          {ticks.map((t) => {
            const y = padT + innerH * (1 - t);
            const valRM = Math.round((maxVal * t) / 100);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2eaf3" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#60758c">
                  RM{valRM}
                </text>
              </g>
            );
          })}

          {data.map((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const salesH = (d.sales_sen / maxVal) * innerH;
            const recvH = (d.money_received_sen / maxVal) * innerH;
            const showLabel = d.day === 1 || d.day % 5 === 0 || d.day === data.length;
            return (
              <g key={d.date}>
                {d.sales_sen > 0 && (
                  <rect
                    x={cx - barW - 0.5}
                    y={padT + innerH - salesH}
                    width={barW}
                    height={salesH}
                    rx="1.5"
                    fill="#3b82f6"
                  >
                    <title>
                      {d.date} — Sales: {formatRM(d.sales_sen)}
                    </title>
                  </rect>
                )}
                {d.money_received_sen > 0 && (
                  <rect
                    x={cx + 0.5}
                    y={padT + innerH - recvH}
                    width={barW}
                    height={recvH}
                    rx="1.5"
                    fill="#10b981"
                  >
                    <title>
                      {d.date} — Money Received: {formatRM(d.money_received_sen)}
                    </title>
                  </rect>
                )}
                {showLabel && (
                  <text
                    x={cx}
                    y={H - 8}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="#60758c"
                  >
                    {d.day}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

export type TrendPoint = {
  month: string;
  label: string;
  sales_sen: number;
  money_received_sen?: number;
  total_costs_sen: number;
  profit_sen: number;
};

export function MonthlySalesBarChart({ data }: { data: TrendPoint[] }) {
  const maxVal = Math.max(
    100,
    ...data.map((d) => Math.max(d.sales_sen, d.money_received_sen ?? 0)),
  );
  const hasAny = data.some((d) => d.sales_sen > 0 || (d.money_received_sen ?? 0) > 0);

  const W = 520;
  const H = 200;
  const padL = 52;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const slotW = innerW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(14, slotW * 0.36));
  const ticks = [0, 0.5, 1];

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div style={{ display: "flex", gap: 14, fontSize: "0.78rem", color: "var(--muted)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "#3b82f6" }} />
          Sales
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "#10b981" }} />
          Money Received
        </span>
      </div>

      {!hasAny ? (
        <p className="muted" style={{ padding: "24px 0" }}>
          No sales or payments recorded for this year yet.
        </p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label="12-month sales vs money received bar chart"
          style={{ display: "block", overflow: "visible" }}
        >
          {ticks.map((t) => {
            const y = padT + innerH * (1 - t);
            const valRM = Math.round((maxVal * t) / 100);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2eaf3" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#60758c">
                  RM{valRM}
                </text>
              </g>
            );
          })}

          {data.map((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const salesH = (d.sales_sen / maxVal) * innerH;
            const recv = d.money_received_sen ?? 0;
            const recvH = (recv / maxVal) * innerH;
            return (
              <g key={d.month}>
                {d.sales_sen > 0 && (
                  <rect
                    x={cx - barW - 1}
                    y={padT + innerH - salesH}
                    width={barW}
                    height={salesH}
                    rx="2"
                    fill="#3b82f6"
                  >
                    <title>
                      {d.month} — Sales: {formatRM(d.sales_sen)}
                    </title>
                  </rect>
                )}
                {recv > 0 && (
                  <rect
                    x={cx + 1}
                    y={padT + innerH - recvH}
                    width={barW}
                    height={recvH}
                    rx="2"
                    fill="#10b981"
                  >
                    <title>
                      {d.month} — Money Received: {formatRM(recv)}
                    </title>
                  </rect>
                )}
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="9.5" fill="#60758c">
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

export function SixMonthLineChart({ data }: { data: TrendPoint[] }) {
  const allVals = data.flatMap((d) => [d.sales_sen, d.total_costs_sen, d.profit_sen, 0]);
  const rawMax = Math.max(...allVals);
  const rawMin = Math.min(...allVals);
  const maxVal = rawMax === rawMin ? rawMax + 1000 : rawMax;
  const minVal = rawMin;
  const span = Math.max(100, maxVal - minVal);

  const W = 520;
  const H = 200;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const xOf = (idx: number) =>
    data.length <= 1 ? padL + innerW / 2 : padL + (idx / (data.length - 1)) * innerW;
  const yOf = (val: number) => padT + ((maxVal - val) / span) * innerH;

  const linePath = (getter: (d: TrendPoint) => number) =>
    data.map((d, i) => `${xOf(i)},${yOf(getter(d))}`).join(" ");

  const ticks = [minVal, (minVal + maxVal) / 2, maxVal];
  const zeroY = yOf(0);

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div style={{ display: "flex", gap: 14, fontSize: "0.78rem", color: "var(--muted)", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 12, height: 3, borderRadius: 2, background: "#2563eb" }} />
          Sales
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 12, height: 3, borderRadius: 2, background: "#f59e0b" }} />
          Total Costs
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 12, height: 3, borderRadius: 2, background: "#10b981" }} />
          Matched Profit
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label="6-month sales, costs and profit line chart"
        style={{ display: "block", overflow: "visible" }}
      >
        {ticks.map((v, idx) => {
          const y = yOf(v);
          const rm = Math.round(v / 100);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2eaf3" strokeWidth="1" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#60758c">
                {rm < 0 ? `-RM${Math.abs(rm)}` : `RM${rm}`}
              </text>
            </g>
          );
        })}

        {minVal < 0 && maxVal > 0 && (
          <line
            x1={padL}
            y1={zeroY}
            x2={W - padR}
            y2={zeroY}
            stroke="#94a3b8"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
        )}

        <polyline
          fill="none"
          stroke="#2563eb"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePath((d) => d.sales_sen)}
        />
        <polyline
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePath((d) => d.total_costs_sen)}
        />
        <polyline
          fill="none"
          stroke="#10b981"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePath((d) => d.profit_sen)}
        />

        {data.map((d, i) => {
          const x = xOf(i);
          return (
            <g key={d.month}>
              <circle cx={x} cy={yOf(d.sales_sen)} r="3.8" fill="#2563eb" stroke="#fff" strokeWidth="1.5">
                <title>
                  {d.month} — Sales: {formatRM(d.sales_sen)}
                </title>
              </circle>
              <circle cx={x} cy={yOf(d.total_costs_sen)} r="3.8" fill="#f59e0b" stroke="#fff" strokeWidth="1.5">
                <title>
                  {d.month} — Total Costs: {formatRM(d.total_costs_sen)}
                </title>
              </circle>
              <circle cx={x} cy={yOf(d.profit_sen)} r="3.8" fill="#10b981" stroke="#fff" strokeWidth="1.5">
                <title>
                  {d.month} — Matched Profit: {formatRM(d.profit_sen)}
                </title>
              </circle>
              <text x={x} y={H - 8} textAnchor="middle" fontSize="10" fill="#60758c">
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
