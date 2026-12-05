import { useId, useMemo, useState } from "react";
import { areaSegments, bucketize, mondayOf, pathsForSegments } from "./overview-chart-path";
import {
  dailyAxisLabel,
  monthlyAxisLabel,
  rangeCrossesYear,
  thinAxisIndexes,
  weeklyAxisLabel,
} from "./overview-labels";
import type { OverviewPoint, TrendGrain, TrendMetric } from "./overview-model";
import { axisMax, shortRupee } from "./overview-model";
import type { ScrubPoint, TrendSeriesId } from "./overview-scrub";
import { buildTrendTooltip, formatTooltipText, nearestIndex, placeTooltip } from "./overview-scrub";

const SERIES: { id: Exclude<TrendSeriesId, "compare">; label: string; color: string }[] = [
  { id: "total", label: "Total", color: "var(--owner-accent)" },
  { id: "zomato", label: "Zomato", color: "var(--owner-zomato)" },
  { id: "swiggy", label: "Swiggy", color: "var(--owner-swiggy)" },
];

function asSeries(
  daily: readonly OverviewPoint[],
  id: "total" | "zomato" | "swiggy",
): OverviewPoint[] {
  return daily.map((point) => {
    if (id === "total") return point;
    const part = point[id];
    return { ...point, salesPaise: part.salesPaise, orders: part.orders };
  });
}

function valuesOf(
  daily: readonly OverviewPoint[],
  grain: TrendGrain,
  metric: TrendMetric,
  id: "total" | "zomato" | "swiggy",
) {
  return bucketize(asSeries(daily, id), grain, metric);
}

