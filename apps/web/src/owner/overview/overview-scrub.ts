import { formatOwnerDateRange } from "@rakazo/contracts";
import type { TrendGrain } from "./overview-model";
import { formatCount, formatRupeeCard, shortRupee } from "./overview-model";

export type TrendSeriesId = "total" | "zomato" | "swiggy" | "compare";

export type ScrubPoint = {
  labelDate: string;
  endDate: string;
  part: false | "week" | "month";
  total: number | null;
  zomato: number | null;
  swiggy: number | null;
  compare: number | null;
  compareDate?: string | null;
  compareEndDate?: string | null;
};

export function nearestIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0) return 0;
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < xs.length; i++) {
    const dist = Math.abs((xs[i] ?? 0) - x);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return best;
}

function formatValue(
  value: number | null,
  metric: "sales" | "orders" | "aov" | "platform" | "outlet",
): string {
  if (value == null) return "—";
  if (metric === "orders") return formatCount(value);
  if (metric === "aov") return formatRupeeCard(Math.round(value * 100));
  return formatRupeeCard(Math.round(value * 100));
}

function bucketTitle(point: ScrubPoint, grain: TrendGrain, withYear: boolean): string {
  const year = withYear ? "always" : "never";
  let date =
    grain === "month"
      ? formatOwnerDateRange(point.labelDate, point.endDate || point.labelDate, year)
      : formatOwnerDateRange(point.labelDate, point.endDate || point.labelDate, year);
  if (grain === "week" && point.labelDate && point.endDate) {
    date = formatOwnerDateRange(point.labelDate, point.endDate, year);
  }
  if (point.part === "week") return `${date} (part week)`;
  if (point.part === "month") return `${date} (part month)`;
  return date;
}

export type TooltipRow = { id: TrendSeriesId; name: string; value: string };

export type TooltipContent = {
  title: string;
  rows: TooltipRow[];
  compare: { name: string; value: string; date: string } | null;
};

/** Tooltip body for the snapped point: date first, then visible series, then compare (if on). */
export function buildTrendTooltip(input: {
  point: ScrubPoint;
  grain: TrendGrain;
  metric: "sales" | "orders" | "aov" | "platform" | "outlet";
  visible: readonly TrendSeriesId[];
  compareOff: boolean;
  withYear?: boolean;
}): TooltipContent {
  const withYear = Boolean(input.withYear);
  const title = bucketTitle(input.point, input.grain, withYear);
  const names: Record<Exclude<TrendSeriesId, "compare">, string> = {
    total: "Total",
    zomato: "Zomato",
    swiggy: "Swiggy",
  };
  const rows: TooltipRow[] = [];
  for (const id of ["total", "zomato", "swiggy"] as const) {
    if (!input.visible.includes(id)) continue;
    rows.push({ id, name: names[id], value: formatValue(input.point[id], input.metric) });
  }
  let compare: TooltipContent["compare"] = null;
  if (!input.compareOff && input.visible.includes("compare") && input.point.compare != null) {
    const from = input.point.compareDate ?? "";
    const to = input.point.compareEndDate ?? from;
    const date = from ? formatOwnerDateRange(from, to || from, withYear ? "always" : "never") : "";
    compare = {
      name: date ? `Last period (${date})` : "Last period",
      value: formatValue(input.point.compare, input.metric),
      date,
    };
  }
  return { title, rows, compare };
}

export function formatTooltipText(content: TooltipContent): string {
  const lines = [content.title, ...content.rows.map((row) => `${row.name} ${row.value}`)];
  if (content.compare) lines.push(`${content.compare.name} ${content.compare.value}`);
  return lines.join("\n");
}

/** Keep the tooltip box inside the plot and to the right of the y-axis. */
export function placeTooltip(
  x: number,
  plotWidth: number,
  tipWidth: number,
  options: { padding?: number; insetLeft?: number } = {},
): { left: number; align: "left" | "center" | "right" } {
  const padding = options.padding ?? 8;
  const minLeft = Math.max(padding, (options.insetLeft ?? 0) + padding);
  const half = tipWidth / 2;
  if (plotWidth <= tipWidth + minLeft + padding) {
    const left = Math.max(0, Math.min(minLeft, plotWidth - tipWidth));
    return { left, align: "center" };
  }
  if (x - half < minLeft) return { left: minLeft, align: "left" };
  if (x + half > plotWidth - padding)
    return { left: plotWidth - padding - tipWidth, align: "right" };
  return { left: x - half, align: "center" };
}

export { shortRupee };
