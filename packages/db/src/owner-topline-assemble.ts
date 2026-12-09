/**
 * Pure assembly of the Topline page from loaded rows. No database access, so the owner app's
 * dev page can run the same code on made-up rows.
 *
 * Topline shares Overview's window: the same date presets, like-for-like days and comparison.
 * Gross Order Value and AOV are estimates from the daily reports (net sales + discounts).
 * Max, Min, Median and packaging come from delivered payout order rows and only show when every
 * day of the range is covered by a stored current payout cycle that has rows.
 */
import type {
  OverviewOutlet,
  OverviewPoint,
  ToplineApp,
  ToplineCard,
  ToplineCardKey,
  ToplineData,
  ToplineOrderStats,
  ToplinePanel,
  ToplinePlatform,
} from "@rakazo/contracts";
import {
  addIsoDays,
  comparisonRange,
  formatOwnerDateRange,
  TOPLINE_BILL_SIZE_KEYS,
  TOPLINE_BILL_SIZE_LABELS,
  TOPLINE_CARD_DEFS,
  TOPLINE_MEALTIME_KEYS,
  TOPLINE_MEALTIME_LABELS,
  toplineOrderStats,
} from "@rakazo/contracts";
import type {
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
  OverviewRequest,
} from "./owner-overview-assemble.js";
import {
  likeForLikeDays,
  liveFeeds,
  OVERVIEW_APPS,
  OVERVIEW_DAILY_KEYS,
  OVERVIEW_DISCOUNT_KEY,
  OVERVIEW_SALES_KEY,
  overviewPoints,
  overviewScopedWindow,
  STALE_FEED_DAYS,
  staleFeedNote,
  sumDaily,
} from "./owner-overview-assemble.js";

/** Daily keys Topline reads: Overview's plus Zomato mealtime and Swiggy bill-size counts. */
export const TOPLINE_DAILY_KEYS = [
  ...OVERVIEW_DAILY_KEYS,
  ...TOPLINE_MEALTIME_KEYS,
  ...TOPLINE_BILL_SIZE_KEYS,
] as const;

/** One stored current payout cycle and how many current order rows it has. */
export type ToplineCycleRow = {
  outletId: string;
  platform: ToplineApp;
  from: string;
  toInclusive: string;
  rows: number;
};

/** One delivered, current payout order with a known gross, on its IST order day. */
export type ToplineOrderRow = {
  outletId: string;
  platform: ToplineApp;
  date: string;
  valuePaise: number;
  itemTotalPaise: number | null;
  packagingPaise: number | null;
};

export type ToplineAssembleInput = {
  request: OverviewRequest;
  today: string;
  outlets: readonly OverviewOutletRow[];
  selectedOutletIds: readonly string[];
  spans: readonly OverviewFeedSpan[];
  facts: readonly OverviewDailyFact[];
  cycles: readonly ToplineCycleRow[];
  orders: readonly ToplineOrderRow[];
};

const APP_NAME: Record<ToplineApp, string> = { zomato: "Zomato", swiggy: "Swiggy" };
/** Longest stretch the "View settled period" link picks. */
const SETTLED_VIEW_DAYS = 7;

