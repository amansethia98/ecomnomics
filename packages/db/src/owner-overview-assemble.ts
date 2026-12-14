/**
 * Pure assembly for the live Overview page. The loader in owner-overview.ts reads
 * rows; this file turns them into `OverviewData` without touching the database,
 * so every rule (like-for-like days, latest paid week, rates from summed parts)
 * is testable on its own.
 */
import type {
  OverviewCard,
  OverviewCardKey,
  OverviewData,
  OverviewOutlet,
  OverviewPoint,
  OwnerDatePreset,
  PayoutCardMetric,
  PayoutEstimatePart,
  PayoutPassList,
  PlatformBlock,
  PlatformHistory,
} from "@rakazo/contracts";
import {
  addIsoDays,
  adSpendCard,
  comparisonRange,
  formatOwnerDateRange,
  OVERVIEW_CARD_DEFS,
  payoutCard,
  staticPassList,
} from "@rakazo/contracts";
import type {
  PayoutBaseFact,
  PayoutChartDay,
  PayoutCycleSpan,
  PayoutDayRow,
} from "./payout-day-estimate.js";
import { estimatePayouts } from "./payout-day-estimate.js";

export type OverviewApp = "zomato" | "swiggy";
export const OVERVIEW_APPS: readonly OverviewApp[] = ["zomato", "swiggy"];

/** Daily metric keys the page reads. Sales has a different key per app. */
export const OVERVIEW_SALES_KEY: Record<OverviewApp, string> = {
  zomato: "ops_sales_paise",
  swiggy: "swiggy_net_sales_paise",
};
export const OVERVIEW_ORDERS_KEY = "delivered_orders";
export const OVERVIEW_ADS_KEY = "ad_spend_paise";
export const OVERVIEW_DISCOUNT_KEY = "discount_paise";
export const OVERVIEW_DAILY_KEYS = [
  OVERVIEW_SALES_KEY.zomato,
  OVERVIEW_SALES_KEY.swiggy,
  OVERVIEW_ORDERS_KEY,
  OVERVIEW_ADS_KEY,
  OVERVIEW_DISCOUNT_KEY,
] as const;

/** Days an outlet's app is skipped for asOf when its newest day is this far behind. */
export const STALE_FEED_DAYS = 7;

export type OverviewOutletRow = {
  id: string;
  name: string;
  area: string | null;
  linked: readonly OverviewApp[];
};

/** One current daily fact. `value` is null when the platform had no figure. */
export type OverviewDailyFact = {
  outletId: string;
  platform: OverviewApp;
  key: string;
  date: string;
  value: number | null;
};

/** Newest and oldest day with delivered orders, per outlet and app (before today). */
export type OverviewFeedSpan = {
  outletId: string;
  platform: OverviewApp;
  first: string;
  latest: string;
};

/** One current payout cycle. `toInclusive` is the cycle's last civil day. */
export type OverviewCycleRow = {
  outletId: string;
  platform: OverviewApp;
  cycleId: string;
  from: string;
  toInclusive: string;
  paidAmountPaise: number | null;
  grossSalesPaise: number | null;
  commissionPaise: number | null;
  platformFeesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  complaintsCancellationChargesPaise: number | null;
  adSpendPaise: number | null;
};

/** Σ net payout of non-delivered orders in one cycle (outlet + app + cycle id). */
export type OverviewCancelledRow = {
  outletId: string;
  platform: OverviewApp;
  cycleId: string;
  netPayoutPaise: number;
};

export type OverviewRequest = {
  preset: OwnerDatePreset;
  custom?: { from: string; toInclusive: string };
  compare: "on" | "off";
  grain: "day" | "week" | "month";
  platform: "all" | OverviewApp;
};

const APP_NAME: Record<OverviewApp, string> = { zomato: "Zomato", swiggy: "Swiggy" };

function aov(sales: number | null, orders: number | null): number | null {
  if (sales == null || orders == null || orders === 0) return null;
  return Math.round(sales / orders);
}

function pct(net: number | null, gross: number | null): number | null {
  if (net == null || gross == null || gross === 0) return null;
  return (net / gross) * 100;
}

function daysBetweenInclusive(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function monthStart(iso: string, monthsBack: number): string {
  const [year = 0, month = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 - monthsBack, 1));
  return date.toISOString().slice(0, 10);
}

/** Earliest / latest of ISO civil dates (string order is date order). */
function minIso(values: readonly string[]): string | undefined {
  return [...values].sort()[0];
}
function maxIso(values: readonly string[]): string | undefined {
  return [...values].sort().at(-1);
}

