import type {
  OverviewBasis,
  OverviewCard,
  OverviewCardKey,
  OwnerDatePreset,
  PlatformBlock,
} from "@rakazo/contracts";
import { comparisonRange } from "@rakazo/contracts";

export const OVERVIEW_PRESET_LABELS: Record<OwnerDatePreset, string> = {
  latest_day: "Latest full day",
  last_7: "Last 7 Days",
  last_30: "Last 30 days",
  last_week: "Last week",
  last_month: "Last month",
  this_month: "This month so far",
  last_90: "Last 90 days",
  custom: "Custom",
};

export const LOWER_IS_BETTER_KEYS = new Set([
  "ad_spend_paise",
  "platform_charges_paise",
  "discount_paise",
  "complaints_cancellation_charges_paise",
  "cancelled_payout_paise",
  "cancelled_orders",
  "charges_pct",
  "commission_pct",
  "ads_pct",
  "effective_discount_pct",
  "burn_pct",
  "lost_sales_paise",
]);

export type {
  OutletSeries,
  OverviewBasis,
  OverviewCard,
  OverviewCardKey,
  OverviewData,
  OverviewOutlet,
  OverviewPoint,
  PlatformBlock,
  PlatformHistory,
  PlatformSeries,
} from "@rakazo/contracts";

export const TOP_ROW: OverviewCardKey[] = ["sales", "orders", "aov", "net_payout"];
export const TREND_METRICS = [
  "sales",
  "orders",
  "aov",
  "platform",
  "outlet",
  "charges",
  "charges_pct",
  "commission_pct",
  "count",
  "complaints_pct",
  "discounts",
  "discount_per100",
  "discount_orders_pct",
  "discount_avg",
  "ad_spend",
  "ad_sales",
  "ad_orders",
  "ad_return",
] as const;

/**
 * Per-app day metrics (Charges and Refunds): ₹ (Order Value or Platform Charges), the two shares
 * of Order Value, a daily-report count drawn as stacked columns, and complaints as a share of
 * orders. A day with no figure is a gap, never zero.
 */
export function isChargeMetric(metric: TrendMetric): boolean {
  return (
    metric === "charges" ||
    metric === "charges_pct" ||
    metric === "commission_pct" ||
    metric === "count" ||
    metric === "complaints_pct" ||
    isDiscountMetric(metric) ||
    isAdsMetric(metric)
  );
}
/** Ads: Zomato spend columns, stacked ad sales and ad orders, and the return line (×). */
export function isAdsMetric(metric: TrendMetric): boolean {
  return (
    metric === "ad_spend" ||
    metric === "ad_sales" ||
    metric === "ad_orders" ||
    metric === "ad_return"
  );
}
/** Discounts: ₹ stacked columns, ₹ per ₹100 of order value, % of orders, ₹ per order. */
export function isDiscountMetric(metric: TrendMetric): boolean {
  return (
    metric === "discounts" ||
    metric === "discount_per100" ||
    metric === "discount_orders_pct" ||
    metric === "discount_avg"
  );
}
export function isPctChargeMetric(metric: TrendMetric): boolean {
  return (
    metric === "charges_pct" ||
    metric === "commission_pct" ||
    metric === "complaints_pct" ||
    metric === "discount_per100" ||
    metric === "discount_orders_pct"
  );
}
export type TrendMetric = (typeof TREND_METRICS)[number];
export type TrendGrain = "day" | "week" | "month";

