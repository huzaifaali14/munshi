"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CURRENCY_EXPONENTS, formatMoney } from "@munshi/contracts";
import { Button } from "./ui";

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

export function TrendChart({ currency, points }: { currency: string; points: TrendPoint[] }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  // Drawn at the container's real width, so labels keep their size on phones and wide screens.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(240, Math.round(entry!.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [asTable]);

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
    <figure className="rounded-lg border bg-surface p-5" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <figcaption id={titleId} className="text-base font-semibold tracking-[-0.01em]">
          Income and spending by month <span className="font-normal text-ink-subtle">{currency}</span>
        </figcaption>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <i className="size-2.5 rounded-[2px] bg-chart-income" /> Income
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="size-2.5 rounded-[2px] bg-chart-spend" /> Spent (net of refunds)
          </span>
          <Button size="sm" onClick={() => setAsTable(!asTable)}>
            {asTable ? "Show chart" : "Show table"}
          </Button>
        </div>
      </div>

      {asTable ? (
        <table className="mt-4 w-full border-collapse text-sm">
          <thead className="text-right text-xs text-ink-muted">
            <tr>
              <th className="py-2 text-left font-medium">Month</th>
              <th className="font-medium">Income</th>
              <th className="font-medium">Spent</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month} className="border-t text-right tabular-nums">
                <td className="py-2 text-left">
                  {monthLabel(p.month)} {p.month.slice(0, 4)}
                </td>
                <td>{formatMoney(p.income_minor, currency)}</td>
                <td>{formatMoney(p.net_expense_minor, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div ref={box} className="relative mt-4">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Income and spending by month in ${currency}`} className="block h-auto w-full">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "stroke-control" : "stroke-line"} strokeWidth={1} />
                <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} className="fill-ink-subtle">
                  {short(t, currency)}
                </text>
              </g>
            ))}
            {points.map((p, i) => {
              const cx = pad.l + slot * i + slot / 2;
              const bars = [
                { v: p.income_minor, x: cx - barW - 1, cls: "fill-chart-income" },
                { v: p.net_expense_minor, x: cx + 1, cls: "fill-chart-spend" },
              ];
              return (
                <g
                  key={p.month}
                  className="group outline-none"
                  tabIndex={0}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${monthLabel(p.month)}: income ${formatMoney(p.income_minor, currency)}, spent ${formatMoney(p.net_expense_minor, currency)}`}
                >
                  <rect className="fill-surface-hover opacity-0 group-hover:opacity-60 group-focus:opacity-60" x={cx - slot / 2} y={pad.t} width={slot} height={innerH} />
                  {bars.map((b, k) =>
                    b.v > 0 ? (
                      <path
                        key={k}
                        className={`${b.cls} forced-colors:fill-[CanvasText]`}
                        // 4px rounded data end, square at the baseline
                        d={`M${b.x},${y(0)} V${y(b.v) + 4} Q${b.x},${y(b.v)} ${b.x + 4},${y(b.v)} H${b.x + barW - 4} Q${b.x + barW},${y(b.v)} ${b.x + barW},${y(b.v) + 4} V${y(0)} Z`}
                      />
                    ) : null,
                  )}
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} className="fill-ink-subtle">
                    {monthLabel(p.month)}
                  </text>
                </g>
              );
            })}
          </svg>
          {hovered && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 rounded-md border bg-surface px-3 py-2 text-xs whitespace-nowrap shadow-overlay"
              style={{
                left: `${((pad.l + slot * (active! + 0.5)) / W) * 100}%`,
                transform: `translateX(${active! >= points.length / 2 ? "-105%" : "5%"})`,
              }}
            >
              <div className="font-semibold">
                {monthLabel(hovered.month)} {hovered.month.slice(0, 4)}
              </div>
              <div className="text-ink-muted tabular-nums">Income {formatMoney(hovered.income_minor, currency)}</div>
              <div className="text-ink-muted tabular-nums">Spent {formatMoney(hovered.net_expense_minor, currency)}</div>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