function shortDay(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

/** Feeds that count for asOf: drop an outlet-app whose newest day is far behind the newest overall. */
export function liveFeeds(spans: readonly OverviewFeedSpan[]): OverviewFeedSpan[] {
  const newest = maxIso(spans.map((span) => span.latest)) ?? "";
  if (!newest) return [];
  const cutoff = addIsoDays(newest, -STALE_FEED_DAYS);
  return spans.filter((span) => span.latest >= cutoff);
}

/**
 * The one "haven't come in yet" line for Overview and Topline. It names a lagging app only when
 * the chosen range runs PAST that app's latest daily-report day, so a range ending on that day
 * (Last 7 Days ending 1 Dec) or earlier (8–21 Nov) gets no line. An app so far behind that
 * `liveFeeds` dropped it is not named here; `staleFeedNote` covers it.
 */
export function appLagNote(input: {
  /** Each app's latest daily-report day (live feeds only). */
  latestByApp: readonly { app: OverviewApp; latest: string }[];
  /** The range's last shown day, inclusive. */
  rangeEnd: string;
  asOf: string;
  /** Set only when compare is on: "so changes compare <current> with <previous>". */
  compare?: { currentLabel: string; compareLabel: string };
}): string | undefined {
  const newest = maxIso(input.latestByApp.map((item) => item.latest)) ?? "";
  if (!newest) return undefined;
  const lagging = input.latestByApp.filter(
    (item) =>
      item.latest < newest &&
      item.latest >= addIsoDays(newest, -STALE_FEED_DAYS) &&
      item.latest < input.rangeEnd,
  );
  if (lagging.length === 0) return undefined;
  const names = lagging.map((item) => APP_NAME[item.app]).join(" and ");
  const compareText = input.compare
    ? `, so changes compare ${input.compare.currentLabel} with ${input.compare.compareLabel}`
    : "";
  return `${names} figures after ${shortDay(input.asOf)} haven't come in yet${compareText}.`;
}

/**
 * Plain-words line for every outlet-app feed that `liveFeeds` leaves out, so a stale feed never
 * drops silently. One line per app: a whole app that has gone quiet reads like the lag line;
 * a few outlets are named with their last day; many outlets are counted.
 */
export function staleFeedNote(
  spans: readonly OverviewFeedSpan[],
  outlets: readonly { id: string; name: string }[],
  apps: readonly OverviewApp[],
  /**
   * Lagging feeds a page still uses (Charges keeps one that has days in the range), each with
   * whether it stops inside the range and so still needs a "haven't come in yet" line.
   */
  kept: ReadonlyMap<OverviewFeedSpan, boolean> = new Map(),
): string {
  const live = new Set(liveFeeds(spans));
  const nameOf = new Map(outlets.map((outlet) => [outlet.id, outlet.name]));
  const lines: string[] = [];
  for (const app of apps) {
    const ofApp = spans.filter((span) => span.platform === app);
    const lagging = ofApp.filter((span) => !live.has(span));
    if (lagging.length === 0) continue;
    const name = APP_NAME[app];
    const lastDay = (list: readonly OverviewFeedSpan[]) =>
      shortDay(maxIso(list.map((span) => span.latest)) ?? "");
    const still = lagging.filter((span) => kept.get(span) === true);
    if (still.length > 0) {
      lines.push(
        still.length === ofApp.length
          ? `${name} figures after ${lastDay(still)} haven't come in yet.`
          : `${name} figures for ${still.map((span) => `${nameOf.get(span.outletId) ?? "One outlet"} (after ${shortDay(span.latest)})`).join(", ")} haven't come in yet.`,
      );
    }
    const stale = lagging.filter((span) => !kept.has(span));
    if (stale.length === 0) continue;
    if (stale.length === ofApp.length) {
      lines.push(
        `${name} figures after ${lastDay(stale)} haven't come in yet, so ${name} is left out.`,
      );
    } else if (stale.length <= 3) {
      const each = stale
        .map(
          (span) => `${nameOf.get(span.outletId) ?? "One outlet"} (after ${shortDay(span.latest)})`,
        )
        .join(", ");
      lines.push(
        `${name} figures for ${each} haven't come in yet, so ${stale.length === 1 ? "that outlet is" : "those outlets are"} left out of ${name}.`,
      );
    } else {
      lines.push(
        `${name} figures for ${stale.length} of ${ofApp.length} outlets haven't come in since ${lastDay(stale)} or earlier, so those outlets are left out of ${name}.`,
      );
    }
  }
  return lines.join(" ");
}

/**
 * The newest complete day every live outlet-app has. Falls back to yesterday (IST)
 * when nothing is stored yet.
 */
export function overviewAsOf(spans: readonly OverviewFeedSpan[], today: string): string {
  const live = liveFeeds(spans);
  if (live.length === 0) return addIsoDays(today, -1);
  return minIso(live.map((span) => span.latest)) ?? addIsoDays(today, -1);
}

/** Platforms the page is showing, from selected outlets (and any data they already have). */
export function overviewSelectedApps(
  platform: OverviewRequest["platform"],
  outlets: readonly OverviewOutletRow[],
  selectedOutletIds: readonly string[],
  spans: readonly OverviewFeedSpan[] = [],
  cycles: readonly { outletId: string; platform: OverviewApp }[] = [],
): OverviewApp[] {
  const selected = new Set(selectedOutletIds);
  const linked = new Set<OverviewApp>();
  for (const outlet of outlets) {
    if (selected.has(outlet.id)) for (const app of outlet.linked) linked.add(app);
  }
  for (const span of spans) {
    if (selected.has(span.outletId)) linked.add(span.platform);
  }
  for (const cycle of cycles) {
    if (selected.has(cycle.outletId)) linked.add(cycle.platform);
  }
  return OVERVIEW_APPS.filter((app) => linked.has(app) && (platform === "all" || platform === app));
}

/** Feeds that count for asOf: selected outlets of the selected platforms only. */
export function overviewScopedSpans(
  spans: readonly OverviewFeedSpan[],
  selectedOutletIds: readonly string[],
  apps: readonly OverviewApp[],
): OverviewFeedSpan[] {
  const selected = new Set(selectedOutletIds);
  return spans.filter((span) => selected.has(span.outletId) && apps.includes(span.platform));
}

/**
 * asOf and the facts/compare/payout load window. One shared timeline: the window comes from
 * every app the selected outlets have, whatever the platform filter says, so an app filter is
 * only a slice of the same dates (Zomato + Swiggy always add up to Both). `apps` is the
 * filtered slice; `allApps` and `spans` cover every app.
 * `readOverview` and `assembleOverview` both use this so the loaded rows cannot
 * stop short of the range the page shows.
 */
export function overviewScopedWindow(
  request: Pick<OverviewRequest, "preset" | "custom" | "compare" | "grain" | "platform">,
  today: string,
  outlets: readonly OverviewOutletRow[],
  selectedOutletIds: readonly string[],
  spans: readonly OverviewFeedSpan[],
  cycles: readonly { outletId: string; platform: OverviewApp }[] = [],
): {
  apps: OverviewApp[];
  allApps: OverviewApp[];
  spans: OverviewFeedSpan[];
  asOf: string;
  from: string;
} {
  const allApps = overviewSelectedApps("all", outlets, selectedOutletIds, spans, cycles);
  const apps = allApps.filter((app) => request.platform === "all" || request.platform === app);
  const scoped = overviewScopedSpans(spans, selectedOutletIds, allApps);
  const asOf = overviewAsOf(scoped, today);
  const { from } = overviewLoadFrom(request, asOf);
  return { apps, allApps, spans: scoped, asOf, from };
}

/** First day to load so Daily (with compare), Weekly (8 weeks + part) and Monthly (6) all fit. */
export function overviewLoadFrom(
  request: Pick<OverviewRequest, "preset" | "custom" | "compare" | "grain">,
  asOf: string,
): { from: string; nominal: ReturnType<typeof comparisonRange> } {
  const nominal = comparisonRange({
    preset: request.preset,
    asOf,
    compare: "on",
    custom: request.custom,
  });
  const rangeEnd = addIsoDays(nominal.current.to, -1);
  let from = nominal.compare?.from ?? nominal.current.from;
  if (nominal.current.from < from) from = nominal.current.from;
  if (request.grain === "week") {
    const weekFrom = addIsoDays(rangeEnd, -7 * 9);
    if (weekFrom < from) from = weekFrom;
  } else if (request.grain === "month") {
    const monthFrom = monthStart(rangeEnd, 5);
    if (monthFrom < from) from = monthFrom;
  }
  return { from, nominal };
}

/**
 * Days where every outlet-app that should report (between its first and newest
 * day) has a delivered-orders row. A stored zero counts; a missing row does not.
 */
export function likeForLikeDays(
  facts: readonly OverviewDailyFact[],
  spans: readonly OverviewFeedSpan[],
  from: string,
  toInclusive: string,
): { available: string[]; missing: string[] } {
  const have = new Set<string>();
  for (const fact of facts) {
    if (fact.key !== OVERVIEW_ORDERS_KEY || fact.value == null) continue;
    have.add(`${fact.outletId}|${fact.platform}|${fact.date}`);
  }
  const available: string[] = [];
  const missing: string[] = [];
  for (const day of daysBetweenInclusive(from, toInclusive)) {
    const expected = spans.filter((span) => span.first <= day && day <= span.latest);
    if (expected.length === 0) continue;
    const ok = expected.every((span) => have.has(`${span.outletId}|${span.platform}|${day}`));
    (ok ? available : missing).push(day);
  }
  return { available, missing };
}

function emptyPoint(date: string): OverviewPoint {
  return {
    date,
    salesPaise: 0,
    orders: 0,
    zomato: { salesPaise: 0, orders: 0 },
    swiggy: { salesPaise: 0, orders: 0 },
  };
}

/** Daily chart points for the given days, Zomato + Swiggy and per outlet. Days with no rows are left out. */
export function overviewPoints(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  apps: readonly OverviewApp[],
  outletIds: readonly string[],
): OverviewPoint[] {
  const wanted = new Set(apps);
  const byDay = new Map<string, OverviewPoint>();
  const seen = new Set<string>();
  for (const fact of facts) {
    if (!days.has(fact.date) || !wanted.has(fact.platform) || fact.value == null) continue;
    const isSales = fact.key === OVERVIEW_SALES_KEY[fact.platform];
    const isOrders = fact.key === OVERVIEW_ORDERS_KEY;
    if (!isSales && !isOrders) continue;
    seen.add(fact.date + "|" + fact.platform);
    const point = byDay.get(fact.date) ?? emptyPoint(fact.date);
    byDay.set(fact.date, point);
    const outlets = point.outlets ?? {};
    point.outlets = outlets;
    const part = outlets[fact.outletId] ?? {
      salesPaise: 0,
      orders: 0,
      zomato: { salesPaise: 0, orders: 0 },
      swiggy: { salesPaise: 0, orders: 0 },
    };
    outlets[fact.outletId] = part;
    if (isSales) {
      point.salesPaise += fact.value;
      point[fact.platform].salesPaise += fact.value;
      part.salesPaise += fact.value;
      part[fact.platform].salesPaise += fact.value;
    } else {
      point.orders += fact.value;
      point[fact.platform].orders += fact.value;
      part.orders += fact.value;
      part[fact.platform].orders += fact.value;
    }
  }
  // A picked app with no row on a shown day is a gap in its line, not ₹0.
  for (const point of byDay.values()) {
    for (const app of apps) {
      if (!seen.has(point.date + "|" + app)) point[app] = { ...point[app], missing: true };
    }
  }
  const allowed = new Set(outletIds);
  return [...byDay.values()]
    .map((point) => ({
      ...point,
      outlets: Object.fromEntries(
        Object.entries(point.outlets ?? {}).filter(([id]) => allowed.has(id)),
      ),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type DailySums = {
  sales: number | null;
  orders: number | null;
  ads: number | null;
  discounts: number | null;
};

function addTo(current: number | null, value: number): number {
  return (current ?? 0) + value;
}

/** Σ daily figures for one app (or both) over the given days. Null when nothing was stored. */
export function sumDaily(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  apps: readonly OverviewApp[],
): DailySums {
  const wanted = new Set(apps);
  const sums: DailySums = { sales: null, orders: null, ads: null, discounts: null };
  for (const fact of facts) {
    if (!days.has(fact.date) || !wanted.has(fact.platform) || fact.value == null) continue;
    if (fact.key === OVERVIEW_SALES_KEY[fact.platform]) sums.sales = addTo(sums.sales, fact.value);
    else if (fact.key === OVERVIEW_ORDERS_KEY) sums.orders = addTo(sums.orders, fact.value);
    else if (fact.key === OVERVIEW_ADS_KEY) sums.ads = addTo(sums.ads, fact.value);
    else if (fact.key === OVERVIEW_DISCOUNT_KEY) sums.discounts = addTo(sums.discounts, fact.value);
  }
  return sums;
}

/** Σ of several DailySums; a figure stays null only when every part is null. */
export function addDailySums(list: readonly DailySums[]): DailySums {
  const out: DailySums = { sales: null, orders: null, ads: null, discounts: null };
  for (const item of list) {
    for (const k of ["sales", "orders", "ads", "discounts"] as const) {
      const v = item[k];
      if (v != null) out[k] = (out[k] ?? 0) + v;
    }
  }
  return out;
}

/**
 * Like-for-like per app: a [current, earlier] pair counts for an app only when that app has a
 * delivered-orders row on both days for every outlet that should report then. An app missing
 * from one side is left out of the change on those days, never mixed in.
 */
export function appDayPairs(
  pairs: ReadonlyArray<readonly [string, string]>,
  facts: readonly OverviewDailyFact[],
  spans: readonly OverviewFeedSpan[],
  apps: readonly OverviewApp[],
): {
  appPairs: Map<OverviewApp, Array<readonly [string, string]>>;
  appHasDay: (app: OverviewApp, day: string) => boolean;
} {
  const hasRow = new Set<string>();
  for (const fact of facts) {
    if (fact.key === OVERVIEW_ORDERS_KEY && fact.value != null) {
      hasRow.add(`${fact.outletId}|${fact.platform}|${fact.date}`);
    }
  }
  const appHasDay = (app: OverviewApp, day: string) => {
    const due = spans.filter(
      (span) => span.platform === app && span.first <= day && day <= span.latest,
    );
    return due.length > 0 && due.every((span) => hasRow.has(`${span.outletId}|${app}|${day}`));
  };
  const appPairs = new Map(
    apps.map((app) => [
      app,
      pairs.filter(([cur, cmp]) => appHasDay(app, cur) && appHasDay(app, cmp)),
    ]),
  );
  return { appPairs, appHasDay };
}

export type PaidWeek = {
  from: string;
  toInclusive: string;
  cycles: OverviewCycleRow[];
};

type WeekSums = {
  net: number | null;
  gross: number | null;
  charges: number | null;
  refunds: number | null;
  ads: number | null;
  cancelled: number | null;
};

const CHARGE_PARTS = [
  "commissionPaise",
  "platformFeesPaise",
  "taxesPaise",
  "tdsPaise",
  "tcsPaise",
] as const;

function sumField(
  cycles: readonly OverviewCycleRow[],
  pick: (cycle: OverviewCycleRow) => number | null,
): number | null {
  let total: number | null = null;
  for (const cycle of cycles) {
    const value = pick(cycle);
    if (value != null) total = (total ?? 0) + value;
  }
  return total;
}

/** Σ payout figures for one paid week. Charges = commission + fees + tax + TDS + TCS. */
export function sumWeek(
  week: PaidWeek | null,
  cancelled: readonly OverviewCancelledRow[],
): WeekSums {
  if (!week) {
    return { net: null, gross: null, charges: null, refunds: null, ads: null, cancelled: null };
  }
  const ids = new Set(
    week.cycles.map((cycle) => `${cycle.outletId}|${cycle.platform}|${cycle.cycleId}`),
  );
  const cancelledTotal = cancelled
    .filter((row) => ids.has(`${row.outletId}|${row.platform}|${row.cycleId}`))
    .reduce((total, row) => total + row.netPayoutPaise, 0);
  return {
    net: sumField(week.cycles, (cycle) => cycle.paidAmountPaise),
    gross: sumField(week.cycles, (cycle) => cycle.grossSalesPaise),
    charges: sumField(week.cycles, (cycle) => {
      const parts = CHARGE_PARTS.map((key) => cycle[key]);
      if (parts.every((part) => part == null)) return null;
      return parts.reduce<number>((total, part) => total + (part ?? 0), 0);
    }),
    refunds: sumField(week.cycles, (cycle) => cycle.complaintsCancellationChargesPaise),
    ads: sumField(week.cycles, (cycle) => cycle.adSpendPaise),
    cancelled: cancelledTotal,
  };
}

/**
 * Paid weeks of one app, newest first. A week counts only when every outlet
 * that was already being paid by then has a paid cycle for it, so one late
 * outlet never makes a week look smaller than it was.
 */
export function paidWeeks(cycles: readonly OverviewCycleRow[], app: OverviewApp): PaidWeek[] {
  const paid = cycles.filter((cycle) => cycle.platform === app && cycle.paidAmountPaise != null);
  const firstPaid = new Map<string, string>();
  for (const cycle of paid) {
    const first = firstPaid.get(cycle.outletId);
    if (!first || cycle.from < first) firstPaid.set(cycle.outletId, cycle.from);
  }
  const byStart = new Map<string, OverviewCycleRow[]>();
  for (const cycle of paid) {
    const list = byStart.get(cycle.from) ?? [];
    list.push(cycle);
    byStart.set(cycle.from, list);
  }
  const weeks: PaidWeek[] = [];
  for (const [from, list] of byStart) {
    const due = [...firstPaid.entries()].filter(([, first]) => first <= from).map(([id]) => id);
    const covered = new Set(list.map((cycle) => cycle.outletId));
    if (!due.every((id) => covered.has(id))) continue;
    const toInclusive = maxIso(list.map((cycle) => cycle.toInclusive)) ?? from;
    weeks.push({ from, toInclusive, cycles: list });
  }
  return weeks.sort((a, b) => b.from.localeCompare(a.from));
}

/**
 * Aligns payout weeks only across the platforms in `apps` (the ones the page is
 * showing). One app: that app's newest paid week. Several apps: the latest week
 * every one of those apps that has a paid week has already paid. An app with no
 * paid week is left with chosen=null and does not hold the others back. Pending
 * is the newest unpaid week after the chosen one (or the newest unpaid week if
 * none is chosen).
 */
export function chooseWeeks(
  cycles: readonly OverviewCycleRow[],
  apps: readonly OverviewApp[],
): Map<
  OverviewApp,
  {
    chosen: PaidWeek | null;
    previous: PaidWeek | null;
    pending: { from: string; toInclusive: string } | null;
  }
> {
  const weeks = new Map(apps.map((app) => [app, paidWeeks(cycles, app)] as const));
  const ends = [...weeks.values()]
    .map((list) => list[0]?.toInclusive)
    .filter((end): end is string => Boolean(end));
  const target = minIso(ends) ?? "";
  const out = new Map<
    OverviewApp,
    {
      chosen: PaidWeek | null;
      previous: PaidWeek | null;
      pending: { from: string; toInclusive: string } | null;
    }
  >();
  for (const app of apps) {
    const list = weeks.get(app) ?? [];
    const index = list.findIndex((week) => week.from <= target);
    const chosen = index >= 0 ? (list[index] ?? null) : null;
    const previous = index >= 0 ? (list[index + 1] ?? null) : null;
    const unpaid = cycles
      .filter(
        (cycle) =>
          cycle.platform === app &&
          cycle.paidAmountPaise == null &&
          (!chosen || cycle.from > chosen.from),
      )
      .sort((a, b) => b.from.localeCompare(a.from))[0];
    out.set(app, {
      chosen,
      previous,
      pending: unpaid ? { from: unpaid.from, toInclusive: unpaid.toInclusive } : null,
    });
  }
  return out;
}

function card(key: OverviewCardKey, value: number | null, previous: number | null): OverviewCard {
  const def = OVERVIEW_CARD_DEFS.find((item) => item.key === key);
  if (!def) throw new Error(`Unknown Overview card ${key}`);
  return {
    key: def.key,
    label: def.label,
    tooltip: def.tooltip,
    basis: def.basis,
    metricKey: def.metricKey,
    unit: def.unit,
    value,
    previous,
  };
}

export type OverviewAssembleInput = {
  request: OverviewRequest;
  today: string;
  outlets: readonly OverviewOutletRow[];
  selectedOutletIds: readonly string[];
  spans: readonly OverviewFeedSpan[];
  facts: readonly OverviewDailyFact[];
  cycles: readonly OverviewCycleRow[];
  cancelled: readonly OverviewCancelledRow[];
  /** Kind H inputs: payout cycles (ads, and whether order rows exist) and order sums per day. */
  payoutCycles?: readonly PayoutCycleSpan[];
  payoutOrders?: readonly PayoutDayRow[];
  /** Which (outlet, app, metric) pass the backtest. Defaults to the 9 Dec starting table. */
  passList?: PayoutPassList;
  /** Charges: also work out the four charge parts and every chart day per app. */
  charges?: boolean;
  /**
   * Keep a lagging feed that still has days in the shown range (Charges does this too). Refunds
   * sets it without the charge parts, so both pages read the same payout figures.
   */
  keepLaggingFeeds?: boolean;
  /** Accounting Summary: also work out food sales, the customers' GST and its split, TDS and TCS. */
  accounting?: boolean;
};

/** Builds the full `OverviewData` from loaded rows. */
export function assembleOverview(input: OverviewAssembleInput): OverviewData {
  return assembleOverviewDetailed(input).data;
}

/** Overview's answer plus the payout estimate behind it (Charges reads its chart days). */
export function assembleOverviewDetailed(input: OverviewAssembleInput): {
  data: OverviewData;
  chartDays: PayoutChartDay[];
  droppedDays: string[];
  /** Overview's own like-for-like verdict: days every live outlet-app has orders for, and the days that fall short. */
  likeForLike: { available: string[]; missing: string[]; firstDataDay: string | undefined };
  /** Cycles whose ad line isn't in yet: the worked-out ad charge, or null when it can't be worked out. */
  cycleAdCharges: Map<string, number | null>;
} {
  const { request } = input;
  const selected = new Set(input.selectedOutletIds);
  const {
    apps,
    allApps,
    spans,
    asOf,
    from: loadFrom,
  } = overviewScopedWindow(
    request,
    input.today,
    input.outlets,
    input.selectedOutletIds,
    input.spans,
    input.cycles,
  );
  const live = liveFeeds(spans);
  const facts = input.facts.filter(
    (fact) => selected.has(fact.outletId) && fact.date >= loadFrom && fact.date <= asOf,
  );
  // Every app's feeds decide which days exist, so each app filter shows the same days.
  const expected = live;
  const { available, missing } = likeForLikeDays(facts, expected, loadFrom, asOf);
  const firstDataDay = minIso(spans.map((span) => span.first));
  // Compare off: no like-for-like trimming, the range is just the days that have data.
  const range =
    request.compare === "on"
      ? comparisonRange({
          preset: request.preset,
          asOf,
          compare: "on",
          custom: request.custom,
          availableDays: available,
          firstDataDay,
        })
      : comparisonRange({ preset: request.preset, asOf, compare: "off", custom: request.custom });
  const dropped = new Set(range.droppedDays);
  const availableSet = new Set(available);
  const currentDays = new Set(
    daysBetweenInclusive(range.current.from, addIsoDays(range.current.to, -1)).filter(
      (day) => !dropped.has(day) && availableSet.has(day),
    ),
  );
  const compareOn = request.compare === "on" && range.compare != null;
  const compareDays = new Set(
    compareOn && range.compare
      ? daysBetweenInclusive(range.compare.from, addIsoDays(range.compare.to, -1)).filter(
          (day) => !dropped.has(day) && availableSet.has(day),
        )
      : [],
  );

  const outletIds = [...selected];
  const historyDaily = overviewPoints(facts, availableSet, apps, outletIds);
  const daily = historyDaily.filter((point) => currentDays.has(point.date));
  const compareDaily = historyDaily.filter((point) => compareDays.has(point.date));

  const now = sumDaily(facts, currentDays, apps);
  // Like-for-like per app: a [current, earlier] pair counts for an app only when that app has a
  // delivered-orders row on both days for every outlet that should report then. The current
  // figures always cover the whole period; only the comparison side (and the % base) shrinks.
  const pairs = compareOn
    ? (range.pairs ?? []).filter(([cur, cmp]) => currentDays.has(cur) && compareDays.has(cmp))
    : [];
  const { appPairs, appHasDay } = appDayPairs(pairs, facts, spans, allApps);
  const pairedDays = (app: OverviewApp, side: 0 | 1) =>
    new Set((appPairs.get(app) ?? []).map((pair) => pair[side]));
  const addSums = addDailySums;
  const before = compareOn
    ? addSums(apps.map((app) => sumDaily(facts, pairedDays(app, 1), [app])))
    : null;
  const matchedNow = compareOn
    ? addSums(apps.map((app) => sumDaily(facts, pairedDays(app, 0), [app])))
    : null;

  const prev = (value: number | null) => (compareOn ? value : null);

  // Kind H: payout figures for the whole shown range, settled days exact, later days estimated.
  const orderedDays = (window: { from: string; to: string } | null, keep: ReadonlySet<string>) =>
    window
      ? daysBetweenInclusive(window.from, addIsoDays(window.to, -1)).filter((day) => keep.has(day))
      : [];
  const baseByKey = new Map<string, PayoutBaseFact>();
  for (const fact of input.facts) {
    if (!selected.has(fact.outletId) || fact.value == null) continue;
    const isSales = fact.key === OVERVIEW_SALES_KEY[fact.platform];
    const isAds = fact.key === OVERVIEW_ADS_KEY;
    const isDiscount = fact.key === OVERVIEW_DISCOUNT_KEY;
    if (!isSales && !isAds && !isDiscount) continue;
    const id = `${fact.outletId}|${fact.platform}|${fact.date}`;
    const row = baseByKey.get(id) ?? {
      outletId: fact.outletId,
      platform: fact.platform,
      date: fact.date,
      salesPaise: null,
      adSpendPaise: null,
      discountPaise: null,
    };
    if (isSales) row.salesPaise = fact.value;
    else if (isAds) row.adSpendPaise = fact.value;
    else row.discountPaise = fact.value;
    baseByKey.set(id, row);
  }
  // Every payout page reads the same payout days: a lagging feed keeps the days it has, and its
  // later days are that app's gap ("Not in yet"), never a silent zero or a dropped app.
  const keepLagging = Boolean(input.charges || input.keepLaggingFeeds);
  const estimateSpans = keepLagging
    ? [...expected, ...spans.filter((span) => !expected.includes(span))]
    : expected;
  const estimate = estimatePayouts({
    apps: allApps,
    outlets: input.outlets.filter((outlet) => selected.has(outlet.id)),
    spans: estimateSpans,
    base: [...baseByKey.values()],
    cycles: (input.payoutCycles ?? []).filter((cycle) => selected.has(cycle.outletId)),
    orders: (input.payoutOrders ?? []).filter((row) => selected.has(row.outletId)),
    current: orderedDays(range.current, currentDays),
    compare: compareOn ? orderedDays(range.compare, compareDays) : null,
    ...(compareOn ? { pairs } : {}),
    passList: input.passList ?? staticPassList(),
    ...(input.charges
      ? { chargeParts: true, chartDays: [...new Set(historyDaily.map((point) => point.date))] }
      : {}),
    ...(input.accounting ? { accountingParts: true } : {}),
  });

  const cycles = input.cycles.filter((cycle) => selected.has(cycle.outletId));
  const weekChoice = chooseWeeks(cycles, apps);
  const chosenWeeks = apps
    .map((app) => weekChoice.get(app)?.chosen)
    .filter((week): week is PaidWeek => Boolean(week));
  const allChosen: PaidWeek | null =
    chosenWeeks.length > 0
      ? {
          from: chosenWeeks[0]?.from ?? "",
          toInclusive: chosenWeeks[0]?.toInclusive ?? "",
          cycles: chosenWeeks.flatMap((week) => week.cycles),
        }
      : null;

  const platforms: PlatformBlock[] = apps.map((app) => {
    const dNow = sumDaily(facts, currentDays, [app]);
    const dBefore = sumDaily(facts, pairedDays(app, 1), [app]);
    const dMatched = sumDaily(facts, pairedDays(app, 0), [app]);
    const choice = weekChoice.get(app);
    const payout = estimate.blocks.get(app) ?? null;
    const nowOf = (part: PayoutEstimatePart) =>
      payout ? payout.current[part].confirmed + payout.current[part].estimated : 0;
    const beforeOf = (part: PayoutEstimatePart) =>
      payout?.previous ? payout.previous[part].confirmed + payout.previous[part].estimated : 0;
    const matchedOf = (part: PayoutEstimatePart) =>
      payout?.matched ? payout.matched[part].confirmed + payout.matched[part].estimated : 0;
    const appSpans = live.filter((span) => span.platform === app);
    // How many shown days this app really has daily figures for (a lagging app still counts).
    const daysShown = [...currentDays].filter((day) => appHasDay(app, day)).length;
    const latestDaily = minIso(appSpans.map((span) => span.latest)) ?? null;
    // The newest stored daily day even when the feed is too far behind to count (wording only).
    const lastDaily =
      minIso(spans.filter((span) => span.platform === app).map((span) => span.latest)) ?? null;
    const previous: PlatformHistory = {
      salesPaise: dBefore.sales ?? 0,
      orders: dBefore.orders ?? 0,
      adsPaise: (app === "swiggy" ? beforeOf("ads") : dBefore.ads) ?? 0,
      chargesPaise: beforeOf("platform_charges"),
      discountsPaise: dBefore.discounts ?? 0,
      refundsPaise: beforeOf("refunds"),
      netPayoutPaise: beforeOf("net_payout"),
      cancelledPayoutPaise: beforeOf("cancelled_payout"),
      grossSalesPaise: beforeOf("order_value"),
    };
    const matched: PlatformHistory = {
      salesPaise: dMatched.sales ?? 0,
      orders: dMatched.orders ?? 0,
      adsPaise: (app === "swiggy" ? matchedOf("ads") : dMatched.ads) ?? 0,
      chargesPaise: matchedOf("platform_charges"),
      discountsPaise: dMatched.discounts ?? 0,
      refundsPaise: matchedOf("refunds"),
      netPayoutPaise: matchedOf("net_payout"),
      cancelledPayoutPaise: matchedOf("cancelled_payout"),
      grossSalesPaise: matchedOf("order_value"),
    };
    const block: PlatformBlock = {
      platform: app,
      name: APP_NAME[app],
      salesPaise: dNow.sales ?? 0,
      orders: dNow.orders ?? 0,
      adsPaise: (app === "swiggy" ? nowOf("ads") : dNow.ads) ?? 0,
      chargesPaise: nowOf("platform_charges"),
      discountsPaise: dNow.discounts ?? 0,
      refundsPaise: nowOf("refunds"),
      netPayoutPaise: nowOf("net_payout"),
      cancelledPayoutPaise: nowOf("cancelled_payout"),
      grossSalesPaise: nowOf("order_value"),
      payoutPct: pct(nowOf("net_payout"), nowOf("order_value")) ?? 0,
      previous,
      ...(compareOn ? { matched } : {}),
      latestDaily,
      lastDaily,
      daysShown,
      latestPaidWeek: choice?.chosen
        ? { from: choice.chosen.from, toInclusive: choice.chosen.toInclusive }
        : null,
      pendingWeek: choice?.pending ?? null,
      payoutEstimate: payout,
    };
    if (app === "swiggy") block.adsWeekly = true;
    return block;
  });

  // The change % base: the current figure over only the paired days (compare on).
  const withMatched = (item: OverviewCard, matched: number | null | undefined): OverviewCard =>
    compareOn && item.previous != null ? { ...item, matched: matched ?? null } : item;
  const payoutCardOf = (key: OverviewCardKey, metric: PayoutCardMetric): OverviewCard => {
    const result = payoutCard(metric, platforms);
    return withMatched(
      { ...card(key, result.value, prev(result.previous)), estimate: result.estimate },
      result.matched,
    );
  };
  const adSpendCardOf = (): OverviewCard => {
    const result = adSpendCard(platforms.filter((block) => (block.daysShown ?? 0) > 0));
    return withMatched(
      {
        ...card("ad_spend", result.value, prev(result.previous)),
        label: result.label,
        tooltip: result.tooltip,
        ...(result.estimate ? { estimate: result.estimate } : {}),
      },
      result.matched,
    );
  };
  const noPayout = platforms.every((block) => !block.payoutEstimate?.lastActual);
  const cards: OverviewCard[] = [
    withMatched(card("sales", now.sales, prev(before?.sales ?? null)), matchedNow?.sales),
    withMatched(card("orders", now.orders, prev(before?.orders ?? null)), matchedNow?.orders),
    withMatched(
      card(
        "aov",
        aov(now.sales, now.orders),
        prev(aov(before?.sales ?? null, before?.orders ?? null)),
      ),
      aov(matchedNow?.sales ?? null, matchedNow?.orders ?? null),
    ),
    payoutCardOf("net_payout", "net_payout"),
    adSpendCardOf(),
    payoutCardOf("platform_charges", "platform_charges"),
    withMatched(
      card("discounts", now.discounts, prev(before?.discounts ?? null)),
      matchedNow?.discounts,
    ),
    payoutCardOf("refunds", "refunds"),
    payoutCardOf("cancelled_payout", "cancelled_payout"),
    payoutCardOf("payout_pct", "payout_pct"),
  ];

  const outlets: OverviewOutlet[] = input.outlets.map((outlet) => ({
    id: outlet.id,
    name: outlet.name,
    ...(outlet.area ? { area: outlet.area } : {}),
    platforms: OVERVIEW_APPS.filter((app) => outlet.linked.includes(app)),
  }));
  const chosenOutlets = input.outlets.filter((outlet) => selected.has(outlet.id));
  const outletLabel =
    chosenOutlets.length === 1
      ? `${chosenOutlets[0]?.name} (1 outlet)`
      : chosenOutlets.length === input.outlets.length
        ? `${input.outlets.length} outlets`
        : `${chosenOutlets.length} of ${input.outlets.length} outlets`;

  // The callout already names each app's paid and pending week, so the note only adds
  // what the callout cannot: no paid week at all, and days left out of both periods.
  const notes: string[] = [];
  if (noPayout && apps.length > 0) {
    notes.push("Payout figures will appear once the first payout file is in.");
  }
  // Days before an app's first payout file will never have a payout; only the rest are pending.
  const beforeFirst = new Set(estimate.droppedBeforeFirstFile);
  const spanText = (days: readonly string[]) => {
    const sorted = [...days].sort();
    const first = sorted[0] ?? "";
    const last = sorted.at(-1) ?? first;
    return first === last ? shortDay(first) : formatOwnerDateRange(first, last, "never");
  };
  const dayCount = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  // The comparison side only: the chosen dates are never cut because of it.
  const nominalDays = daysBetweenInclusive(range.current.from, addIsoDays(range.current.to, -1));
  // One app on its own: the paired days are that app's own, so the note and the chip name the same
  // days (a lagging app is not described by the other app's days).
  const onlyApp = apps.length === 1 ? apps[0] : undefined;
  const notePairs = onlyApp ? (appPairs.get(onlyApp) ?? []) : pairs;
  if (compareOn && notePairs.length > 0 && notePairs.length < nominalDays.length) {
    notes.push(
      `Changes compare ${dayCount(notePairs.length)} only (${spanText(notePairs.map((p) => p[0]))} with ${spanText(notePairs.map((p) => p[1]))}): the other earlier days have no data. The cards cover all the chosen dates.`,
    );
  }
  // Whenever a change % is shown, the note names the days it compares, also when every chosen day
  // has a partner (the chip alone is not enough).
  if (compareOn && notePairs.length > 0 && notePairs.length >= nominalDays.length) {
    notes.push(
      `Changes compare ${spanText(notePairs.map((p) => p[0]))} with ${spanText(notePairs.map((p) => p[1]))}.`,
    );
  }
  if (compareOn && !noPayout && notePairs.length > 0) {
    const cut = new Set(estimate.compareDroppedDays);
    const payoutPairs = notePairs.filter(([, cmp]) => !cut.has(cmp));
    if (payoutPairs.length > 0 && payoutPairs.length < notePairs.length) {
      const earlierCut = notePairs.filter(([, cmp]) => cut.has(cmp)).map(([, cmp]) => cmp);
      const reason = earlierCut.every((day) => beforeFirst.has(day))
        ? "there are no payout files for the earlier days"
        : "the earlier days' payout data isn't in";
      notes.push(
        `Payout changes compare ${dayCount(payoutPairs.length)} only (${spanText(payoutPairs.map((p) => p[0]))} with ${spanText(payoutPairs.map((p) => p[1]))}), as ${reason}.`,
      );
    }
  }
  // An app missing from one side is left out of the change % on those days (never mixed in).
  if (compareOn && pairs.length > 0 && apps.length > 1) {
    for (const app of apps) {
      const own = appPairs.get(app)?.length ?? 0;
      if (own === pairs.length) continue;
      const hasAny = pairs.some(([cur, cmp]) => appHasDay(app, cur) || appHasDay(app, cmp));
      if (!hasAny) continue;
      const last = maxIso(spans.filter((span) => span.platform === app).map((span) => span.latest));
      // The stop day goes inside the one bracket: "(A with B; its figures stop on C)".
      const stopText =
        last && last < addIsoDays(range.current.to, -1)
          ? "its figures stop on " + shortDay(last)
          : "";
      const ownPairs = appPairs.get(app) ?? [];
      const compared =
        spanText(ownPairs.map((p) => p[0])) + " with " + spanText(ownPairs.map((p) => p[1]));
      notes.push(
        own === 0
          ? `${APP_NAME[app]} is left out of the changes${stopText ? " (" + stopText + ")" : ""}, as it has no figures on matching days.`
          : `${APP_NAME[app]} counts in the changes on ${dayCount(own)} only (${compared}${stopText ? "; " + stopText : ""}), the days it has on both sides.`,
      );
    }
  }
  if (!noPayout) {
    // Per app: one app's missing days never take the other app's figures away.
    const noFileText = new Map<string, string[]>();
    const pendingNotes: string[] = [];
    for (const block of platforms) {
      const pe = block.payoutEstimate;
      if (!pe) continue;
      const noFile = (pe.noFileDays ?? []).filter((day) => currentDays.has(day));
      const pending = (pe.pendingDays ?? []).filter((day) => currentDays.has(day));
      if (noFile.length > 0) {
        const text = spanText(noFile);
        noFileText.set(text, [...(noFileText.get(text) ?? []), block.name]);
      }
      if (pending.length > 0) {
        const others = apps.filter((app) => app !== block.platform).map((app) => APP_NAME[app]);
        pendingNotes.push(
          apps.length > 1
            ? `${block.name} payout figures for ${spanText(pending)} aren't in yet, so ${block.name} and All apps show "Not in yet" on payout cards; ${others.join(" and ")} still shows.`
            : `Payout figures for ${spanText(pending)} aren't in yet, so payout cards show "Not in yet".`,
        );
      }
    }
    const withFigures = platforms.filter((block) => block.payoutEstimate).length;
    for (const [text, names] of noFileText) {
      const who = names.length === withFigures ? "" : `${names.join(" and ")} `;
      notes.push(`No ${who}payout files for ${text}, so payout cards leave those days out.`);
    }
    notes.push(...pendingNotes);
  }
  const nominal = comparisonRange({
    preset: request.preset,
    asOf,
    compare: request.compare,
    custom: request.custom,
  });
  const inWindow = (day: string, window: { from: string; to: string } | null) =>
    window != null && day >= window.from && day < window.to;
  // A chosen day with no data is left out (never counted as zero). An earlier day with no data
  // only shortens the comparison, which the line above already says.
  const shownMissing = missing.filter((day) => inWindow(day, nominal.current));
  if (shownMissing.length > 0) {
    const list = shownMissing.slice(0, 5).map(shortDay).join(", ");
    const more = shownMissing.length > 5 ? ` and ${shownMissing.length - 5} more` : "";
    notes.push(
      `No data for ${list}${more}, so ${shownMissing.length === 1 ? "that day is" : "those days are"} left out.`,
    );
  }

  // The lag line explains the shared timeline, so it covers every app, not just the filtered one.
  const latestByApp = allApps
    .map((app) => ({
      app,
      latest: minIso(live.filter((span) => span.platform === app).map((span) => span.latest)),
    }))
    .filter((item): item is { app: OverviewApp; latest: string } => Boolean(item.latest));
  let lagNote = appLagNote({
    latestByApp,
    rangeEnd: addIsoDays(range.current.to, -1),
    asOf,
    ...(compareOn && range.compare
      ? {
          compare: {
            currentLabel: range.currentLabel,
            compareLabel: formatOwnerDateRange(
              range.compare.from,
              addIsoDays(range.compare.to, -1),
              "never",
            ),
          },
        }
      : {}),
  });
  const staleNote = staleFeedNote(
    spans,
    input.outlets,
    allApps,
    // A lagging feed Charges still uses only needs its line when it stops inside the range.
    keepLagging
      ? new Map(
          estimateSpans
            .filter((span) => !live.includes(span))
            .map((span) => [span, span.latest < addIsoDays(range.current.to, -1)] as const),
        )
      : undefined,
  );
  if (staleNote) lagNote = lagNote ? `${lagNote} ${staleNote}` : staleNote;

  const data: OverviewData = {
    asOf,
    lastUpdatedLabel: "",
    outletLabel,
    outlets,
    note: notes.join(" "),
    ...(lagNote ? { lagNote } : {}),
    ...(compareOn
      ? {
          compareLabel:
            onlyApp && notePairs.length > 0 && notePairs.length < pairs.length
              ? `vs ${spanText(notePairs.map((p) => p[1]))}`
              : range.compareLabel,
        }
      : {}),
    cards,
    platforms,
    daily,
    compareDaily,
    historyDaily,
    payoutWeekLabel: allChosen
      ? formatOwnerDateRange(allChosen.from, allChosen.toInclusive, "never")
      : "",
  };
  return {
    data,
    chartDays: estimate.chartDays,
    droppedDays: estimate.droppedDays,
    likeForLike: { available, missing, firstDataDay },
    cycleAdCharges: estimate.cycleAdCharges,
  };
}
