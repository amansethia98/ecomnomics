import type {
  OwnerMetricDelta,
  OwnerMetricsSeriesPoint,
  OwnerMetricValue,
} from "@rakazo/contracts";
import { addIsoDays, comparisonRange, isSettledPayoutKey } from "@rakazo/contracts";
import type { BlocksContext, MetricsPart, MetricsSource } from "./source";

/**
 * A made-up numbers service for the dev page: not any real restaurant. It
 * answers the same query the real service does (platform, from, to, grain,
 * compare), so the page's filters really change what is drawn.
 *
 * Today is 19 Jan 2026. Zomato's figures reach 17 Jan (18 Jan is still to
 * arrive); Swiggy's reach 15 Jan (16 and 17 Jan are missing, 18 Jan is still to
 * arrive). Before 1 Jun 2025 there is nothing.
 */
export const FIXTURE_TODAY = "2026-01-19";
const FIRST_DAY = "2025-06-01";
type Named = "zomato" | "swiggy";

function hasDay(platform: Named, day: string): boolean {
  if (day < FIRST_DAY || day >= FIXTURE_TODAY) return false;
  const lastZomato = addIsoDays(FIXTURE_TODAY, -2);
  const lastSwiggy = addIsoDays(FIXTURE_TODAY, -4);
  return day <= (platform === "zomato" ? lastZomato : lastSwiggy);
}

/** Settled payouts land later than orders: Zomato's reach 5 days back, Swiggy's 10. */
function hasPayout(platform: Named, day: string): boolean {
  return (
    hasDay(platform, day) && day <= addIsoDays(FIXTURE_TODAY, platform === "zomato" ? -5 : -10)
  );
}

interface Day {
  /** Whether this day's payout has settled yet. */
  settled: boolean;
  sales: number;
  orders: number;
  ads: number;
  discount: number;
  payout: number;
  commission: number;
}

function figures(platform: Named, day: string): Day | null {
  if (!hasDay(platform, day)) return null;
  const index = Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const weekend = weekday === 0 || weekday === 6 || weekday === 5;
  const base = platform === "zomato" ? 40 : 25;
  const orders = base + (weekend ? 12 : 0) + (index % 5);
  const sales = orders * (platform === "zomato" ? 31_000 : 28_500) + (index % 7) * 1_000;
  return {
    settled: hasPayout(platform, day),
    sales,
    orders,
    ads: index % 4 === 0 ? 0 : platform === "zomato" ? 60_000 : 35_000,
    discount: Math.round(sales * (0.07 + (index % 5) / 100)),
    payout: Math.round(sales * (0.64 + (index % 9) / 100)),
    commission: Math.round(sales * ((platform === "zomato" ? 0.2 : 0.18) + (index % 4) / 200)),
  };
}

function daysIn(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day < to; day = addIsoDays(day, 1)) days.push(day);
  return days;
}

type Total = Omit<Day, "settled"> & {
  present: number;
  expected: number;
  missing: string[];
  /** Days whose payout has settled, and the sales on those days (the ratios' base). */
  settledPresent: number;
  settledMissing: string[];
  settledSales: number;
};

function total(platform: Named, days: readonly string[], share: number): Total {
  const sum: Total = {
    sales: 0,
    orders: 0,
    ads: 0,
    discount: 0,
    payout: 0,
    commission: 0,
    present: 0,
    expected: days.length,
    missing: [],
    settledPresent: 0,
    settledMissing: [],
    settledSales: 0,
  };
  for (const day of days) {
    const f = figures(platform, day);
    if (!f) {
      sum.missing.push(day);
      sum.settledMissing.push(day);
      continue;
    }
    sum.present += 1;
    sum.sales += Math.round(f.sales * share);
    sum.orders += Math.round(f.orders * share);
    sum.ads += Math.round(f.ads * share);
    if (!f.settled) {
      sum.settledMissing.push(day);
      continue;
    }
    sum.settledPresent += 1;
    sum.settledSales += Math.round(f.sales * share);
    sum.discount += Math.round(f.discount * share);
    sum.payout += Math.round(f.payout * share);
    sum.commission += Math.round(f.commission * share);
  }
  return sum;
}

