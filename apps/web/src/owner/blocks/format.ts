import type {
  OwnerMetricDelta,
  OwnerMetricsSeriesPoint,
  OwnerMetricValue,
} from "@rakazo/contracts";
import { addIsoDays, isSettledPayoutKey } from "@rakazo/contracts";
import { isAwaitingArrival } from "./arrival";
import type { BlockPlatform, NamedPlatform } from "./platforms";
import { isNamedPlatform } from "./platforms";

export type { BlockPlatform, NamedPlatform } from "./platforms";

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const decimals = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
/** Percentages always show one decimal so a column lines up: 18.0%, 17.2%. */
const oneDecimal = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Paise to "₹1,23,456" with Indian grouping. Null stays a dash, never ₹0. */
export function formatRupees(paise: number | null | undefined): string {
  if (paise == null) return "—";
  const sign = paise < 0 ? "−" : "";
  return `${sign}₹${rupees.format(Math.abs(paise) / 100)}`;
}

/** "₹4.8L" and "₹1.2Cr": the short form a card falls back to only when the full figure would not fit. */
export function formatCompactValue(value: OwnerMetricValue | null | undefined): string {
  if (value?.status !== "ok" || value.value == null) return "—";
  if (value.unit !== "paise") return formatNumber(value.value, value.unit);
  const rupeesValue = Math.abs(value.value) / 100;
  const sign = value.value < 0 ? "−" : "";
  const short = (amount: number, unit: string) =>
    `${sign}₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(Math.round(amount * 10) / 10)}${unit}`;
  if (rupeesValue >= 1e7) return short(rupeesValue / 1e7, "Cr");
  if (rupeesValue >= 1e5) return short(rupeesValue / 1e5, "L");
  if (rupeesValue >= 1e3) return short(rupeesValue / 1e3, "K");
  return formatValue(value);
}

export function formatNumber(value: number | null | undefined, unit: string): string {
  if (value == null) return "—";
  if (unit === "paise") return formatRupees(value);
  if (unit === "pct") return `${oneDecimal.format(value)}%`;
  return decimals.format(value);
}

export function formatValue(value: OwnerMetricValue | null | undefined): string {
  if (value?.status !== "ok") return "—";
  return formatNumber(value.value, value.unit);
}

/** Number shown in a cell or exported to Excel: rupees for money, as-is otherwise. */
export function plainNumber(value: OwnerMetricValue | null | undefined): number | null {
  if (value?.status !== "ok" || value.value == null) return null;
  return value.unit === "paise" ? Math.round(value.value) / 100 : value.value;
}

/** One quiet tag's worth of gap: who, and which days. */
export interface GapGroup {
  /** `settling`: a figure from settled payouts, which land days after the orders. */
  kind: "missing" | "late" | "settling";
  platforms: NamedPlatform[];
  dates: string[];
}

function hasGap(value: OwnerMetricValue | null | undefined): boolean {
  return (
    value != null &&
    (value.health === "missing" ||
      value.health === "late" ||
      value.health === "empty" ||
      value.health === "mixed" ||
      value.missingDates.length > 0)
  );
}

/**
 * Who and when for a Missing or Late tag. A per-platform value knows its own
 * platform; a combined value looks at the per-platform reads of the same
 * window, so Zomato being late is never blamed on Swiggy's missing days. Each
 * platform's days split into Late (its run has not landed) and Missing, by its
 * own arrival rule; platforms with the same days share a tag.
 */
