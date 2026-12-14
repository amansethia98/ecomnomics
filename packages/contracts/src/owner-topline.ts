/**
 * The Topline page's data, shared by the owner app (screen and dev fixture) and the API
 * (`GET /api/v1/restaurants/:restaurantId/topline`). Topline uses the same date picker, range
 * and comparison as Overview. Money is whole paise; dates are IST civil days (YYYY-MM-DD).
 *
 * Gross Order Value and AOV are estimates from the daily reports (net sales + discounts).
 * Max, Min, Median and the packaging cards come from payout order rows, so they only show when
 * every day of the chosen range is covered by settled payout files.
 */

import { OWNER_FIGURES } from "./owner-figures.js";
import type { OverviewOutlet, OverviewPoint, OwnerOverviewQuery } from "./owner-overview.js";
import { OwnerOverviewQuerySchema } from "./owner-overview.js";

export type ToplineApp = "zomato" | "swiggy";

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
/** estimate = daily reports, net sales + discounts; daily = daily reports; order = payout order rows. */
export type ToplineCardKind = "estimate" | "daily" | "order";
export type ToplineCardUnit = "paise" | "count" | "pct";

export const TOPLINE_CARD_DEFS: ReadonlyArray<{
  key: ToplineCardKey;
  label: string;
  short: string;
  tooltip: string;
  kind: ToplineCardKind;
  unit: ToplineCardUnit;
}> = [
  {
    key: "gov",
    label: OWNER_FIGURES.gov.label,
    short: "Gross Order Value",
    kind: "estimate",
    unit: "paise",
    tooltip: OWNER_FIGURES.gov.info,
  },
  {
    key: "orders",
    label: OWNER_FIGURES.orders.label,
    short: "Total Orders",
    kind: "daily",
    unit: "count",
    tooltip: OWNER_FIGURES.orders.info,
  },
  {
    key: "aov",
    label: OWNER_FIGURES.aov_gov.label,
    short: "AOV",
    kind: "estimate",
    unit: "paise",
    tooltip: OWNER_FIGURES.aov_gov.info,
  },
  {
    key: "max",
    label: OWNER_FIGURES.max_order.label,
    short: "Max",
    kind: "order",
    unit: "paise",
    tooltip: OWNER_FIGURES.max_order.info,
  },
  {
    key: "min",
    label: OWNER_FIGURES.min_order.label,
    short: "Min",
    kind: "order",
    unit: "paise",
    tooltip: OWNER_FIGURES.min_order.info,
  },
  {
    key: "median",
    label: OWNER_FIGURES.median_order.label,
    short: "Median",
    kind: "order",
    unit: "paise",
    tooltip: OWNER_FIGURES.median_order.info,
  },
  {
    key: "packaging",
    label: OWNER_FIGURES.packaging.label,
    short: "packaging",
    kind: "order",
    unit: "paise",
    tooltip: OWNER_FIGURES.packaging.info,
  },
  {
    key: "packaging_pct",
    label: OWNER_FIGURES.packaging_pct.label,
    short: "packaging %",
    kind: "order",
    unit: "pct",
    tooltip: OWNER_FIGURES.packaging_pct.info,
  },
];

/** First row of cards; the second row is the rest, in TOPLINE_CARD_KEYS order. */
export const TOPLINE_TOP_ROW: readonly ToplineCardKey[] = ["gov", "orders", "aov", "max"];

export type ToplineCard = {
  key: ToplineCardKey;
  label: string;
  tooltip: string;
  kind: ToplineCardKind;
  unit: ToplineCardUnit;
  value: number | null;
  /** The previous period's value, or null when there is nothing fair to compare with. */
  previous: number | null;
  /** Compare on: the current value over only the paired days (the change % base). */
  matched?: number | null;
  /**
   * shown: a figure (or "—" when there were no orders).
   * hidden: a per-order card while the range is not fully covered by settled payout files.
   * not-in: a packaging card whose payout rows do not carry packaging yet.
   */
  state: "shown" | "hidden" | "not-in";
};

