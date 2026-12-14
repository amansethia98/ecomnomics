/**
 * The Discounts page: how much is given away in discounts, and on how many orders. Cards and the
 * chart come from the daily reports; the payout-file row and the offer names come from the payout
 * files through the same kind-H estimate as Overview, Charges and Refunds. The two never share a
 * figure. Dates are IST civil days (YYYY-MM-DD); money is whole paise.
 */
import * as z from "zod";
import { addIsoDays } from "./metric-dates.js";
import { OverviewDataSchema } from "./owner-overview.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);
export type DiscountsApp = z.infer<typeof App>;

/** Daily-report figures on one app's day. Null: no figure that day (never counted as 0). */
export const DISCOUNTS_DAY_FIELDS = [
  /** Discount given (paise), as the app reports it. */
  "discount",
  /** Sales after discounts (paise). */
  "sales",
  /** Order value before discounts (paise): Zomato sales + discount, Swiggy its own gmv. */
  "orderValue",
  /** Orders that had a discount (Zomato offer orders, Swiggy discounted orders). */
  "discountedOrders",
  /** Zomato only: sales on orders that had an offer, before discount (paise). */
  "offerSales",
] as const;
export type DiscountsDayField = (typeof DISCOUNTS_DAY_FIELDS)[number];

const Num = z.number().nullable();

/** One app's day, summed over the picked outlets. Only days with a delivered-orders figure exist. */
export const DiscountsDaySchema = z.object({
  app: App,
  date: IsoDate,
  orders: z.number(),
  discount: Num,
  sales: Num,
  orderValue: Num,
  discountedOrders: Num,
  offerSales: Num,
});
export type DiscountsDay = z.infer<typeof DiscountsDaySchema>;

/** One offer in one payout week (Zomato payout files), summed over the picked outlets. */
export const DiscountsOfferSchema = z.object({
  app: App,
  /** The payout week, Monday to Sunday (last day included). */
  from: IsoDate,
  toInclusive: IsoDate,
  name: z.string(),
  /** The "no offer" group: orders with no offer name (only "other" discounts). */
  noOffer: z.boolean(),
  orders: z.number(),
  promoPaise: z.number(),
  otherPaise: z.number(),
  /** Order value of those orders before discount. */
  subtotalPaise: z.number(),
});
export type DiscountsOffer = z.infer<typeof DiscountsOfferSchema>;

/** The offer and other discount on one day (payout files), for ranges with no whole week. */
export const DiscountsOfferDaySchema = z.object({
  app: App,
  date: IsoDate,
  orders: z.number(),
  promoPaise: z.number(),
  otherPaise: z.number(),
});
export type DiscountsOfferDay = z.infer<typeof DiscountsOfferDaySchema>;

export const DiscountsBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  /** Every app day from the chart window and the earlier period. */
  days: z.array(DiscountsDaySchema),
  /** Offer rows of payout weeks that overlap the range. */
  offers: z.array(DiscountsOfferSchema),
  offerDays: z.array(DiscountsOfferDaySchema),
  /** Outlets (ids) that have any offer file, per app. */
  offerOutlets: z.array(z.object({ app: App, outletId: z.string() })),
  /** Newest daily-report day per app (named even when it is before the range). */
  latestDaily: z.array(z.object({ app: App, date: IsoDate.nullable() })),
});
export type DiscountsBlock = z.infer<typeof DiscountsBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/discounts: Overview's answer plus the discounts block. */
export const DiscountsDataSchema = OverviewDataSchema.extend({ discounts: DiscountsBlockSchema });
export type DiscountsData = z.infer<typeof DiscountsDataSchema>;

/** The 409 code while live Discounts is switched off for a restaurant (same switch as Payouts). */
export const DISCOUNTS_LIVE_OFF_CODE = "discounts_live_off";

/** Sums over the days used. Every ratio is rebuilt from these, never averaged. */
export type DiscountsTotals = {
  days: number;
  first: string | null;
  last: string | null;
  orders: number;
  /** Per field: the sum over days with a figure (null when no day has one). */
  sums: Record<DiscountsDayField, number | null>;
  /** Per field: orders on the days that have that figure (the base of a per-order figure). */
  ordersWith: Record<DiscountsDayField, number>;
  /** Discount and order value on the days that have both (the parts of "per ₹100"). */
  per100: { discount: number; orderValue: number };
  /** Discount and sales on the days that have both. */
  perSales: { discount: number; sales: number };
  /** Zomato: discount and offer-order sales on the days that have both. */
  perOffer: { discount: number; offerSales: number };
};

export function emptyDiscountsTotals(): DiscountsTotals {
  const sums = {} as Record<DiscountsDayField, number | null>;
  const ordersWith = {} as Record<DiscountsDayField, number>;
  for (const field of DISCOUNTS_DAY_FIELDS) {
    sums[field] = null;
    ordersWith[field] = 0;
  }
  return {
    days: 0,
    first: null,
    last: null,
    orders: 0,
    sums,
    ordersWith,
    per100: { discount: 0, orderValue: 0 },
    perSales: { discount: 0, sales: 0 },
    perOffer: { discount: 0, offerSales: 0 },
  };
}

