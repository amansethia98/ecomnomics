import { formatOwnerDateRange } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useId, useMemo, useState } from "react";
import { fittedDomain, rupeeTick, zeroBasedNiceDomain } from "../blocks/axis";
import { legendIndex, legendValue, scrubLabelAnchor } from "../blocks/scrub";
import { Sized } from "../blocks/sized";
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
import { isAdsMetric, isChargeMetric, isDiscountMetric, isPctChargeMetric } from "./overview-model";
import { groupOutletLines, outletDaily } from "./overview-outlet-lines";
import type { TrendSeriesId } from "./overview-readout";
import { bucketTitle, formatChartValue, readoutText } from "./overview-readout";

/** App colours for stacked columns and their hatched caps (the same as the line colours). */
const APP_COLOR = { zomato: "var(--owner-zomato)", swiggy: "var(--owner-swiggy)" } as const;
/** Height of the hatched cap on a column with days not in yet. */
const HATCH_CAP = 14;

const SERIES: { id: Exclude<TrendSeriesId, "compare">; label: string; color: string }[] = [
  { id: "total", label: "Total", color: "var(--owner-accent)" },
  { id: "zomato", label: "Zomato", color: "var(--owner-zomato)" },
  { id: "swiggy", label: "Swiggy", color: "var(--owner-swiggy)" },
];

/**
 * Value labels that fit: the newest first, then the biggest, then the rest by size, each kept only
 * when it does not run into one already kept. Returns the kept indexes.
 */
export function thinValueLabels(
  items: readonly { index: number; x: number; width: number; value: number }[],
  gap = 4,
): Set<number> {
  const kept: { x: number; width: number }[] = [];
  const out = new Set<number>();
  if (items.length === 0) return out;
  const newest = items.reduce((a, b) => (b.index > a.index ? b : a));
  const order = [
    newest,
    ...items.filter((item) => item !== newest).sort((a, b) => b.value - a.value),
  ];
  for (const item of order) {
    const clash = kept.some(
      (other) => Math.abs(other.x - item.x) < (other.width + item.width) / 2 + gap,
    );
    if (clash) continue;
    kept.push(item);
    out.add(item.index);
  }
  return out;
}

/** A value label's width at the chart's 11px axis font (rough, a little generous). */
function valueLabelWidth(text: string): number {
  return text.length * 6.4 + 2;
}