function daysBetweenInclusive(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function minIso(values: readonly string[]): string | undefined {
  return [...values].sort()[0];
}
function maxIso(values: readonly string[]): string | undefined {
  return [...values].sort().at(-1);
}

function shortDay(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

function pairKey(outletId: string, app: ToplineApp): string {
  return `${outletId}|${app}`;
}

/** Settled days per outlet-app: every day of a current cycle that has rows. */
export function toplineSettledDays(cycles: readonly ToplineCycleRow[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const cycle of cycles) {
    if (cycle.rows <= 0) continue;
    const key = pairKey(cycle.outletId, cycle.platform);
    const set = out.get(key) ?? new Set<string>();
    out.set(key, set);
    for (const day of daysBetweenInclusive(cycle.from, cycle.toInclusive)) set.add(day);
  }
  return out;
}

function gov(sales: number | null, discounts: number | null): number | null {
  return sales == null ? null : sales + (discounts ?? 0);
}

function ratio(value: number | null, orders: number | null): number | null {
  if (value == null || orders == null || orders === 0) return null;
  return Math.round(value / orders);
}

function panel(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: ToplineApp,
  keys: readonly string[],
  labels: readonly string[],
): ToplinePanel {
  const counts: Array<number | null> = keys.map(() => null);
  const index = new Map(keys.map((key, i) => [key, i]));
  for (const fact of facts) {
    if (fact.platform !== app || fact.value == null || !days.has(fact.date)) continue;
    const i = index.get(fact.key);
    if (i == null) continue;
    counts[i] = (counts[i] ?? 0) + fact.value;
  }
  return { labels: [...labels], counts };
}

/** Builds the full `ToplineData` from loaded rows. */
export function assembleTopline(input: ToplineAssembleInput): ToplineData {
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
  );
  const live = liveFeeds(spans);
  const facts = input.facts.filter(
    (fact) =>
      selected.has(fact.outletId) &&
      apps.includes(fact.platform) &&
      fact.date >= loadFrom &&
      fact.date <= asOf,
  );
  const expected = live.filter((span) => apps.includes(span.platform));
  const { available, missing } = likeForLikeDays(facts, expected, loadFrom, asOf);
  const firstDataDay = minIso(spans.map((span) => span.first));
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

  // Estimate points: discounts are added to net sales, so the chart's sales line is the estimate.
  const estimateFacts = facts.map((fact) =>
    fact.key === OVERVIEW_DISCOUNT_KEY ? { ...fact, key: OVERVIEW_SALES_KEY[fact.platform] } : fact,
  );
  const outletIds = [...selected];
  const historyDaily: OverviewPoint[] = overviewPoints(
    estimateFacts,
    availableSet,
    apps,
    outletIds,
  );
  const daily = historyDaily.filter((point) => currentDays.has(point.date));
  const compareDaily = historyDaily.filter((point) => compareDays.has(point.date));

  // Settled coverage, per outlet-app with a live daily feed.
  const settled = toplineSettledDays(
    input.cycles.filter((cycle) => selected.has(cycle.outletId) && apps.includes(cycle.platform)),
  );
  const required = expected.filter((span) => settled.has(pairKey(span.outletId, span.platform)));
  const withoutPayout = [
    ...new Set(
      expected
        .filter((span) => !settled.has(pairKey(span.outletId, span.platform)))
        .map((span) => span.outletId),
    ),
  ];
  const daySettled = (day: string) =>
    required
      .filter((span) => span.first <= day && day <= span.latest)
      .every((span) => settled.get(pairKey(span.outletId, span.platform))?.has(day));
  const allSettled = (days: ReadonlySet<string>) =>
    required.length > 0 && days.size > 0 && [...days].every(daySettled);
  const covered = allSettled(currentDays);
  const compareCovered = covered && compareOn && allSettled(compareDays);
  const newestPerPair = required
    .map((span) => maxIso([...(settled.get(pairKey(span.outletId, span.platform)) ?? [])]))
    .filter((day): day is string => Boolean(day));
  let settledThrough =
    newestPerPair.length === required.length ? (minIso(newestPerPair) ?? null) : null;
  if (settledThrough && settledThrough > asOf) settledThrough = asOf;
  let settledView: { from: string; toInclusive: string } | null = null;
  if (settledThrough && daySettled(settledThrough)) {
    let from = settledThrough;
    for (let step = 1; step < SETTLED_VIEW_DAYS; step++) {
      const day = addIsoDays(settledThrough, -step);
      if (!daySettled(day) || (firstDataDay && day < firstDataDay)) break;
      from = day;
    }
    settledView = { from, toInclusive: settledThrough };
  }

  const pooled = (days: ReadonlySet<string>, only: readonly ToplineApp[]) => {
    const pairs = new Set(required.map((span) => pairKey(span.outletId, span.platform)));
    return input.orders.filter(
      (order) =>
        only.includes(order.platform) &&
        days.has(order.date) &&
        pairs.has(pairKey(order.outletId, order.platform)),
    );
  };
  const statsNow: ToplineOrderStats | null = covered
    ? toplineOrderStats(pooled(currentDays, apps))
    : null;
  const statsBefore: ToplineOrderStats | null = compareCovered
    ? toplineOrderStats(pooled(compareDays, apps))
    : null;

  const now = sumDaily(facts, currentDays, apps);
  const before = compareOn ? sumDaily(facts, compareDays, apps) : null;
  const govNow = gov(now.sales, now.discounts);
  const govBefore = before ? gov(before.sales, before.discounts) : null;

  const orderValue = (stats: ToplineOrderStats | null, key: ToplineCardKey): number | null => {
    if (!stats) return null;
    if (key === "max") return stats.maxPaise;
    if (key === "min") return stats.minPaise;
    if (key === "median") return stats.medianPaise;
    if (key === "packaging") return stats.packagingPaise;
    if (key === "packaging_pct") return stats.packagingPct;
    return null;
  };
  const cards: ToplineCard[] = TOPLINE_CARD_DEFS.map((def) => {
    const base = {
      key: def.key,
      label: def.label,
      tooltip: def.tooltip,
      kind: def.kind,
      unit: def.unit,
    };
    if (def.key === "gov") return { ...base, value: govNow, previous: govBefore, state: "shown" };
    if (def.key === "orders") {
      return { ...base, value: now.orders, previous: before?.orders ?? null, state: "shown" };
    }
    if (def.key === "aov") {
      return {
        ...base,
        value: ratio(govNow, now.orders),
        previous: before ? ratio(govBefore, before.orders) : null,
        state: "shown",
      };
    }
    if (!statsNow) return { ...base, value: null, previous: null, state: "hidden" };
    const packagingCard = def.key === "packaging" || def.key === "packaging_pct";
    const value = orderValue(statsNow, def.key);
    const notIn = packagingCard && statsNow.count > 0 && statsNow.packagingPaise == null;
    return {
      ...base,
      value: notIn ? null : value,
      previous: notIn ? null : orderValue(statsBefore, def.key),
      state: notIn ? "not-in" : "shown",
    };
  });

  const platforms: ToplinePlatform[] = apps.map((app) => {
    const dNow = sumDaily(facts, currentDays, [app]);
    const appGov = gov(dNow.sales, dNow.discounts);
    const stats = covered ? toplineOrderStats(pooled(currentDays, [app])) : null;
    const latestDaily =
      maxIso(spans.filter((span) => span.platform === app).map((span) => span.latest)) ?? null;
    const appCycles = input.cycles.filter(
      (cycle) => cycle.platform === app && cycle.rows > 0 && selected.has(cycle.outletId),
    );
    const appPairs = required.filter((span) => span.platform === app);
    const appNewest = appPairs
      .map((span) => maxIso([...(settled.get(pairKey(span.outletId, span.platform)) ?? [])]))
      .filter((day): day is string => Boolean(day));
    let appSettled =
      appPairs.length > 0 && appNewest.length === appPairs.length
        ? (minIso(appNewest) ?? null)
        : null;
    if (appSettled && appSettled > asOf) appSettled = asOf;
    const newest = [...appCycles].sort((a, b) => b.toInclusive.localeCompare(a.toInclusive))[0];
    return {
      platform: app,
      name: APP_NAME[app],
      govPaise: appGov,
      orders: dNow.orders,
      aovPaise: ratio(appGov, dNow.orders),
      medianPaise: stats?.medianPaise ?? null,
      maxPaise: stats?.maxPaise ?? null,
      minPaise: stats?.minPaise ?? null,
      latestDaily,
      latestSettled: newest ? { from: newest.from, toInclusive: newest.toInclusive } : null,
      settledThrough: appSettled,
    };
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

  const notes: string[] = [];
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
  if (withoutPayout.length > 0 && required.length > 0) {
    const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
    const names = withoutPayout.map((id) => nameOf.get(id) ?? "One outlet");
    const list = names.length <= 3 ? names.join(", ") : `${names.length} outlets`;
    notes.push(
      `No payout files yet for ${list}, so ${names.length === 1 ? "it is" : "they are"} left out of Max, Min, Median and packaging.`,
    );
  }

  const latestByApp = platforms
    .map((block) => ({ app: block.platform, latest: block.latestDaily }))
    .filter((item): item is { app: ToplineApp; latest: string } => Boolean(item.latest));
  const newest = maxIso(latestByApp.map((item) => item.latest)) ?? "";
  const lagging = latestByApp.filter(
    (item) => item.latest < newest && item.latest >= addIsoDays(newest, -STALE_FEED_DAYS),
  );
  // Only when the chosen range runs past a lagging app's latest daily-report day, so a range
  // ending on that day (Last 7 Days ending 1 Dec) or earlier (8–21 Nov) gets no lag note.
  const rangeEnd = addIsoDays(range.current.to, -1);
  const laggingInRange = lagging.filter((item) => item.latest < rangeEnd);
  let lagNote: string | undefined;
  if (laggingInRange.length > 0 && newest) {
    const names = laggingInRange.map((item) => APP_NAME[item.app]).join(" and ");
    const compareText =
      compareOn && range.compare
        ? `, so changes compare ${range.currentLabel} with ${formatOwnerDateRange(range.compare.from, addIsoDays(range.compare.to, -1), "never")}`
        : "";
    lagNote = `${names} figures after ${shortDay(asOf)} haven't come in yet${compareText}.`;
  }
  const staleNote = staleFeedNote(spans, input.outlets, apps);
  if (staleNote) lagNote = lagNote ? `${lagNote} ${staleNote}` : staleNote;

  const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  return {
    asOf,
    lastUpdatedLabel: "",
    outletLabel,
    outlets,
    note: notes.join(" "),
    ...(lagNote ? { lagNote } : {}),
    cards,
    gate: {
      covered,
      compareCovered,
      settledThrough,
      settledView,
      outletsWithoutPayout: withoutPayout.map((id) => nameOf.get(id) ?? "One outlet"),
    },
    platforms,
    daily,
    compareDaily,
    historyDaily,
    mealtime: apps.includes("zomato")
      ? panel(facts, currentDays, "zomato", TOPLINE_MEALTIME_KEYS, TOPLINE_MEALTIME_LABELS)
      : null,
    billSize: apps.includes("swiggy")
      ? panel(facts, currentDays, "swiggy", TOPLINE_BILL_SIZE_KEYS, TOPLINE_BILL_SIZE_LABELS)
      : null,
  };
}
