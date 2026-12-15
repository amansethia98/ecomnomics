/**
 * Pure assembly of the Compare page from loaded rows. No database access.
 *
 * Restated: `data_health` is day-level only (not per metric). When a used day is restated,
 * only the sales cell is flagged — marking every metric would over-flag without knowing
 * which numbers changed.
 */
import type {
  CompareAppMetricRow,
  CompareAppsBlock,
  CompareCell,
  CompareData,
  CompareMenuBlock,
  CompareMenuOutlet,
  CompareMenuScore,
  CompareOutletAppPair,
  CompareOutletRow,
  CompareOutletsBlock,
  ComparePer100App,
  ComparePer100Key,
  OverviewOutlet,
  PlatformBlock,
  PlatformHistory,
} from "@rakazo/contracts";
import {
  addIsoDays,
  COMPARE_APPS_METRIC_DEFS,
  COMPARE_MENU_DEFS,
  COMPARE_MENU_KEYS,
  COMPARE_PER100_KEYS,
  comparisonRange,
  formatOwnerDateRange,
  shownPaise,
} from "@rakazo/contracts";
import type {
  OverviewApp,
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
  OverviewRequest,
  PaidWeek,
} from "./owner-overview-assemble.js";
import {
  appDayPairs,
  appLagNote,
  chooseWeeks,
  likeForLikeDays,
  liveFeeds,
  OVERVIEW_APPS,
  OVERVIEW_DAILY_KEYS,
  OVERVIEW_DISCOUNT_KEY,
  OVERVIEW_ORDERS_KEY,
  OVERVIEW_SALES_KEY,
  overviewScopedWindow,
  staleFeedNote,
  sumWeek,
} from "./owner-overview-assemble.js";

/** Daily keys Compare reads: Overview's plus every Apps/Outlets/menu source. */
export const COMPARE_DAILY_KEYS = [
  ...OVERVIEW_DAILY_KEYS,
  "new_user_orders",
  "swiggy_new_customer_orders",
  "kpt_weighted_sum",
  "complaints",
  "repeat_user_orders",
  "swiggy_repeat_customer_orders",
  "lapsed_user_orders",
  "dormant_user_orders",
  "impressions",
  "menu_opens",
  "cart_builds",
  "rated_orders",
  "poor_rated_orders",
  "delayed_orders_kpt10",
  "delayed_orders_gt10",
  "ad_orders",
  "cpc_orders",
  "ads_sales_paise",
  "cpc_sales_paise",
  "rating_snapshot_sum",
  "rating_snapshot_days",
  "lunch_orders",
  "dinner_orders",
  "restaurant_cancelled_orders",
  ...COMPARE_MENU_KEYS,
] as const;

/** Fewer shared days than this → "Not in yet" layout (same as no days). */
export const COMPARE_MIN_SHARED_DAYS = 3;

const APP_NAME: Record<OverviewApp, string> = { zomato: "Zomato", swiggy: "Swiggy" };

/** Per-app source key for a summable Compare metric. Null = that app does not supply it. */
const METRIC_SOURCE: Record<
  string,
  { zomato: string | null; swiggy: string | null; kind: "sum" | "rebuild" }
> = {
  sales: { zomato: OVERVIEW_SALES_KEY.zomato, swiggy: OVERVIEW_SALES_KEY.swiggy, kind: "sum" },
  orders: { zomato: OVERVIEW_ORDERS_KEY, swiggy: OVERVIEW_ORDERS_KEY, kind: "sum" },
  aov: { zomato: null, swiggy: null, kind: "rebuild" },
  discount_per_order: { zomato: null, swiggy: null, kind: "rebuild" },
  new_customer_orders: {
    zomato: "new_user_orders",
    swiggy: "swiggy_new_customer_orders",
    kind: "sum",
  },
  prep_time: { zomato: null, swiggy: null, kind: "rebuild" },
  complaints: { zomato: "complaints", swiggy: "complaints", kind: "sum" },
  repeat_customer_orders: {
    zomato: "repeat_user_orders",
    swiggy: "swiggy_repeat_customer_orders",
    kind: "sum",
  },
  lapsed_dormant_orders: {
    zomato: "lapsed_user_orders",
    swiggy: "dormant_user_orders",
    kind: "sum",
  },
  impressions: { zomato: "impressions", swiggy: "impressions", kind: "sum" },
  menu_opens: { zomato: "menu_opens", swiggy: "menu_opens", kind: "sum" },
  cart_builds: { zomato: "cart_builds", swiggy: "cart_builds", kind: "sum" },
  rated_orders: { zomato: "rated_orders", swiggy: "rated_orders", kind: "sum" },
  poor_rated_orders: { zomato: "poor_rated_orders", swiggy: "poor_rated_orders", kind: "sum" },
  late_10_min: {
    zomato: "delayed_orders_kpt10",
    swiggy: "delayed_orders_gt10",
    kind: "sum",
  },
  ads_orders: { zomato: "ad_orders", swiggy: "cpc_orders", kind: "sum" },
  ads_sales: { zomato: "ads_sales_paise", swiggy: "cpc_sales_paise", kind: "sum" },
  rating: { zomato: null, swiggy: null, kind: "rebuild" },
  lunch_orders: { zomato: "lunch_orders", swiggy: null, kind: "sum" },
  dinner_orders: { zomato: "dinner_orders", swiggy: null, kind: "sum" },
  cancelled_by_you: { zomato: null, swiggy: "restaurant_cancelled_orders", kind: "sum" },
};

/** Payout cycle row with settlement day and discount (for per ₹100 + "paid on"). */
export type CompareCycleRow = OverviewCycleRow & {
  discountPaise: number | null;
  settlementDate: string | null;
};

/** One data_health day used for the restated flag. */
export type CompareHealthDay = {
  outletId: string;
  platform: OverviewApp;
  date: string;
  status: string;
  /** Optional prior figure (paise) when the restatement payload includes it. */
  previousPaise?: number | null;
  /** Optional restated figure (paise) when the restatement payload includes it. */
  currentPaise?: number | null;
};

export type CompareAssembleInput = {
  request: OverviewRequest;
  today: string;
  outlets: readonly OverviewOutletRow[];
  selectedOutletIds: readonly string[];
  spans: readonly OverviewFeedSpan[];
  facts: readonly OverviewDailyFact[];
  cycles: readonly CompareCycleRow[];
  /** Optional; when present, cells mark restated days. */
  health?: readonly CompareHealthDay[];
};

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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function cell(
  value: number | null,
  previous: number | null,
  extra?: Partial<CompareCell>,
): CompareCell {
  return { value, previous, ...extra };
}