function make(
  key: string,
  platform: OwnerMetricValue["platform"],
  unit: OwnerMetricValue["unit"],
  kind: OwnerMetricValue["kind"],
  value: number | null,
  present: number,
  expected: number,
  missing: readonly string[],
): OwnerMetricValue {
  const empty = present === 0 || value == null;
  return {
    key,
    platform,
    unit,
    kind,
    accuracy: "exact",
    value: empty ? null : value,
    status: empty ? "not_available" : "ok",
    coverageDays: present,
    expectedDays: expected,
    missingDates: [...missing],
    updatingDates: [],
    partialDates: [],
    provisional: false,
    restated: false,
    health: empty ? "empty" : missing.length > 0 ? "mixed" : "fresh",
  };
}

const ratio = (num: number, den: number) =>
  den === 0 ? null : Math.round((num / den) * 10_000) / 100;

function platformValues(
  platform: Named,
  days: readonly string[],
  share: number,
): OwnerMetricValue[] {
  const t = total(platform, days, share);
  const m = (
    key: string,
    unit: OwnerMetricValue["unit"],
    kind: OwnerMetricValue["kind"],
    value: number | null,
  ) =>
    isSettledPayoutKey(key)
      ? make(key, platform, unit, kind, value, t.settledPresent, t.expected, t.settledMissing)
      : make(key, platform, unit, kind, value, t.present, t.expected, t.missing);
  return [
    m("gross_sales_paise", "paise", "sum", t.sales),
    m("delivered_orders", "count", "sum", t.orders),
    m("gross_aov_paise", "paise", "ratio", t.orders ? Math.round(t.sales / t.orders) : null),
    m("ad_spend_paise", "paise", "sum", t.ads),
    m("payout_pct", "pct", "ratio", ratio(t.payout, t.settledSales)),
    m("effective_discount_pct", "pct", "ratio", ratio(t.discount, t.settledSales)),
    m("commission_pct", "pct", "ratio", ratio(t.commission, t.settledSales)),
  ];
}

/** An All read: orders and ad spend add up; sales and the ratios stay per platform, as the real service does for ops sales. */
function allValues(days: readonly string[], share: number): OwnerMetricValue[] {
  const z = total("zomato", days, share);
  const s = total("swiggy", days, share);
  const present = Math.max(z.present, s.present);
  const missing = [...new Set([...z.missing, ...s.missing])].sort();
  const combined = (key: string, unit: OwnerMetricValue["unit"], value: number) =>
    make(key, "all", unit, "sum", value, present, days.length, missing);
  const zomato = platformValues("zomato", days, share);
  const swiggy = platformValues("swiggy", days, share);
  const per = (list: OwnerMetricValue[]) =>
    list.filter((value) => value.key !== "delivered_orders" && value.key !== "ad_spend_paise");
  return [
    combined("delivered_orders", "count", z.orders + s.orders),
    combined("ad_spend_paise", "paise", z.ads + s.ads),
    ...per(zomato),
    ...per(swiggy),
  ];
}

/** Made-up split of the figures between the two outlets, so the outlet filter changes the numbers. */
const OUTLET_SHARE: Record<string, number> = { "outlet-a": 0.6, "outlet-b": 0.4 };

function valuesFor(
  platform: "all" | Named,
  days: readonly string[],
  share: number,
): OwnerMetricValue[] {
  return platform === "all" ? allValues(days, share) : platformValues(platform, days, share);
}

const SUMMABLE = new Set(["gross_sales_paise", "delivered_orders", "ad_spend_paise"]);

function deltas(current: OwnerMetricValue[], before: OwnerMetricValue[]): OwnerMetricDelta[] {
  return current.map((now) => {
    const then = before.find((item) => item.key === now.key && item.platform === now.platform);
    const a = now.status === "ok" ? now.value : null;
    const b = then?.status === "ok" ? then.value : null;
    const change = a != null && b != null ? a - b : null;
    return {
      key: now.key,
      platform: now.platform,
      current: a,
      comparison: b,
      delta: change,
      // The numbers service sends a fraction: -0.31 is -31%.
      deltaPct: change != null && b ? change / b : null,
      contribution: SUMMABLE.has(now.key) ? change : null,
    };
  });
}

