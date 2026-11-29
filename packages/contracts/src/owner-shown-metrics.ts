/**
 * The metrics later owner screens will show, with one "can it be added?" rule
 * each. Stage 2 locks these here; Stages 5–6 only read them through /metrics.
 */

import type { DataHealthStatus } from "./data-health.js";
import { addIsoDays, daysBetween, nextMonth } from "./metric-dates.js";
import type { AggregationKind } from "./metric-dictionary.js";
import { isHiddenOnOwnerScreen, metricDefinition } from "./metric-dictionary.js";

/** Comparison kinds the numbers service supports. */
export const OWNER_COMPARES = ["wow", "mom", "same_weekday"] as const;
export type OwnerCompare = (typeof OWNER_COMPARES)[number];

/**
 * The roughly 30 figures later Home, Sales, Customers, Ads, Kitchen, and
 * Payments screens will show. The API can still return any dictionary key.
 */
export const OWNER_SHOWN_METRIC_KEYS = [
  "delivered_orders",
  "ops_sales_paise",
  "swiggy_net_sales_paise",
  "aov_paise",
  "cancelled_orders",
  "impressions",
  "menu_opens",
  "cart_builds",
  "placed_orders",
  "swiggy_funnel_orders",
  "impressions_to_menu_pct",
  "menu_to_cart_pct",
  "cart_to_orders_pct",
  "new_user_orders",
  "repeat_user_orders",
  "swiggy_new_customers",
  "swiggy_repeat_customers",
  "swiggy_dormant_customers",
  "ad_spend_paise",
  "ads_sales_paise",
  "offer_orders",
  "offer_gross_sales_paise",
  "kpt_minutes",
  "food_ready_accuracy_pct",
  "online_pct",
  "complaints",
  "lunch_orders",
  "dinner_orders",
  "rating",
  "net_payout_paise",
] as const;

export type OwnerShownMetricKey = (typeof OWNER_SHOWN_METRIC_KEYS)[number];

export type MetricAddability = "sum" | "rebuild" | "window_only" | "platform_only" | "hidden";

/** How a metric may be combined across days. Never add rates, averages, or ratings. */
export function metricAddability(key: string): MetricAddability {
  if (isHiddenOnOwnerScreen(key)) return "hidden";
  const definition = metricDefinition(key);
  if (!definition) return "window_only";
  const kind: AggregationKind = definition.kind;
  if (kind === "sum") return "sum";
  if (kind === "ratio" || kind === "weighted_avg") return "rebuild";
  if (kind === "platform_only" || kind === "distinct" || kind === "snapshot_latest") {
    return kind === "platform_only" || kind === "distinct" ? "window_only" : "platform_only";
  }
  if (kind === "snapshot_mean") return "rebuild";
  return "window_only";
}

export function canSumAcrossDays(key: string): boolean {
  return metricAddability(key) === "sum";
}

/**
 * Previous period for a comparison. `to` is exclusive, same as /metrics.
 * wow: the equally long period that ends where this one starts.
 * mom: the previous calendar month when the range is exactly one month;
 * otherwise the equally long period ending at `from`.
 * same_weekday: the same civil dates shifted back seven days.
 */
export function comparisonRange(
  from: string,
  to: string,
  compare: OwnerCompare,
): { from: string; to: string } {
  if (compare === "same_weekday") {
    return { from: addIsoDays(from, -7), to: addIsoDays(to, -7) };
  }
  if (compare === "mom" && from.endsWith("-01") && to === nextMonth(from)) {
    const prev = previousMonthStart(from);
    return { from: prev, to: from };
  }
  const length = daysBetween(from, to).length;
  return { from: addIsoDays(from, -length), to: from };
}

function previousMonthStart(monthStart: string): string {
  const [year, month] = monthStart.split("-").map(Number);
  if (month === 1) return `${(year ?? 0) - 1}-12-01`;
  return `${year}-${String((month ?? 0) - 1).padStart(2, "0")}-01`;
}

/**
 * Last civil day in `[from, to)` that is complete: not missing or late without a
 * stored figure. Null when none of the days are complete.
 */
export function lastCompleteDay(
  days: readonly {
    date: string;
    status: DataHealthStatus;
    hasValue: boolean;
  }[],
  from: string,
  to: string,
): string | null {
  let found: string | null = null;
  for (const day of days) {
    if (day.date < from || day.date >= to) continue;
    const complete =
      (day.status === "fresh" || day.status === "restated") && day.hasValue
        ? true
        : day.hasValue && day.status !== "missing" && day.status !== "late";
    if (complete) found = day.date;
  }
  return found;
}

/**
 * Offer orders must be a whole number and must not exceed delivered orders.
 * Returns the figure when it is usable, otherwise null (never invent a value).
 */
export function saneOfferOrders(
  offerOrders: number | null | undefined,
  deliveredOrders: number | null | undefined,
): { value: number | null; reason?: string } {
  if (offerOrders == null) return { value: null };
  if (!Number.isFinite(offerOrders) || !Number.isInteger(offerOrders) || offerOrders < 0) {
    return { value: null, reason: "Offer orders must be a whole number." };
  }
  if (deliveredOrders != null && offerOrders > deliveredOrders) {
    return {
      value: null,
      reason: "Offer orders cannot be greater than delivered orders.",
    };
  }
  return { value: offerOrders };
}