export function changePct(current: number | null, previous: number | null): number | null {
  if (current == null || previous == null || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

/** One decimal, the way the card prints it. 0.04 and -0.04 both become 0. */
export function roundedChangePct(pct: number): number {
  return Math.round(pct * 10) / 10;
}

/** One decimal, real sign kept. A value that rounds to 0.0 prints as `0%`, never `-0%`. */
export function formatChangePct(pct: number | null): string | null {
  if (pct == null) return null;
  const rounded = roundedChangePct(pct);
  if (rounded === 0) return "0%";
  const sign = rounded > 0 ? "+" : "-";
  return `${sign}${Math.abs(rounded).toFixed(1)}%`;
}

export function rupeesFromPaise(paise: number): number {
  return Math.round(paise / 100);
}

export function formatRupeeCard(paise: number | null): string {
  if (paise == null) return "—";
  const rupees = rupeesFromPaise(paise);
  const sign = rupees < 0 ? "−" : "";
  return `${sign}₹${Math.abs(rupees).toLocaleString("en-IN")}`;
}

export function formatCount(value: number | null): string {
  if (value == null) return "—";
  return value.toLocaleString("en-IN");
}

export function formatPctCard(value: number | null): string {
  if (value == null) return "—";
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

export function formatCardValue(card: OverviewCard): string {
  if (card.empty) return "—";
  if (card.unit === "paise") return formatRupeeCard(card.value);
  if (card.unit === "count") return formatCount(card.value);
  return formatPctCard(card.value);
}

/**
 * The change % for a card: compare on uses only the paired days (matched), never the full period.
 * With no matched figure there is no %, instead of quietly using the full-period figure.
 */
export function cardChangePct(card: {
  value: number | null;
  previous: number | null;
  matched?: number | null;
}): number | null {
  return changePct(card.matched ?? null, card.previous);
}

export function changeTone(card: OverviewCard): "good" | "bad" | "flat" | null {
  const pct = cardChangePct(card);
  if (pct == null) return null;
  const rounded = roundedChangePct(pct);
  if (rounded === 0) return "flat";
  const lower = LOWER_IS_BETTER_KEYS.has(card.metricKey);
  const down = rounded < 0;
  return lower === down ? "good" : "bad";
}

/**
 * Arrow follows the sign of the displayed (rounded) change. A value that rounds to 0.0%
 * is a neutral flat marker, not an up or down arrow. Colour comes from changeTone.
 */
export function changeArrow(pct: number | null): string {
  if (pct == null) return "";
  const rounded = roundedChangePct(pct);
  if (rounded === 0) return "→";
  if (rounded < 0) return "↘";
  return "↗";
}

export function aovPaise(salesPaise: number | null, orders: number | null): number | null {
  if (salesPaise == null || orders == null || orders === 0) return null;
  return Math.round(salesPaise / orders);
}

export function payoutPct(
  netPayoutPaise: number | null,
  grossSalesPaise: number | null,
): number | null {
  if (netPayoutPaise == null || grossSalesPaise == null || grossSalesPaise === 0) return null;
  return (netPayoutPaise / grossSalesPaise) * 100;
}

export function platformChargesPaise(parts: {
  commissionPaise: number;
  platformFeesPaise: number;
  taxesPaise: number;
  tdsPaise: number;
  tcsPaise: number;
}): number {
  return (
    parts.commissionPaise +
    parts.platformFeesPaise +
    parts.taxesPaise +
    parts.tdsPaise +
    parts.tcsPaise
  );
}

export function salesShare(platforms: readonly PlatformBlock[]): {
  zomato: number;
  swiggy: number;
} {
  const z = platforms.find((item) => item.platform === "zomato")?.salesPaise ?? 0;
  const s = platforms.find((item) => item.platform === "swiggy")?.salesPaise ?? 0;
  const total = z + s;
  if (total === 0) return { zomato: 0, swiggy: 0 };
  return { zomato: (z / total) * 100, swiggy: (s / total) * 100 };
}

export function shortRupee(rupees: number): string {
  const sign = rupees < 0 ? "−" : "";
  const abs = Math.abs(rupees);
  if (abs === 0) return "₹0";
  if (abs >= 100_000) {
    const lakhs = abs / 100_000;
    const text =
      lakhs >= 10
        ? String(Math.round(lakhs))
        : (Math.round(lakhs * 10) / 10).toFixed(1).replace(/\.0$/, "");
    return `${sign}₹${text}L`;
  }
  if (abs >= 1000) {
    const thousands = abs / 1000;
    const text =
      thousands >= 10
        ? String(Math.round(thousands))
        : (Math.round(thousands * 10) / 10).toFixed(1).replace(/\.0$/, "");
    return `${sign}₹${text}K`;
  }
  return `${sign}₹${abs.toLocaleString("en-IN")}`;
}

export function lastUpdatedLabel(asOf: string): string {
  const [year, month, day] = asOf.split("-").map(Number);
  const months = [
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
  return `${months[(month ?? 1) - 1]} ${day}, ${year}`;
}

export function rangeForPreset(
  preset: OwnerDatePreset,
  asOf: string,
  compare: "on" | "off",
  custom?: { from: string; toInclusive: string },
  firstDataDay?: string,
) {
  return comparisonRange({ preset, asOf, compare, custom, firstDataDay });
}

export function compareWords(compareOff: boolean, noEarlier: boolean): string {
  if (compareOff || noEarlier) return "";
  return "vs prev";
}

/** The same words in full, for the hover text on a change line. */
export function compareWordsFull(basis: OverviewBasis): string {
  return basis === "week" ? "vs last week" : "vs last period";
}
