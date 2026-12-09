import { useId, useMemo, useState } from "react";
import { fittedDomain, rupeeTick, zeroBasedNiceDomain } from "../blocks/axis";
import { legendIndex, legendValue, scrubLabelAnchor } from "../blocks/scrub";
import { ScrubCrosshair, useChartScrub } from "../blocks/use-chart-scrub";
import {
  alignedPoints,
  areaSegments,
  bucketize,
  curveYAt,
  mondayOf,
  pathsForSegments,
} from "./overview-chart-path";
import {
  dailyAxisLabel,
  estimateAxisLabelWidth,
  grainShowsCompare,
  layoutAxisLabels,
  monthlyAxisLabel,
  rangeCrossesYear,
  weeklyAxisLabel,
} from "./overview-labels";
import type { OverviewOutlet, OverviewPoint, TrendGrain, TrendMetric } from "./overview-model";
import { groupOutletLines, outletDaily } from "./overview-outlet-lines";
import type { TrendSeriesId } from "./overview-readout";
import { bucketTitle, formatChartValue, readoutText } from "./overview-readout";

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
  apps = ["zomato", "swiggy"],
  outlets = [],
  showLegendDay = false,
  keepAllDayLabels = false,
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
  /** The apps that are linked. Only these get a line and a legend entry. */
  apps?: readonly ("zomato" | "swiggy")[];
  /** The selected outlets. The Outlet tab draws one line each (top 5; Others is legend-only). */
  outlets?: readonly OverviewOutlet[];
  /** Name the bucket the legend figures come from (the scrubbed one, else the newest). Off by default. */
  showLegendDay?: boolean;
  /**
   * Daily grain: label every day (a middle label that would collide moves to a second row), and
   * mark days with no stored data "no data" with the line broken there. Off by default.
   */
  keepAllDayLabels?: boolean;
}) {
  const gradId = useId();
  const partGradId = `${gradId}-part`;
  const splitLines = metric === "sales" || metric === "orders" || metric === "aov";
  // Platform: one line per linked app and no Total line (spec 3.1).
  const perApp = metric === "platform";
  // Outlet: one line per selected outlet (top 5 plotted; Others is a legend row), no Total, no last-period line.
  const perOutlet = metric === "outlet";
  const [off, setOff] = useState<Record<string, boolean>>({});
  const outletLines = useMemo(
    () => (perOutlet ? groupOutletLines(outlets, daily) : []),
    [perOutlet, outlets, daily],
  );

  const single = platform === "zomato" || platform === "swiggy" ? platform : null;
  const linked = (id: string) => id === "total" || (apps as readonly string[]).includes(id);
  const show = (id: TrendSeriesId) => {
    if (id === "compare")
      return (
        grainShowsCompare(grain, compareOff) &&
        !single &&
        !perApp &&
        !perOutlet &&
        !off.compare &&
        !(off.total && splitLines)
      );
    if (perApp) {
      if (id === "total" || !linked(id)) return false;
      if (single) return id === single;
      return !off[id];
    }
    if (!splitLines) return id === "total" && !off.total;
    if (single) return id === single;
    if (!linked(id)) return false;
    return !off[id];
  };

  const drawsLines = splitLines || perApp;
  const total = useMemo(() => valuesOf(daily, grain, metric, "total"), [daily, grain, metric]);
  const zomato = useMemo(
    () => (drawsLines ? valuesOf(daily, grain, metric, "zomato") : []),
    [daily, grain, metric, drawsLines],
  );
  const swiggy = useMemo(
    () => (drawsLines ? valuesOf(daily, grain, metric, "swiggy") : []),
    [daily, grain, metric, drawsLines],
  );
  const compare = useMemo(
    () =>
      grainShowsCompare(grain, compareOff) && compareDaily && compareDaily.length > 0
        ? valuesOf(compareDaily, grain, metric, "total")
        : [],
    [compareDaily, compareOff, grain, metric],
  );
  const outletBuckets = useMemo(() => {
    const map = new Map<string, ReturnType<typeof bucketize>>();
    if (!perOutlet) return map;
    for (const line of outletLines) {
      map.set(line.id, bucketize(outletDaily(daily, line.memberIds), grain, metric));
    }
    return map;
  }, [perOutlet, outletLines, daily, grain, metric]);
  const bucketsOf = (id: string) =>
    id === "total"
      ? total
      : id === "zomato"
        ? zomato
        : id === "swiggy"
          ? swiggy
          : id === "compare"
            ? compare
            : (outletBuckets.get(id) ?? []);

  // The x axis follows the current period's buckets (Platform has no Total, but the same buckets).
  const series = total;
  const keepAll = keepAllDayLabels && grain === "day";
  const width = narrow ? 330 : 910;
  const top = 14;
  const baseline = 216;
  const plottedOutlet = perOutlet
    ? outletLines.filter((line) => line.plotted && !off[line.id])
    : [];
  const othersLine = perOutlet ? outletLines.find((line) => !line.plotted) : undefined;
  // The y-axis is fitted only to the plotted outlet lines: Others is excluded.
  const visibleValues = perOutlet
    ? plottedOutlet.flatMap((line) => (outletBuckets.get(line.id) ?? []).map((item) => item.value))
    : [
        ...(show("total") ? total.map((item) => item.value) : []),
        ...(show("zomato") ? zomato.map((item) => item.value) : []),
        ...(show("swiggy") ? swiggy.map((item) => item.value) : []),
        ...(show("compare") ? compare.map((item) => item.value) : []),
      ];
  // Additive metrics (sales, orders) start at zero. AOV is not additive: fit its own range.
  const fitted = metric === "aov" && visibleValues.length > 0;
  const domain = fitted
    ? fittedDomain(visibleValues)
    : zeroBasedNiceDomain(Math.max(0, ...visibleValues));
  const tickStep = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
  const tickLabel = (value: number) =>
    metric === "orders" ? String(Math.round(value)) : rupeeTick(value, tickStep);
  const tickLabels = domain.ticks.map(tickLabel);
  // The y-axis gutter grows to its longest label so a label never meets a line or the edge.
  const longestTick = Math.max(
    0,
    ...tickLabels.map((label) => estimateAxisLabelWidth({ primary: label, secondary: null })),
  );
  const left = Math.max(narrow ? 40 : 58, Math.ceil(longestTick) + 18);
  const right = width - (narrow ? 16 : 24);
  const xs = series.map((_, i) => {
    if (series.length === 1) return (left + right) / 2;
    return left + ((right - left) * i) / (series.length - 1);
  });
  const span = domain.max - domain.min;
  const yOf = (value: number) =>
    span <= 0 ? baseline : baseline - ((value - domain.min) / span) * (baseline - top);
  const from = series[0]?.start ?? asOf;
  const to = series[series.length - 1]?.end ?? asOf;
  const withYear = rangeCrossesYear(from, to);

  const pointsFor = (buckets: typeof total) => alignedPoints(buckets, xs, yOf);

  const pathFor = (buckets: typeof total, parts = true) => {
    const pts = pointsFor(buckets);
    // Break the line at days with no stored data instead of joining across them.
    const runs: (typeof pts)[] = [];
    let run: typeof pts = [];
    pts.forEach((item, index) => {
      if (keepAll && buckets[index]?.missing) {
        if (run.length > 0) runs.push(run);
        run = [];
        return;
      }
      run.push(item);
    });
    if (run.length > 0) runs.push(run);
    return runs.flatMap((items) =>
      pathsForSegments(
        areaSegments(
          items.map((item) => item.x),
          items.map((item) => item.y),
          baseline,
          parts ? items.map((item) => item.part) : items.map(() => false),
        ),
        baseline,
      ),
    );
  };

  const drawn = perOutlet
    ? plottedOutlet.map((line) => ({ id: line.id, label: line.name, color: line.color }))
    : SERIES.filter((item) => show(item.id) && (item.id === "total" || drawsLines));
  const showCompare = show("compare");
  // One dot per drawn line (and the last-period line), riding the painted curve.
  const dotLines = [
    ...drawn.map((item) => ({ id: item.id as TrendSeriesId, color: item.color })),
    ...(showCompare ? [{ id: "compare" as TrendSeriesId, color: "var(--owner-accent)" }] : []),
  ];
  const curves = dotLines.map((line) => {
    const pts = pointsFor(bucketsOf(line.id));
    const xsOf = pts.map((item) => item.x);
    const ysOf = pts.map((item) => item.y);
    return { pts, segments: areaSegments(xsOf, ysOf, baseline) };
  });
  const lineYAt = (index: number, at: number) => {
    const curve = curves[index];
    return curve ? curveYAt(curve.pts, curve.segments, at) : null;
  };

  const scrub = useChartScrub({
    count: series.length,
    width,
    xs,
    left,
    right,
    lines: dotLines.length,
    lineYAt,
  });
  const active = scrub.hover != null && series[scrub.hover] ? scrub.hover : null;

  const toggle = (id: string) => {
    if (single && id !== single && id !== "compare") return;
    setOff((current) => {
      const next = { ...current, [id]: !current[id] };
      if (perOutlet) {
        if (!outletLines.some((line) => line.plotted && line.id === id)) return current;
        const plotted = outletLines.filter((line) => line.plotted);
        if (plotted.every((line) => next[line.id])) return current;
        return next;
      }
      const ids = perApp ? SERIES.filter((item) => item.id !== "total") : SERIES;
      if (
        drawsLines &&
        !single &&
        id !== "compare" &&
        ids.every((item) => !linked(item.id) || next[item.id])
      )
        return current;
      if (!drawsLines && next.total) return current;
      return next;
    });
  };

  const compareLegend = compareRangeLabel
    ? `Last period (${compareRangeLabel.replace(/^vs\s/, "")})`
    : "Last period";
  const settled = (index: number) => series[index]?.part === false;
  const figureFor = (id: string) => {
    const values = bucketsOf(id).map((item) => item.value);
    return legendValue(values, active, id === "compare" ? undefined : settled);
  };
  const compareBucket = active != null ? compare[active] : undefined;
  const compareName = compareBucket
    ? `Last period (${bucketTitle({ start: compareBucket.start, end: compareBucket.end, part: false, withYear })})`
    : compareLegend;

  const titleAt = (index: number) => {
    const item = series[index];
    return item
      ? bucketTitle({
          start: grain === "week" ? mondayOf(item.start) : item.start,
          end: item.end,
          part: item.part,
          withYear,
        })
      : "";
  };
  const label = active != null ? titleAt(active) : null;
  const labelX = active != null ? scrub.lastAt.current || (xs[active] ?? left) : left;
  const labelAnchor = scrubLabelAnchor(
    labelX,
    label ? estimateAxisLabelWidth({ primary: label, secondary: null }) : 0,
    { left, right },
  );
  const heard =
    active != null
      ? readoutText({
          title: titleAt(active),
          rows: [
            ...drawn.map((item) => ({
              name: item.label,
              value: formatChartValue(bucketsOf(item.id)[active]?.value ?? null, metric),
            })),
            ...(othersLine
              ? [
                  {
                    name: othersLine.name,
                    value: formatChartValue(
                      bucketsOf(othersLine.id)[active]?.value ?? null,
                      metric,
                    ),
                  },
                ]
              : []),
            ...(showCompare
              ? [
                  {
                    name: compareName,
                    value: formatChartValue(compare[active]?.value ?? null, metric),
                  },
                ]
              : []),
          ],
        })
      : "";

  const axisLabels = series.map((item) =>
    grain === "day"
      ? keepAll && item.missing
        ? {
            primary: narrow
              ? item.label.slice(8).replace(/^0/, "")
              : dailyAxisLabel(item.label, { narrow, withYear }).primary,
            secondary: "no data",
          }
        : dailyAxisLabel(item.label, { narrow, withYear })
      : grain === "week"
        ? weeklyAxisLabel(mondayOf(item.start), {
            part: item.part === "week",
            withYear,
            toInclusive: item.end,
          })
        : monthlyAxisLabel(item.start.slice(0, 7), { asOf, toInclusive: item.end }),
  );
  const placedLabels = layoutAxisLabels(axisLabels, xs, keepAll ? { keepAll: true } : {});
  const secondRow = placedLabels.some((item) => item.row === 1);
  const height = secondRow ? 290 : 262;
  const legendSeries = perOutlet
    ? outletLines.map((line) => ({
        id: line.id,
        label: line.name,
        color: line.color,
        plotted: line.plotted,
      }))
    : SERIES.filter((item) => {
        if (!drawsLines) return item.id === "total";
        if (single) return item.id === single;
        if (perApp) return item.id !== "total" && linked(item.id);
        return linked(item.id);
      });

  return (
    <div className="trend-block">
      {series.length > 0 ? (
        <fieldset className="leg" data-testid="chart-legend">
          <legend className="sr-only">Trends legend</legend>
          {showLegendDay ? (
            <p className="owner-scrub-day" data-testid="legend-day">
              {(() => {
                // titleAt can be a full label with a weekday ("1 Dec 2026 · Tue"); keep the date.
                const at = legendIndex(
                  bucketsOf(legendSeries[0]?.id ?? "total").map((item) => item.value),
                  active,
                  settled,
                );
                return at == null ? "" : titleAt(at).split(" · ")[0];
              })()}
            </p>
          ) : null}
          {legendSeries.map((item) => {
            const value = (
              <span className="owner-scrub-value" data-testid="scrub-value">
                {formatChartValue(figureFor(item.id), metric)}
              </span>
            );
            if ("plotted" in item && item.plotted === false) {
              return (
                <div key={item.id} className="owner-scrub-more" data-testid="outlet-others">
                  <span className="owner-scrub-name">{item.label}</span>
                  {value}
                </div>
              );
            }
            const on = perOutlet ? !off[item.id] : show(item.id as TrendSeriesId);
            return (
              <button
                key={item.id}
                type="button"
                className={on ? "on" : "off"}
                aria-pressed={on}
                onClick={() => toggle(item.id)}
              >
                <span className="owner-scrub-name">
                  <i style={{ background: item.color, borderColor: item.color }} />
                  {item.label}
                </span>
                {value}
              </button>
            );
          })}
          {grainShowsCompare(grain, compareOff) && !single && !perApp && !perOutlet ? (
            <button
              type="button"
              className={show("compare") ? "on" : "off"}
              aria-pressed={show("compare")}
              onClick={() => toggle("compare")}
            >
              <span className="owner-scrub-name">
                <i className="dash" style={{ borderColor: "var(--owner-accent)" }} />
                {compareName}
              </span>
              <span className="owner-scrub-value" data-testid="scrub-value">
                {formatChartValue(figureFor("compare"), metric)}
              </span>
            </button>
          ) : null}
          <p className="owner-scrub-hint" data-testid="legend-hint">
            Tap to hide/show
          </p>
        </fieldset>
      ) : null}
      <div
        className="plot"
        data-testid="chart-box"
        data-scrubbing={active != null ? "true" : "false"}
        {...scrub.boxProps({
          label: "Trends. Use the arrow keys to move between periods, Escape to let go.",
          valueText: heard || undefined,
        })}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          focusable="false"
          {...scrub.svgProps}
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
          {domain.ticks.map((tick, i) => {
            const y = yOf(tick);
            return (
              <g key={`${tick}-${i}`}>
                <line
                  x1={left}
                  x2={right}
                  y1={y}
                  y2={y}
                  stroke="rgb(11 27 26 / .12)"
                  strokeDasharray="3 4"
                />
                <text x={left - 14} y={y + 4} textAnchor="end" className="ax" data-testid="y-tick">
                  {tickLabels[i]}
                </text>
              </g>
            );
          })}
          {show("total") && !perApp && !perOutlet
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
          {drawn.map((item) =>
            pathFor(bucketsOf(item.id)).map((group, i) =>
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
            ),
          )}
          {showCompare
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
          {drawn.map((item) =>
            pointsFor(bucketsOf(item.id)).map((point, i) =>
              keepAll && bucketsOf(item.id)[i]?.missing ? null : (
                <circle
                  key={`${item.id}-dot-${i}`}
                  data-series={item.id}
                  cx={point.x}
                  cy={point.y}
                  r={2.2}
                  fill={item.color}
                  opacity={point.part ? 0.45 : 1}
                />
              ),
            ),
          )}
          {showCompare
            ? pointsFor(compare).map((point, i) => (
                <circle
                  key={`compare-dot-${i}`}
                  data-series="compare"
                  cx={point.x}
                  cy={point.y}
                  r={2}
                  fill="var(--owner-accent)"
                  opacity="0.7"
                />
              ))
            : null}
          {placedLabels.map((placed) => {
            const item = series[placed.index];
            if (!item) return null;
            return (
              <g key={`${item.label}-${placed.x}-${placed.index}`}>
                <text
                  x={placed.x}
                  y={placed.row === 1 ? 266 : 238}
                  textAnchor={placed.anchor}
                  className="ax"
                >
                  {placed.label.primary}
                </text>
                {placed.label.secondary ? (
                  <text
                    x={placed.x}
                    y={placed.row === 1 ? 280 : 252}
                    textAnchor={placed.anchor}
                    className={
                      item.part || placed.label.secondary.startsWith("part") ? "ax part" : "ax"
                    }
                  >
                    {placed.label.secondary}
                  </text>
                ) : null}
              </g>
            );
          })}
          <ScrubCrosshair
            scrub={scrub}
            top={top}
            bottom={baseline}
            label={label}
            labelAnchor={labelAnchor}
            lines={dotLines}
            lineYAt={lineYAt}
          />
        </svg>
        <span className="sr-only" aria-live="polite" data-testid="chart-heard">
          {heard}
        </span>
      </div>
    </div>
  );
}
