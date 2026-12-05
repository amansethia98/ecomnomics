import { useId, useMemo } from "react";
import { areaSegments, bucketize, pathsForSegments } from "./overview-chart-path";
import type { OverviewPoint, TrendGrain, TrendMetric } from "./overview-model";
import { axisMax, shortRupee } from "./overview-model";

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
  const partGradId = `${gradId}-part`;
  const series = useMemo(() => bucketize(daily, grain, metric), [daily, grain, metric]);

  const width = narrow ? 330 : 910;
  const height = 262;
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
  const parts = series.map((item) => item.part !== false);
  const groups = pathsForSegments(areaSegments(xs, ys, baseline, 0.18, parts), baseline);
  const xLabels = series.map((item, i) => {
    if (narrow && series.length > 5 && i % 2 === 1) return null;
    return {
      x: xs[i] ?? 0,
      text: dayLabel(item.label, narrow),
      part: item.part,
    };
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
          <linearGradient id={partGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--owner-accent)" stopOpacity="0.08" />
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
        {groups.map((group, i) =>
          group.fill ? (
            <path
              key={`fill-${i}`}
              d={group.fill}
              fill={`url(#${group.part ? partGradId : gradId})`}
              className={group.part ? "part" : undefined}
            />
          ) : null,
        )}
        {groups.map((group, i) =>
          group.line ? (
            <path
              key={`line-${i}`}
              d={group.line}
              fill="none"
              stroke="var(--owner-accent)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeOpacity={group.part ? 0.4 : 1}
              className={group.part ? "part" : undefined}
            />
          ) : null,
        )}
        {xLabels.map((item, i) =>
          item ? (
            <g key={`${item.text}-${item.x}-${i}`}>
              <text x={item.x} y="238" textAnchor="middle" className="ax">
                {item.text}
              </text>
              {item.part ? (
                <text x={item.x} y="252" textAnchor="middle" className="ax part">
                  {item.part === "month" ? "part month" : "part week"}
                </text>
              ) : null}
            </g>
          ) : null,
        )}
      </svg>
    </div>
  );
}
