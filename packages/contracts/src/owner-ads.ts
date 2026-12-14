/**
 * The Advertisements page: what ads cost, and what they brought back. Cards, chart and the per-app
 * panel come from the daily reports. Swiggy charges ads once a week in its payout, so its cost
 * comes only from paid payout weeks (never a daily figure, never an estimate). Zomato's own stored
 * ratios (ROI, click rate) are never read: every ratio is rebuilt from summed parts. Dates are IST
 * civil days (YYYY-MM-DD); money is whole paise.
 */
import * as z from "zod";
import { addIsoDays } from "./metric-dates.js";
import { OverviewDataSchema } from "./owner-overview.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);
export type AdsApp = z.infer<typeof App>;

/** Daily-report figures on one app's day. Null: no figure that day (never counted as 0). */
export const ADS_DAY_FIELDS = [
  /** All sales that day (paise): Zomato sales, Swiggy net sales. */
  "sales",
  /** Zomato only: ad spend before GST (paise). Swiggy has no daily ad cost. */
  "spend",
  /** Sales the app credits to ads (paise). Swiggy: ad-click ads only. */
  "adSales",
  /** Orders the app credits to ads. Swiggy: ad-click ads only. */
  "adOrders",
  /** Zomato only: people who saw an ad. */
  "views",
  /** Menu opens from an ad. */
  "menuOpens",
  /** Swiggy impression ads: spend, views, orders and sales (all only to say "None running"). */
  "cbaSpend",
  "cbaViews",
  "cbaOrders",
  "cbaSales",
] as const;
export type AdsDayField = (typeof ADS_DAY_FIELDS)[number];

const Num = z.number().nullable();

/** One app's day, summed over the picked outlets. Only days with a delivered-orders figure exist. */
export const AdsDaySchema = z.object({
  app: App,
  date: IsoDate,
  orders: z.number(),
  sales: Num,
  spend: Num,
  adSales: Num,
  adOrders: Num,
  views: Num,
  menuOpens: Num,
  cbaSpend: Num,
  cbaViews: Num,
  cbaOrders: Num,
  cbaSales: Num,
});
export type AdsDay = z.infer<typeof AdsDaySchema>;

/** One payout week's ad lines (payout files), summed over the picked outlets. */
export const AdsPayoutWeekSchema = z.object({
  app: App,
  from: IsoDate,
  toInclusive: IsoDate,
  /** Every outlet's week is paid (settled). Only paid weeks count as confirmed. */
  paid: z.boolean(),
  /** The ad lines by type as the payout file names them. A credit stays negative. */
  lines: z.array(z.object({ type: z.string(), amountPaise: z.number() })),
});
export type AdsPayoutWeek = z.infer<typeof AdsPayoutWeekSchema>;

export const AdsBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  /** Every app day from the chart window and the earlier period. */
  days: z.array(AdsDaySchema),
  /** Payout weeks with ad lines that overlap the chart window and the earlier period. */
  weeks: z.array(AdsPayoutWeekSchema),
  /** Newest daily-report day per app (named even when it is before the range). */
  latestDaily: z.array(z.object({ app: App, date: IsoDate.nullable() })),
});
export type AdsBlock = z.infer<typeof AdsBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/ads: Overview's answer plus the ads block. */
export const AdsDataSchema = OverviewDataSchema.extend({ ads: AdsBlockSchema });
export type AdsData = z.infer<typeof AdsDataSchema>;

/** The 409 code while live Ads is switched off for a restaurant (same switch as Payouts). */
export const ADS_LIVE_OFF_CODE = "ads_live_off";

/** A payout line that is an ad charge (ads, CPC, sponsored, HyperBoost, marketing, top picks). */
export function isPayoutAdLine(label: string): boolean {
  return /\b(ads?|advertis\w*|cpc|sponsored|hyperboost|marketing)\b|top picks|co-branded/i.test(
    label,
  );
}

/** Zomato's payout takes the ad spend plus 18% GST (checked against paid weeks). */
export const ADS_GST_RATE = 0.18;