function asSeries(
  daily: readonly OverviewPoint[],
  id: "total" | "zomato" | "swiggy",
): OverviewPoint[] {
  return daily.map((point) => {
    if (id === "total") return point;
    const part = point[id] as OverviewPoint["zomato"] & { missing?: boolean; estimated?: boolean };
    return {
      ...point,
      salesPaise: part.salesPaise,
      orders: part.orders,
      missing: part.missing,
      estimated: part.estimated,
    };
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

/** A share's axis: whole-percent ticks around the drawn values (2% when the spread is wide). */
function pctDomain(values: readonly number[]): { min: number; max: number; ticks: number[] } {
  if (values.length === 0) return { min: 0, max: 1, ticks: [0, 1] };
  const lo = Math.floor(Math.min(...values) - 0.5);
  const hi = Math.ceil(Math.max(...values) + 0.5);
  const step = hi - lo > 8 ? 2 : 1;
  // Padding below the lowest value never takes the axis under 0 when no value is negative.
  const lowest = Math.floor(lo / step) * step;
  const min = Math.min(...values) >= 0 ? Math.max(0, lowest) : lowest;
  const max = Math.max(min + step, Math.ceil(hi / step) * step);
  const ticks: number[] = [];
  for (let at = min; at <= max; at += step) ticks.push(at);
  return { min, max, ticks };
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
  evenDayLabels = false,
  legendKey,
  inlineLegend = false,
  summary,
  estimateNote,
  columnNote,
  legendKeyHatch = false,
  thinLabels = false,
  pointLabels = false,
  extraLegend = [],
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
   * Daily grain: thin day labels evenly (first and last day, plus every 2nd, 3rd, 5th or 7th day),
   * and mark days with no stored data "no data" with the line broken there. Off by default.
   */
  evenDayLabels?: boolean;
  /** Right end of the legend, e.g. "Dashed = estimated" (Charges). */
  legendKey?: string;
  /** One-row legend (name, value, key on the right), as the Charges design draws it. */
  inlineLegend?: boolean;
  /** A text summary for screen readers (Charges). */
  summary?: string;
  /** Charges: what the scrub label adds for a bucket ("≈ estimated, 4 of 7 days" / "all days settled"). */
  estimateNote?: (estimatedDays: number, days: number) => string;
  /**
   * Stacked columns ("count"): what the scrub label adds for a column whose apps have days
   * missing ("4 of 7 days so far", "Swiggy: no days yet"). Null when nothing is missing.
   */
  columnNote?: (
    parts: { app: "zomato" | "swiggy"; days: number; slots: number }[],
  ) => string | null;
  /** The legend key shows a hatched swatch (stacked columns: hatched = days not in yet). */
  legendKeyHatch?: boolean;
  /** Ads: keep only the value labels that fit (newest and biggest first), so none overlap. */
  thinLabels?: boolean;
  /** Ads: the value at each point of a line (Return on Ads). */
  pointLabels?: boolean;
  /** Legend rows with a fixed value and no line ("Swiggy · Not in yet"). */
  extraLegend?: readonly { id: string; label: string; color: string; value: string }[];
}) {
  const gradId = useId();
  const hatchId = gradId + "-hz";
  const partGradId = `${gradId}-part`;
  // Charges: ₹ draws Total plus per-app lines; the shares draw per-app lines only (a total rate
  // would jump when an app drops out). Estimated buckets are dashed into, with a hollow dot.
  const chargeMetric = isChargeMetric(metric);
  const pctMetric = isPctChargeMetric(metric);
  // Refunds: a daily-report count drawn as stacked columns, Zomato at the bottom and Swiggy on
  // top. A column with days of an app missing gets a hatched cap in that app's colour.
  const adsMetric = isAdsMetric(metric);
  const columns =
    metric === "count" ||
    metric === "discounts" ||
    metric === "ad_spend" ||
    metric === "ad_sales" ||
    metric === "ad_orders";
  const adMoney = metric === "ad_spend" || metric === "ad_sales";
  const adReturn = metric === "ad_return";
  // Discounts: ₹ per ₹100 of order value is a share drawn in rupees.
  const rupeeShare = metric === "discount_per100";
  const splitLines =
    metric === "sales" || metric === "orders" || metric === "aov" || metric === "charges";
  // Platform: one line per linked app and no Total line (spec 3.1). Discounts' average per order
  // is per app too, like its two shares.
  const perApp =
    metric === "platform" || pctMetric || columns || metric === "discount_avg" || adReturn;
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
  const evenSteps = evenDayLabels && grain === "day";
  const width = narrow ? 330 : 910;
  const top = 14;
  const baseline = 216;
  const plottedOutlet = perOutlet
    ? outletLines.filter((line) => line.plotted && !off[line.id])
    : [];
  const othersLine = perOutlet ? outletLines.find((line) => !line.plotted) : undefined;
  // The y-axis is fitted only to the plotted outlet lines: Others is excluded.
  const stackApps = (["zomato", "swiggy"] as const).filter((id) => show(id));
  const stackTotals = columns
    ? total.map((_, index) =>
        stackApps.reduce((sum, id) => {
          const value = bucketsOf(id)[index]?.value;
          return sum + (value != null && Number.isFinite(value) ? value : 0);
        }, 0),
      )
    : [];
  const visibleValues = (
    columns
      ? stackTotals
      : perOutlet
        ? plottedOutlet.flatMap((line) =>
            (outletBuckets.get(line.id) ?? []).map((item) => item.value),
          )
        : [
            ...(show("total") && !perApp ? total.map((item) => item.value) : []),
            ...(show("zomato") ? zomato.map((item) => item.value) : []),
            ...(show("swiggy") ? swiggy.map((item) => item.value) : []),
            ...(show("compare") ? compare.map((item) => item.value) : []),
          ]
  ).filter((value) => Number.isFinite(value));
  // Additive metrics (sales, orders) start at zero. AOV is not additive: fit its own range.
  // A share fits its own range with 1% ticks, never from zero.
  const fitted = (metric === "aov" || metric === "discount_avg") && visibleValues.length > 0;
  const domain = columns
    ? zeroBasedNiceDomain(Math.max(0, ...visibleValues))
    : pctMetric || adReturn
      ? pctDomain(visibleValues)
      : fitted
        ? fittedDomain(visibleValues)
        : zeroBasedNiceDomain(Math.max(0, ...visibleValues));
  const tickStep = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
  const tickLabel = (value: number) =>
    rupeeShare
      ? "₹" + String(Math.round(value))
      : adReturn
        ? String(Math.round(value)) + "×"
        : adMoney
          ? rupeeTick(value, tickStep)
          : pctMetric
            ? String(Math.round(value)) + "%"
            : metric === "discounts"
              ? rupeeTick(value, tickStep)
              : metric === "orders" || columns
                ? String(Math.round(value))
                : rupeeTick(value, tickStep);
  const tickLabels = domain.ticks.map(tickLabel);
  // The y-axis gutter grows to its longest label so a label never meets a line or the edge.
  const longestTick = Math.max(
    0,
    ...tickLabels.map((label) => estimateAxisLabelWidth({ primary: label, secondary: null })),
  );
  const left = Math.max(narrow ? 40 : 58, Math.ceil(longestTick) + 18);
  const right = width - (narrow ? 16 : 24);
  const slot = series.length > 0 ? (right - left) / series.length : 0;
  const xs = series.map((_, i) => {
    if (columns) return left + slot * (i + 0.5);
    if (series.length === 1) return (left + right) / 2;
    return left + ((right - left) * i) / (series.length - 1);
  });
  const span = domain.max - domain.min;
  const yOf = (value: number) =>
    span <= 0 ? baseline : baseline - ((value - domain.min) / span) * (baseline - top);
  const from = series[0]?.start ?? asOf;
  const to = series[series.length - 1]?.end ?? asOf;
  const withYear = rangeCrossesYear(from, to);

  const pointsFor = (buckets: typeof total) =>
    alignedPoints(buckets, xs, (value) => (Number.isFinite(value) ? yOf(value) : baseline)).map(
      (point, index) => {
        const bucket = buckets[index];
        // Ads: a part week or month (or one with days not in yet) gets a hollow dot.
        if (adsMetric)
          return {
            ...point,
            part:
              bucket != null &&
              ((bucket.part !== false && index === buckets.length - 1) ||
                (bucket.days ?? 0) < (bucket.slots ?? 0)),
          };
        return chargeMetric ? { ...point, part: bucket?.estimated === true } : point;
      },
    );

  const pathFor = (buckets: typeof total, parts = true) => {
    const pts = pointsFor(buckets);
    // Break the line at days with no stored data instead of joining across them.
    const runs: (typeof pts)[] = [];
    let run: typeof pts = [];
    pts.forEach((item, index) => {
      // A day with no value (an app with no report that day) always breaks the line.
      const gap = buckets[index]?.missing && !Number.isFinite(buckets[index]?.value ?? 0);
      if (((evenSteps || chargeMetric) && buckets[index]?.missing) || gap) {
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

  const drawnAll = perOutlet
    ? plottedOutlet.map((line) => ({ id: line.id, label: line.name, color: line.color }))
    : SERIES.filter((item) => show(item.id) && (item.id === "total" || drawsLines));
  // Columns name every shown app in the readout, but draw no line or dot.
  const drawn = drawnAll;
  const lineItems = columns ? [] : drawnAll;
  const showCompare = show("compare") && !columns;
  // One dot per drawn line (and the last-period line), riding the painted curve.
  const dotLines = [
    ...lineItems.map((item) => ({ id: item.id as TrendSeriesId, color: item.color })),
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
  // A day an app has no report for: its line breaks there and the legend says "No data".
  const gapAt = (id: string, index: number) => {
    const bucket = bucketsOf(id)[index];
    return Boolean(bucket?.missing && !Number.isFinite(bucket.value));
  };
  const figureFor = (id: string) => {
    if (columns || metric === "complaints_pct" || isDiscountMetric(metric) || adsMetric) {
      // The scrubbed bucket, else the newest one; an app with no days there reads "—", never a
      // figure from an older bucket and never 0.
      const at = active ?? series.length - 1;
      const bucket = bucketsOf(id)[at];
      return bucket && !bucket.missing ? bucket.value : null;
    }
    const values = bucketsOf(id).map((item) => (item.missing && chargeMetric ? null : item.value));
    // Charges: the newest bucket with a figure (estimated or not), as the legend says.
    return legendValue(values, active, chargeMetric || id === "compare" ? undefined : settled);
  };
  // Charges: how many days of the bucket are estimated, across the drawn lines.
  const noteAt = (index: number): string | null => {
    if (columns) {
      if (!columnNote) return null;
      const parts = stackApps.map((app) => ({
        app,
        days: bucketsOf(app)[index]?.days ?? 0,
        slots: bucketsOf(app)[index]?.slots ?? 0,
      }));
      return parts.some((part) => part.days < part.slots) ? columnNote(parts) : null;
    }
    if (!estimateNote) return null;
    const buckets = drawn.map((item) => bucketsOf(item.id)[index]).filter(Boolean);
    const days = Math.max(0, ...buckets.map((item) => item?.days ?? 0));
    const estimated = Math.max(0, ...buckets.map((item) => item?.estimatedDays ?? 0));
    return days > 0 ? estimateNote(estimated, days) : null;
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
  const activeNote = active != null ? noteAt(active) : null;
  const label = active != null ? titleAt(active) + (activeNote ? " · " + activeNote : "") : null;
  const labelX = active != null ? scrub.lastAt.current || (xs[active] ?? left) : left;
  const labelAnchor = scrubLabelAnchor(
    labelX,
    label ? estimateAxisLabelWidth({ primary: label, secondary: null }) : 0,
    { left, right },
  );
  const heard =
    active != null
      ? readoutText({
          title: titleAt(active) + (activeNote ? ", " + activeNote : ""),
          rows: [
            ...drawn.map((item) => ({
              name: item.label,
              value: gapAt(item.id, active)
                ? "No data"
                : formatChartValue(bucketsOf(item.id)[active]?.value ?? null, metric),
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

  const axisLabels = series.map((item, index) =>
    grain === "day"
      ? evenSteps && item.missing
        ? {
            primary: narrow
              ? item.label.slice(8).replace(/^0/, "")
              : dailyAxisLabel(item.label, { narrow, withYear }).primary,
            secondary: "no data",
          }
        : dailyAxisLabel(item.label, { narrow, withYear })
      : grain === "week" && chargeMetric
        ? {
            primary: formatOwnerDateRange(mondayOf(item.start), mondayOf(item.start), "never"),
            // Only the newest week can still be filling up; an older cut week is just the window edge.
            secondary: item.part === "week" && index === series.length - 1 ? "so far" : null,
          }
        : grain === "week"
          ? weeklyAxisLabel(mondayOf(item.start), {
              part: item.part === "week",
              withYear,
              toInclusive: item.end,
            })
          : monthlyAxisLabel(item.start.slice(0, 7), { asOf, toInclusive: item.end }),
  );
  const placedLabels = layoutAxisLabels(axisLabels, xs, {
    ...(evenSteps ? { evenSteps: true } : {}),
    // Daily labels sit centred on their own day (bar or point), first and last included.
    ...(grain === "day" ? { centered: true } : {}),
    // Every label stays inside the chart box (the last "no data" day was cut at 320 and 390).
    bounds: { left: 0, right: width },
  });
  const height = 262;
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

  const columnText = (index: number) => {
    const value = stackTotals[index] ?? 0;
    if (metric === "discounts") return rupeeTick(value, 1000);
    if (adMoney) return rupeeTick(value, grain === "day" ? 100 : 1000);
    return formatChartValue(value, metric);
  };
  const columnHasDays = (index: number) =>
    stackApps.some((app) => (bucketsOf(app)[index]?.days ?? 0) > 0);
  const keptColumns =
    thinLabels && columns
      ? thinValueLabels(
          series
            .map((_, index) => ({
              index,
              x: xs[index] ?? 0,
              width: valueLabelWidth(columnText(index)),
              value: stackTotals[index] ?? 0,
            }))
            .filter((item) => columnHasDays(item.index)),
        )
      : null;
  const pointText = (value: number) =>
    adReturn ? value.toFixed(1) + "×" : formatChartValue(value, metric);
  const pointLabelSets = pointLabels
    ? lineItems.map((item) => {
        const buckets = bucketsOf(item.id);
        const pts = pointsFor(buckets);
        const items = pts
          .map((point, index) => ({
            index,
            x: point.x,
            y: point.y,
            value: buckets[index]?.value ?? Number.NaN,
          }))
          .filter((entry) => Number.isFinite(entry.value) && !buckets[entry.index]?.missing);
        const kept = thinLabels
          ? thinValueLabels(
              items.map((entry) => ({ ...entry, width: valueLabelWidth(pointText(entry.value)) })),
            )
          : new Set(items.map((entry) => entry.index));
        return { id: item.id, items: items.filter((entry) => kept.has(entry.index)) };
      })
    : [];

  return (
    <div className="trend-block">
      {series.length > 0 ? (
        <fieldset className={inlineLegend ? "leg leg-inline" : "leg"} data-testid="chart-legend">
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
                {active != null && gapAt(item.id, active)
                  ? "No data"
                  : formatChartValue(figureFor(item.id), metric)}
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
          {extraLegend.map((item) => (
            <div key={item.id} className="owner-scrub-more" data-testid="legend-extra">
              <span className="owner-scrub-name">
                <i style={{ background: item.color, borderColor: item.color }} />
                {item.label}
              </span>
              <span className="owner-scrub-value">{item.value}</span>
            </div>
          ))}
          {grainShowsCompare(grain, compareOff) && !single && !perApp && !perOutlet ? (
            <button
              type="button"
              className={show("compare") ? "on" : "off"}
              aria-pressed={show("compare")}
              onClick={() => toggle("compare")}
            >
              <span className="owner-scrub-name">
                <i className="dash" style={{ borderColor: "var(--owner-accent)" }} />
                {narrow ? (
                  // A phone says "Last period" alone: the dates are already in the subtitle.
                  "Last period"
                ) : (
                  <Sized space={compareLegend}>{compareName}</Sized>
                )}
              </span>
              <span className="owner-scrub-value" data-testid="scrub-value">
                {formatChartValue(figureFor("compare"), metric)}
              </span>
            </button>
          ) : null}
          {legendKey ? (
            <span className="key" data-testid="legend-key">
              <i className={legendKeyHatch ? "hz" : undefined} />
              {legendKey}
            </span>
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
            {columns
              ? (["zomato", "swiggy"] as const).map((app) => (
                  <pattern
                    key={app}
                    id={hatchId + "-" + app}
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="6" height="6" fill="white" fillOpacity=".6" />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke={APP_COLOR[app]}
                      strokeOpacity=".55"
                      strokeWidth="2"
                    />
                  </pattern>
                ))
              : null}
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
          {columns
            ? series.map((bucket, index) => {
                const x = xs[index] ?? left;
                const barWidth = Math.max(8, Math.min(46, slot * 0.45));
                let stackY = baseline;
                let stacked = 0;
                const rects: ReactNode[] = [];
                let anyDays = false;
                for (const app of stackApps) {
                  const item = bucketsOf(app)[index];
                  const value = item && !item.missing ? item.value : 0;
                  if (item && (item.days ?? 0) > 0) anyDays = true;
                  if (value <= 0) continue;
                  const y = yOf(stacked + value);
                  rects.push(
                    <rect
                      key={app}
                      data-col={app}
                      x={x - barWidth / 2}
                      y={y}
                      width={barWidth}
                      height={Math.max(0, stackY - y)}
                      rx="2"
                      fill={APP_COLOR[app]}
                    />,
                  );
                  stacked += value;
                  stackY = y;
                }
                for (const app of stackApps) {
                  const item = bucketsOf(app)[index];
                  if (!item || (item.days ?? 0) >= (item.slots ?? 0)) continue;
                  // Days of this app not in yet: a hatched cap on top, never drawn as zero.
                  const capTop = stackY - 2 - HATCH_CAP;
                  rects.push(
                    <rect
                      key={app + "-cap"}
                      data-cap={app}
                      x={x - barWidth / 2}
                      y={capTop}
                      width={barWidth}
                      height={HATCH_CAP}
                      rx="2"
                      fill={"url(#" + hatchId + "-" + app + ")"}
                      stroke={APP_COLOR[app]}
                      strokeOpacity=".6"
                      strokeDasharray="3 2"
                    />,
                  );
                  stackY = capTop;
                }
                return (
                  <g key={"col-" + bucket.start} data-column={bucket.start}>
                    {rects}
                    {anyDays && (!keptColumns || keptColumns.has(index)) ? (
                      <text
                        x={x}
                        y={stackY - 5}
                        textAnchor="middle"
                        className="ax col-total"
                        data-testid="column-total"
                      >
                        {columnText(index)}
                      </text>
                    ) : null}
                  </g>
                );
              })
            : null}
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
          {lineItems.map((item) =>
            pathFor(bucketsOf(item.id)).map((group, i) =>
              group.line ? (
                <path
                  key={`${item.id}-line-${i}`}
                  d={group.line}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={chargeMetric ? 2 : item.id === "total" ? 2.4 : 1.8}
                  strokeLinecap="round"
                  strokeOpacity={group.part && !chargeMetric ? 0.4 : 1}
                  strokeDasharray={group.part && chargeMetric && !adsMetric ? "5 4" : undefined}
                  className={group.part ? (chargeMetric ? "est" : "part") : undefined}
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
          {lineItems.map((item) =>
            pointsFor(bucketsOf(item.id)).map((point, i) =>
              ((evenSteps || chargeMetric) && bucketsOf(item.id)[i]?.missing) ||
              !Number.isFinite(bucketsOf(item.id)[i]?.value ?? 0) ? null : chargeMetric ? (
                <circle
                  key={item.id + "-dot-" + i}
                  data-series={item.id}
                  data-estimated={point.part ? "" : undefined}
                  cx={point.x}
                  cy={point.y}
                  r={point.part ? 3.4 : 2.6}
                  fill={point.part ? "white" : item.color}
                  stroke={point.part ? item.color : undefined}
                  strokeWidth={point.part ? 1.8 : undefined}
                />
              ) : (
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
          {pointLabelSets.flatMap((set) =>
            set.items.map((entry) => (
              <text
                key={set.id + "-pl-" + entry.index}
                x={entry.x}
                y={Math.max(top + 2, entry.y - 9)}
                textAnchor="middle"
                className="ax col-total"
                data-testid="point-label"
              >
                {pointText(entry.value)}
              </text>
            )),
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
                <text x={placed.x} y={238} textAnchor={placed.anchor} className="ax">
                  {placed.label.primary}
                </text>
                {placed.label.secondary ? (
                  <text
                    x={placed.x}
                    y={252}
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
        {summary ? (
          <span className="sr-only" data-testid="chart-summary">
            {summary}
          </span>
        ) : null}
      </div>
    </div>
  );
}