export function OverviewChart({
  daily,
  compareDaily,
  metric,
  grain,
  narrow,
  asOf,
  compareOff,
  platform = "all",
  compareRangeLabel,
}: {
  daily: readonly OverviewPoint[];
  compareDaily?: readonly OverviewPoint[];
  metric: TrendMetric;
  grain: TrendGrain;
  narrow: boolean;
  asOf: string;
  compareOff: boolean;
  platform?: "all" | "zomato" | "swiggy";
  compareRangeLabel?: string;
}) {
  const gradId = useId();
  const partGradId = `${gradId}-part`;
  const splitLines = metric === "sales" || metric === "orders" || metric === "aov";
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState<number | null>(null);

  const single = platform === "zomato" || platform === "swiggy" ? platform : null;
  const show = (id: TrendSeriesId) => {
    if (id === "compare") return !compareOff && !single && !off.compare && !off.total;
    if (!splitLines) return id === "total" && !off.total;
    if (single) return id === single;
    return !off[id];
  };

  const total = useMemo(() => valuesOf(daily, grain, metric, "total"), [daily, grain, metric]);
  const zomato = useMemo(
    () => (splitLines ? valuesOf(daily, grain, metric, "zomato") : []),
    [daily, grain, metric, splitLines],
  );
  const swiggy = useMemo(
    () => (splitLines ? valuesOf(daily, grain, metric, "swiggy") : []),
    [daily, grain, metric, splitLines],
  );
  const compare = useMemo(
    () =>
      !compareOff && compareDaily && compareDaily.length > 0
        ? valuesOf(compareDaily, grain, metric, "total")
        : [],
    [compareDaily, compareOff, grain, metric],
  );

  const series = total;
  const width = narrow ? 330 : 910;
  const height = 262;
  const left = narrow ? 40 : 58;
  const right = width - (narrow ? 16 : 24);
  const top = 14;
  const baseline = 216;
  const visibleValues = [
    ...(show("total") ? total.map((item) => item.value) : []),
    ...(show("zomato") ? zomato.map((item) => item.value) : []),
    ...(show("swiggy") ? swiggy.map((item) => item.value) : []),
    ...(show("compare") ? compare.map((item) => item.value) : []),
  ];
  const max = axisMax(Math.max(0, ...visibleValues));
  const ticks = 4;
  const xs = series.map((_, i) => {
    if (series.length === 1) return (left + right) / 2;
    return left + ((right - left) * i) / (series.length - 1);
  });
  const yOf = (value: number) =>
    max === 0 ? baseline : baseline - (value / max) * (baseline - top);
  const from = series[0]?.start ?? asOf;
  const to = series[series.length - 1]?.end ?? asOf;
  const withYear = rangeCrossesYear(from, to);
  const plotWidth = right - left;
  const labelWidth = narrow ? (grain === "day" ? 22 : 48) : grain === "day" ? 42 : 72;
  const shownLabels = new Set(thinAxisIndexes(series.length, plotWidth, labelWidth));

  const pointsFor = (buckets: typeof total) =>
    buckets.map((item, i) => ({ x: xs[i] ?? 0, y: yOf(item.value), part: item.part !== false }));

  const pathFor = (buckets: typeof total, parts = true) => {
    const pts = pointsFor(buckets);
    return pathsForSegments(
      areaSegments(
        pts.map((item) => item.x),
        pts.map((item) => item.y),
        baseline,
        0.18,
        parts ? pts.map((item) => item.part) : pts.map(() => false),
      ),
      baseline,
    );
  };

  const scrubPoints: ScrubPoint[] = series.map((item, i) => ({
    labelDate: grain === "week" ? mondayOf(item.start) : item.start,
    endDate: grain === "week" ? /* sunday */ item.end : item.end,
    part: item.part,
    total: total[i]?.value ?? null,
    zomato: zomato[i]?.value ?? null,
    swiggy: swiggy[i]?.value ?? null,
    compare: compare[i]?.value ?? null,
    compareDate: compare[i]
      ? grain === "week"
        ? mondayOf(compare[i]!.start)
        : compare[i]!.start
      : null,
    compareEndDate: compare[i]?.end ?? null,
  }));
  // Weekly tooltip should use Mon–Sun. mondayOf(start) + end might be last present day.
  if (grain === "week") {
    for (const point of scrubPoints) {
      // endDate stays the bucket end; title uses labelDate..endDate. Use Mon–Sun for title.
      const monday = point.labelDate;
      const sunday = new Date(`${monday}T00:00:00Z`);
      sunday.setUTCDate(sunday.getUTCDate() + 6);
      point.endDate = sunday.toISOString().slice(0, 10);
    }
  }

  const visibleIds = (["total", "zomato", "swiggy", "compare"] as const).filter((id) => show(id));
  const tooltip =
    active != null && scrubPoints[active]
      ? buildTrendTooltip({
          point: scrubPoints[active]!,
          grain,
          metric,
          visible: visibleIds,
          compareOff,
          withYear,
        })
      : null;
  const tipBox =
    tooltip && active != null ? placeTooltip(xs[active] ?? 0, width, narrow ? 168 : 200) : null;

  const onMove = (clientX: number, currentTarget: Element) => {
    const box = currentTarget.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * width;
    const next = nearestIndex(xs, x);
    setActive((current) => (current === next ? current : next));
  };

  const toggle = (id: string) => {
    if (single && id !== single && id !== "compare") return;
    setOff((current) => {
      const next = { ...current, [id]: !current[id] };
      if (splitLines && !single && SERIES.every((item) => next[item.id])) return current;
      if (!splitLines && next.total) return current;
      return next;
    });
  };

  const compareLegend = compareRangeLabel
    ? `Last period (${compareRangeLabel.replace(/^vs\s/, "")})`
    : "Last period";

  return (
    <div className="trend-block">
      {splitLines ? (
        <fieldset className="leg">
          <legend className="sr-only">Trends legend</legend>
          {(single ? SERIES.filter((item) => item.id === single) : SERIES).map((item) => (
            <button
              key={item.id}
              type="button"
              className={show(item.id) ? "on" : "off"}
              aria-pressed={show(item.id)}
              onClick={() => toggle(item.id)}
            >
              <i style={{ background: item.color }} />
              {item.label}
            </button>
          ))}
          {!compareOff && !single ? (
            <button
              type="button"
              className={show("compare") ? "on" : "off"}
              aria-pressed={show("compare")}
              onClick={() => toggle("compare")}
            >
              <i className="dash" style={{ borderColor: "var(--owner-accent)" }} />
              {compareLegend}
            </button>
          ) : null}
        </fieldset>
      ) : null}
      <div className="plot">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Trends"
          tabIndex={series.length > 0 ? 0 : undefined}
          style={{ touchAction: "pan-y" }}
          onPointerMove={(event) => onMove(event.clientX, event.currentTarget)}
          onPointerDown={(event) => onMove(event.clientX, event.currentTarget)}
          onPointerLeave={() => setActive(null)}
          onKeyDown={(event) => {
            if (series.length === 0) return;
            const keys: Record<string, number> = {
              ArrowRight: (active ?? -1) + 1,
              ArrowDown: (active ?? -1) + 1,
              ArrowLeft: (active ?? series.length) - 1,
              ArrowUp: (active ?? series.length) - 1,
              Home: 0,
              End: series.length - 1,
            };
            if (event.key === "Escape") {
              setActive(null);
              return;
            }
            const next = keys[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setActive(Math.min(series.length - 1, Math.max(0, next)));
          }}
          onBlur={() => setActive(null)}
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
          {show("total")
            ? pathFor(total).map((group, i) =>
                group.fill ? (
                  <path
                    key={`fill-${i}`}
                    d={group.fill}
                    fill={`url(#${group.part ? partGradId : gradId})`}
                    className={group.part ? "part" : undefined}
                  />
                ) : null,
              )
            : null}
          {SERIES.filter((item) => show(item.id) && (item.id === "total" || splitLines)).map(
            (item) => {
              const buckets = item.id === "total" ? total : item.id === "zomato" ? zomato : swiggy;
              return pathFor(buckets).map((group, i) =>
                group.line ? (
                  <path
                    key={`${item.id}-line-${i}`}
                    d={group.line}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={item.id === "total" ? 2.4 : 1.8}
                    strokeLinecap="round"
                    strokeOpacity={group.part ? 0.4 : 1}
                    className={group.part ? "part" : undefined}
                  />
                ) : null,
              );
            },
          )}
          {show("compare")
            ? pathFor(compare, false).map((group, i) =>
                group.line ? (
                  <path
                    key={`compare-${i}`}
                    d={group.line}
                    fill="none"
                    stroke="var(--owner-accent)"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeDasharray="5 4"
                    strokeOpacity="0.85"
                  />
                ) : null,
              )
            : null}
          {SERIES.filter((item) => show(item.id) && (item.id === "total" || splitLines)).map(
            (item) => {
              const buckets = item.id === "total" ? total : item.id === "zomato" ? zomato : swiggy;
              return pointsFor(buckets).map((point, i) => (
                <circle
                  key={`${item.id}-dot-${i}`}
                  cx={point.x}
                  cy={point.y}
                  r={2.2}
                  fill={item.color}
                  opacity={point.part ? 0.45 : 1}
                />
              ));
            },
          )}
          {show("compare")
            ? pointsFor(compare).map((point, i) => (
                <circle
                  key={`compare-dot-${i}`}
                  cx={point.x}
                  cy={point.y}
                  r={2}
                  fill="var(--owner-accent)"
                  opacity="0.7"
                />
              ))
            : null}
          {series.map((item, i) => {
            if (!shownLabels.has(i)) return null;
            const x = xs[i] ?? 0;
            const label =
              grain === "day"
                ? dailyAxisLabel(item.label, { narrow, withYear })
                : grain === "week"
                  ? weeklyAxisLabel(mondayOf(item.start), { part: item.part === "week", withYear })
                  : monthlyAxisLabel(item.start.slice(0, 7), { asOf });
            const anchor =
              i === 0 && series.length > 1 ? "start" : i === series.length - 1 ? "end" : "middle";
            return (
              <g key={`${item.label}-${x}-${i}`}>
                <text x={x} y="238" textAnchor={anchor} className="ax">
                  {label.primary}
                </text>
                {label.secondary ? (
                  <text
                    x={x}
                    y="252"
                    textAnchor={anchor}
                    className={item.part || label.secondary.startsWith("part") ? "ax part" : "ax"}
                  >
                    {label.secondary}
                  </text>
                ) : null}
              </g>
            );
          })}
          {active != null && xs[active] != null ? (
            <g className="crosshair">
              <line
                x1={xs[active]}
                x2={xs[active]}
                y1={top}
                y2={baseline}
                stroke="rgb(11 27 26 / .45)"
                strokeWidth="1"
                shapeRendering="crispEdges"
              />
              {SERIES.filter((item) => show(item.id) && (item.id === "total" || splitLines)).map(
                (item) => {
                  const buckets =
                    item.id === "total" ? total : item.id === "zomato" ? zomato : swiggy;
                  const value = buckets[active]?.value;
                  if (value == null) return null;
                  return (
                    <circle
                      key={`hover-${item.id}`}
                      cx={xs[active]}
                      cy={yOf(value)}
                      r={4}
                      fill={item.color}
                      stroke="rgb(255 255 255)"
                      strokeWidth="1.5"
                    />
                  );
                },
              )}
              {show("compare") && compare[active] ? (
                <circle
                  cx={xs[active]}
                  cy={yOf(compare[active]!.value)}
                  r={3.5}
                  fill="var(--owner-accent)"
                  stroke="rgb(255 255 255)"
                  strokeWidth="1.5"
                />
              ) : null}
            </g>
          ) : null}
        </svg>
        {tooltip && tipBox ? (
          <div
            className={`chart-tip align-${tipBox.align}`}
            role="tooltip"
            style={{ left: tipBox.left, top: 18 }}
          >
            <div className="chart-tip-title">{tooltip.title}</div>
            {tooltip.rows.map((row) => (
              <div key={row.id} className="chart-tip-row">
                <span>{row.name}</span>
                <b>{row.value}</b>
              </div>
            ))}
            {tooltip.compare ? (
              <div className="chart-tip-row compare">
                <span>{tooltip.compare.name}</span>
                <b>{tooltip.compare.value}</b>
              </div>
            ) : null}
            <span className="sr-only">{formatTooltipText(tooltip)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