export function gapGroups(
  value: OwnerMetricValue | null | undefined,
  options: {
    split?: Partial<Record<NamedPlatform, OwnerMetricValue | null | undefined>>;
    /** Day of a one-day bucket, used when the value does not list its missing days. */
    day?: string;
    today?: string;
    hourIst?: number;
  } = {},
): GapGroup[] {
  if (!value) return [];
  const settled = isSettledPayoutKey(value.key);
  // A settled-payout figure that is not there is behind even when the service lists no days.
  const behind = (item: OwnerMetricValue) => hasGap(item) || (settled && item.status !== "ok");
  if (!behind(value)) return [];
  const own = (item: OwnerMetricValue): string[] =>
    item.missingDates.length > 0 ? item.missingDates : options.day ? [options.day] : [];
  const sources: Array<{ platform: NamedPlatform; dates: string[]; late: boolean }> = [];
  if (isNamedPlatform(value.platform)) {
    sources.push({ platform: value.platform, dates: own(value), late: value.health === "late" });
  } else {
    for (const name of Object.keys(options.split ?? {})) {
      const item = options.split?.[name];
      if (item && behind(item)) {
        sources.push({ platform: name, dates: own(item), late: item.health === "late" });
      }
    }
  }
  const groups: GapGroup[] = [];
  const add = (kind: GapGroup["kind"], platform: NamedPlatform, dates: string[]) => {
    const same = groups.find((group) => group.kind === kind && group.dates.join() === dates.join());
    if (same) same.platforms.push(platform);
    else groups.push({ kind, platforms: [platform], dates });
  };
  for (const source of sources) {
    // Settled-payout figures follow the payout cycle, not the orders' morning run.
    if (settled) {
      add("settling", source.platform, source.dates);
      continue;
    }
    // The service itself calls a day late: believe it, whatever the clock says.
    const awaiting = (day: string) =>
      source.late ||
      (options.today != null &&
        isAwaitingArrival(source.platform, day, options.today, options.hourIst));
    const late = source.dates.filter(awaiting);
    const missing = source.dates.filter((day) => !awaiting(day));
    if (late.length > 0) add("late", source.platform, late);
    if (missing.length > 0) add("missing", source.platform, missing);
    if (source.dates.length === 0) add(source.late ? "late" : "missing", source.platform, []);
  }
  return groups;
}

/**
 * The last day in `from`..`to` (exclusive) whose figure is in, or null when
 * none is. Reads the value's own list of missing days.
 */
export function lastDayWithFigure(
  value: OwnerMetricValue | null | undefined,
  from: string,
  to: string,
): string | null {
  if (!value || okNumber(value) == null) return null;
  const missing = new Set(value.missingDates);
  for (let day = addIsoDays(to, -1); day >= from; day = addIsoDays(day, -1)) {
    if (!missing.has(day)) return day;
  }
  return null;
}

/**
 * How far a figure reaches across a whole series: the newest day that has it,
 * per platform. Used to say "settled payouts so far cover up to 21 Nov".
 */
export function figureReach(
  series: readonly OwnerMetricsSeriesPoint[],
  key: string,
  platform: NamedPlatform,
  split?: SplitSeries,
): string | null {
  let reach: string | null = null;
  for (const point of series) {
    const day = lastDayWithFigure(
      platformFigure(point, key, platform, split),
      point.from,
      point.to,
    );
    if (day && (reach == null || day > reach)) reach = day;
  }
  return reach;
}

/** A change is only real when both periods have a figure: no earlier figure is not zero. */
export function hasChange(delta: OwnerMetricDelta | null | undefined): delta is OwnerMetricDelta {
  return delta != null && delta.delta != null && delta.comparison != null;
}

function weekStartOf(day: string, grain: "week_mon_sun" | "week_sun_sat"): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (grain === "week_sun_sat") return addIsoDays(day, -weekday);
  return addIsoDays(day, weekday === 0 ? -6 : 1 - weekday);
}

