import type {
  OwnerMetricDelta,
  OwnerMetricsCompare,
  OwnerMetricsSeriesPoint,
  OwnerMetricValue,
} from "@rakazo/contracts";
import { addIsoDays, canSumAcrossDays, isSettledPayoutKey } from "@rakazo/contracts";
import type { MetricsFilter } from "../blocks/filter";
import type { NamedPlatform } from "../blocks/format";
import { figureReach, okNumber } from "../blocks/format";
import { isNamedPlatform } from "../blocks/platforms";
import type { MetricsPart, MetricsSource } from "../blocks/source";

/**
 * How the Sales figure is shown across platforms. Zomato's sales and Swiggy's
 * net sales are not the same definition; the card shows one combined total with
 * a footnote saying so, and a share bar for the two platforms. Change this one
 * line to "per_platform" to show each platform on its own and never add them up.
 */
export type SalesShownAs = "per_platform" | "total_with_note";
export const SALES_SHOWN_AS: SalesShownAs = "total_with_note";

/** The one name the Sales screen draws; each platform's real key is read behind it. */
export const SALES_KEY = "sales_paise";
export const SALES_SOURCE_KEYS: Record<NamedPlatform, string> = {
  zomato: "ops_sales_paise",
  swiggy: "swiggy_net_sales_paise",
};
/** A platform with no sales key of its own (ONDC, Magicpin, …) reports under the display key itself. */
export function salesKeyFor(platform: NamedPlatform): string {
  return SALES_SOURCE_KEYS[platform] ?? SALES_KEY;
}

/** Read with every Sales screen load. These keys exist in the numbers service today. */
export const CORE_KEYS = [
  SALES_KEY,
  "delivered_orders",
  "aov_paise",
  "ad_spend_paise",
  "net_payout_paise",
  "payout_pct",
  "effective_discount_pct",
] as const;

/**
 * Read apart and tolerantly: the service rejects a key it does not know, and
 * these only exist once the derived figures are in. A refused or empty read
 * just leaves these cards and rows out.
 */
export const OPTIONAL_KEYS = [
  "charges_pct",
  "commission_pct",
  "avg_discount_per_order_paise",
] as const;

/**
 * The real keys behind the display key, for the platform being read: one sales
 * key per linked platform on All (any number of platforms), or that platform's own.
 */
export function realKeys(
  keys: readonly string[],
  platform: string,
  platforms: readonly NamedPlatform[] = Object.keys(SALES_SOURCE_KEYS),
): string[] {
  const out: string[] = [];
  for (const key of keys) {
    if (key !== SALES_KEY) {
      out.push(key);
      continue;
    }
    const named = platform === "all" ? platforms : [platform];
    for (const name of named) {
      const real = salesKeyFor(name);
      if (!out.includes(real)) out.push(real);
    }
  }
  return out;
}

function namedPlatform(platform: string): NamedPlatform | null {
  return isNamedPlatform(platform) ? platform : null;
}

function rekeyList<T extends { key: string; platform: string }>(list: readonly T[]): T[] {
  return list.flatMap((item) => {
    const named = namedPlatform(item.platform);
    if (named && item.key === salesKeyFor(named)) return [{ ...item, key: SALES_KEY }];
    // Another platform's sales key never belongs on this platform's row.
    if (Object.values(SALES_SOURCE_KEYS).includes(item.key)) return [];
    return [item];
  });
}

function sumValues(rows: OwnerMetricValue[]): OwnerMetricValue | null {
  const [first] = rows;
  if (!first || rows.length < 2 || rows.some((row) => okNumber(row) == null)) return null;
  const dates = [...new Set(rows.flatMap((row) => row.missingDates))].sort();
  return {
    ...first,
    platform: "all",
    value: rows.reduce((sum, row) => sum + (row.value ?? 0), 0),
    coverageDays: Math.min(...rows.map((row) => row.coverageDays)),
    expectedDays: Math.max(...rows.map((row) => row.expectedDays)),
    missingDates: dates,
    updatingDates: [...new Set(rows.flatMap((row) => row.updatingDates))].sort(),
    partialDates: [...new Set(rows.flatMap((row) => row.partialDates))].sort(),
    provisional: rows.some((row) => row.provisional),
    restated: rows.some((row) => row.restated),
    health: rows.every((row) => row.health === first.health) ? first.health : "mixed",
    reason: undefined,
  };
}

