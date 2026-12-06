import type { OwnerDatePreset } from "@rakazo/contracts";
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

export type OverviewBasis = "daily" | "week";

export type OverviewCardKey =
  | "sales"
  | "orders"
  | "aov"
  | "net_payout"
  | "ad_spend"
  | "platform_charges"
  | "discounts"
  | "refunds"
  | "cancelled_payout"
  | "payout_pct";

export const TOP_ROW: OverviewCardKey[] = ["sales", "orders", "aov", "net_payout"];
export const TREND_METRICS = ["sales", "orders", "aov", "platform", "outlet"] as const;
export type TrendMetric = (typeof TREND_METRICS)[number];
export type TrendGrain = "day" | "week" | "month";

export type OverviewCard = {
  key: OverviewCardKey;
  label: string;
  tooltip: string;
  basis: OverviewBasis;
  metricKey: string;
  value: number | null;
  previous: number | null;
  unit: "paise" | "count" | "pct";
  waiting?: boolean;
  empty?: "no-payout" | "add-in-settings";
};

export type PlatformSeries = { salesPaise: number; orders: number };

export type PlatformHistory = {
  salesPaise: number;
  orders: number;
  adsPaise: number;
  chargesPaise: number;
  discountsPaise: number;
  refundsPaise: number;
  netPayoutPaise: number;
  cancelledPayoutPaise: number;
  grossSalesPaise: number;
};

export type PlatformBlock = {
  platform: "zomato" | "swiggy";
  name: string;
  salesPaise: number;
  orders: number;
  adsPaise: number;
  adsWeekly?: boolean;
  chargesPaise: number;
  discountsPaise: number;
  refundsPaise: number;
  netPayoutPaise: number;
  cancelledPayoutPaise: number;
  grossSalesPaise: number;
  payoutPct: number;
  previous: PlatformHistory;
  latestDaily: string | null;
  latestPaidWeek: { from: string; toInclusive: string } | null;
};

export type OutletSeries = {
  salesPaise: number;
  orders: number;
  zomato: PlatformSeries;
  swiggy: PlatformSeries;
};

export type OverviewPoint = {
  date: string;
  salesPaise: number;
  orders: number;
  zomato: PlatformSeries;
  swiggy: PlatformSeries;
  /** Per-outlet sales and orders for the Outlet Trends split. Optional on older fixtures. */
  outlets?: Record<string, OutletSeries>;
};

export type OverviewOutlet = {
  id: string;
  name: string;
  area?: string;
  platforms?: ReadonlyArray<"zomato" | "swiggy">;
};

export type OverviewData = {
  asOf: string;
  lastUpdatedLabel: string;
  outletLabel: string;
  outlets: OverviewOutlet[];
  note: string;
  lagNote?: string;
  cards: OverviewCard[];
  platforms: PlatformBlock[];
  daily: OverviewPoint[];
  compareDaily: OverviewPoint[];
  /** Optional longer daily history used by Weekly (last 8 weeks) and Monthly (last 6 months). */
  historyDaily?: OverviewPoint[];
  payoutWeekLabel: string;
};

export function changePct(current: number | null, previous: number | null): number | null {
  if (current == null || previous == null || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

/** One decimal, real sign kept. |change| < 0.05 shows as 0 (good). */
export function formatChangePct(pct: number | null): string | null {
  if (pct == null) return null;
  if (Math.abs(pct) < 0.05) return "0%";
  const rounded = Math.round(pct * 10) / 10;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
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

export function changeTone(card: OverviewCard): "good" | "bad" | "flat" | null {
  const pct = changePct(card.value, card.previous);
  if (pct == null) return null;
  if (Math.abs(pct) < 0.05) return "good";
  const lower = LOWER_IS_BETTER_KEYS.has(card.metricKey);
  const down = pct < 0;
  return lower === down ? "good" : "bad";
}

/** Arrow follows good/bad, not the sign of the change. */
export function changeArrow(tone: "good" | "bad" | "flat" | null): string {
  if (tone === "bad") return "↘";
  if (tone === "good" || tone === "flat") return "↗";
  return "";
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

/** Nice-round an axis max to at least 1.08 × data max, 4 ticks plus zero. */
export function axisMax(dataMaxRupees: number): number {
  const target = Math.max(0, dataMaxRupees) * 1.08;
  if (target === 0) return 0;
  const pow = 10 ** Math.floor(Math.log10(target));
  const steps = [1, 1.2, 1.5, 1.6, 2, 2.4, 2.5, 3, 3.6, 4, 4.8, 5, 6, 8, 10];
  for (const step of steps) {
    const candidate = step * pow;
    if (candidate >= target) return candidate;
  }
  return 10 * pow;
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

export function compareWords(
  basis: OverviewBasis,
  compareOff: boolean,
  noEarlier: boolean,
): string {
  if (compareOff || noEarlier) return "";
  return basis === "week" ? "vs last week" : "vs last period";
}
