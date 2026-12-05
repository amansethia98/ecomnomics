import { formatOwnerDateRange } from "@rakazo/contracts";
import type { TrendGrain, TrendMetric } from "./overview-model";

const MONTHS = [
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
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

const METRIC_LABELS: Record<TrendMetric, string> = {
  sales: "Sales",
  orders: "Orders",
  aov: "AOV",
  platform: "Platform",
  outlet: "Outlet",
};

const GRAIN_LABELS: Record<TrendGrain, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
};

export function rangeCrossesYear(fromInclusive: string, toInclusive: string): boolean {
  return fromInclusive.slice(0, 4) !== toInclusive.slice(0, 4);
}

function weekdayIndex(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function parts(iso: string): { year: number; month: number; day: number } {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  return { year, month, day };
}

function addIsoDays(iso: string, days: number): string {
  const { year, month, day } = parts(iso);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function mondayOf(iso: string): string {
  const weekday = (weekdayIndex(iso) + 6) % 7;
  return addIsoDays(iso, -weekday);
}

export type AxisLabel = { primary: string; secondary: string | null };

/** Daily: '25 Nov' over 'Wed' on desktop; day number over the two-letter weekday (Mo, Tu, …) at 390. Year only when the range crosses a year. */
export function dailyAxisLabel(
  iso: string,
  options: { narrow: boolean; withYear: boolean },
): AxisLabel {
  const { year, month, day } = parts(iso);
  const weekday = weekdayIndex(iso);
  if (options.narrow) {
    return {
      primary: options.withYear ? `${day} ${MONTHS[month - 1]} ${year}` : String(day),
      secondary: WEEKDAY_SHORT[weekday] ?? "",
    };
  }
  const date = options.withYear
    ? `${day} ${MONTHS[month - 1]} ${year}`
    : `${day} ${MONTHS[month - 1]}`;
  return { primary: date, secondary: WEEKDAYS[weekday] ?? "" };
}

/** Weekly Mon–Sun range, e.g. '16–22 Nov'. A part week ends at the last day with data, e.g. '30 Nov – 1 Dec' over 'part week'. */
export function weeklyAxisLabel(
  monday: string,
  options: { part: boolean; withYear: boolean; toInclusive?: string },
): AxisLabel {
  const end = options.part && options.toInclusive ? options.toInclusive : addIsoDays(monday, 6);
  const raw = formatOwnerDateRange(monday, end, options.withYear ? "always" : "never");
  return {
    primary: options.part || options.withYear ? raw : raw.replace(/ – /g, "–"),
    secondary: options.part ? "part week" : null,
  };
}

/**
 * Monthly: 'Nov 2026' for a complete month. A so-far month uses the dates through the
 * data end: '1 Dec' when only that day is in, or '1 – 15 Dec' when it runs further, over 'so far'.
 */
export function monthlyAxisLabel(
  yearMonth: string,
  options: { asOf: string; toInclusive?: string },
): AxisLabel {
  const [year = 0, month = 1] = yearMonth.split("-").map(Number);
  const soFar = options.asOf.startsWith(yearMonth);
  if (!soFar) {
    return { primary: `${MONTHS[month - 1]} ${year}`, secondary: null };
  }
  const from = `${yearMonth}-01`;
  const endCandidate = options.toInclusive?.startsWith(yearMonth)
    ? options.toInclusive
    : options.asOf;
  const monthEndDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${yearMonth}-${String(monthEndDay).padStart(2, "0")}`;
  const to = endCandidate > monthEnd ? monthEnd : endCandidate;
  return {
    primary: formatOwnerDateRange(from, to, "never"),
    secondary: "so far",
  };
}

/**
 * Indexes of x labels that fit without overlapping. Always includes the first and last.
 * `labelWidth` is an estimate of one label in CSS pixels.
 */
export function thinAxisIndexes(count: number, plotWidth: number, labelWidth: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const fits = Math.max(2, Math.floor(plotWidth / Math.max(labelWidth, 1)));
  if (fits >= count) return Array.from({ length: count }, (_, i) => i);
  const step = Math.max(1, Math.ceil((count - 1) / (fits - 1)));
  const shown: number[] = [];
  for (let index = 0; index < count; index += step) shown.push(index);
  const last = count - 1;
  if (shown[shown.length - 1] !== last) {
    if (shown.length > 1 && last - (shown[shown.length - 1] ?? 0) < step * 0.5) shown.pop();
    shown.push(last);
  }
  return shown;
}

export function platformOnlyLabel(platform: "all" | "zomato" | "swiggy"): string | null {
  if (platform === "zomato") return "Zomato only";
  if (platform === "swiggy") return "Swiggy only";
  return null;
}

export function trendSubtitle(input: {
  metric: TrendMetric;
  grain: TrendGrain;
  currentLabel: string;
  compareLabel: string | null;
  compareOff: boolean;
  platform?: "all" | "zomato" | "swiggy";
}): string {
  const parts = [METRIC_LABELS[input.metric], GRAIN_LABELS[input.grain], input.currentLabel];
  if (
    !input.compareOff &&
    input.compareLabel &&
    input.compareLabel !== "No earlier data to compare"
  ) {
    parts.push(
      input.compareLabel.startsWith("vs ") ? input.compareLabel : `vs ${input.compareLabel}`,
    );
  }
  const only = platformOnlyLabel(input.platform ?? "all");
  if (only) parts.push(only);
  return parts.join(" · ");
}

/** Inclusive daily slice used to feed the chart for a grain's own history window. */
export function sliceDaily<T extends { date: string }>(
  daily: readonly T[],
  fromInclusive: string,
  toInclusive: string,
): T[] {
  return daily.filter((point) => point.date >= fromInclusive && point.date <= toInclusive);
}

/**
 * History window owned by the grain, ending at the selected range end.
 * Weekly: Monday 8 weeks before the current week's Monday, through the range end
 * (8 complete weeks plus the current part week when the end is mid-week).
 * Monthly: first day of the month 5 months before the end's month, through the range end (6 months).
 * Daily is the selected range itself; this helper still returns a 1-day fallback.
 */
export function trendGrainRange(
  grain: TrendGrain,
  rangeEndInclusive: string,
): { from: string; toInclusive: string } {
  if (grain === "week") {
    return { from: addIsoDays(mondayOf(rangeEndInclusive), -56), toInclusive: rangeEndInclusive };
  }
  if (grain === "month") {
    const { year, month } = parts(rangeEndInclusive);
    const startIndex = year * 12 + (month - 1) - 5;
    const startYear = Math.floor(startIndex / 12);
    const startMonth = (startIndex % 12) + 1;
    return {
      from: `${startYear}-${String(startMonth).padStart(2, "0")}-01`,
      toInclusive: rangeEndInclusive,
    };
  }
  return { from: rangeEndInclusive, toInclusive: rangeEndInclusive };
}

/** Weekly and Monthly already show earlier buckets on the line, so they have no last-period compare. */
export function grainShowsCompare(grain: TrendGrain, compareOff: boolean): boolean {
  return grain === "day" && !compareOff;
}

export { GRAIN_LABELS, METRIC_LABELS, WEEKDAY_SHORT };