function sumDeltas(rows: OwnerMetricDelta[]): OwnerMetricDelta | null {
  if (rows.length < 2 || rows.some((row) => row.current == null)) return null;
  const current = rows.reduce((sum, row) => sum + (row.current ?? 0), 0);
  const whole = rows.every((row) => row.comparison != null);
  const comparison = whole ? rows.reduce((sum, row) => sum + (row.comparison ?? 0), 0) : null;
  const delta = comparison == null ? null : current - comparison;
  return {
    key: SALES_KEY,
    platform: "all",
    current,
    comparison,
    delta,
    deltaPct: comparison ? (delta ?? 0) / comparison : null,
    contribution: delta,
  };
}

function withTotal(values: OwnerMetricValue[]): OwnerMetricValue[] {
  const total = sumValues(values.filter((value) => value.key === SALES_KEY));
  return total ? [...values, total] : values;
}

const AOV_KEY = "aov_paise";
const ORDERS_KEY = "delivered_orders";

/**
 * A combined average order value is total sales over total orders, and only
 * where both cover the same days. Otherwise the two platforms stay side by side.
 */
function withCombinedAov(values: OwnerMetricValue[]): OwnerMetricValue[] {
  if (values.some((value) => value.key === AOV_KEY && value.platform === "all")) return values;
  const sales = values.find((value) => value.key === SALES_KEY && value.platform === "all");
  const orders = values.find((value) => value.key === ORDERS_KEY && value.platform === "all");
  const money = okNumber(sales);
  const count = okNumber(orders);
  if (!sales || !orders || money == null || count == null || count <= 0) return values;
  const same =
    sales.expectedDays === orders.expectedDays &&
    sales.missingDates.join() === orders.missingDates.join();
  if (!same) return values;
  return [...values, { ...sales, key: AOV_KEY, value: money / count, unit: "paise" }];
}

function combinedAovDelta(deltas: OwnerMetricDelta[]): OwnerMetricDelta | null {
  const sales = deltas.find((item) => item.key === SALES_KEY && item.platform === "all");
  const orders = deltas.find((item) => item.key === ORDERS_KEY && item.platform === "all");
  if (!sales || !orders || sales.current == null || !orders.current) return null;
  const current = sales.current / orders.current;
  const comparison =
    sales.comparison != null && orders.comparison ? sales.comparison / orders.comparison : null;
  const delta = comparison == null ? null : current - comparison;
  return {
    key: AOV_KEY,
    platform: "all",
    current,
    comparison,
    delta,
    deltaPct: comparison ? (delta ?? 0) / comparison : null,
    contribution: null,
  };
}

/** Turns one read from the service into what the Sales screen draws. Sales per platform; a total only when asked. */
export function shapeSales(part: MetricsPart, shown: SalesShownAs): MetricsPart {
  const total = shown === "total_with_note";
  const values = (list: OwnerMetricValue[]) =>
    total ? withCombinedAov(withTotal(rekeyList(list))) : rekeyList(list);
  const point = (item: OwnerMetricsSeriesPoint): OwnerMetricsSeriesPoint => ({
    ...item,
    values: values(item.values),
  });
  const compare: OwnerMetricsCompare | null = part.compare && {
    ...part.compare,
    values: values(part.compare.values),
    deltas: (() => {
      const list = rekeyList(part.compare.deltas);
      const sum = total ? sumDeltas(list.filter((delta) => delta.key === SALES_KEY)) : null;
      const joined = sum ? [...list, sum] : list;
      const aov = total && !joined.some((d) => d.key === AOV_KEY && d.platform === "all");
      const combined = aov ? combinedAovDelta(joined) : null;
      return combined ? [...joined, combined] : joined;
    })(),
  };
  return {
    ...part,
    values: values(part.values),
    series: part.series?.map(point) ?? part.series,
    compare,
  };
}

type Readable = Pick<MetricsPart, "values"> & {
  series?: MetricsPart["series"] | null;
  compare?: MetricsPart["compare"] | null;
};

/** Joins a second read (the optional keys) onto the first, one figure per key and platform. */
export function mergeParts<T extends Readable>(core: T, extra: T | null | undefined): T {
  if (!extra) return core;
  const join = <U extends { key: string; platform: string }>(base: U[], more: U[]): U[] => [
    ...base,
    ...more.filter(
      (item) => !base.some((entry) => entry.key === item.key && entry.platform === item.platform),
    ),
  ];
  const series = core.series?.map((point) => {
    const other = extra.series?.find((item) => item.from === point.from && item.to === point.to);
    return other ? { ...point, values: join(point.values, other.values) } : point;
  });
  const compare =
    core.compare && extra.compare
      ? {
          ...core.compare,
          values: join(core.compare.values, extra.compare.values),
          deltas: join(core.compare.deltas, extra.compare.deltas),
        }
      : core.compare;
  return { ...core, values: join(core.values, extra.values), series, compare };
}