function emptyCell(absent?: CompareCell["absent"]): CompareCell {
  return absent ? { value: null, previous: null, absent } : { value: null, previous: null };
}

function sumKey(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  key: string,
  outletIds?: ReadonlySet<string>,
): number | null {
  let total: number | null = null;
  for (const fact of facts) {
    if (fact.platform !== app || fact.key !== key || fact.value == null) continue;
    if (!days.has(fact.date)) continue;
    if (outletIds && !outletIds.has(fact.outletId)) continue;
    total = (total ?? 0) + fact.value;
  }
  return total;
}

function ordersOf(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  outletIds?: ReadonlySet<string>,
): number | null {
  return sumKey(facts, days, app, OVERVIEW_ORDERS_KEY, outletIds);
}

function salesOf(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  outletIds?: ReadonlySet<string>,
): number | null {
  return sumKey(facts, days, app, OVERVIEW_SALES_KEY[app], outletIds);
}

function discountsOf(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  outletIds?: ReadonlySet<string>,
): number | null {
  return sumKey(facts, days, app, OVERVIEW_DISCOUNT_KEY, outletIds);
}

function kptOf(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  outletIds?: ReadonlySet<string>,
): number | null {
  return sumKey(facts, days, app, "kpt_weighted_sum", outletIds);
}

function ratingOf(
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  outletIds?: ReadonlySet<string>,
): number | null {
  const sum = sumKey(facts, days, "zomato", "rating_snapshot_sum", outletIds);
  const weight = sumKey(facts, days, "zomato", "rating_snapshot_days", outletIds);
  if (sum == null || weight == null || weight === 0) return null;
  return sum / weight;
}

function metricValue(
  key: string,
  facts: readonly OverviewDailyFact[],
  days: ReadonlySet<string>,
  app: OverviewApp,
  outletIds?: ReadonlySet<string>,
): { value: number | null; absent?: CompareCell["absent"] } {
  const def = COMPARE_APPS_METRIC_DEFS.find((item) => item.key === key);
  const source = METRIC_SOURCE[key];
  if (!def || !source) return { value: null };

  if (def.availability === "zomato" && app !== "zomato") {
    return { value: null, absent: "not_given" };
  }
  if (def.availability === "swiggy" && app !== "swiggy") {
    return { value: null, absent: "not_given" };
  }

  if (key === "aov") {
    const sales = salesOf(facts, days, app, outletIds);
    const orders = ordersOf(facts, days, app, outletIds);
    if (orders === 0) return { value: null, absent: "no_orders" };
    if (sales == null || orders == null) return { value: null };
    return { value: Math.round(sales / orders) };
  }
  if (key === "discount_per_order") {
    const discounts = discountsOf(facts, days, app, outletIds);
    const orders = ordersOf(facts, days, app, outletIds);
    if (orders === 0) return { value: null, absent: "no_orders" };
    if (discounts == null || orders == null) return { value: null };
    return { value: Math.round(discounts / orders) };
  }
  if (key === "prep_time") {
    const weighted = kptOf(facts, days, app, outletIds);
    const orders = ordersOf(facts, days, app, outletIds);
    if (orders === 0) return { value: null, absent: "no_orders" };
    if (weighted == null || orders == null) return { value: null };
    return { value: weighted / orders };
  }
  if (key === "rating") {
    if (app !== "zomato") return { value: null, absent: "not_given" };
    const value = ratingOf(facts, days, outletIds);
    return { value };
  }

  const sourceKey = source[app];
  if (!sourceKey) return { value: null, absent: "not_given" };
  const raw = sumKey(facts, days, app, sourceKey, outletIds);
  if (key === "impressions" && raw != null) return { value: Math.round(raw) };
  return { value: raw };
}

/**
 * Days in `days` that data_health marked restated for this app (and outlets).
 * Health is day-level, not metric-level — callers should only flag primary sales cells.
 */
function restatedDaysFor(
  health: readonly CompareHealthDay[] | undefined,
  app: OverviewApp,
  days: ReadonlySet<string>,
  outletIds?: ReadonlySet<string>,
): string[] {
  if (!health || health.length === 0 || days.size === 0) return [];
  const found = new Set<string>();
  for (const row of health) {
    if (row.platform !== app || row.status !== "restated") continue;
    if (!days.has(row.date)) continue;
    if (outletIds && !outletIds.has(row.outletId)) continue;
    found.add(row.date);
  }
  return [...found].sort();
}

/** ₹ for restated tips only — made-up/fixture values, never a live restaurant figure in tests. */
function hintPaise(paise: number): string {
  const rupees = Math.round(shownPaise(paise) / 100);
  return `₹${rupees.toLocaleString("en-IN")}`;
}

/** Owner-facing restated tip: which figure, which day, and from→to when known. */
function salesRestatedHint(
  health: readonly CompareHealthDay[] | undefined,
  days: readonly string[],
  app?: OverviewApp,
  outletIds?: ReadonlySet<string>,
): string | undefined {
  if (days.length === 0) return undefined;
  const dayText = days.map(shortDay).join(", ");
  const rows =
    health?.filter((row) => {
      if (row.status !== "restated" || !days.includes(row.date)) return false;
      if (app && row.platform !== app) return false;
      if (outletIds && !outletIds.has(row.outletId)) return false;
      return true;
    }) ?? [];
  const withValues = rows.filter(
    (row) =>
      row.previousPaise != null &&
      row.currentPaise != null &&
      Number.isFinite(row.previousPaise) &&
      Number.isFinite(row.currentPaise),
  );
  if (withValues.length === 1 && days.length === 1) {
    const row = withValues[0]!;
    return `Updated: Sales for ${dayText} was restated from ${hintPaise(row.previousPaise!)} to ${hintPaise(row.currentPaise!)}`;
  }
  return `Updated: Sales for ${dayText} was restated`;
}

function appHasOrdersDay(
  facts: readonly OverviewDailyFact[],
  spans: readonly OverviewFeedSpan[],
  app: OverviewApp,
  day: string,
  outletIds: ReadonlySet<string>,
): boolean {
  const due = spans.filter(
    (span) =>
      span.platform === app &&
      outletIds.has(span.outletId) &&
      span.first <= day &&
      day <= span.latest,
  );
  if (due.length === 0) return false;
  const have = new Set<string>();
  for (const fact of facts) {
    if (
      fact.platform === app &&
      fact.key === OVERVIEW_ORDERS_KEY &&
      fact.value != null &&
      outletIds.has(fact.outletId)
    ) {
      have.add(`${fact.outletId}|${fact.date}`);
    }
  }
  return due.every((span) => have.has(`${span.outletId}|${day}`));
}

