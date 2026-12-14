/**
 * The Refunds page: what went wrong with orders, and what it cost. Counts come from the daily
 * reports (complaints, their reasons, kitchen and ratings); rupees come from the payout files
 * through the same kind-H estimate as Overview and Charges. The two never share a figure.
 * Dates are IST civil days (YYYY-MM-DD); money is whole paise.
 */
import * as z from "zod";
import { addIsoDays } from "./metric-dates.js";
import { OverviewDataSchema } from "./owner-overview.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);
export type RefundsApp = z.infer<typeof App>;

/** Daily-report figures on one app's day. Null: no figure that day (never counted as 0). */
export const REFUNDS_DAY_FIELDS = [
  "complaints",
  /** Zomato: complaints minus not-refunded; Swiggy: stored directly. */
  "refunded",
  "missing",
  "quality",
  "wrong",
  "packaging",
  /** Swiggy only. */
  "quantity",
  /** Zomato "rejected", Swiggy "restaurant cancelled". */
  "restaurantCancelled",
  "poorRated",
  "rated",
  /** Prep minutes × orders, so prep time can be rebuilt for any range. */
  "prepWeightedSum",
  "readyOnTime",
  "late10",
  /** Swiggy only. */
  "boltLate5",
  "boltOrders",
  /** Zomato only: daily rating sum and the days it covers. */
  "ratingSum",
  "ratingDays",
  "badOrders",
  "offlineHours",
] as const;
export type RefundsDayField = (typeof REFUNDS_DAY_FIELDS)[number];

const Num = z.number().nullable();

/** One app's day, summed over the picked outlets. Only days with a delivered-orders figure exist. */
export const RefundsDaySchema = z.object({
  app: App,
  date: IsoDate,
  orders: z.number(),
  complaints: Num,
  refunded: Num,
  missing: Num,
  quality: Num,
  wrong: Num,
  packaging: Num,
  quantity: Num,
  restaurantCancelled: Num,
  poorRated: Num,
  rated: Num,
  prepWeightedSum: Num,
  readyOnTime: Num,
  late10: Num,
  boltLate5: Num,
  boltOrders: Num,
  ratingSum: Num,
  ratingDays: Num,
  badOrders: Num,
  offlineHours: Num,
});
export type RefundsDay = z.infer<typeof RefundsDaySchema>;

/** Cancelled orders in the payout files on one order day (they still have a payout row). */
export const RefundsCancelledDaySchema = z.object({
  app: App,
  date: IsoDate,
  count: z.number(),
  /** Cancellation charges on those orders (inside Refund Amount on Swiggy). */
  chargesPaise: z.number(),
});
export type RefundsCancelledDay = z.infer<typeof RefundsCancelledDaySchema>;

export const RefundsBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  /** The earlier period the same days are compared with (paired by position). */
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  /** Every app day from the chart window and the earlier period. */
  days: z.array(RefundsDaySchema),
  cancelled: z.array(RefundsCancelledDaySchema),
  /** Newest daily-report day per app (named even when it is before the range). */
  latestDaily: z.array(z.object({ app: App, date: IsoDate.nullable() })),
});
export type RefundsBlock = z.infer<typeof RefundsBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/refunds: Overview's answer plus the refunds block. */
export const RefundsDataSchema = OverviewDataSchema.extend({ refunds: RefundsBlockSchema });
export type RefundsData = z.infer<typeof RefundsDataSchema>;

/** The 409 code while live Refunds is switched off for a restaurant (same switch as Payouts). */
export const REFUNDS_LIVE_OFF_CODE = "refunds_live_off";

/** Sums over the days used, and how many orders sit behind each figure. */
export type RefundsTotals = {
  days: number;
  first: string | null;
  last: string | null;
  orders: number;
  /** Per field: the sum over days with a figure (null when no day has one). */
  sums: Record<RefundsDayField, number | null>;
  /** Per field: orders on the days that have that figure (the base of a rate). */
  ordersWith: Record<RefundsDayField, number>;
  /** Used days with no refunded figure (left out of the Refunded total). */
  refundedGapDays: string[];
};

export function emptyRefundsTotals(): RefundsTotals {
  const sums = {} as Record<RefundsDayField, number | null>;
  const ordersWith = {} as Record<RefundsDayField, number>;
  for (const field of REFUNDS_DAY_FIELDS) {
    sums[field] = null;
    ordersWith[field] = 0;
  }
  return { days: 0, first: null, last: null, orders: 0, sums, ordersWith, refundedGapDays: [] };
}

