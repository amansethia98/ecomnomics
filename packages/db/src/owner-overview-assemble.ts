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
  PlatformBlock,
  PlatformHistory,
} from "@rakazo/contracts";
import {
  addIsoDays,
  comparisonRange,
  formatOwnerDateRange,
  OVERVIEW_CARD_DEFS,
} from "@rakazo/contracts";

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
 * Plain-words line for every outlet-app feed that `liveFeeds` leaves out, so a stale feed never
 * drops silently. One line per app: a whole app that has gone quiet reads like the lag line;
 * a few outlets are named with their last day; many outlets are counted.
 */
export function staleFeedNote(
  spans: readonly OverviewFeedSpan[],
  outlets: readonly { id: string; name: string }[],
  apps: readonly OverviewApp[],
): string {
  const live = new Set(liveFeeds(spans));
  const nameOf = new Map(outlets.map((outlet) => [outlet.id, outlet.name]));
  const lines: string[] = [];
  for (const app of apps) {
    const ofApp = spans.filter((span) => span.platform === app);
    const stale = ofApp.filter((span) => !live.has(span));
    if (stale.length === 0) continue;
    const name = APP_NAME[app];
    const lastDay = (list: readonly OverviewFeedSpan[]) =>
      shortDay(maxIso(list.map((span) => span.latest)) ?? "");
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
 * asOf and the facts/compare/payout load window for the selected platforms.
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
): { apps: OverviewApp[]; spans: OverviewFeedSpan[]; asOf: string; from: string } {
  const apps = overviewSelectedApps(request.platform, outlets, selectedOutletIds, spans, cycles);
  const scoped = overviewScopedSpans(spans, selectedOutletIds, apps);
  const asOf = overviewAsOf(scoped, today);
  const { from } = overviewLoadFrom(request, asOf);
  return { apps, spans: scoped, asOf, from };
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
  for (const fact of facts) {
    if (!days.has(fact.date) || !wanted.has(fact.platform) || fact.value == null) continue;
    const isSales = fact.key === OVERVIEW_SALES_KEY[fact.platform];
    const isOrders = fact.key === OVERVIEW_ORDERS_KEY;
    if (!isSales && !isOrders) continue;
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

type DailySums = {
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
};

/** Builds the full `OverviewData` from loaded rows. */
export function assembleOverview(input: OverviewAssembleInput): OverviewData {
  const { request } = input;
  const selected = new Set(input.selectedOutletIds);
  const {
    apps,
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
  const expected = live.filter((span) => apps.includes(span.platform));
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
  const before = compareOn ? sumDaily(facts, compareDays, apps) : null;
  const zomatoNow = sumDaily(facts, currentDays, ["zomato"]);
  const zomatoBefore = compareOn ? sumDaily(facts, compareDays, ["zomato"]) : null;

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
  const previousWeeks = apps
    .map((app) => weekChoice.get(app)?.previous)
    .filter((week): week is PaidWeek => Boolean(week));
  const allPrevious: PaidWeek | null =
    previousWeeks.length > 0
      ? { from: "", toInclusive: "", cycles: previousWeeks.flatMap((week) => week.cycles) }
      : null;
  const weekNow = sumWeek(allChosen, input.cancelled);
  const weekBefore = sumWeek(allPrevious, input.cancelled);
  const pendingAny = apps.some((app) => weekChoice.get(app)?.pending);
  const noPayout = chosenWeeks.length === 0;

  const prev = (value: number | null) => (compareOn ? value : null);
  const weekCard = (key: OverviewCardKey, value: number | null, previous: number | null) => {
    const base = card(key, value, previous);
    if (noPayout)
      return { ...base, value: null, previous: null, empty: "no-payout" as const, waiting: true };
    return pendingAny ? { ...base, waiting: true } : base;
  };
  const cards: OverviewCard[] = [
    card("sales", now.sales, prev(before?.sales ?? null)),
    card("orders", now.orders, prev(before?.orders ?? null)),
    card(
      "aov",
      aov(now.sales, now.orders),
      prev(aov(before?.sales ?? null, before?.orders ?? null)),
    ),
    weekCard("net_payout", weekNow.net, weekBefore.net),
    card(
      "ad_spend",
      apps.includes("zomato") ? zomatoNow.ads : null,
      apps.includes("zomato") ? prev(zomatoBefore?.ads ?? null) : null,
    ),
    weekCard("platform_charges", weekNow.charges, weekBefore.charges),
    card("discounts", now.discounts, prev(before?.discounts ?? null)),
    weekCard("refunds", weekNow.refunds, weekBefore.refunds),
    weekCard("cancelled_payout", weekNow.cancelled, weekBefore.cancelled),
    weekCard("payout_pct", pct(weekNow.net, weekNow.gross), pct(weekBefore.net, weekBefore.gross)),
  ];

  const platforms: PlatformBlock[] = apps.map((app) => {
    const dNow = sumDaily(facts, currentDays, [app]);
    const dBefore = sumDaily(facts, compareDays, [app]);
    const choice = weekChoice.get(app);
    const wNow = sumWeek(choice?.chosen ?? null, input.cancelled);
    const wBefore = sumWeek(choice?.previous ?? null, input.cancelled);
    const appSpans = live.filter((span) => span.platform === app);
    const latestDaily = minIso(appSpans.map((span) => span.latest)) ?? null;
    const previous: PlatformHistory = {
      salesPaise: dBefore.sales ?? 0,
      orders: dBefore.orders ?? 0,
      adsPaise: (app === "swiggy" ? wBefore.ads : dBefore.ads) ?? 0,
      chargesPaise: wBefore.charges ?? 0,
      discountsPaise: dBefore.discounts ?? 0,
      refundsPaise: wBefore.refunds ?? 0,
      netPayoutPaise: wBefore.net ?? 0,
      cancelledPayoutPaise: wBefore.cancelled ?? 0,
      grossSalesPaise: wBefore.gross ?? 0,
    };
    const block: PlatformBlock = {
      platform: app,
      name: APP_NAME[app],
      salesPaise: dNow.sales ?? 0,
      orders: dNow.orders ?? 0,
      adsPaise: (app === "swiggy" ? wNow.ads : dNow.ads) ?? 0,
      chargesPaise: wNow.charges ?? 0,
      discountsPaise: dNow.discounts ?? 0,
      refundsPaise: wNow.refunds ?? 0,
      netPayoutPaise: wNow.net ?? 0,
      cancelledPayoutPaise: wNow.cancelled ?? 0,
      grossSalesPaise: wNow.gross ?? 0,
      payoutPct: pct(wNow.net, wNow.gross) ?? 0,
      previous,
      latestDaily,
      latestPaidWeek: choice?.chosen
        ? { from: choice.chosen.from, toInclusive: choice.chosen.toInclusive }
        : null,
      pendingWeek: choice?.pending ?? null,
    };
    if (app === "swiggy") block.adsWeekly = true;
    return block;
  });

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
  if (noPayout) notes.push("Payout figures will appear once a paid week is in.");
  const nominal = comparisonRange({
    preset: request.preset,
    asOf,
    compare: request.compare,
    custom: request.custom,
  });
  const inWindow = (day: string, window: { from: string; to: string } | null) =>
    window != null && day >= window.from && day < window.to;
  const shownMissing = missing.filter(
    (day) =>
      inWindow(day, nominal.current) ||
      (request.compare === "on" && inWindow(day, nominal.compare)),
  );
  if (shownMissing.length > 0) {
    const list = shownMissing.slice(0, 5).map(shortDay).join(", ");
    const more = shownMissing.length > 5 ? ` and ${shownMissing.length - 5} more` : "";
    notes.push(
      `No data for ${list}${more}, so ${shownMissing.length === 1 ? "that day is" : "those days are"} left out of both periods.`,
    );
  }

  const latestByApp = apps
    .map((app) => ({ app, latest: platforms.find((block) => block.platform === app)?.latestDaily }))
    .filter((item): item is { app: OverviewApp; latest: string } => Boolean(item.latest));
  const newest = maxIso(latestByApp.map((item) => item.latest)) ?? "";
  const lagging = latestByApp.filter((item) => item.latest < newest);
  let lagNote: string | undefined;
  if (lagging.length > 0 && newest) {
    const names = lagging.map((item) => APP_NAME[item.app]).join(" and ");
    const compareText =
      compareOn && range.compare
        ? `, so changes compare ${range.currentLabel} with ${formatOwnerDateRange(range.compare.from, addIsoDays(range.compare.to, -1), "never")}`
        : "";
    lagNote = `${names} figures after ${shortDay(asOf)} haven't come in yet${compareText}.`;
  }
  const staleNote = staleFeedNote(spans, input.outlets, apps);
  if (staleNote) lagNote = lagNote ? `${lagNote} ${staleNote}` : staleNote;

  return {
    asOf,
    lastUpdatedLabel: "",
    outletLabel,
    outlets,
    note: notes.join(" "),
    ...(lagNote ? { lagNote } : {}),
    cards,
    platforms,
    daily,
    compareDaily,
    historyDaily,
    payoutWeekLabel: allChosen
      ? formatOwnerDateRange(allChosen.from, allChosen.toInclusive, "never")
      : "",
  };
}