/** Days in [from, to] that every requested app has for the selected outlets. */
export function sharedAppDays(
  facts: readonly OverviewDailyFact[],
  spans: readonly OverviewFeedSpan[],
  apps: readonly OverviewApp[],
  from: string,
  toInclusive: string,
  outletIds: ReadonlySet<string>,
): { shared: string[]; missing: string[]; rangeDays: string[] } {
  const rangeDays = daysBetweenInclusive(from, toInclusive);
  if (apps.length === 0) return { shared: [], missing: [], rangeDays };
  const shared: string[] = [];
  const missing: string[] = [];
  for (const day of rangeDays) {
    const anyDue = apps.some((app) =>
      spans.some(
        (span) =>
          span.platform === app &&
          outletIds.has(span.outletId) &&
          span.first <= day &&
          day <= span.latest,
      ),
    );
    if (!anyDue) continue;
    const ok = apps.every((app) => appHasOrdersDay(facts, spans, app, day, outletIds));
    (ok ? shared : missing).push(day);
  }
  return { shared, missing, rangeDays };
}

/**
 * Last continuous 7-day window ending on the newest day every connected app has sent.
 * Uses every feed (including a lagging one): the shortcut exists precisely when one app lags.
 */
export function bothAppsShortcutRange(
  spans: readonly OverviewFeedSpan[],
  apps: readonly OverviewApp[],
): { from: string; toInclusive: string } | null {
  if (apps.length < 2) return null;
  const ends = apps.map((app) =>
    maxIso(spans.filter((span) => span.platform === app).map((span) => span.latest)),
  );
  if (ends.some((end) => !end)) return null;
  const toInclusive = minIso(ends.filter((end): end is string => Boolean(end)));
  if (!toInclusive) return null;
  return { from: addIsoDays(toInclusive, -6), toInclusive };
}

function per100FromWeek(
  week: PaidWeek | null,
  previous: PaidWeek | null,
  cycles: readonly CompareCycleRow[],
): ComparePer100App | null {
  if (!week) return null;
  const weekCycles = cycles.filter((cycle) =>
    week.cycles.some(
      (item) =>
        item.outletId === cycle.outletId &&
        item.platform === cycle.platform &&
        item.cycleId === cycle.cycleId,
    ),
  );
  const sums = sumWeek(week, []);
  const gross = sums.gross;
  const charges = sums.charges;
  const ads = sums.ads;
  const paid = sums.net;
  let discounts: number | null = null;
  for (const cycle of weekCycles) {
    if (cycle.discountPaise != null) discounts = (discounts ?? 0) + cycle.discountPaise;
  }
  const paidOn =
    maxIso(
      weekCycles.map((cycle) => cycle.settlementDate).filter((d): d is string => Boolean(d)),
    ) ?? null;

  if (gross == null || gross === 0 || charges == null || ads == null || paid == null) {
    return {
      from: week.from,
      toInclusive: week.toInclusive,
      paidOn,
      grossSalesPaise: gross,
      cells: Object.fromEntries(
        COMPARE_PER100_KEYS.map((key) => [key, emptyCell("awaiting_payout")]),
      ) as Record<ComparePer100Key, CompareCell>,
      absent: "awaiting_payout",
    };
  }

  const ratio = (part: number | null) => (part == null ? null : round2((part / gross) * 100));

  const chargeV = ratio(charges) ?? 0;
  const discountV = ratio(discounts ?? 0) ?? 0;
  const adsV = ratio(ads) ?? 0;
  const paidV = ratio(paid) ?? 0;
  const refundsV = round2(100 - chargeV - discountV - adsV - paidV);

  const prevApp = previous ? per100FromWeek(previous, null, cycles) : null;
  const prevOf = (key: ComparePer100Key) => prevApp?.cells[key]?.value ?? null;

  const make = (key: ComparePer100Key, value: number): CompareCell => cell(value, prevOf(key));

  return {
    from: week.from,
    toInclusive: week.toInclusive,
    paidOn,
    grossSalesPaise: gross,
    cells: {
      app_charges: make("app_charges", chargeV),
      discounts_paid: make("discounts_paid", discountV),
      ads: make("ads", adsV),
      // "was" under Refunds and other (no % pill in the UI); still carry previous.
      refunds_other: make("refunds_other", refundsV),
      paid_to_you: make("paid_to_you", paidV),
    },
  };
}

function buildMenu(
  facts: readonly OverviewDailyFact[],
  outlets: readonly OverviewOutletRow[],
  selected: ReadonlySet<string>,
  swiggyLinked: boolean,
): CompareMenuBlock | null {
  if (!swiggyLinked) return null;
  const selectedOutlets = outlets.filter((outlet) => selected.has(outlet.id));
  const menuFacts = facts.filter(
    (fact) =>
      fact.platform === "swiggy" &&
      selected.has(fact.outletId) &&
      (COMPARE_MENU_KEYS as readonly string[]).includes(fact.key),
  );
  if (menuFacts.length === 0) {
    return { kind: "empty", day: null, outlets: [], footnote: null };
  }

  const byOutlet = new Map<string, CompareMenuOutlet>();
  for (const outlet of selectedOutlets) {
    const own = menuFacts.filter((fact) => fact.outletId === outlet.id);
    if (own.length === 0) continue;
    const days = [...new Set(own.map((fact) => fact.date))].sort();
    const latest = days.at(-1);
    if (!latest) continue;
    const scores: CompareMenuScore[] = COMPARE_MENU_KEYS.map((key) => {
      const onLatest = own.filter((fact) => fact.date === latest && fact.key === key);
      const value = onLatest.find((fact) => fact.value != null)?.value ?? null;
      const notGiven = value == null;
      let was: number | null = null;
      let wasDay: string | null = null;
      for (let i = days.length - 1; i >= 0; i--) {
        const day = days[i];
        if (!day || day >= latest) continue;
        const row = own.find((fact) => fact.date === day && fact.key === key && fact.value != null);
        if (row?.value == null) continue;
        was = row.value;
        wasDay = day;
        break;
      }
      const same = !notGiven && was != null && was === value;
      return {
        key,
        value: notGiven ? null : value,
        was,
        wasDay,
        notGiven,
        same: Boolean(same),
      };
    });
    const blankLabels = scores
      .filter((score) => score.notGiven)
      .map((score) => COMPARE_MENU_DEFS.find((def) => def.key === score.key)?.label ?? score.key);
    const menuScore = scores.find((score) => score.key === "menu_score");
    const fell =
      menuScore &&
      !menuScore.notGiven &&
      menuScore.value != null &&
      menuScore.was != null &&
      menuScore.wasDay &&
      menuScore.value < menuScore.was
        ? ` the same day the menu score fell from ${Math.round(menuScore.was)} to ${Math.round(menuScore.value)}`
        : null;
    const footnote =
      blankLabels.length > 0 && latest
        ? `Swiggy left ${blankLabels.join(" and ")} blank on ${shortDay(latest)}${
            fell ? `,${fell}` : ""
          }. Swiggy hasn't sent newer scores since ${shortDay(latest)}.`
        : null;
    byOutlet.set(outlet.id, {
      outletId: outlet.id,
      outletName: outlet.name,
      day: latest,
      scores,
      footnote,
    });
  }

  const list = [...byOutlet.values()];
  if (list.length === 0) {
    return { kind: "empty", day: null, outlets: [], footnote: null };
  }
  const day = maxIso(list.map((item) => item.day)) ?? null;
  const footnote = list.length === 1 ? (list[0]?.footnote ?? null) : null;
  return { kind: "scores", day, outlets: list, footnote };
}