export type ToplineGate = {
  /** Every day of the chosen range is covered by settled payout files. */
  covered: boolean;
  /** Every day of the comparison range is covered too, so per-order cards may show a change. */
  compareCovered: boolean;
  /** Newest day every outlet-app with payout files is settled through, capped at asOf. */
  settledThrough: string | null;
  /** The latest fully settled stretch (up to 7 days), for the "View settled period" link. */
  settledView: { from: string; toInclusive: string } | null;
  /** Outlets that have no payout files at all; they are left out of the per-order cards. */
  outletsWithoutPayout: string[];
};

export type ToplinePlatform = {
  platform: ToplineApp;
  name: string;
  govPaise: number | null;
  orders: number | null;
  aovPaise: number | null;
  medianPaise: number | null;
  maxPaise: number | null;
  minPaise: number | null;
  latestDaily: string | null;
  /** The newest payout cycle that has rows, for the callout's payout line. */
  latestSettled: { from: string; toInclusive: string } | null;
  /** Newest day every outlet of this app with payout files is settled through, capped at asOf. */
  settledThrough: string | null;
};

export type ToplinePanel = { labels: string[]; counts: Array<number | null> };

export type ToplineData = {
  asOf: string;
  lastUpdatedLabel: string;
  outletLabel: string;
  outlets: OverviewOutlet[];
  note: string;
  lagNote?: string;
  /** Compare on: "vs …" for the comparison days actually used. */
  compareLabel?: string;
  cards: ToplineCard[];
  gate: ToplineGate;
  platforms: ToplinePlatform[];
  /** Gross Order Value estimate in `salesPaise`, delivered orders in `orders`. */
  daily: OverviewPoint[];
  compareDaily: OverviewPoint[];
  historyDaily: OverviewPoint[];
  mealtime: ToplinePanel | null;
  billSize: ToplinePanel | null;
};

/** Same query as Overview: one date picker and one timeline for both pages. */
export const OwnerToplineQuerySchema = OwnerOverviewQuerySchema;
export type OwnerToplineQuery = OwnerOverviewQuery;

/** Error code the API returns while the live Topline is switched off (same switch as Overview). */
export const TOPLINE_LIVE_OFF_CODE = "topline_live_off";

export const TOPLINE_MEALTIME_KEYS = [
  "breakfast_orders",
  "lunch_orders",
  "snacks_orders",
  "dinner_orders",
  "late_night_orders",
] as const;
export const TOPLINE_MEALTIME_LABELS = ["Breakfast", "Lunch", "Snacks", "Dinner", "Late night"];
export const TOPLINE_BILL_SIZE_KEYS = [
  "orders_band_lt250",
  "orders_band_250_450",
  "orders_band_450_650",
  "orders_band_650_850",
  "orders_band_gt850",
] as const;
export const TOPLINE_BILL_SIZE_LABELS = [
  "Under ₹250",
  "₹250–450",
  "₹450–650",
  "₹650–850",
  "Over ₹850",
];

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

export type ToplineOrderValue = {
  valuePaise: number;
  itemTotalPaise: number | null;
  packagingPaise: number | null;
};

export type ToplineOrderStats = {
  count: number;
  maxPaise: number | null;
  minPaise: number | null;
  medianPaise: number | null;
  /** Null unless every pooled order carries packaging and item total. */
  packagingPaise: number | null;
  packagingPct: number | null;
};

/** Pools the orders, then computes. Rates are rebuilt from summed parts, never averaged. */
export function toplineOrderStats(orders: readonly ToplineOrderValue[]): ToplineOrderStats {
  const values = orders.map((order) => order.valuePaise);
  const count = values.length;
  const known =
    count > 0 &&
    orders.every((order) => order.packagingPaise != null && order.itemTotalPaise != null);
  const packaging = known
    ? orders.reduce((total, order) => total + (order.packagingPaise ?? 0), 0)
    : null;
  const itemTotal = known
    ? orders.reduce((total, order) => total + (order.itemTotalPaise ?? 0), 0)
    : null;
  return {
    count,
    maxPaise: count > 0 ? values.reduce((a, b) => Math.max(a, b)) : null,
    minPaise: count > 0 ? values.reduce((a, b) => Math.min(a, b)) : null,
    medianPaise: medianPaise(values),
    packagingPaise: packaging,
    packagingPct:
      packaging != null && itemTotal != null && itemTotal > 0
        ? (packaging / itemTotal) * 100
        : null,
  };
}
