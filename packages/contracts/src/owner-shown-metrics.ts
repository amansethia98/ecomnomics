/**
 * The metrics later owner screens will show, with one "can it be added?" rule
 * each. Stage 2 locks these here; Stages 5–6 only read them through /metrics.
 */

import type { DataHealthStatus } from "./data-health.js";
import { addIsoDays, daysBetween, isoWeekday, nextMonth } from "./metric-dates.js";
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

export const OWNER_DATE_PRESETS = [
  "latest_day",
  "last_7",
  "last_30",
  "last_week",
  "last_month",
  "this_month",
  "last_90",
  "custom",
] as const;
export type OwnerDatePreset = (typeof OWNER_DATE_PRESETS)[number];

export type ComparisonRangeInput = {
  preset: OwnerDatePreset;
  /** Last complete IST civil day the window may end on. */
  asOf: string;
  custom?: { from: string; toInclusive: string };
  compare?: "on" | "off";
  availableDays?: readonly string[];
  firstDataDay?: string;
};

export type ComparisonRangeResult = {
  current: { from: string; to: string };
  compare: { from: string; to: string } | null;
  currentLabel: string;
  compareLabel: string;
  clamped: boolean;
  droppedDays: string[];
  note: string;
  compareOff: boolean;
  /** [current day, earlier day] pairs the change is worked out on (set when availableDays is given). */
  pairs?: Array<[string, string]>;
  /** True when some current days have no usable earlier day, so the comparison is shorter. */
  compareCut?: boolean;
};

/**
 * Previous period for a comparison. `to` is exclusive, same as /metrics.
 *
 * Legacy form (from, to, compare, custom?):
 * previous_period: the equally long period that ends where this one starts.
 * wow / same_weekday / same_weekday_last_week: the same civil dates shifted back seven days.
 * mom: the previous calendar month when the range is exactly one month; otherwise the same
 * dates one calendar month earlier (a day past the end of that month clamps to its last day).
 * custom: `custom.from` / `custom.to` (both required by the query schema).
 *
 * Preset form: one function used by every owner page. Dates are IST civil days.
 * Chips and cards must use `currentLabel` and `compareLabel` (plain dates, never ISO).
 */
export function comparisonRange(
  from: string,
  to: string,
  compare: OwnerCompare,
  custom?: { from: string; to: string },
): { from: string; to: string };
export function comparisonRange(input: ComparisonRangeInput): ComparisonRangeResult;
export function comparisonRange(
  fromOrInput: string | ComparisonRangeInput,
  to?: string,
  compare?: OwnerCompare,
  custom?: { from: string; to: string },
): { from: string; to: string } | ComparisonRangeResult {
  if (typeof fromOrInput === "object") return resolvePresetRange(fromOrInput);
  return legacyComparisonRange(
    fromOrInput,
    to ?? fromOrInput,
    compare ?? "previous_period",
    custom,
  );
}

