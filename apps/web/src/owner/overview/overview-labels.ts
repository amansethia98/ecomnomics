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
  charges: "Platform Charges",
  charges_pct: "Platform Charges %",
  commission_pct: "Commission %",
  count: "Complaints",
  complaints_pct: "Complaints % of Orders",
  discounts: "Total Discounts",
  discount_per100: "Discounts per ₹100 of order value",
  discount_orders_pct: "Orders with a Discount",
  discount_avg: "Avg Discount / Order",
  ad_spend: "Ad Spend",
  ad_sales: "Sales from Ads",
  ad_orders: "Orders from Ads",
  ad_return: "Return on Ads",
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

/**
 * Conservative width of an 11px Figtree axis label, including the wider en-dash.
 * Used so label boxes can be tested without a layout engine.
 */
export function estimateAxisLabelWidth(label: AxisLabel): number {
  const text =
    (label.secondary ?? "").length > label.primary.length ? (label.secondary ?? "") : label.primary;
  let width = 0;
  for (const char of text) {
    if (char === "–" || char === "—") width += 8;
    else if (char === " ") width += 3.2;
    else if (/[WMmw@]/.test(char)) width += 9;
    else if (/[il1.,'’]/.test(char)) width += 3.6;
    else width += 7.1;
  }
  return Math.max(12, Math.ceil(width) + 4);
}

const EVEN_STEPS = [1, 2, 3, 5, 7] as const;

/**
 * Thins x-axis labels evenly: always the first and last day, with the labels between them spread
 * at equal intervals, so every gap is the same number of days or differs by one. The step is the
 * smallest of 1, 2, 3, 5, 7 that is the smallest gap of such a spread and whose labels do not
 * overlap, counting the last-day label. No single label is dropped from a spread: if one would
 * collide, the next step is tried. At equal steps, a spread with all gaps equal wins. If no step
 * fits, only the first and last are shown.
 */
function layoutEvenAxisLabels(
  labels: readonly AxisLabel[],
  xs: readonly number[],
  gap: number,
  centered = false,
  bounds?: AxisBounds,
): PlacedAxisLabel[] {
  const count = Math.min(labels.length, xs.length);
  if (count === 0) return [];
  const place = (index: number, anchor: "start" | "middle" | "end"): PlacedAxisLabel =>
    placeLabel(index, xs, labels, anchor, bounds);
  if (count === 1) return [place(0, "middle")];
  const first = place(0, centered ? "middle" : "start");
  const last = place(count - 1, centered ? "middle" : "end");
  const span = count - 1;
  const fits = (middle: number[]): boolean => {
    let prev = first;
    for (const index of middle) {
      const item = place(index, "middle");
      if (boxesOverlap(prev, item, gap)) return false;
      prev = item;
    }
    return !boxesOverlap(prev, last, gap);
  };
  for (const step of EVEN_STEPS) {
    // Prefer an all-equal spread over one whose gaps differ by a day, at the same step.
    for (const spread of step === 1 ? [0] : [0, 1]) {
      for (let intervals = span; intervals >= 1; intervals--) {
        const all = Array.from({ length: intervals + 1 }, (_, j) =>
          Math.round((j * span) / intervals),
        );
        if (new Set(all).size !== all.length) continue;
        const gaps = all.slice(1).map((index, j) => index - (all[j] ?? 0));
        const smallest = Math.min(...gaps);
        const largest = Math.max(...gaps);
        if (smallest !== step || largest - smallest > spread) continue;
        const middle = all.slice(1, -1);
        if (fits(middle)) return [first, ...middle.map((index) => place(index, "middle")), last];
      }
    }
  }
  return boxesOverlap(first, last, gap) ? [last] : [first, last];
}

/**
 * Daily labels, centred: every label (first and last included) is middle-anchored on its own day,
 * so its centre sits on the bar or point it names. Always keeps the first and last day and thins
 * the days between them at equal steps (the same spread rule as the even layout), never letting
 * two labels overlap. A label is never shifted sideways to fit; if it would collide, a bigger
 * step is used instead.
 */
function layoutCenteredAxisLabels(
  labels: readonly AxisLabel[],
  xs: readonly number[],
  gap: number,
  bounds?: AxisBounds,
): PlacedAxisLabel[] {
  const count = Math.min(labels.length, xs.length);
  if (count === 0) return [];
  const place = (index: number): PlacedAxisLabel => placeLabel(index, xs, labels, "middle", bounds);
  if (count === 1) return [place(0)];
  const first = place(0);
  const last = place(count - 1);
  const span = count - 1;
  const fits = (middle: number[]): boolean => {
    let prev = first;
    for (const index of middle) {
      const item = place(index);
      if (boxesOverlap(prev, item, gap)) return false;
      prev = item;
    }
    return !boxesOverlap(prev, last, gap);
  };
  for (const step of EVEN_STEPS) {
    for (const spread of step === 1 ? [0] : [0, 1]) {
      for (let intervals = span; intervals >= 1; intervals--) {
        const all = Array.from({ length: intervals + 1 }, (_, j) =>
          Math.round((j * span) / intervals),
        );
        if (new Set(all).size !== all.length) continue;
        const gaps = all.slice(1).map((index, j) => index - (all[j] ?? 0));
        const smallest = Math.min(...gaps);
        const largest = Math.max(...gaps);
        if (smallest !== step || largest - smallest > spread) continue;
        const middle = all.slice(1, -1);
        if (fits(middle)) return [first, ...middle.map((index) => place(index)), last];
      }
    }
  }
  return boxesOverlap(first, last, gap) ? [last] : [first, last];
}

export type PlacedAxisLabel = {
  index: number;
  x: number;
  anchor: "start" | "middle" | "end";
  left: number;
  right: number;
  label: AxisLabel;
};

function boxFor(
  x: number,
  width: number,
  anchor: "start" | "middle" | "end",
): { left: number; right: number } {
  if (anchor === "start") return { left: x, right: x + width };
  if (anchor === "end") return { left: x - width, right: x };
  return { left: x - width / 2, right: x + width / 2 };
}

function boxesOverlap(
  a: { left: number; right: number },
  b: { left: number; right: number },
  gap: number,
): boolean {
  return a.right + gap > b.left && b.right + gap > a.left;
}

/** The chart box the labels must stay inside (the svg's own width). */
export type AxisBounds = { left: number; right: number };

/**
 * One label placed on its day. A label that would run past the chart box (the last "no data" day
 * at 320 and 390) is moved in just far enough to sit inside it; no other label is moved.
 */
function placeLabel(
  index: number,
  xs: readonly number[],
  labels: readonly AxisLabel[],
  anchor: "start" | "middle" | "end",
  bounds?: AxisBounds,
): PlacedAxisLabel {
  let x = xs[index] ?? 0;
  const label = labels[index] ?? { primary: "", secondary: null };
  const width = estimateAxisLabelWidth(label);
  let box = boxFor(x, width, anchor);
  if (bounds) {
    if (box.right > bounds.right) x -= box.right - bounds.right;
    else if (box.left < bounds.left) x += bounds.left - box.left;
    box = boxFor(x, width, anchor);
  }
  return { index, x, anchor, left: box.left, right: box.right, label };
}

/**
 * Places x-axis labels so their boxes never overlap. The first label is start-aligned,
 * the last is end-aligned (giving a wide last weekly label room), and in-between labels
 * are kept only when they fit.
 */
export function layoutAxisLabels(
  labels: readonly AxisLabel[],
  xs: readonly number[],
  options: { gap?: number; evenSteps?: boolean; centered?: boolean; bounds?: AxisBounds } = {},
): PlacedAxisLabel[] {
  const gap = options.gap ?? 4;
  const centered = options.centered ?? false;
  const bounds = options.bounds;
  if (options.evenSteps) return layoutEvenAxisLabels(labels, xs, gap, centered, bounds);
  if (centered) return layoutCenteredAxisLabels(labels, xs, gap, bounds);
  const count = Math.min(labels.length, xs.length);
  if (count === 0) return [];
  const place = (index: number, anchor: "start" | "middle" | "end"): PlacedAxisLabel =>
    placeLabel(index, xs, labels, anchor, bounds);
  if (count === 1) return [place(0, "middle")];
  const first = place(0, "start");
  const last = place(count - 1, "end");
  const placed: PlacedAxisLabel[] = [first];
  for (let index = 1; index < count - 1; index++) {
    const prev = placed[placed.length - 1] ?? first;
    const mid = place(index, "middle");
    if (!boxesOverlap(prev, mid, gap) && !boxesOverlap(mid, last, gap)) {
      placed.push(mid);
      continue;
    }
    const end = place(index, "end");
    if (!boxesOverlap(prev, end, gap) && !boxesOverlap(end, last, gap)) {
      placed.push(end);
      continue;
    }
    const start = place(index, "start");
    if (!boxesOverlap(prev, start, gap) && !boxesOverlap(start, last, gap)) placed.push(start);
  }
  placed.push(last);
  return placed;
}

export { GRAIN_LABELS, METRIC_LABELS, WEEKDAY_SHORT };