function outletTag(
  facts: readonly OverviewDailyFact[],
  spans: readonly OverviewFeedSpan[],
  outletId: string,
  linked: readonly OverviewApp[],
  from: string,
  toInclusive: string,
  apps: readonly OverviewApp[],
): string | null {
  const rangeDays = daysBetweenInclusive(from, toInclusive);
  const otherOf = (app: OverviewApp) => (app === "zomato" ? "Swiggy" : "Zomato");
  const notInParts: string[] = [];
  const missingParts: string[] = [];
  const checkApps = apps.length > 0 ? apps : linked;
  for (const app of checkApps) {
    if (!linked.includes(app)) continue;
    const span = spans.find((item) => item.outletId === outletId && item.platform === app);
    if (!span) {
      notInParts.push(
        `${APP_NAME[app]} not in for ${formatOwnerDateRange(from, toInclusive, "never")} · ${otherOf(app)} only`,
      );
      continue;
    }
    const outletSet = new Set([outletId]);
    const present = rangeDays.filter((day) => appHasOrdersDay(facts, spans, app, day, outletSet));
    // Gaps inside the feed window, and days after the feed stopped but still in the range.
    const missing = rangeDays.filter((day) => {
      if (present.includes(day)) return false;
      if (day < span.first) return false;
      return day <= span.latest ? !appHasOrdersDay(facts, spans, app, day, outletSet) : true;
    });
    if (present.length === 0) {
      notInParts.push(
        `${APP_NAME[app]} not in for ${formatOwnerDateRange(from, toInclusive, "never")} · ${otherOf(app)} only`,
      );
    } else if (missing.length === 1) {
      missingParts.push(`${APP_NAME[app]} missing ${shortDay(missing[0] ?? "")}`);
    } else if (missing.length > 1) {
      missingParts.push(`${APP_NAME[app]} missing ${missing.length} days`);
    }
  }
  // Prefer the lagging-app "not in" tag when one app is entirely out.
  return notInParts[0] ?? missingParts[0] ?? null;
}

