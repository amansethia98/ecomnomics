import { useId, useMemo } from "react";
import type { OverviewPoint, TrendGrain, TrendMetric } from "./overview-model";
import { axisMax, shortRupee } from "./overview-model";

function addDays(iso: string, days: number): string {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dayLabel(iso: string, narrow: boolean): string {
  const [, month = 1, day = 1] = iso.split("-").map(Number);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return narrow ? String(day) : `${day} ${months[month - 1]}`;
}

function rupees(point: OverviewPoint, metric: TrendMetric): number {
  if (metric === "orders") return point.orders;
  if (metric === "aov")
    return point.orders === 0 ? 0 : Math.round(point.salesPaise / point.orders) / 100;
  return point.salesPaise / 100;
}

/** Catmull-Rom to cubic bezier, tension 0.18, control points clamped to the baseline. */
function areaPath(
  xs: number[],
  ys: number[],
  baseline: number,
  tension = 0.18,
): { line: string; fill: string } {
  if (xs.length === 0) return { line: "", fill: "" };
  const points = xs.map((x, i) => ({ x, y: ys[i] ?? baseline }));
  let line = `M${points[0]?.x},${points[0]?.y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    if (!p0 || !p1 || !p2 || !p3) continue;
    const c1x = p1.x + ((p2.x - p0.x) * tension) / 2;
    let c1y = p1.y + ((p2.y - p0.y) * tension) / 2;
    const c2x = p2.x - ((p3.x - p1.x) * tension) / 2;
    let c2y = p2.y - ((p3.y - p1.y) * tension) / 2;
    c1y = Math.min(baseline, c1y);
    c2y = Math.min(baseline, c2y);
    line += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const fill = last && first ? `${line} L${last.x},${baseline} L${first.x},${baseline} Z` : "";
  return { line, fill };
}

export function OverviewChart({
  daily,
  metric,
  grain,
  narrow,
}: {
  daily: readonly OverviewPoint[];
  metric: TrendMetric;
  grain: TrendGrain;
  narrow: boolean;
}) {
  const gradId = useId();
  const series = useMemo(() => {
    if (grain === "day")
      return daily.map((point) => ({ label: point.date, value: rupees(point, metric) }));
    // Weekly/monthly rebuilt from days; a part week/month is tagged later if needed.
    const buckets = new Map<
      string,
      { value: number; orders: number; sales: number; start: string; end: string }
    >();
    for (const point of daily) {
      const key =
        grain === "month"
          ? point.date.slice(0, 7)
          : addDays(point.date, -((new Date(`${point.date}T00:00:00Z`).getUTCDay() + 6) % 7));
      const current = buckets.get(key) ?? {
        value: 0,
        orders: 0,
        sales: 0,
        start: point.date,
        end: point.date,
      };
      current.sales += point.salesPaise;
      current.orders += point.orders;
      current.end = point.date;
      buckets.set(key, current);
    }
    return [...buckets.entries()].map(([key, bucket]) => ({
      label: bucket.start,
      value:
        metric === "orders"
          ? bucket.orders
          : metric === "aov"
            ? bucket.orders === 0
              ? 0
              : Math.round(bucket.sales / bucket.orders) / 100
            : bucket.sales / 100,
      part: grain === "week" ? key : undefined,
    }));
  }, [daily, grain, metric]);

  const width = narrow ? 330 : 910;
  const height = 250;
  const left = narrow ? 40 : 58;
  const right = width - (narrow ? 16 : 24);
  const top = 14;
  const baseline = 216;
  const max = axisMax(Math.max(0, ...series.map((item) => item.value)));
  const ticks = 4;
  const xs = series.map((_, i) => {
    if (series.length === 1) return (left + right) / 2;
    return left + ((right - left) * i) / (series.length - 1);
  });
  const ys = series.map((item) =>
    max === 0 ? baseline : baseline - (item.value / max) * (baseline - top),
  );
  const path = areaPath(xs, ys, baseline);
  const xLabels = series.map((item, i) => {
    if (narrow && series.length > 5 && i % 2 === 1) return null;
    return { x: xs[i] ?? 0, text: dayLabel(item.label, narrow) };
  });

  return (
    <div className="plot">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Trends"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--owner-accent)" stopOpacity="0.20" />
            <stop offset="1" stopColor="var(--owner-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const frac = i / ticks;
          const y = baseline - frac * (baseline - top);
          const label =
            metric === "orders" ? String(Math.round(max * frac)) : shortRupee(max * frac);
          return (
            <g key={i}>
              <line
                x1={left}
                x2={right}
                y1={y}
                y2={y}
                stroke="rgb(11 27 26 / .12)"
                strokeDasharray="3 4"
              />
              <text x={left - 14} y={y + 4} textAnchor="end" className="ax">
                {label}
              </text>
            </g>
          );
        })}
        {path.fill ? <path d={path.fill} fill={`url(#${gradId})`} /> : null}
        {path.line ? (
          <path
            d={path.line}
            fill="none"
            stroke="var(--owner-accent)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        ) : null}
        {xLabels.map((item) =>
          item ? (
            <text key={item.text + item.x} x={item.x} y="242" textAnchor="middle" className="ax">
              {item.text}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}
