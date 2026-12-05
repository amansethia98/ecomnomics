/**
 * The metrics later owner screens will show, with one "can it be added?" rule
 * each. Stage 2 locks these here; Stages 5–6 only read them through /metrics.
 */

import type { DataHealthStatus } from "./data-health.js";
import { addIsoDays, daysBetween, nextMonth } from "./metric-dates.js";
import type { AggregationKind } from "./metric-dictionary.js";
import { isHiddenOnOwnerScreen, metricDefinition } from "./metric-dictionary.js";

/** Comparison kinds the numbers service supports. */
export const OWNER_COMPARES = [
  "wow",
  "mom",
  "same_weekday",
  "previous_period",
  "same_weekday_last_week",
  "custom",
] as const;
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

export type MetricAddability =
  | "sum"
  | "rebuild"
  | "window_only"
  | "snapshot"
  | "hidden"
  | "unknown";

/** How a metric may be combined across days. Never add rates, averages, or ratings. */
export function metricAddability(key: string): MetricAddability {
  if (isHiddenOnOwnerScreen(key)) return "hidden";
  const definition = metricDefinition(key);
  if (!definition) return "unknown";
  const kind: AggregationKind = definition.kind;
  if (kind === "sum") return "sum";
  if (kind === "ratio" || kind === "weighted_avg" || kind === "snapshot_mean") return "rebuild";
  if (kind === "snapshot_latest") return "snapshot";
  if (kind === "platform_only" || kind === "distinct") return "window_only";
  return "unknown";
}

export function canSumAcrossDays(key: string): boolean {
  return metricAddability(key) === "sum";
}

/**
 * Previous period for a comparison. `to` is exclusive, same as /metrics.
 * previous_period: the equally long period that ends where this one starts.
 * wow / same_weekday / same_weekday_last_week: the same civil dates shifted back seven days.
 * mom: the previous calendar month when the range is exactly one month; otherwise the same
 * dates one calendar month earlier (a day past the end of that month clamps to its last day).
 * custom: `custom.from` / `custom.to` (both required by the query schema).
 */
export function comparisonRange(
  from: string,
  to: string,
  compare: OwnerCompare,
  custom?: { from: string; to: string },
): { from: string; to: string } {
  if (compare === "custom") {
    if (!custom) return { from, to };
    return { from: custom.from, to: custom.to };
  }
  if (compare === "wow" || compare === "same_weekday" || compare === "same_weekday_last_week") {
    return { from: addIsoDays(from, -7), to: addIsoDays(to, -7) };
  }
  if (compare === "mom") {
    if (from.endsWith("-01") && to === nextMonth(from)) {
      const prev = previousMonthStart(from);
      return { from: prev, to: from };
    }
    return { from: sameDayLastMonth(from), to: sameDayLastMonth(to) };
  }
  const length = daysBetween(from, to).length;
  return { from: addIsoDays(from, -length), to: from };
}

export function ownerCompareRange(query: {
  from: string;
  to: string;
  compare?: OwnerCompare;
  compareFrom?: string;
  compareTo?: string;
}): { from: string; to: string } | null {
  if (!query.compare) return null;
  return comparisonRange(query.from, query.to, query.compare, {
    from: query.compareFrom ?? query.from,
    to: query.compareTo ?? query.to,
  });
}

/** The same day one calendar month earlier; 31 Mar gives 28 Feb (29 in a leap year). */
export function sameDayLastMonth(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const last = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  return `${prevYear}-${String(prevMonth).padStart(2, "0")}-${String(Math.min(date, last)).padStart(2, "0")}`;
}

function previousMonthStart(monthStart: string): string {
  const [year, month] = monthStart.split("-").map(Number);
  if (month === 1) return `${(year ?? 0) - 1}-12-01`;
  return `${year}-${String((month ?? 0) - 1).padStart(2, "0")}-01`;
}

export interface CompleteDayInput {
  date: string;
  status: DataHealthStatus;
  hasValue: boolean;
  /** True when the day has delivered orders or sales greater than zero. */
  hasSales?: boolean;
}

/**
 * A day is complete when it has a stored figure. A late day with a stored
 * figure counts as complete; only an unstored late or missing day is incomplete.
 */
export function isCompleteHealthDay(day: CompleteDayInput): boolean {
  return day.hasValue;
}

/**
 * Last civil day in `[from, to)` that is complete for every row on that date.
 * Null when none of the days are complete.
 */
export function lastCompleteDay(
  days: readonly CompleteDayInput[],
  from: string,
  to: string,
): string | null {
  const inRange = days.filter((day) => day.date >= from && day.date < to);
  const dates = [...new Set(inRange.map((day) => day.date))].sort();
  let found: string | null = null;
  for (const date of dates) {
    const group = inRange.filter((day) => day.date === date);
    if (group.length > 0 && group.every(isCompleteHealthDay)) found = date;
  }
  return found;
}

/**
 * The last `count` complete days that have sales, ending at lastCompleteDay.
 * Trailing pending or unstored days stay out. `to` is exclusive.
 */
export function lastDaysWithSales(
  days: readonly CompleteDayInput[],
  from: string,
  to: string,
  count = 7,
): { from: string; to: string; days: string[]; lastCompleteDay: string } | null {
  const complete = lastCompleteDay(days, from, to);
  if (!complete) return null;
  const inRange = days.filter((day) => day.date >= from && day.date <= complete);
  const dates = [...new Set(inRange.map((day) => day.date))].sort();
  const salesDates: string[] = [];
  for (const date of dates) {
    const group = inRange.filter((day) => day.date === date);
    if (group.length === 0 || !group.every(isCompleteHealthDay)) continue;
    if (group.some((day) => day.hasSales === true)) salesDates.push(date);
  }
  const picked = salesDates.slice(-count);
  const start = picked[0];
  if (!start) return null;
  return { from: start, to: addIsoDays(complete, 1), days: picked, lastCompleteDay: complete };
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
