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
const WEEKDAY_INITIAL = ["S", "M", "T", "W", "T", "F", "S"] as const;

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

/** Daily: '25 Nov' over 'Wed' on desktop; day number over the weekday initial at 390. Year only when the range crosses a year. */
export function dailyAxisLabel(
  iso: string,
  options: { narrow: boolean; withYear: boolean },
): AxisLabel {
  const { year, month, day } = parts(iso);
  const weekday = weekdayIndex(iso);
  if (options.narrow) {
    return {
      primary: options.withYear ? `${day} ${MONTHS[month - 1]} ${year}` : String(day),
      secondary: WEEKDAY_INITIAL[weekday] ?? "",
    };
  }
  const date = options.withYear
    ? `${day} ${MONTHS[month - 1]} ${year}`
    : `${day} ${MONTHS[month - 1]}`;
  return { primary: date, secondary: WEEKDAYS[weekday] ?? "" };
}

/** Weekly Mon–Sun range, e.g. '16–22 Nov', with 'part week' when the bucket is partial. */
export function weeklyAxisLabel(
  monday: string,
  options: { part: boolean; withYear: boolean },
): AxisLabel {
  const sunday = addIsoDays(monday, 6);
  const raw = formatOwnerDateRange(monday, sunday, options.withYear ? "always" : "never");
  return {
    primary: options.withYear ? raw : raw.replace(/ – /g, "–"),
    secondary: options.part ? "part week" : null,
  };
}

/** Monthly: 'Nov 2026', with 'so far' for the month that contains asOf. */
export function monthlyAxisLabel(yearMonth: string, options: { asOf: string }): AxisLabel {
  const [year = 0, month = 1] = yearMonth.split("-").map(Number);
  return {
    primary: `${MONTHS[month - 1]} ${year}`,
    secondary: options.asOf.startsWith(yearMonth) ? "so far" : null,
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

export { GRAIN_LABELS, METRIC_LABELS };