function legacyComparisonRange(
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

const MONTH_LABELS = [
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
] as const;

function parts(iso: string): { year: number; month: number; day: number } {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  return { year, month, day };
}

function dayLabel(iso: string, withYear: boolean, withMonth = true): string {
  const { year, month, day } = parts(iso);
  const monthName = MONTH_LABELS[month - 1] ?? "";
  const core = withMonth ? `${day} ${monthName}` : `${day}`;
  return withYear ? `${core} ${year}` : core;
}

/** Plain inclusive dates for chips, e.g. "25 Nov – 1 Dec 2026". Never ISO. */
export function formatOwnerDateRange(
  fromInclusive: string,
  toInclusive: string,
  year: "always" | "never" = "always",
): string {
  const start = parts(fromInclusive);
  const end = parts(toInclusive);
  const withYear = year === "always";
  if (fromInclusive === toInclusive) return dayLabel(fromInclusive, withYear);
  // A range that crosses a year always shows both years, even when the caller
  // asked not to print a year on a same-year compare chip.
  if (start.year !== end.year) {
    return `${dayLabel(fromInclusive, true)} – ${dayLabel(toInclusive, true)}`;
  }
  if (start.month === end.month) {
    const month = MONTH_LABELS[end.month - 1] ?? "";
    return withYear
      ? `${start.day} – ${end.day} ${month} ${end.year}`
      : `${start.day} – ${end.day} ${month}`;
  }
  return `${dayLabel(fromInclusive, false)} – ${dayLabel(toInclusive, withYear)}`;
}

function inclusiveEnd(exclusiveTo: string): string {
  return addIsoDays(exclusiveTo, -1);
}

function previousEqualLength(from: string, to: string): { from: string; to: string } {
  const length = daysBetween(from, to).length;
  return { from: addIsoDays(from, -length), to: from };
}

function lastCompletedMondaySunday(
  asOf: string,
  availableDays?: readonly string[],
  firstDataDay?: string,
): { from: string; to: string } {
  // Most recent complete Mon–Sun inside the data, with Sunday on or before asOf.
  // If asOf is a Sunday, that week counts when it is complete.
  let sunday = asOf;
  while (isoWeekday(sunday) !== 0) sunday = addIsoDays(sunday, -1);
  const available = availableDays ? new Set(availableDays) : undefined;
  const bounded = Boolean(available || firstDataDay);
  for (let week = 0; week < 52; week++) {
    const endSunday = addIsoDays(sunday, -7 * week);
    const monday = addIsoDays(endSunday, -6);
    const days = daysBetween(monday, addIsoDays(endSunday, 1));
    const complete =
      days.length === 7 && days.every((day) => day <= asOf && dayOk(day, available, firstDataDay));
    if (complete) return { from: monday, to: addIsoDays(endSunday, 1) };
    if (!bounded) break;
  }
  const monday = addIsoDays(sunday, -6);
  return { from: monday, to: addIsoDays(sunday, 1) };
}

function monthStart(iso: string): string {
  const { year, month } = parts(iso);
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

function currentForPreset(input: ComparisonRangeInput): { from: string; to: string } {
  const asOf = input.asOf;
  const end = addIsoDays(asOf, 1);
  switch (input.preset) {
    case "latest_day":
      return { from: asOf, to: end };
    case "last_7":
      return { from: addIsoDays(asOf, -6), to: end };
    case "last_30":
      return { from: addIsoDays(asOf, -29), to: end };
    case "last_90":
      return { from: addIsoDays(asOf, -89), to: end };
    case "last_week":
      return lastCompletedMondaySunday(asOf, input.availableDays, input.firstDataDay);
    case "last_month": {
      const start = monthStart(asOf);
      const from = previousMonthStart(start);
      return { from, to: start };
    }
    case "this_month":
      return { from: monthStart(asOf), to: end };
    case "custom": {
      const custom = input.custom;
      if (!custom) return { from: asOf, to: end };
      return { from: custom.from, to: addIsoDays(custom.toInclusive, 1) };
    }
    default: {
      const _never: never = input.preset;
      return _never;
    }
  }
}

function sameDayNumbersLastMonth(
  from: string,
  to: string,
): { range: { from: string; to: string }; clamped: boolean } {
  const toInc = inclusiveEnd(to);
  const fromPrev = sameDayLastMonth(from);
  const toIncPrev = sameDayLastMonth(toInc);
  const clamped =
    parts(toInc).day !== parts(toIncPrev).day || parts(from).day !== parts(fromPrev).day;
  return { range: { from: fromPrev, to: addIsoDays(toIncPrev, 1) }, clamped };
}

function dayOk(day: string, available?: ReadonlySet<string>, firstDataDay?: string): boolean {
  if (firstDataDay && day < firstDataDay) return false;
  if (available && !available.has(day)) return false;
  return true;
}

function spanOf(days: readonly string[]): { from: string; to: string } | null {
  if (days.length === 0) return null;
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return null;
  return { from: first, to: addIsoDays(last, 1) };
}

/**
 * Like-for-like comparison. The chosen period is never cut because of the comparison: it keeps
 * every day that has data of its own (a day with no data of its own is left out, as before).
 * Only the comparison side is shortened: an earlier day counts only when it has data and its
 * paired current day (same position) does too. pairs lists [current, earlier] day pairs.
 */
function applyLikeForLike(
  current: { from: string; to: string },
  compare: { from: string; to: string } | null,
  availableDays?: readonly string[],
  firstDataDay?: string,
): {
  current: { from: string; to: string };
  compare: { from: string; to: string } | null;
  droppedDays: string[];
  noEarlier: boolean;
  pairs: Array<[string, string]> | null;
  compareCut: boolean;
} {
  if (!availableDays && !firstDataDay) {
    return { current, compare, droppedDays: [], noEarlier: false, pairs: null, compareCut: false };
  }
  const available = availableDays ? new Set(availableDays) : undefined;
  const curDays = daysBetween(current.from, current.to);
  const cmpDays = compare ? daysBetween(compare.from, compare.to) : [];
  const droppedDays: string[] = [];
  const keptCompare: string[] = [];
  const pairs: Array<[string, string]> = [];
  let compareCut = false;
  curDays.forEach((cur, index) => {
    const curOk = dayOk(cur, available, firstDataDay);
    if (!curOk) droppedDays.push(cur);
    const cmp = cmpDays[index];
    if (!compare || !cmp) return;
    if (curOk && dayOk(cmp, available, firstDataDay)) {
      keptCompare.push(cmp);
      pairs.push([cur, cmp]);
    } else {
      droppedDays.push(cmp);
      compareCut = true;
    }
  });
  // Days before the first stored day have nothing of their own: the chip starts at that day.
  const ownStart = firstDataDay ? curDays.filter((day) => day >= firstDataDay) : curDays;
  return {
    current: spanOf(ownStart) ?? current,
    compare: compare ? spanOf(keptCompare) : null,
    droppedDays,
    noEarlier: Boolean(compare && keptCompare.length === 0),
    pairs: compare ? pairs : null,
    compareCut,
  };
}

function formatCompareLabel(
  current: { from: string; to: string },
  compare: { from: string; to: string },
  clamped: boolean,
): string {
  const from = compare.from;
  const toInc = inclusiveEnd(compare.to);
  const crossesYear = parts(from).year !== parts(toInc).year;
  const differentYears =
    parts(current.from).year !== parts(from).year ||
    parts(inclusiveEnd(current.to)).year !== parts(toInc).year;
  const yearMode = crossesYear || differentYears ? "always" : "never";
  let label = `vs ${formatOwnerDateRange(from, toInc, yearMode)}`;
  if (clamped) {
    const currentDays = daysBetween(current.from, current.to).length;
    const compareDays = daysBetween(compare.from, compare.to).length;
    const shorterFrom = currentDays < compareDays ? current.from : compare.from;
    const month = MONTH_LABELS[parts(shorterFrom).month - 1] ?? "";
    label += ` (${month} is shorter)`;
  }
  return label;
}

function resolvePresetRange(input: ComparisonRangeInput): ComparisonRangeResult {
  const compareOff = input.compare === "off";
  const current = currentForPreset(input);
  let compare: { from: string; to: string } | null = null;
  let clamped = false;
  // "Same weekdays" only for Latest day, Last 7 days, and Last week (Engineer, 6 Dec QC).
  // Last 30 / 90 days and Custom use the previous equal-length block. This month so far
  // keeps same day numbers; the clamp label applies only when day numbers are cut.
  // Last month compares with the full previous calendar month and never adds a clamp note.
  if (input.preset === "latest_day") {
    compare = { from: addIsoDays(current.from, -7), to: addIsoDays(current.to, -7) };
  } else if (input.preset === "last_month") {
    const previousStart = previousMonthStart(current.from);
    compare = { from: previousStart, to: current.from };
  } else if (input.preset === "this_month") {
    const mapped = sameDayNumbersLastMonth(current.from, current.to);
    compare = mapped.range;
    clamped = mapped.clamped;
  } else {
    compare = previousEqualLength(current.from, current.to);
  }

  const adjusted = applyLikeForLike(current, compare, input.availableDays, input.firstDataDay);
  const currentIncFrom = adjusted.current.from;
  const currentIncTo = inclusiveEnd(adjusted.current.to);
  const currentLabel = formatOwnerDateRange(currentIncFrom, currentIncTo, "always");

  if (adjusted.noEarlier || !adjusted.compare) {
    return {
      current: adjusted.current,
      compare: null,
      currentLabel,
      compareLabel: "No earlier data to compare",
      clamped,
      droppedDays: adjusted.droppedDays,
      note: "No earlier data to compare",
      compareOff,
      ...(adjusted.pairs ? { pairs: adjusted.pairs, compareCut: adjusted.compareCut } : {}),
    };
  }

  const compareLabel = formatCompareLabel(adjusted.current, adjusted.compare, clamped);
  const dropNote = adjusted.compareCut
    ? "Some earlier days have no data, so the comparison uses fewer days. The chosen dates are not cut."
    : "";
  const note = dropNote;
  return {
    current: adjusted.current,
    compare: adjusted.compare,
    currentLabel,
    compareLabel,
    clamped,
    droppedDays: adjusted.droppedDays,
    note,
    compareOff,
    ...(adjusted.pairs ? { pairs: adjusted.pairs, compareCut: adjusted.compareCut } : {}),
  };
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
