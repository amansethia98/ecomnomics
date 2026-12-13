import { formatOwnerDateRange } from "@rakazo/contracts";
import type { TrendGrain, TrendMetric } from "./overview-model";
import { formatCount, formatRupeeCard } from "./overview-model";

export type TrendSeriesId = "total" | "zomato" | "swiggy" | "compare";

/** A chart figure as the legend and the screen reader show it. */
export function formatChartValue(value: number | null, metric: TrendMetric): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (metric === "orders" || metric === "count" || metric === "ad_orders")
    return formatCount(value);
  if (metric === "ad_return") return value.toFixed(2) + "×";
  if (metric === "complaints_pct") return value.toFixed(2) + "%";
  if (metric === "discount_per100") return "₹" + value.toFixed(2);
  if (metric === "discount_orders_pct") return value.toFixed(1) + "%";
  if (metric === "charges_pct" || metric === "commission_pct") return value.toFixed(1) + "%";
  return formatRupeeCard(Math.round(value * 100));
}

/** The period a point stands for, with a part week or part month named as such. */
export function bucketTitle(input: {
  start: string;
  end: string;
  part: false | "week" | "month";
  withYear: boolean;
}): string {
  const date = formatOwnerDateRange(
    input.start,
    input.end || input.start,
    input.withYear ? "always" : "never",
  );
  if (input.part === "week") return `${date} (part week)`;
  if (input.part === "month") return `${date} (part month)`;
  return date;
}

/** The crosshair label: the period's own date. */
export function scrubLabelText(input: {
  start: string;
  end: string;
  part: false | "week" | "month";
  withYear: boolean;
  grain: TrendGrain;
}): string {
  return bucketTitle(input);
}

/** What a screen reader hears while scrubbing: the period, each visible line, then last period. */
export function readoutText(input: {
  title: string;
  rows: readonly { name: string; value: string }[];
}): string {
  return [input.title, ...input.rows.map((row) => `${row.name} ${row.value}`)].join(". ");
}