/**
 * Wraps a numbers source for the Sales screen. The screen asks for the display
 * key; this asks the service for the real per-platform keys and gives back the
 * display key, so every shared block can draw Sales like any other figure.
 */
export function salesSource(
  inner: MetricsSource,
  shown: SalesShownAs = SALES_SHOWN_AS,
): MetricsSource {
  return {
    context: inner.context,
    async read(params) {
      const platform = params.get("platform") ?? "all";
      const keys = (params.get("keys") ?? "").split(",").filter(Boolean);
      const asked = new URLSearchParams(params);
      asked.set("keys", realKeys(keys, platform, inner.context.platforms).join(","));
      return shapeSales(await inner.read(asked), shown);
    },
  };
}

/** Figures that come from settled payouts and add up over days (the payout money itself). */
export function isSettledSum(key: string): boolean {
  return isSettledPayoutKey(key) && canSumAcrossDays(key);
}

/**
 * Settled payouts land days after the orders, so a window's payout total only
 * covers part of the window. A change against a full earlier window would be
 * unfair, so those changes are left out until the whole window has settled.
 */
export function comparableDeltas(
  deltas: readonly OwnerMetricDelta[] | null,
  reach: Partial<Record<NamedPlatform, string | null>>,
  filter: Pick<MetricsFilter, "to">,
  platforms: readonly NamedPlatform[],
): OwnerMetricDelta[] | null {
  if (!deltas) return null;
  const lastDay = addIsoDays(filter.to, -1);
  return deltas.filter((delta) => {
    if (!isSettledSum(delta.key)) return true;
    const needed = namedPlatform(delta.platform) ? [delta.platform as NamedPlatform] : platforms;
    return needed.length > 0 && needed.every((name) => (reach[name] ?? "") >= lastDay);
  });
}

/** How far each platform's settled payouts reach in the window. */
export function settledReach(
  series: readonly OwnerMetricsSeriesPoint[],
  platforms: readonly NamedPlatform[],
  split?: Parameters<typeof figureReach>[3],
  key = "net_payout_paise",
): Partial<Record<NamedPlatform, string | null>> {
  return Object.fromEntries(platforms.map((name) => [name, figureReach(series, key, name, split)]));
}

/**
 * A change between two windows that hold very different numbers of days of
 * data is not real growth: most of it is the missing days. When a summed figure
 * (sales, orders, spend, payout) has figures on fewer than three quarters as
 * many days on one side as on the other, its change is left out and the card
 * says why. Ratios (percentages, averages) are fair across uneven days and keep
 * their change.
 */
export const FAIR_COVERAGE = 0.75;

export interface UnevenCoverage {
  key: string;
  platform: string;
  /** Days with a figure in the shown window. */
  now: number;
  /** Days with a figure in the earlier window. */
  before: number;
}

export function unevenCoverage(
  values: readonly OwnerMetricValue[],
  earlier: readonly OwnerMetricValue[] | null | undefined,
): UnevenCoverage[] {
  if (!earlier) return [];
  const out: UnevenCoverage[] = [];
  for (const value of values) {
    if (!canSumAcrossDays(value.key) && value.key !== SALES_KEY) continue;
    if (value.kind !== "sum") continue;
    // Settled payouts have their own rule (the change waits until the window has settled).
    if (isSettledSum(value.key)) continue;
    const other = earlier.find(
      (item) => item.key === value.key && item.platform === value.platform,
    );
    if (!other || okNumber(value) == null || okNumber(other) == null) continue;
    const now = value.coverageDays;
    const before = other.coverageDays;
    if (now <= 0 || before <= 0) continue;
    if (before < now * FAIR_COVERAGE || now < before * FAIR_COVERAGE) {
      out.push({ key: value.key, platform: value.platform, now, before });
    }
  }
  return out;
}

/** Leaves out the changes `unevenCoverage` found unfair. */
export function fairDeltas(
  deltas: readonly OwnerMetricDelta[] | null,
  uneven: readonly UnevenCoverage[],
): OwnerMetricDelta[] | null {
  if (!deltas) return null;
  return deltas.filter(
    (delta) => !uneven.some((item) => item.key === delta.key && item.platform === delta.platform),
  );
}