/** The two parts of a ratio, summed only over days that have both. */
export type AdsPair = { num: number; den: number };
const PAIRS = {
  /** Return on Ads: ad sales ÷ ad spend. */
  ret: ["adSales", "spend"],
  /** Cost per ad order: ad spend ÷ ad orders. */
  costPerOrder: ["spend", "adOrders"],
  /** Ad spend per ₹100 of sales. */
  per100: ["spend", "sales"],
  /** Click rate: menu opens ÷ views. */
  click: ["menuOpens", "views"],
  /** Ordered: ad orders ÷ menu opens. */
  ordered: ["adOrders", "menuOpens"],
  /** Average sales per ad order. */
  avgSale: ["adSales", "adOrders"],
  /** Ad sales as a share of all sales. */
  salesShare: ["adSales", "sales"],
} as const satisfies Record<string, readonly [AdsDayField, AdsDayField]>;
export type AdsPairKey = keyof typeof PAIRS;
const PAIR_KEYS = Object.keys(PAIRS) as AdsPairKey[];

/** Sums over the days used. Every ratio is rebuilt from these, never averaged. */
export type AdsTotals = {
  days: number;
  first: string | null;
  last: string | null;
  orders: number;
  /** Per field: the sum over days with a figure (null when no day has one). */
  sums: Record<AdsDayField, number | null>;
  /** Per field: delivered orders on the days that have that figure. */
  ordersWith: Record<AdsDayField, number>;
  pairs: Record<AdsPairKey, AdsPair>;
  /** Days with any ad spend, and with a spend figure of 0 (Zomato). */
  adDays: number;
  nonAdDays: number;
  /** Sales on days with ad spend and on days without (days that have both figures). */
  adDaySales: number;
  nonAdDaySales: number;
};

export function emptyAdsTotals(): AdsTotals {
  const sums = {} as Record<AdsDayField, number | null>;
  const ordersWith = {} as Record<AdsDayField, number>;
  for (const field of ADS_DAY_FIELDS) {
    sums[field] = null;
    ordersWith[field] = 0;
  }
  const pairs = {} as Record<AdsPairKey, AdsPair>;
  for (const key of PAIR_KEYS) pairs[key] = { num: 0, den: 0 };
  return {
    days: 0,
    first: null,
    last: null,
    orders: 0,
    sums,
    ordersWith,
    pairs,
    adDays: 0,
    nonAdDays: 0,
    adDaySales: 0,
    nonAdDaySales: 0,
  };
}

function addDay(totals: AdsTotals, day: AdsDay) {
  totals.days += 1;
  if (!totals.first || day.date < totals.first) totals.first = day.date;
  if (!totals.last || day.date > totals.last) totals.last = day.date;
  totals.orders += day.orders;
  for (const field of ADS_DAY_FIELDS) {
    const value = day[field];
    if (value == null) continue;
    totals.sums[field] = (totals.sums[field] ?? 0) + value;
    totals.ordersWith[field] += day.orders;
  }
  for (const key of PAIR_KEYS) {
    const [num, den] = PAIRS[key];
    const a = day[num];
    const b = day[den];
    if (a == null || b == null) continue;
    totals.pairs[key].num += a;
    totals.pairs[key].den += b;
  }
  if (day.spend != null) {
    if (day.spend > 0) {
      totals.adDays += 1;
      if (day.sales != null) totals.adDaySales += day.sales;
    } else {
      totals.nonAdDays += 1;
      if (day.sales != null) totals.nonAdDaySales += day.sales;
    }
  }
}

/** Adds totals of several apps (sums add; a field stays null only when every app has none). */
export function addAdsTotals(list: readonly AdsTotals[]): AdsTotals {
  const out = emptyAdsTotals();
  for (const item of list) {
    out.days = Math.max(out.days, item.days);
    if (item.first && (!out.first || item.first < out.first)) out.first = item.first;
    if (item.last && (!out.last || item.last > out.last)) out.last = item.last;
    out.orders += item.orders;
    for (const field of ADS_DAY_FIELDS) {
      const value = item.sums[field];
      if (value != null) out.sums[field] = (out.sums[field] ?? 0) + value;
      out.ordersWith[field] += item.ordersWith[field];
    }
    for (const key of PAIR_KEYS) {
      out.pairs[key].num += item.pairs[key].num;
      out.pairs[key].den += item.pairs[key].den;
    }
    out.adDays += item.adDays;
    out.nonAdDays += item.nonAdDays;
    out.adDaySales += item.adDaySales;
    out.nonAdDaySales += item.nonAdDaySales;
  }
  return out;
}

