/**
 * The Topline page's data (order size), shared by the owner app and
 * `GET /api/v1/restaurants/:restaurantId/topline`. Money is whole paise; dates are IST civil
 * days. Every figure is rebuilt from delivered payout-file orders, pooled first and then
 * computed: never a sum of averages or a max of maxes.
 */
import * as z from "zod";
import { OverviewOutletSchema, OverviewPointSchema } from "./owner-overview.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const ToplineAppSchema = z.enum(["zomato", "swiggy"]);
export type ToplineApp = z.infer<typeof ToplineAppSchema>;
const CivilWeek = z.object({ from: IsoDate, toInclusive: IsoDate });

/** One delivered order: its payout-file value (item total + packaging) and packaging if stored. */
export const ToplineOrderSchema = z.object({
  outletId: z.string(),
  platform: ToplineAppSchema,
  valuePaise: z.number().int(),
  packagingPaise: z.number().int().nullable(),
});
export type ToplineOrder = z.infer<typeof ToplineOrderSchema>;

export const ToplineAppWeeksSchema = z.object({
  platform: ToplineAppSchema,
  latestPaidWeek: CivilWeek.nullable(),
  previousPaidWeek: CivilWeek.nullable(),
  pendingWeek: CivilWeek.nullable(),
});
export type ToplineAppWeeks = z.infer<typeof ToplineAppWeeksSchema>;

export const TOPLINE_MEALTIME_KEYS = [
  "breakfast_orders",
  "lunch_orders",
  "snacks_orders",
  "dinner_orders",
  "late_night_orders",
] as const;
export const TOPLINE_BILL_SIZE_KEYS = [
  "orders_band_lt250",
  "orders_band_250_450",
  "orders_band_450_650",
  "orders_band_650_850",
  "orders_band_gt850",
] as const;

/** Daily-report counts over the last 7 like-for-like days, per outlet. Null = no row, not zero. */
export const ToplineDailyPanelSchema = z.object({
  platform: ToplineAppSchema,
  from: IsoDate,
  toInclusive: IsoDate,
  byOutlet: z.record(z.string(), z.record(z.string(), z.number().nullable())),
});
export type ToplineDailyPanel = z.infer<typeof ToplineDailyPanelSchema>;

export const ToplineDataSchema = z.object({
  asOf: IsoDate,
  lastUpdatedLabel: z.string(),
  outlets: z.array(OverviewOutletSchema),
  apps: z.array(ToplineAppWeeksSchema),
  current: z.array(ToplineOrderSchema),
  previous: z.array(ToplineOrderSchema),
  /** Delivered payout-file value by order date, per app and outlet, through the latest paid week. */
  history: z.array(OverviewPointSchema),
  /** Newest day any shown app's latest paid week covers (each app runs to its own week). A month that ends later is partial. */
  historyThrough: IsoDate.nullable(),
  mealtime: ToplineDailyPanelSchema.nullable(),
  billSize: ToplineDailyPanelSchema.nullable(),
});
export type ToplineData = z.infer<typeof ToplineDataSchema>;

/** Query for GET /api/v1/restaurants/:restaurantId/topline. The server picks the weeks. */
export const OwnerToplineQuerySchema = z
  .object({
    outletIds: z.array(z.string().trim().min(1).max(200)).min(1).max(200).optional(),
    platform: z.enum(["all", "zomato", "swiggy"]).default("all"),
  })
  .strict();
export type OwnerToplineQuery = z.infer<typeof OwnerToplineQuerySchema>;

export const TOPLINE_CARD_KEYS = [
  "gov",
  "orders",
  "aov",
  "max",
  "min",
  "median",
  "packaging",
  "packaging_pct",
] as const;
export type ToplineCardKey = (typeof TOPLINE_CARD_KEYS)[number];