function addDay(totals: DiscountsTotals, day: DiscountsDay) {
  totals.days += 1;
  if (!totals.first || day.date < totals.first) totals.first = day.date;
  if (!totals.last || day.date > totals.last) totals.last = day.date;
  totals.orders += day.orders;
  for (const field of DISCOUNTS_DAY_FIELDS) {
    const value = day[field];
    if (value == null) continue;
    totals.sums[field] = (totals.sums[field] ?? 0) + value;
    totals.ordersWith[field] += day.orders;
  }
  if (day.discount != null && day.orderValue != null) {
    totals.per100.discount += day.discount;
    totals.per100.orderValue += day.orderValue;
  }
  if (day.discount != null && day.sales != null) {
    totals.perSales.discount += day.discount;
    totals.perSales.sales += day.sales;
  }
  if (day.discount != null && day.offerSales != null) {
    totals.perOffer.discount += day.discount;
    totals.perOffer.offerSales += day.offerSales;
  }
}

/** Adds totals of several apps (sums add; a field stays null only when every app has none). */
export function addDiscountsTotals(list: readonly DiscountsTotals[]): DiscountsTotals {
  const out = emptyDiscountsTotals();
  for (const item of list) {
    out.days = Math.max(out.days, item.days);
    if (item.first && (!out.first || item.first < out.first)) out.first = item.first;
    if (item.last && (!out.last || item.last > out.last)) out.last = item.last;
    out.orders += item.orders;
    for (const field of DISCOUNTS_DAY_FIELDS) {
      const value = item.sums[field];
      if (value != null) out.sums[field] = (out.sums[field] ?? 0) + value;
      out.ordersWith[field] += item.ordersWith[field];
    }
    out.per100.discount += item.per100.discount;
    out.per100.orderValue += item.per100.orderValue;
    out.perSales.discount += item.perSales.discount;
    out.perSales.sales += item.perSales.sales;
    out.perOffer.discount += item.perOffer.discount;
    out.perOffer.offerSales += item.perOffer.offerSales;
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
 * paired earlier day was reported too, so the chosen dates are never cut (the same pairing as Refunds).
 */
export function discountsAppTotals(input: {
  days: readonly DiscountsDay[];
  app: DiscountsApp;
  current: { from: string; toInclusive: string };
  compare: { from: string; toInclusive: string } | null;
}): {
  current: DiscountsTotals;
  previous: DiscountsTotals | null;
  /** Compare on: the current figures over only the paired days (the change % base). */
  matched: DiscountsTotals | null;
  used: string[];
} {
  const byDay = new Map<string, DiscountsDay>();
  for (const day of input.days) if (day.app === input.app) byDay.set(day.date, day);
  const current = emptyDiscountsTotals();
  const previous = input.compare ? emptyDiscountsTotals() : null;
  const matched = input.compare ? emptyDiscountsTotals() : null;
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

/** part ÷ base × 100, null when the base is 0 (shown as "—", never a figure). */
export function discountsPer100(part: number, base: number): number | null {
  if (!(base > 0)) return null;
  return (part / base) * 100;
}

/** The four card figures from (one or both apps') totals. Money in paise, shares in %. */
export function discountsCardValues(totals: DiscountsTotals): {
  discounts: number | null;
  per100: number | null;
  orders: number | null;
  avg: number | null;
} {
  if (totals.days === 0) return { discounts: null, per100: null, orders: null, avg: null };
  const discount = totals.sums.discount ?? 0;
  return {
    discounts: discount,
    per100: discountsPer100(totals.per100.discount, totals.per100.orderValue),
    orders: discountsPer100(totals.sums.discountedOrders ?? 0, totals.ordersWith.discountedOrders),
    avg: totals.ordersWith.discount > 0 ? discount / totals.ordersWith.discount : null,
  };
}

/**
 * Offer rows merged by name over whole payout weeks inside a range (a week partly outside the
 * range is left out, so no week is guessed). Returns the weeks used and one row per name.
 */
export function discountsOffersInRange(input: {
  offers: readonly DiscountsOffer[];
  app: DiscountsApp;
  from: string;
  toInclusive: string;
}): { weeks: { from: string; toInclusive: string }[]; rows: DiscountsOffer[] } {
  const inside = input.offers.filter(
    (row) =>
      row.app === input.app && row.from >= input.from && row.toInclusive <= input.toInclusive,
  );
  const weeks = [
    ...new Map(
      inside.map((row) => [row.from, { from: row.from, toInclusive: row.toInclusive }]),
    ).values(),
  ].sort((a, b) => a.from.localeCompare(b.from));
  const byName = new Map<string, DiscountsOffer>();
  for (const row of inside) {
    const id = (row.noOffer ? "\u0000" : "") + row.name;
    const item = byName.get(id);
    if (!item) {
      byName.set(id, { ...row });
      continue;
    }
    item.orders += row.orders;
    item.promoPaise += row.promoPaise;
    item.otherPaise += row.otherPaise;
    item.subtotalPaise += row.subtotalPaise;
    if (row.from < item.from) item.from = row.from;
    if (row.toInclusive > item.toInclusive) item.toInclusive = row.toInclusive;
  }
  return { weeks, rows: [...byName.values()] };
}
