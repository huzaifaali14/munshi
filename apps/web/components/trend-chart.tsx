"use client";

import { useId, useState } from "react";
import { CURRENCY_EXPONENTS, formatMoney } from "@munshi/contracts";

export interface TrendPoint {
  month: string; // YYYY-MM
  income_minor: number;
  net_expense_minor: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]!;

/** Compact axis figure in major units: 250k, 1.2M. */
function short(minor: number, currency: string): string {
  const major = minor / 10 ** (CURRENCY_EXPONENTS[currency] ?? 2);
  const abs = Math.abs(major);
  if (abs >= 1_000_000) return `${+(major / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${+(major / 1_000).toFixed(1)}k`;
  return String(Math.round(major));
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const n = value / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// Colors are categorical slots 1 and 2 of the validated reference palette; text uses ink tokens, never series colors.
const css = `
.trend-root{--surface:#fcfcfb;--ink:#0b0b0b;--ink-2:#52514e;--muted:#898781;--grid:#e1e0d9;--base:#c3c2b7;--income:#2a78d6;--spend:#eb6834;--ring:rgba(11,11,11,.10)}
/* The app is light-only today; dark values are ready for when it gains a theme switch (data-theme="dark"). */
:root[data-theme="dark"] .trend-root{--surface:#1a1a19;--ink:#f0efec;--ink-2:#c3c2b7;--grid:#2c2c2a;--base:#383835;--income:#3987e5;--spend:#d95926;--ring:rgba(255,255,255,.10)}
.trend-root{background:var(--surface);color:var(--ink);border:1px solid var(--ring);border-radius:8px;padding:16px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.trend-root .hit{fill:transparent}.trend-root .bars:hover .hit,.trend-root .bars:focus .hit{fill:var(--grid);opacity:.5}
.trend-root .bars:focus{outline:none}
@media (forced-colors: active){.trend-root rect.bar{stroke:CanvasText;fill:Canvas}}
`;

export function TrendChart({ currency, points }: { currency: string; points: TrendPoint[] }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const W = 640;
  const H = 240;
  const pad = { l: 44, r: 8, t: 8, b: 26 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...points.flatMap((p) => [p.income_minor, p.net_expense_minor])));
  const y = (v: number) => pad.t + innerH - (Math.max(0, v) / max) * innerH;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.min(28, slot * 0.32);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const hovered = active != null ? points[active] : null;

  return (
    <figure className="trend-root" aria-labelledby={titleId}>
      <style>{css}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <figcaption id={titleId} style={{ fontSize: 14, fontWeight: 600 }}>
          Income and spending by month ({currency})
        </figcaption>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 12, color: "var(--ink-2)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <i style={{ width: 10, height: 10, borderRadius: 2, background: "var(--income)", display: "inline-block" }} /> Income
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <i style={{ width: 10, height: 10, borderRadius: 2, background: "var(--spend)", display: "inline-block" }} /> Spent (net of refunds)
          </span>
          <button
            type="button"
            onClick={() => setAsTable(!asTable)}
            style={{ border: "1px solid var(--ring)", borderRadius: 6, padding: "2px 8px", background: "transparent", color: "var(--ink)", fontSize: 12, cursor: "pointer" }}
          >
            {asTable ? "Show chart" : "Show table"}
          </button>
        </div>
      </div>

      {asTable ? (
        <table style={{ width: "100%", marginTop: 12, fontSize: 13, borderCollapse: "collapse" }}>
          <thead style={{ color: "var(--ink-2)", textAlign: "right" }}>
            <tr>
              <th style={{ textAlign: "left", fontWeight: 500, padding: "4px 0" }}>Month</th>
              <th style={{ fontWeight: 500 }}>Income</th>
              <th style={{ fontWeight: 500 }}>Spent</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month} style={{ borderTop: "1px solid var(--grid)", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                <td style={{ textAlign: "left", padding: "4px 0" }}>
                  {monthLabel(p.month)} {p.month.slice(0, 4)}
                </td>
                <td>{formatMoney(p.income_minor, currency)}</td>
                <td>{formatMoney(p.net_expense_minor, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div style={{ position: "relative", marginTop: 8 }}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Income and spending by month in ${currency}`} style={{ width: "100%", height: "auto", display: "block" }}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--base)" : "var(--grid)"} strokeWidth={1} />
                <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">
                  {short(t, currency)}
                </text>
              </g>
            ))}
            {points.map((p, i) => {
              const cx = pad.l + slot * i + slot / 2;
              const bars = [
                { v: p.income_minor, x: cx - barW - 1, fill: "var(--income)" },
                { v: p.net_expense_minor, x: cx + 1, fill: "var(--spend)" },
              ];
              return (
                <g
                  key={p.month}
                  className="bars"
                  tabIndex={0}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${monthLabel(p.month)}: income ${formatMoney(p.income_minor, currency)}, spent ${formatMoney(p.net_expense_minor, currency)}`}
                >
                  <rect className="hit" x={cx - slot / 2} y={pad.t} width={slot} height={innerH} />
                  {bars.map((b, k) =>
                    b.v > 0 ? (
                      <path
                        key={k}
                        className="bar"
                        fill={b.fill}
                        // 4px rounded data end, square at the baseline
                        d={`M${b.x},${y(0)} V${y(b.v) + 4} Q${b.x},${y(b.v)} ${b.x + 4},${y(b.v)} H${b.x + barW - 4} Q${b.x + barW},${y(b.v)} ${b.x + barW},${y(b.v) + 4} V${y(0)} Z`}
                      />
                    ) : null,
                  )}
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">
                    {monthLabel(p.month)}
                  </text>
                </g>
              );
            })}
          </svg>
          {hovered && (
            <div
              role="status"
              style={{
                position: "absolute",
                top: 0,
                left: `${((pad.l + slot * (active! + 0.5)) / W) * 100}%`,
                transform: `translateX(${active! > points.length / 2 ? "-105%" : "5%"})`,
                background: "var(--surface)",
                border: "1px solid var(--ring)",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 12,
                pointerEvents: "none",
                boxShadow: "0 2px 8px rgba(0,0,0,.12)",
                whiteSpace: "nowrap",
              }}
            >
              <div style={{ fontWeight: 600 }}>
                {monthLabel(hovered.month)} {hovered.month.slice(0, 4)}
              </div>
              <div style={{ color: "var(--ink-2)" }}>Income {formatMoney(hovered.income_minor, currency)}</div>
              <div style={{ color: "var(--ink-2)" }}>Spent {formatMoney(hovered.net_expense_minor, currency)}</div>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