export const TOPLINE_CARD_DEFS: ReadonlyArray<{
  key: ToplineCardKey;
  label: string;
  tooltip: string;
  unit: "paise" | "count" | "pct";
}> = [
  {
    key: "gov",
    label: "Gross Order Value",
    tooltip:
      "Delivered orders in the payout files: item total plus packaging, before discounts. It differs from Overview Sales (daily business reports) and from Payouts (which also count cancelled orders).",
    unit: "paise",
  },
  {
    key: "orders",
    label: "Total Orders",
    tooltip: "Delivered orders in the payout files. Cancelled and rejected orders are left out.",
    unit: "count",
  },
  {
    key: "aov",
    label: "Average Order Value",
    tooltip: "Gross Order Value divided by delivered orders. Recomputed, never averaged.",
    unit: "paise",
  },
  {
    key: "max",
    label: "Max Order Value",
    tooltip:
      "Largest order value (item total + packaging) among delivered orders in the week. Recomputed, not added.",
    unit: "paise",
  },
  {
    key: "min",
    label: "Min Order Value",
    tooltip:
      "Smallest order value (item total + packaging) among delivered orders in the week. Recomputed, not added.",
    unit: "paise",
  },
  {
    key: "median",
    label: "Median Order Value",
    tooltip:
      "Middle order value (item total + packaging) among delivered orders in the week. Recomputed, not added. With an even number of orders, the average of the two middle ones.",
    unit: "paise",
  },
  {
    key: "packaging",
    label: "Total Packaging Charge",
    tooltip: "Packaging charged on delivered orders, as listed in the payout files.",
    unit: "paise",
  },
  {
    key: "packaging_pct",
    label: "Packaging % of Item Total",
    tooltip:
      "Total packaging charge as a share of the item total (Gross Order Value minus packaging) on delivered orders. Not a share of Gross Order Value.",
    unit: "pct",
  },
];

export type ToplineStats = {
  govPaise: number;
  orders: number;
  aovPaise: number | null;
  maxPaise: number | null;
  minPaise: number | null;
  medianPaise: number | null;
  /** Null when any order in the pool has no stored packaging (never a partial sum). */
  packagingPaise: number | null;
  packagingPct: number | null;
};

/** Rounds half away from zero to a whole number. */
export function roundHalfAwayFromZero(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** Middle value; even count = average of the two middle values, rounded half away from zero. */
export function medianPaise(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return roundHalfAwayFromZero((low + high) / 2);
}

/** Pools the orders, then computes. Zero orders: AOV, max, min, median and share are null. */
export function toplineStats(orders: readonly ToplineOrder[]): ToplineStats {
  const values = orders.map((order) => order.valuePaise);
  const gov = values.reduce((total, value) => total + value, 0);
  const count = values.length;
  const packagingKnown = orders.every((order) => order.packagingPaise != null);
  const packaging =
    count > 0 && packagingKnown
      ? orders.reduce((total, order) => total + (order.packagingPaise ?? 0), 0)
      : null;
  return {
    govPaise: gov,
    orders: count,
    aovPaise: count > 0 ? roundHalfAwayFromZero(gov / count) : null,
    maxPaise: count > 0 ? Math.max(...values) : null,
    minPaise: count > 0 ? Math.min(...values) : null,
    medianPaise: medianPaise(values),
    packagingPaise: packaging,
    packagingPct:
      packaging != null && gov - packaging > 0 ? (packaging / (gov - packaging)) * 100 : null,
  };
}

export function toplineStatValue(stats: ToplineStats, key: ToplineCardKey): number | null {
  switch (key) {
    case "gov":
      return stats.govPaise;
    case "orders":
      return stats.orders;
    case "aov":
      return stats.aovPaise;
    case "max":
      return stats.maxPaise;
    case "min":
      return stats.minPaise;
    case "median":
      return stats.medianPaise;
    case "packaging":
      return stats.packagingPaise;
    case "packaging_pct":
      return stats.packagingPct;
  }
}

export type ToplineScope = {
  platform: "all" | ToplineApp;
  outletIds: readonly string[] | null;
};

export function inToplineScope(
  item: { platform: ToplineApp; outletId: string },
  scope: ToplineScope,
): boolean {
  if (scope.platform !== "all" && item.platform !== scope.platform) return false;
  return scope.outletIds == null || scope.outletIds.includes(item.outletId);
}

export const TOPLINE_LIVE_OFF_CODE = "topline_live_off";