function calendarDays(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

/**
 * One app's figures for the range and the earlier period. The current side covers every day the
 * app reported; with compare on, a day counts in the change (matched / previous) only when its
 * paired earlier day was reported too, so the chosen dates are never cut (the same pairing as Refunds and Discounts).
 */
export function adsAppTotals(input: {
  days: readonly AdsDay[];
  app: AdsApp;
  current: { from: string; toInclusive: string };
  compare: { from: string; toInclusive: string } | null;
}): {
  current: AdsTotals;
  previous: AdsTotals | null;
  /** Compare on: the current figures over only the paired days (the change % base). */
  matched: AdsTotals | null;
  used: string[];
} {
  const byDay = new Map<string, AdsDay>();
  for (const day of input.days) if (day.app === input.app) byDay.set(day.date, day);
  const current = emptyAdsTotals();
  const previous = input.compare ? emptyAdsTotals() : null;
  const matched = input.compare ? emptyAdsTotals() : null;
  const cur = calendarDays(input.current.from, input.current.toInclusive);
  const cmp = input.compare ? calendarDays(input.compare.from, input.compare.toInclusive) : [];
  const used: string[] = [];
  cur.forEach((date, index) => {
    const now = byDay.get(date);
    if (!now) return;
    // The chosen dates are never cut: a missing earlier day only leaves this day out of the change.
    addDay(current, now);
    used.push(date);
    if (!previous || !matched) return;
    const pairDate = cmp[index];
    const before = pairDate ? byDay.get(pairDate) : undefined;
    if (!before) return;
    addDay(matched, now);
    addDay(previous, before);
  });
  return { current, previous, matched, used };
}

/** num ÷ den, null when the base is 0 (shown as "—", never ∞). */
export function adsRatio(pair: AdsPair | { num: number; den: number }): number | null {
  if (!(pair.den > 0)) return null;
  return pair.num / pair.den;
}

/** A share in % from a pair, null when the base is 0. */
export function adsShare(pair: AdsPair): number | null {
  const value = adsRatio(pair);
  return value == null ? null : value * 100;
}

export type AdsCardKey = "spend" | "sales" | "return" | "orders";
export const ADS_CARD_KEYS: readonly AdsCardKey[] = ["spend", "sales", "return", "orders"];

/**
 * The four card figures. Spend and return are Zomato only (Swiggy has no daily ad cost); sales
 * and orders add what each app reported. Money in paise, return as a plain ratio.
 */
export function adsCardValues(input: {
  zomato?: AdsTotals | null;
  swiggy?: AdsTotals | null;
}): Record<AdsCardKey, number | null> {
  const apps = [input.zomato, input.swiggy].filter(
    (item): item is AdsTotals => item != null && item.days > 0,
  );
  const z = input.zomato && input.zomato.days > 0 ? input.zomato : null;
  const sumOf = (field: AdsDayField) =>
    apps.some((item) => item.sums[field] != null)
      ? apps.reduce((sum, item) => sum + (item.sums[field] ?? 0), 0)
      : null;
  return {
    spend: z ? (z.sums.spend ?? null) : null,
    sales: apps.length > 0 ? sumOf("adSales") : null,
    return: z ? adsRatio(z.pairs.ret) : null,
    orders: apps.length > 0 ? sumOf("adOrders") : null,
  };
}

/** A payout week's ad total (all its ad lines; a credit counts negative). */
export function adsWeekTotal(week: AdsPayoutWeek): number {
  return week.lines.reduce((sum, line) => sum + line.amountPaise, 0);
}

function daysBetween(from: string, toInclusive: string): number {
  return Math.round((Date.parse(toInclusive) - Date.parse(from)) / 86_400_000) + 1;
}

/**
 * Swiggy's confirmed ad charges for a range: each paid week's ad total spread evenly over its
 * days, counting the days inside the range. "whole" when every day of the range is in a paid
 * week (then the figure is exact for the range). Nothing is estimated.
 */
export function adsConfirmedCharges(input: {
  weeks: readonly AdsPayoutWeek[];
  app: AdsApp;
  from: string;
  toInclusive: string;
}): {
  paise: number;
  days: number;
  coveredFrom: string | null;
  coveredTo: string | null;
  whole: boolean;
} {
  let paise = 0;
  const covered = new Set<string>();
  for (const week of input.weeks) {
    if (week.app !== input.app || !week.paid) continue;
    const lo = week.from > input.from ? week.from : input.from;
    const hi = week.toInclusive < input.toInclusive ? week.toInclusive : input.toInclusive;
    if (lo > hi) continue;
    const inside = daysBetween(lo, hi);
    paise += (adsWeekTotal(week) * inside) / daysBetween(week.from, week.toInclusive);
    for (const day of calendarDays(lo, hi)) covered.add(day);
  }
  const list = [...covered].sort();
  return {
    paise,
    days: list.length,
    coveredFrom: list[0] ?? null,
    coveredTo: list.at(-1) ?? null,
    whole: list.length > 0 && list.length === daysBetween(input.from, input.toInclusive),
  };
}

/**
 * Swiggy's confirmed ad charges on a set of days (the days the cards use): each paid week's ad
 * total spread evenly over its days, counting only the given days. "whole" when every given day
 * is in a paid week.
 */
export function adsConfirmedChargesOnDays(input: {
  weeks: readonly AdsPayoutWeek[];
  app: AdsApp;
  days: readonly string[];
}): {
  paise: number;
  days: number;
  coveredFrom: string | null;
  coveredTo: string | null;
  whole: boolean;
} {
  const want = new Set(input.days);
  let paise = 0;
  const covered = new Set<string>();
  for (const week of input.weeks) {
    if (week.app !== input.app || !week.paid) continue;
    const length = daysBetween(week.from, week.toInclusive);
    for (const day of calendarDays(week.from, week.toInclusive)) {
      if (!want.has(day) || covered.has(day)) continue;
      covered.add(day);
      paise += adsWeekTotal(week) / length;
    }
  }
  const list = [...covered].sort();
  return {
    paise,
    days: list.length,
    coveredFrom: list[0] ?? null,
    coveredTo: list.at(-1) ?? null,
    whole: list.length > 0 && list.length === want.size,
  };
}

/**
 * Ad lines merged by type over paid payout weeks wholly inside a range (a week partly outside
 * is left out, so nothing is guessed). Rows are sorted biggest first.
 */
export function adsTypesInRange(input: {
  weeks: readonly AdsPayoutWeek[];
  app: AdsApp;
  from: string;
  toInclusive: string;
}): {
  weeks: AdsPayoutWeek[];
  rows: { type: string; amountPaise: number }[];
  leftOut: AdsPayoutWeek[];
} {
  const mine = input.weeks.filter(
    (week) =>
      week.app === input.app &&
      week.paid &&
      week.toInclusive >= input.from &&
      week.from <= input.toInclusive,
  );
  const inside = mine.filter(
    (week) => week.from >= input.from && week.toInclusive <= input.toInclusive,
  );
  const leftOut = mine.filter((week) => !inside.includes(week));
  const byType = new Map<string, number>();
  for (const week of inside) {
    for (const line of week.lines) {
      byType.set(line.type, (byType.get(line.type) ?? 0) + line.amountPaise);
    }
  }
  const rows = [...byType.entries()]
    .map(([type, amountPaise]) => ({ type, amountPaise }))
    .sort((a, b) => b.amountPaise - a.amountPaise || a.type.localeCompare(b.type));
  return {
    weeks: inside.sort((a, b) => a.from.localeCompare(b.from)),
    rows,
    leftOut: leftOut.sort((a, b) => a.from.localeCompare(b.from)),
  };
}

/** The newest paid week of an app that ends on or before a day. */
export function adsLastPaidWeek(
  weeks: readonly AdsPayoutWeek[],
  app: AdsApp,
  upTo: string,
): AdsPayoutWeek | null {
  return (
    weeks
      .filter((week) => week.app === app && week.paid && week.toInclusive <= upTo)
      .sort((a, b) => b.from.localeCompare(a.from))[0] ?? null
  );
}