/** Builds the full `CompareData` from loaded rows. */
export function assembleCompare(input: CompareAssembleInput): CompareData {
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
  const expected = live.length > 0 ? live : spans;
  const { available, missing: likeMissing } = likeForLikeDays(facts, expected, loadFrom, asOf);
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
      : comparisonRange({
          preset: request.preset,
          asOf,
          compare: "off",
          custom: request.custom,
        });
  const rangeFrom = range.current.from;
  const rangeToInclusive = addIsoDays(range.current.to, -1);
  const compareFrom = range.compare ? range.compare.from : null;
  const compareToInclusive = range.compare ? addIsoDays(range.compare.to, -1) : null;
  const compareOn = request.compare === "on" && range.compare != null;

  const compareApps = apps.length >= 2 ? apps : apps;
  const dayApps = compareApps.length >= 2 ? compareApps : apps;

  const { shared, missing: sharedMissing } = sharedAppDays(
    facts,
    spans,
    dayApps.length >= 2 ? dayApps : dayApps,
    rangeFrom,
    rangeToInclusive,
    selected,
  );

  // One-app filter or only one connected app: use that app's own days, not an intersection.
  const singleApp: OverviewApp | null = dayApps.length === 1 ? (dayApps[0] ?? null) : null;
  let dayRowsDays: string[];
  let missingDays: string[];
  let appsKind: CompareAppsBlock["kind"];
  let notInYet: CompareAppsBlock["notInYet"] = null;

  if (dayApps.length === 0) {
    dayRowsDays = [];
    missingDays = [];
    appsKind = "empty";
  } else if (singleApp) {
    const own = daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
      appHasOrdersDay(facts, spans, singleApp, day, selected),
    );
    dayRowsDays = own;
    missingDays = [];
    appsKind = own.length === 0 ? "empty" : "same";
  } else if (shared.length < COMPARE_MIN_SHARED_DAYS) {
    missingDays = sharedMissing;
    appsKind = shared.length === 0 && sharedMissing.length === 0 ? "empty" : "one_app";
    // Which app is behind: the one with fewer (or zero) days in the range.
    const counts = dayApps.map((app) => ({
      app,
      days: daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
        appHasOrdersDay(facts, spans, app, day, selected),
      ),
      last:
        maxIso(spans.filter((span) => span.platform === app).map((span) => span.latest)) ?? null,
    }));
    const lagging = [...counts].sort((a, b) => a.days.length - b.days.length)[0];
    const leading = [...counts].sort((a, b) => b.days.length - a.days.length)[0];
    // Day rows keep the leading app's own days; the lagging column is one "Not in yet" block.
    dayRowsDays = leading?.days ?? [];
    const shortcut = bothAppsShortcutRange(spans, dayApps);
    notInYet = {
      app: lagging?.app ?? "swiggy",
      lastDay: lagging?.last ?? null,
      bothAppsFrom: shortcut?.from ?? null,
      bothAppsToInclusive: shortcut?.toInclusive ?? null,
    };
  } else {
    dayRowsDays = shared;
    missingDays = sharedMissing;
    appsKind =
      sharedMissing.length > 0 ||
      shared.length < daysBetweenInclusive(rangeFrom, rangeToInclusive).length
        ? "partial"
        : "same";
  }

  // Which app lacks the missing days (for "Zomato/Swiggy didn't send …").
  let missingApp: OverviewApp | null = null;
  if (missingDays.length > 0 && dayApps.length >= 2) {
    const lackCounts = dayApps.map((app) => ({
      app,
      count: missingDays.filter((day) => !appHasOrdersDay(facts, spans, app, day, selected)).length,
    }));
    const ranked = [...lackCounts].sort((a, b) => b.count - a.count);
    if ((ranked[0]?.count ?? 0) > 0) missingApp = ranked[0]?.app ?? null;
  }

  // Empty when neither app has any orders in the range (and we are not in one_app layout).
  if (appsKind !== "one_app") {
    const anyOrders = dayApps.some((app) =>
      daysBetweenInclusive(rangeFrom, rangeToInclusive).some((day) =>
        appHasOrdersDay(facts, spans, app, day, selected),
      ),
    );
    if (!anyOrders) {
      appsKind = "empty";
      dayRowsDays = [];
    }
  }

  const currentDaySet = new Set(dayRowsDays);
  // Leading app in one_app layout (the column that still has figures).
  const leadingApp: OverviewApp | null =
    appsKind === "one_app" && notInYet
      ? (dayApps.find((app) => app !== notInYet.app) ?? null)
      : singleApp;
  const compareDaySet = new Set(
    compareOn && compareFrom && compareToInclusive
      ? leadingApp
        ? daysBetweenInclusive(compareFrom, compareToInclusive).filter((day) =>
            appHasOrdersDay(facts, spans, leadingApp, day, selected),
          )
        : sharedAppDays(facts, spans, dayApps, compareFrom, compareToInclusive, selected).shared
      : [],
  );

  const pairs = compareOn
    ? (range.pairs ?? []).filter(([cur, cmp]) => currentDaySet.has(cur) && compareDaySet.has(cmp))
    : [];
  // one_app: pair from the leading app only so its change % is not shrunk to the lagging app's days.
  const pairApps: OverviewApp[] =
    leadingApp && appsKind === "one_app"
      ? [leadingApp]
      : dayApps.length > 0
        ? [...dayApps]
        : [...allApps];
  const { appPairs } = appDayPairs(pairs, facts, spans, pairApps);
  const health = input.health;

  const dayRows: CompareAppMetricRow[] = COMPARE_APPS_METRIC_DEFS.map((def) => {
    const row: CompareAppMetricRow = {
      key: def.key,
      unit: def.unit,
      higherIsBetter: def.higherIsBetter,
      zomato: emptyCell(),
      swiggy: emptyCell(),
    };
    for (const app of OVERVIEW_APPS) {
      if (appsKind === "one_app" && notInYet && app === notInYet.app) {
        row[app] = emptyCell("not_in_yet");
        continue;
      }
      if (appsKind === "empty") {
        row[app] = emptyCell();
        continue;
      }
      if (!dayApps.includes(app) && !allApps.includes(app)) {
        row[app] = emptyCell("not_given");
        continue;
      }
      // Filtered-out app still gets a cell when connected; UI hides via `apps`.
      const useDays =
        dayApps.includes(app) || singleApp === app || leadingApp === app
          ? currentDaySet
          : new Set(
              daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
                appHasOrdersDay(facts, spans, app, day, selected),
              ),
            );
      const now = metricValue(def.key, facts, useDays, app, selected);
      const paired = new Set((appPairs.get(app) ?? []).map((pair) => pair[0]));
      const pairedPrev = new Set((appPairs.get(app) ?? []).map((pair) => pair[1]));
      const matched =
        compareOn && paired.size > 0 && paired.size < useDays.size
          ? metricValue(def.key, facts, paired, app, selected).value
          : undefined;
      const previous =
        compareOn && pairedPrev.size > 0
          ? metricValue(def.key, facts, pairedPrev, app, selected).value
          : null;
      // Health is day-level only: flag sales (the primary cell), not every metric.
      const restatedDays =
        def.key === "sales" ? restatedDaysFor(health, app, useDays, selected) : [];
      const restatedHint =
        restatedDays.length > 0
          ? salesRestatedHint(health, restatedDays, app, selected)
          : undefined;
      row[app] = {
        value: now.value,
        previous: compareOn ? previous : null,
        ...(matched !== undefined ? { matched } : {}),
        ...(restatedDays.length > 0
          ? { restated: true, ...(restatedHint ? { restatedHint } : {}) }
          : {}),
        ...(now.absent ? { absent: now.absent } : {}),
      };
    }
    return row;
  });

  const cycles = input.cycles.filter((cycle) => selected.has(cycle.outletId));
  const weekChoice = chooseWeeks(cycles, allApps.length > 0 ? allApps : apps);
  const per100Z = weekChoice.get("zomato");
  const per100S = weekChoice.get("swiggy");
  const per100 = {
    zomato:
      allApps.includes("zomato") || apps.includes("zomato")
        ? per100FromWeek(per100Z?.chosen ?? null, per100Z?.previous ?? null, cycles)
        : null,
    swiggy:
      allApps.includes("swiggy") || apps.includes("swiggy")
        ? per100FromWeek(per100S?.chosen ?? null, per100S?.previous ?? null, cycles)
        : null,
    previousZomato: per100Z?.previous ? per100FromWeek(per100Z.previous, null, cycles) : null,
    previousSwiggy: per100S?.previous ? per100FromWeek(per100S.previous, null, cycles) : null,
  };
  // Mark awaiting_payout when an app has never paid a week.
  if (allApps.includes("swiggy") && !per100.swiggy) {
    per100.swiggy = {
      from: rangeFrom,
      toInclusive: rangeToInclusive,
      paidOn: null,
      grossSalesPaise: null,
      cells: Object.fromEntries(
        COMPARE_PER100_KEYS.map((key) => [key, emptyCell("awaiting_payout")]),
      ) as Record<ComparePer100Key, CompareCell>,
      absent: "awaiting_payout",
    };
  }
  if (allApps.includes("zomato") && !per100.zomato) {
    per100.zomato = {
      from: rangeFrom,
      toInclusive: rangeToInclusive,
      paidOn: null,
      grossSalesPaise: null,
      cells: Object.fromEntries(
        COMPARE_PER100_KEYS.map((key) => [key, emptyCell("awaiting_payout")]),
      ) as Record<ComparePer100Key, CompareCell>,
      absent: "awaiting_payout",
    };
  }

  const matchedDayCount = pairs.length;
  const fullDayCount = daysBetweenInclusive(rangeFrom, rangeToInclusive).length;
  // one_app already uses the leading app's own pairs — do not call that a "partial" compare.
  const partialCompare =
    compareOn && appsKind !== "one_app" && matchedDayCount > 0 && matchedDayCount < fullDayCount;

  const appsBlock: CompareAppsBlock = {
    kind: appsKind,
    apps: [...apps],
    sharedDays: dayRowsDays,
    missingDays,
    ...(missingApp ? { missingApp } : { missingApp: null }),
    rangeFrom,
    rangeToInclusive,
    compareFrom,
    compareToInclusive,
    notInYet,
    dayRows,
    per100,
    partialCompare,
    ...(partialCompare ? { matchedDayCount } : {}),
  };

  // —— Outlets ——————————————————————————————————————————————————————————————
  /** Accrue discounts÷orders parts for the total row (same day sets as each outlet). */
  const discountParts: Record<
    OverviewApp,
    { discounts: number; orders: number; prevDiscounts: number; prevOrders: number }
  > = {
    zomato: { discounts: 0, orders: 0, prevDiscounts: 0, prevOrders: 0 },
    swiggy: { discounts: 0, orders: 0, prevDiscounts: 0, prevOrders: 0 },
  };
  const outletRows: CompareOutletRow[] = input.outlets
    .filter((outlet) => selected.has(outlet.id))
    .map((outlet) => {
      const outletSet = new Set([outlet.id]);
      const linked = OVERVIEW_APPS.filter((app) => outlet.linked.includes(app));
      const appsForOutlet = apps.filter((app) => linked.includes(app));
      const { shared: outletShared } = sharedAppDays(
        facts,
        spans,
        appsForOutlet.length >= 2 ? appsForOutlet : appsForOutlet,
        rangeFrom,
        rangeToInclusive,
        outletSet,
      );
      const presentApps = appsForOutlet.filter((app) =>
        daysBetweenInclusive(rangeFrom, rangeToInclusive).some((day) =>
          appHasOrdersDay(facts, spans, app, day, outletSet),
        ),
      );
      const outletLagging =
        appsForOutlet.length >= 2 && outletShared.length < COMPARE_MIN_SHARED_DAYS;
      // Prefer shared days when both apps report; when one lags, sum only the apps that have days
      // so current does not mix Zomato-only days with a Swiggy-inclusive earlier period.
      const sumApps = outletLagging ? presentApps : appsForOutlet;
      const outletDays =
        !outletLagging &&
        appsForOutlet.length >= 2 &&
        outletShared.length >= COMPARE_MIN_SHARED_DAYS
          ? outletShared
          : daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
              sumApps.some((app) => appHasOrdersDay(facts, spans, app, day, outletSet)),
            );
      const daySet = new Set(outletDays);

      const salesParts = sumApps.map((app) => salesOf(facts, daySet, app, outletSet));
      const ordersParts = sumApps.map((app) => ordersOf(facts, daySet, app, outletSet));
      // Sum-of-rounded-parts for money across apps on one outlet.
      const salesTotal = salesParts.every((part) => part == null)
        ? null
        : salesParts.reduce<number>(
            (total, part) => total + (part == null ? 0 : shownPaise(part)),
            0,
          );
      const ordersTotal = ordersParts.every((part) => part == null)
        ? null
        : ordersParts.reduce<number>((total, part) => total + (part ?? 0), 0);

      // Earlier must use the paired days for the current day set — never a longer previous window.
      const compareOutletReady = new Set(
        compareOn && compareFrom && compareToInclusive
          ? sumApps.length >= 2
            ? sharedAppDays(facts, spans, sumApps, compareFrom, compareToInclusive, outletSet)
                .shared
            : daysBetweenInclusive(compareFrom, compareToInclusive).filter((day) =>
                sumApps.some((app) => appHasOrdersDay(facts, spans, app, day, outletSet)),
              )
          : [],
      );
      const outletPairs = compareOn
        ? (range.pairs ?? []).filter(([cur, cmp]) => daySet.has(cur) && compareOutletReady.has(cmp))
        : [];
      const prevDaySet = new Set(outletPairs.map((pair) => pair[1]));
      const pairedCurrent = new Set(outletPairs.map((pair) => pair[0]));
      const salesMatched =
        compareOn && pairedCurrent.size > 0 && pairedCurrent.size < daySet.size
          ? (() => {
              const parts = sumApps.map((app) => salesOf(facts, pairedCurrent, app, outletSet));
              if (parts.every((part) => part == null)) return null;
              return parts.reduce<number>(
                (total, part) => total + (part == null ? 0 : shownPaise(part)),
                0,
              );
            })()
          : undefined;
      const prevSalesParts = sumApps.map((app) => salesOf(facts, prevDaySet, app, outletSet));
      const prevOrdersParts = sumApps.map((app) => ordersOf(facts, prevDaySet, app, outletSet));
      const prevSales =
        !compareOn || prevSalesParts.every((part) => part == null)
          ? null
          : prevSalesParts.reduce<number>(
              (total, part) => total + (part == null ? 0 : shownPaise(part)),
              0,
            );
      const prevOrders =
        !compareOn || prevOrdersParts.every((part) => part == null)
          ? null
          : prevOrdersParts.reduce<number>((total, part) => total + (part ?? 0), 0);

      const aovValue =
        salesTotal == null || ordersTotal == null || ordersTotal === 0
          ? null
          : Math.round(salesTotal / ordersTotal);
      const aovPrev =
        prevSales == null || prevOrders == null || prevOrders === 0
          ? null
          : Math.round(prevSales / prevOrders);

      const prepTime: CompareOutletAppPair = {
        zomato: (() => {
          const now = metricValue("prep_time", facts, daySet, "zomato", outletSet);
          const prev = compareOn
            ? metricValue("prep_time", facts, prevDaySet, "zomato", outletSet).value
            : null;
          return {
            value: now.value,
            previous: prev,
            ...(now.absent ? { absent: now.absent } : {}),
          };
        })(),
        swiggy: (() => {
          if (!linked.includes("swiggy")) return emptyCell("not_given");
          const now = metricValue("prep_time", facts, daySet, "swiggy", outletSet);
          const prev = compareOn
            ? metricValue("prep_time", facts, prevDaySet, "swiggy", outletSet).value
            : null;
          return {
            value: now.value,
            previous: prev,
            ...(now.absent ? { absent: now.absent } : {}),
          };
        })(),
      };

      const ratingNow = ratingOf(facts, daySet, outletSet);
      const ratingPrev = compareOn ? ratingOf(facts, prevDaySet, outletSet) : null;

      const extraKeys = [
        "discount_per_order",
        "new_customer_orders",
        "complaints",
        "repeat_customer_orders",
        "lapsed_dormant_orders",
        "impressions",
        "menu_opens",
        "cart_builds",
        "rated_orders",
        "poor_rated_orders",
        "late_10_min",
        "ads_orders",
        "ads_sales",
        "lunch_orders",
        "dinner_orders",
        "cancelled_by_you",
      ] as const;
      const extras: Record<string, CompareOutletAppPair> = {};
      for (const key of extraKeys) {
        extras[key] = {
          zomato: (() => {
            const now = metricValue(key, facts, daySet, "zomato", outletSet);
            const prev = compareOn
              ? metricValue(key, facts, prevDaySet, "zomato", outletSet).value
              : null;
            return {
              value: now.value,
              previous: prev,
              ...(now.absent ? { absent: now.absent } : {}),
            };
          })(),
          swiggy: (() => {
            const now = metricValue(key, facts, daySet, "swiggy", outletSet);
            const prev = compareOn
              ? metricValue(key, facts, prevDaySet, "swiggy", outletSet).value
              : null;
            return {
              value: now.value,
              previous: prev,
              ...(now.absent ? { absent: now.absent } : {}),
            };
          })(),
        };
      }

      // Discount total = Σ discounts ÷ Σ orders per app; skip outlets with no value.
      for (const app of OVERVIEW_APPS) {
        const discounts = discountsOf(facts, daySet, app, outletSet);
        const orders = ordersOf(facts, daySet, app, outletSet);
        if (discounts != null && orders != null && orders > 0) {
          discountParts[app].discounts += discounts;
          discountParts[app].orders += orders;
        }
        if (compareOn) {
          const prevDiscounts = discountsOf(facts, prevDaySet, app, outletSet);
          const prevOrders = ordersOf(facts, prevDaySet, app, outletSet);
          if (prevDiscounts != null && prevOrders != null && prevOrders > 0) {
            discountParts[app].prevDiscounts += prevDiscounts;
            discountParts[app].prevOrders += prevOrders;
          }
        }
      }

      const appChips = OVERVIEW_APPS.filter((app) => linked.includes(app)).map((app) => {
        const span = spans.find((item) => item.outletId === outlet.id && item.platform === app);
        const present = daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
          appHasOrdersDay(facts, spans, app, day, outletSet),
        );
        const muted = present.length === 0;
        const until =
          muted && span
            ? span.latest
            : present.length < fullDayCount
              ? (maxIso(present) ?? null)
              : null;
        return { app, until, muted };
      });

      return {
        id: outlet.id,
        name: outlet.name,
        city: outlet.city ?? null,
        area: outlet.area,
        linked: [...linked],
        tag: outletTag(facts, spans, outlet.id, linked, rangeFrom, rangeToInclusive, appsForOutlet),
        sales: (() => {
          const restatedDays = [
            ...restatedDaysFor(health, "zomato", daySet, outletSet),
            ...restatedDaysFor(health, "swiggy", daySet, outletSet),
          ].sort();
          const uniqueDays = [...new Set(restatedDays)];
          const hint =
            uniqueDays.length > 0
              ? salesRestatedHint(health, uniqueDays, undefined, outletSet)
              : undefined;
          return {
            value: salesTotal,
            previous: prevSales,
            ...(salesMatched !== undefined ? { matched: salesMatched } : {}),
            ...(uniqueDays.length > 0
              ? { restated: true, ...(hint ? { restatedHint: hint } : {}) }
              : {}),
          };
        })(),
        orders: {
          value: ordersTotal,
          previous: prevOrders,
          ...(compareOn && pairedCurrent.size > 0 && pairedCurrent.size < daySet.size
            ? {
                matched: (() => {
                  const parts = sumApps.map((app) =>
                    ordersOf(facts, pairedCurrent, app, outletSet),
                  );
                  if (parts.every((part) => part == null)) return null;
                  return parts.reduce<number>((total, part) => total + (part ?? 0), 0);
                })(),
              }
            : {}),
        },
        aov: {
          value: aovValue,
          previous: aovPrev,
          ...(ordersTotal === 0 ? { absent: "no_orders" as const } : {}),
        },
        prepTime,
        rating: {
          value: ratingNow,
          previous: ratingPrev,
          ...(!linked.includes("zomato") ? { absent: "not_given" as const } : {}),
        },
        extras,
        appChips,
      };
    });

  // Total row: sum of each outlet's shown sales/orders; rebuild AOV; per-app extras.
  // Only when 2+ outlets. Prep time / rating stay per outlet (no total field).
  let total: CompareOutletsBlock["total"] = null;
  if (outletRows.length >= 2) {
    const salesSum = outletRows.reduce(
      (sum, row) => sum + (row.sales.value == null ? 0 : shownPaise(row.sales.value)),
      0,
    );
    const ordersSum = outletRows.reduce((sum, row) => sum + (row.orders.value ?? 0), 0);
    const anySales = outletRows.some((row) => row.sales.value != null);
    const anyOrders = outletRows.some((row) => row.orders.value != null);
    const prevSalesSum = compareOn
      ? outletRows.reduce(
          (sum, row) => sum + (row.sales.previous == null ? 0 : shownPaise(row.sales.previous)),
          0,
        )
      : null;
    const prevOrdersSum = compareOn
      ? outletRows.reduce((sum, row) => sum + (row.orders.previous ?? 0), 0)
      : null;

    const extraKeys = [
      "discount_per_order",
      "new_customer_orders",
      "complaints",
      "repeat_customer_orders",
      "lapsed_dormant_orders",
      "impressions",
      "menu_opens",
      "cart_builds",
      "rated_orders",
      "poor_rated_orders",
      "late_10_min",
      "ads_orders",
      "ads_sales",
      "lunch_orders",
      "dinner_orders",
      "cancelled_by_you",
    ] as const;

    const sumExtraApp = (key: (typeof extraKeys)[number], app: OverviewApp): CompareCell => {
      const def = COMPARE_APPS_METRIC_DEFS.find((item) => item.key === key);
      const unit = def?.unit ?? "count";
      let sum: number | null = null;
      let prev: number | null = null;
      for (const row of outletRows) {
        const part = row.extras[key]?.[app];
        // Blank / absent cells are left out — never counted as 0.
        if (!part || part.absent != null || part.value == null) continue;
        const add = unit === "paise" ? shownPaise(part.value) : part.value;
        sum = (sum ?? 0) + add;
        if (compareOn && part.previous != null) {
          const prevAdd = unit === "paise" ? shownPaise(part.previous) : part.previous;
          prev = (prev ?? 0) + prevAdd;
        }
      }
      return { value: sum, previous: compareOn ? prev : null };
    };

    const discountCell = (app: OverviewApp): CompareCell => {
      const part = discountParts[app];
      // No contributing outlet → "—", not 0. Only outlets with discounts and orders count.
      if (part.orders <= 0) return { value: null, previous: null };
      return {
        value: Math.round(part.discounts / part.orders),
        previous:
          compareOn && part.prevOrders > 0
            ? Math.round(part.prevDiscounts / part.prevOrders)
            : null,
      };
    };

    const extrasTotal: Record<string, CompareOutletAppPair> = {};
    for (const key of extraKeys) {
      if (key === "discount_per_order") {
        extrasTotal[key] = { zomato: discountCell("zomato"), swiggy: discountCell("swiggy") };
        continue;
      }
      extrasTotal[key] = {
        zomato: sumExtraApp(key, "zomato"),
        swiggy: sumExtraApp(key, "swiggy"),
      };
    }

    total = {
      sales: {
        value: anySales ? salesSum : null,
        previous: compareOn && anySales ? prevSalesSum : null,
      },
      orders: {
        value: anyOrders ? ordersSum : null,
        previous: compareOn && anyOrders ? prevOrdersSum : null,
      },
      aov: {
        value: anySales && anyOrders && ordersSum > 0 ? Math.round(salesSum / ordersSum) : null,
        previous:
          compareOn && prevSalesSum != null && prevOrdersSum != null && prevOrdersSum > 0
            ? Math.round(prevSalesSum / prevOrdersSum)
            : null,
        ...(anyOrders && ordersSum === 0 ? { absent: "no_orders" as const } : {}),
      },
      extras: extrasTotal,
    };
  }

  const outletsBlock: CompareOutletsBlock = {
    rows: outletRows,
    total,
    rangeFrom,
    rangeToInclusive,
  };

  const swiggyLinked = input.outlets.some(
    (outlet) => selected.has(outlet.id) && outlet.linked.includes("swiggy"),
  );
  const menu = buildMenu(facts, input.outlets, selected, swiggyLinked);

  const overviewOutlets: OverviewOutlet[] = input.outlets.map((outlet) => ({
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
  if (likeMissing.filter((day) => day >= rangeFrom && day <= rangeToInclusive).length > 0) {
    const list = likeMissing
      .filter((day) => day >= rangeFrom && day <= rangeToInclusive)
      .slice(0, 5)
      .map(shortDay)
      .join(", ");
    notes.push(`No data for ${list}, so those days are left out.`);
  }
  if (partialCompare) {
    notes.push(
      `Changes compare ${matchedDayCount} ${matchedDayCount === 1 ? "day" : "days"} only.`,
    );
  }

  const latestByApp = allApps
    .map((app) => ({
      app,
      latest: minIso(live.filter((span) => span.platform === app).map((span) => span.latest)),
    }))
    .filter((item): item is { app: OverviewApp; latest: string } => Boolean(item.latest));
  // Compare already surfaces "Not in yet" in the table — skip Overview's "left out" stale copy
  // when the lagging app is still named in the range / one_app block.
  let lagNote = appLagNote({
    latestByApp,
    rangeEnd: rangeToInclusive,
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
  const keptInCompare = new Map(
    spans
      .filter((span) => {
        if (!allApps.includes(span.platform)) return false;
        // An app with days in the chosen range (or the one_app leading column) is not "left out".
        if (appsKind === "one_app" && notInYet && span.platform === notInYet.app) return false;
        return daysBetweenInclusive(rangeFrom, rangeToInclusive).some((day) =>
          appHasOrdersDay(facts, spans, span.platform, day, selected),
        );
      })
      .map((span) => [span, span.latest < rangeToInclusive] as const),
  );
  const staleNote = staleFeedNote(spans, input.outlets, allApps, keptInCompare);
  // Drop "left out" lines for apps Compare still shows (one_app / partial keep them).
  const cleanedStale =
    staleNote
      ?.split(/(?<=\.)\s+/)
      .filter((line) => {
        if (!/left out/.test(line)) return true;
        for (const app of allApps) {
          if (line.includes(APP_NAME[app]) && (apps.includes(app) || appsKind === "one_app")) {
            return false;
          }
        }
        return true;
      })
      .join(" ") ?? "";
  if (cleanedStale) lagNote = lagNote ? `${lagNote} ${cleanedStale}` : cleanedStale;

  const payoutWeekLabel = allApps
    .map((app) => {
      const week = weekChoice.get(app)?.chosen;
      if (!week) return null;
      return `${APP_NAME[app]} ${formatOwnerDateRange(week.from, week.toInclusive, "never")}`;
    })
    .filter((label): label is string => Boolean(label))
    .join(" · ");

  const emptyHistory = (): PlatformHistory => ({
    salesPaise: 0,
    orders: 0,
    adsPaise: 0,
    chargesPaise: 0,
    discountsPaise: 0,
    refundsPaise: 0,
    netPayoutPaise: 0,
    cancelledPayoutPaise: 0,
    grossSalesPaise: 0,
  });
  // Connected apps (not the platform filter) so the info strip names every feed.
  const platforms: PlatformBlock[] = allApps.map((app) => {
    const appSpans = live.filter((span) => span.platform === app);
    const latestDaily = minIso(appSpans.map((span) => span.latest)) ?? null;
    const lastDaily =
      minIso(spans.filter((span) => span.platform === app).map((span) => span.latest)) ?? null;
    const choice = weekChoice.get(app);
    const daysShown = daysBetweenInclusive(rangeFrom, rangeToInclusive).filter((day) =>
      appHasOrdersDay(facts, spans, app, day, selected),
    ).length;
    return {
      platform: app,
      name: APP_NAME[app],
      salesPaise: 0,
      orders: 0,
      adsPaise: 0,
      chargesPaise: 0,
      discountsPaise: 0,
      refundsPaise: 0,
      netPayoutPaise: 0,
      cancelledPayoutPaise: 0,
      grossSalesPaise: 0,
      payoutPct: 0,
      previous: emptyHistory(),
      latestDaily,
      lastDaily,
      daysShown,
      latestPaidWeek: choice?.chosen
        ? { from: choice.chosen.from, toInclusive: choice.chosen.toInclusive }
        : null,
      pendingWeek: choice?.pending ?? null,
    };
  });

  const lastUpdatedLabel = (() => {
    const newest =
      maxIso(
        platforms
          .map((block) => block.latestDaily ?? block.lastDaily ?? null)
          .filter((day): day is string => Boolean(day)),
      ) ?? asOf;
    return formatOwnerDateRange(newest, newest, "always");
  })();

  const defaultView: CompareData["defaultView"] =
    allApps.length < 2 || chosenOutlets.length >= 2 ? "outlets" : "apps";

  return {
    asOf,
    lastUpdatedLabel,
    outletLabel,
    outlets: overviewOutlets,
    note: notes.join(" "),
    ...(lagNote ? { lagNote } : {}),
    ...(compareOn ? { compareLabel: range.compareLabel } : {}),
    platforms,
    payoutWeekLabel,
    rangeFrom,
    rangeToInclusive,
    compareFrom,
    compareToInclusive,
    apps: [...apps],
    defaultView,
    appsBlock,
    outletsBlock,
    menu,
  };
}