function monthEndAfter(day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/**
 * Whether a bucket covers less than its whole week or month. The newest one,
 * when its period is still running today, is "so far"; any other is a part.
 */
export function partialKind(
  point: Pick<OwnerMetricsSeriesPoint, "from" | "to">,
  grain: string | null | undefined,
  options: { newest: boolean; today?: string },
): "so_far" | "part" | null {
  let first: string;
  let end: string;
  if (grain === "week_mon_sun" || grain === "week_sun_sat") {
    first = weekStartOf(point.from, grain);
    end = addIsoDays(first, 7);
  } else if (grain === "month") {
    first = `${point.from.slice(0, 8)}01`;
    end = monthEndAfter(point.from);
  } else {
    return null;
  }
  if (point.from === first && point.to >= end) return null;
  const running = options.today != null && end > options.today;
  return options.newest && running && point.to < end ? "so_far" : "part";
}

export interface PickedValue {
  value: OwnerMetricValue | null;
  /** Set when an All read only has one platform's figure for this key. */
  onlyPlatform?: NamedPlatform;
  /** Ratios on an All read come per platform; the row needs its split. */
  perPlatform?: OwnerMetricValue[];
}

/**
 * The figure for one key on the chosen platform. An All read returns one
 * combined row for summable keys and per-platform rows for ratios; ratios are
 * never added together here.
 */
export function pickValue(
  values: readonly OwnerMetricValue[],
  key: string,
  platform: BlockPlatform,
): PickedValue {
  const rows = values.filter((value) => value.key === key);
  const exact = rows.find((value) => value.platform === platform);
  if (exact) return { value: exact };
  if (platform !== "all") return { value: null };
  const perPlatform = rows.filter((value) => isNamedPlatform(value.platform));
  if (perPlatform.length === 1) {
    const only = perPlatform[0] ?? null;
    return { value: only, onlyPlatform: only?.platform };
  }
  if (perPlatform.length > 1) return { value: null, perPlatform };
  return { value: null };
}

export function seriesValues(
  series: readonly OwnerMetricsSeriesPoint[],
  key: string,
  platform: BlockPlatform,
): Array<number | null> {
  return series.map((point) => {
    const picked = pickValue(point.values, key, platform).value;
    return picked && picked.status === "ok" ? picked.value : null;
  });
}

export type SplitSeries = Partial<
  Record<NamedPlatform, readonly OwnerMetricsSeriesPoint[] | undefined>
>;

/** One platform's figure in a bucket: from the bucket itself, else from that platform's own read. */
export function platformFigure(
  point: OwnerMetricsSeriesPoint,
  key: string,
  name: NamedPlatform,
  split?: SplitSeries,
): OwnerMetricValue | null {
  const own = pickValue(point.values, key, name).value;
  if (own) return own;
  const match = split?.[name]?.find((item) => item.from === point.from);
  return match ? pickValue(match.values, key, name).value : null;
}

/**
 * The lines a chart draws for one key. A figure that can be added across
 * platforms is one combined line on All; one that cannot (it has no combined
 * figure) is one line per platform, from the buckets or each platform's read.
 */
export function seriesLines(
  series: readonly OwnerMetricsSeriesPoint[],
  key: string,
  platform: BlockPlatform,
  platforms: readonly NamedPlatform[],
  split?: SplitSeries,
): Array<{ id: string; platform?: NamedPlatform; values: Array<number | null> }> {
  const figure = (point: OwnerMetricsSeriesPoint, name: NamedPlatform) => {
    const value = platformFigure(point, key, name, split);
    return value && value.status === "ok" ? value.value : null;
  };
  if (platform !== "all") {
    return [{ id: platform, platform, values: series.map((point) => figure(point, platform)) }];
  }
  const combined = series.some((point) =>
    point.values.some((value) => value.key === key && value.platform === "all"),
  );
  if (combined || platforms.length < 2) {
    return [{ id: "all", values: seriesValues(series, key, "all") }];
  }
  return platforms.map((name) => ({
    id: name,
    platform: name,
    values: series.map((point) => figure(point, name)),
  }));
}

const SHORT_MONTHS = [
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
];

/** "21 Nov" for an ISO civil date. */
export function shortDay(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  return `${day ?? ""} ${SHORT_MONTHS[(month ?? 1) - 1] ?? ""}`;
}

/** Label for a series bucket: one day, or first to last day (exclusive end). */
export function periodLabel(point: Pick<OwnerMetricsSeriesPoint, "from" | "to">): string {
  const last = new Date(`${point.to}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  const through = last.toISOString().slice(0, 10);
  return through === point.from
    ? shortDay(point.from)
    : `${shortDay(point.from)}–${shortDay(through)}`;
}

/**
 * A short axis label that never runs into its neighbour: the month ("Nov") on a
 * monthly chart, the first day ("23 Nov") on a weekly or daily one. The full
 * range is in the chart's tooltip and the table.
 */
export function periodShortLabel(
  point: Pick<OwnerMetricsSeriesPoint, "from" | "to">,
  grain: string | null | undefined,
): string {
  if (grain === "month") {
    const month = Number(point.from.split("-")[1] ?? 1);
    return SHORT_MONTHS[month - 1] ?? "";
  }
  return shortDay(point.from);
}

/** "2–4 Dec", "28 Dec–2 Jan" or "4 Dec" for sorted ISO days; separate runs are joined with a comma. */
export function dayRange(days: readonly string[]): string {
  const sorted = [...new Set(days)].sort();
  const runs: string[][] = [];
  for (const day of sorted) {
    const run = runs.at(-1);
    if (run && addIsoDays(run.at(-1) ?? "", 1) === day) run.push(day);
    else runs.push([day]);
  }
  return runs
    .map((run) => {
      const first = run[0] ?? "";
      const last = run.at(-1) ?? first;
      if (first === last) return shortDay(first);
      const [, firstMonth] = first.split("-");
      const [, lastMonth] = last.split("-");
      return firstMonth === lastMonth
        ? `${Number(first.split("-")[2])}–${shortDay(last)}`
        : `${shortDay(first)}–${shortDay(last)}`;
    })
    .join(", ");
}

/** The figure to draw: only an ok value with a number counts. */
export function okNumber(value: OwnerMetricValue | null | undefined): number | null {
  return value && value.status === "ok" && value.value != null ? value.value : null;
}