function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addIsoDays(day, weekday === 0 ? -6 : 1 - weekday);
}

function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function nextMonth(first: string): string {
  const [year = 0, month = 1] = first.split("-").map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

function buckets(from: string, to: string, grain: string): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let cursor = from;
  while (cursor < to) {
    const end =
      grain === "day"
        ? addIsoDays(cursor, 1)
        : grain === "month"
          ? nextMonth(monthStart(cursor))
          : addIsoDays(mondayOf(cursor), 7);
    out.push({ from: cursor, to: end > to ? to : end });
    cursor = end;
  }
  return out;
}

function read(params: URLSearchParams): MetricsPart {
  const platform = (params.get("platform") ?? "all") as "all" | Named;
  const from = params.get("from") ?? addIsoDays(FIXTURE_TODAY, -14);
  const to = params.get("to") ?? FIXTURE_TODAY;
  const grain = params.get("grain") ?? "day";
  const kind = params.get("compare");
  const picked = (params.get("outletIds") ?? "").split(",").filter(Boolean);
  const share =
    picked.length === 0 ? 1 : picked.reduce((sum, id) => sum + (OUTLET_SHARE[id] ?? 0), 0);
  const weekGrain = grain === "week_mon_sun";
  // The running week stays, cut at the window end: the columns always add up to the cards.
  const series: OwnerMetricsSeriesPoint[] = buckets(from, to, grain).map((bucket) => ({
    from: bucket.from,
    to: bucket.to,
    restated: false,
    provisional: false,
    values: valuesFor(platform, daysIn(bucket.from, bucket.to), share),
    adjustments: { amountPaise: 0, byDate: [] },
    ...(weekGrain
      ? {
          daysInWeek: daysIn(bucket.from, bucket.to).length,
          isPartialWeek: daysIn(bucket.from, bucket.to).length < 7,
        }
      : {}),
  }));
  const values = valuesFor(platform, daysIn(from, to), share);
  const before = kind ? comparisonRange(from, to, kind as never) : null;
  const beforeValues = before ? valuesFor(platform, daysIn(before.from, before.to), share) : [];
  return {
    platform,
    from,
    to,
    grain: grain as MetricsPart["grain"],
    lagBanner: true,
    lastCompleteDay: addIsoDays(FIXTURE_TODAY, -4),
    note: null,
    values,
    series,
    compare:
      kind && before
        ? {
            kind: kind as NonNullable<MetricsPart["compare"]>["kind"],
            from: before.from,
            to: before.to,
            values: beforeValues,
            deltas: deltas(values, beforeValues),
          }
        : null,
  };
}

const CONTEXT: BlocksContext = {
  restaurantName: "Sample Kitchen",
  today: FIXTURE_TODAY,
  hourIst: 12,
  outlets: [
    { id: "outlet-a", name: "Outlet A" },
    { id: "outlet-b", name: "Outlet B" },
  ],
  platforms: ["zomato", "swiggy"],
  moneyWent: {
    platform: "zomato",
    from: "2026-01-05",
    to: "2026-01-12",
    basePaise: 1_000_000_00 / 10,
    lines: [
      { id: "commission", label: "Commission", paise: 1_900_000 },
      { id: "fees", label: "Platform fees", paise: 450_000 },
      { id: "taxes", label: "GST on fees", paise: 423_000 },
      { id: "tds", label: "TDS", paise: 100_000 },
      { id: "tcs", label: "TCS", paise: 50_000 },
      { id: "ads", label: "Ads", paise: 600_000 },
      { id: "discounts", label: "Discounts", paise: 800_000 },
      { id: "complaints", label: "Complaints & cancellations", paise: 120_000 },
      { id: "adjustments", label: "Adjustments", paise: null },
    ],
  },
};

export function fixtureSource(): MetricsSource {
  return { context: CONTEXT, read: async (params) => read(params) };
}