function addDay(totals: RefundsTotals, day: RefundsDay, skip: ReadonlySet<RefundsDayField>) {
  totals.days += 1;
  if (!totals.first || day.date < totals.first) totals.first = day.date;
  if (!totals.last || day.date > totals.last) totals.last = day.date;
  totals.orders += day.orders;
  for (const field of REFUNDS_DAY_FIELDS) {
    const value = day[field];
    if (value == null || skip.has(field)) continue;
    totals.sums[field] = (totals.sums[field] ?? 0) + value;
    totals.ordersWith[field] += day.orders;
  }
}

/** Adds totals of several apps (sums add; a field stays null only when every app has none). */
export function addRefundsTotals(list: readonly RefundsTotals[]): RefundsTotals {
  const out = emptyRefundsTotals();
  for (const item of list) {
    out.days = Math.max(out.days, item.days);
    if (item.first && (!out.first || item.first < out.first)) out.first = item.first;
    if (item.last && (!out.last || item.last > out.last)) out.last = item.last;
    out.orders += item.orders;
    for (const field of REFUNDS_DAY_FIELDS) {
      const value = item.sums[field];
      if (value != null) out.sums[field] = (out.sums[field] ?? 0) + value;
      out.ordersWith[field] += item.ordersWith[field];
    }
    out.refundedGapDays.push(...item.refundedGapDays);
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
 * paired earlier day was reported too, so the chosen dates are never cut. Refunded Complaints
 * also leaves out a day (or pair) with no refunded figure (named in refundedGapDays), so it is
 * never read as 0.
 */
export function refundsAppTotals(input: {
  days: readonly RefundsDay[];
  app: RefundsApp;
  current: { from: string; toInclusive: string };
  compare: { from: string; toInclusive: string } | null;
}): {
  current: RefundsTotals;
  previous: RefundsTotals | null;
  /** Compare on: the current figures over only the paired days (the change % base). */
  matched: RefundsTotals | null;
  used: string[];
} {
  const byDay = new Map<string, RefundsDay>();
  for (const day of input.days) if (day.app === input.app) byDay.set(day.date, day);
  const current = emptyRefundsTotals();
  const previous = input.compare ? emptyRefundsTotals() : null;
  const matched = input.compare ? emptyRefundsTotals() : null;
  const cur = calendarDays(input.current.from, input.current.toInclusive);
  const cmp = input.compare ? calendarDays(input.compare.from, input.compare.toInclusive) : [];
  const used: string[] = [];
  const noRefunded = new Set<RefundsDayField>(["refunded"]);
  const none = new Set<RefundsDayField>();
  cur.forEach((date, index) => {
    const now = byDay.get(date);
    if (!now) return;
    // The chosen dates are never cut: a missing earlier day only leaves this day out of the change.
    addDay(current, now, now.refunded == null ? noRefunded : none);
    if (now.refunded == null) current.refundedGapDays.push(date);
    used.push(date);
    if (!previous || !matched) return;
    const pairDate = cmp[index];
    const before = pairDate ? byDay.get(pairDate) : undefined;
    if (!before) return;
    const refundedGap = now.refunded == null || before.refunded == null;
    addDay(matched, now, refundedGap ? noRefunded : none);
    addDay(previous, before, refundedGap ? noRefunded : none);
    if (refundedGap) matched.refundedGapDays.push(date);
  });
  return { current, previous, matched, used };
}

/** A count rebuilt as a share of orders (never averaged); null when there are no orders. */
export function refundsShare(part: number | null, base: number): number | null {
  if (part == null || base <= 0) return null;
  return (part / base) * 100;
}

/** The four card figures from (one or both apps') totals. */
export function refundsCardValues(totals: RefundsTotals): {
  complaints: number | null;
  complaints_pct: number | null;
  refunded_complaints: number | null;
  orders: number | null;
} {
  if (totals.days === 0) {
    return { complaints: null, complaints_pct: null, refunded_complaints: null, orders: null };
  }
  return {
    complaints: totals.sums.complaints ?? 0,
    complaints_pct: refundsShare(totals.sums.complaints ?? 0, totals.ordersWith.complaints),
    refunded_complaints: totals.sums.refunded ?? (totals.refundedGapDays.length > 0 ? null : 0),
    orders: totals.orders,
  };
}
