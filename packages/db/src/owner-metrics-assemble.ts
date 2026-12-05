import type {
  AdsPortalDayInput,
  AdsPortalRollup,
  AggregationKind,
  CompleteDayInput,
  DashReading,
  DataHealthStatus,
  MetricAccuracy,
  MetricPlatform,
  OfferCampaignRow,
  OwnerAdjustmentLine,
  OwnerBreakdownDrivers,
  OwnerBreakdownRow,
  OwnerGrain,
  OwnerMetricDelta,
  OwnerMetricsGap,
  OwnerMetricsHeadline,
  OwnerMetricsQuery,
  OwnerMetricsResponse,
  OwnerMetricValue,
  OwnerPlatform,
  RollupFact,
  RollupValue,
} from "@rakazo/contracts";
import {
  addIsoDays,
  canSumAcrossDays,
  checkMoney,
  comparisonRange,
  DATA_HEALTH_STATUSES,
  daysBetween,
  estimateIsSettled,
  incomparableFunnelDays,
  indiaCivilDate,
  isoWeekday,
  lastCompleteDay,
  lastDaysWithSales,
  metricDefinition,
  NO_CUSTOMER_HASH,
  NO_SETTLED_AMOUNT,
  NOT_CYCLE_TOTAL,
  NOT_SETTLEMENT_FIGURE,
  NOT_ZOMATO_CUSTOMERS,
  ownerCompareRange,
  payoutEstimateWeeks,
  rollupAdsPortal,
  rollupMetrics,
  saneOfferOrders,
  swiggyWindowLagBanner,
  valueForHealth,
} from "@rakazo/contracts";

const DERIVED_DEPENDENCIES: Record<string, readonly string[]> = {
  offline_time_minutes: ["offline_time_hours"],
  effective_discount_pct: ["discount_paise", "gross_sales_paise"],
  ads_pct: ["ad_spend_paise", "gross_sales_paise"],
  payout_pct: ["net_payout_paise", "gross_sales_paise"],
  burn_pct: ["net_payout_paise", "gross_sales_paise"],
  fees_incl_gst_paise: ["commission_paise", "platform_fees_paise", "taxes_paise"],
  ops_aov_paise: ["ops_sales_paise", "delivered_orders"],
  gross_aov_paise: ["gross_sales_paise", "delivered_orders"],
  charges_pct: ["commission_paise", "platform_fees_paise", "taxes_paise", "gross_sales_paise"],
  commission_pct: ["commission_paise", "gross_sales_paise"],
  avg_discount_per_order_paise: ["discount_paise", "delivered_orders"],
  ad_days: ["ad_spend_paise", "gross_sales_paise"],
  avg_ad_spend_per_ad_day_paise: ["ad_spend_paise", "gross_sales_paise"],
  ad_day_sales_paise: ["ad_spend_paise", "gross_sales_paise"],
  non_ad_day_sales_paise: ["ad_spend_paise", "gross_sales_paise"],
  weekday_sales_paise: ["gross_sales_paise"],
  weekend_sales_paise: ["gross_sales_paise"],
};

const NOT_PUBLISHED = {
  zomato: "This figure is not published for Zomato.",
  swiggy: "This figure is not published for Swiggy.",
} as const;
const SNAPSHOT_OUTLET = "This figure is a snapshot for one outlet. Ask for one outlet.";
const NOT_ACROSS_OUTLETS = "Distinct customers are not available across outlets.";
const PER_OUTLET_ONLY = "This figure is per outlet. Ask for one outlet.";
const NO_FULL_COVERAGE = "No outlet has data for every day in this range.";
const NO_OUTLETS = "This restaurant has no outlets.";
const LIKE_FOR_LIKE_NOTE = "The total uses only outlets with data on every day.";

const ORDER_AMOUNT_FIELD = {
  gross_sales_paise: "grossSalesPaise",
  discount_paise: "discountPaise",
  cv_paise: "cvPaise",
  commission_paise: "commissionPaise",
  platform_fees_paise: "platformFeesPaise",
  taxes_paise: "taxesPaise",
  tds_paise: "tdsPaise",
  tcs_paise: "tcsPaise",
  gst_collected_paise: "gstCollectedPaise",
  complaints_cancellation_charges_paise: "complaintsCancellationChargesPaise",
  net_payout_paise: "netPayoutPaise",
} as const;

const GST_COMPONENT_FIELDS = ["commissionPaise", "platformFeesPaise", "taxesPaise"] as const;

const ORDER_SUM_KEYS = [
  "gross_sales_paise",
  "discount_paise",
  "cv_paise",
  "commission_paise",
  "platform_fees_paise",
  "taxes_paise",
  "tds_paise",
  "tcs_paise",
  "gst_collected_paise",
  "complaints_cancellation_charges_paise",
  "net_payout_paise",
  "payout_orders",
] as const;

const SETTLEMENT_KEYS = new Set<string>([
  ...ORDER_SUM_KEYS,
  "paid_amount_paise",
  "platform_net_payout_paise",
  "expected_payout_paise",
  "payout_delta_paise",
  "payout_status",
  "next_payout_estimate_paise",
  "offline_time_minutes",
  "unique_customers",
  "commission_pg_gst_paise",
]);

const CYCLE_MONEY_KEYS = new Set(["expected_payout_paise", "payout_delta_paise", "payout_status"]);

const PER_OUTLET_KINDS = new Set<AggregationKind>([
  "snapshot_latest",
  "snapshot_mean",
  "platform_only",
  "distinct",
]);

export interface OwnerOutletRef {
  id: string;
  name: string;
  /** When false, the outlet is left out of default reads. Omitted means active. */
  active?: boolean;
}

export interface OwnerMetricFact {
  outletId: string;
  platform: MetricPlatform;
  key: string;
  date: string;
  value: number | null;
  valueBoolean: boolean | null;
  state?: "ok" | "pending_label" | "label_unrecoverable";
  granularity: string;
  periodEnd: string;
}

export interface OwnerFetchSpan {
  outletId: string;
  platform: MetricPlatform;
  from: string;
  to: string;
  status: string;
}

export interface OwnerHistoryMark {
  outletId: string;
  platform: MetricPlatform;
  key: string;
  /** Inclusive civil start of the superseded window. */
  from: string;
  /** Exclusive civil end of the superseded window. */
  to: string;
}

export interface OwnerOrderFact {
  outletId: string;
  platform: MetricPlatform;
  orderDate: string;
  settlementStatus: "settled" | "pending";
  settlementDate: string | null;
  utrLast4: string | null;
  category: string | null;
  customerHash: string | null;
  grossSalesPaise: number;
  discountPaise: number;
  commissionPaise: number;
  platformFeesPaise: number;
  taxesPaise: number;
  tdsPaise: number;
  tcsPaise: number;
  cvPaise: number;
  gstCollectedPaise: number;
  complaintsCancellationChargesPaise: number;
  netPayoutPaise: number;
  paidAmountPaise: number | null;
  /** Amount columns whose label is still pending. Those numbers are not real zeros. */
  pendingFields: readonly string[];
}

export interface OwnerAdjustmentFact {
  outletId: string;
  platform: MetricPlatform;
  type: string;
  bookedCycle: string;
  periodFrom: string;
  periodTo: string;
  amountPaise: number;
  settlementDate: string | null;
  settlementStatus: string;
}

export interface OwnerCycleFact {
  outletId: string;
  platform: MetricPlatform;
  cycleId: string;
  /** Inclusive civil start. */
  from: string;
  /** Exclusive civil end. */
  to: string;
  settlementStatus: string;
  settlementDate: string | null;
  utrLast4: string | null;
  netPayoutPaise: number | null;
  orderCount: number | null;
  pendingFields: readonly string[];
  platformNetPayoutPaise: number | null;
  paidAmountPaise: number | null;
}

export interface OwnerEstimateFact {
  outletId: string;
  platform: MetricPlatform;
  asOf: string;
  channel: string;
  weekStart: string;
  /** Inclusive, as stored on the snapshot. */
  weekEnd: string;
  netPayoutPaise: number | null;
  expectedPayoutDate: string | null;
  status: string | null;
}

export interface OwnerHealthDay {
  outletId: string;
  platform: MetricPlatform;
  date: string;
  status: DataHealthStatus;
  lagBanner: boolean;
}

/** Maps stored data_health_days rows into the assemble input. */
export function storedHealthDays(
  rows: readonly {
    outletId: string;
    platform: string;
    date: Date;
    status: string;
    lagBanner: boolean;
  }[],
): OwnerHealthDay[] {
  const allowed = new Set<string>(DATA_HEALTH_STATUSES);
  return rows.flatMap((row) => {
    if (row.platform !== "zomato" && row.platform !== "swiggy") return [];
    if (!allowed.has(row.status)) return [];
    return [
      {
        outletId: row.outletId,
        platform: row.platform,
        date: indiaCivilDate(row.date),
        status: row.status as DataHealthStatus,
        lagBanner: row.lagBanner,
      },
    ];
  });
}

export interface OwnerMetricsInput {
  query: OwnerMetricsQuery;
  today: string;
  outlets: readonly OwnerOutletRef[];
  facts: readonly OwnerMetricFact[];
  fetches: readonly OwnerFetchSpan[];
  history: readonly OwnerHistoryMark[];
  orders: readonly OwnerOrderFact[];
  adjustments: readonly OwnerAdjustmentFact[];
  cycles: readonly OwnerCycleFact[];
  estimates?: readonly OwnerEstimateFact[];
  healthDays?: readonly OwnerHealthDay[];
  offers?: readonly OfferCampaignRow[];
  adsPortalDays?: readonly (AdsPortalDayInput & { outletId: string })[];
}

export function ownerMetricLoadKeys(keys: readonly string[]): string[] {
  const requested = [...keys];
  const needed = new Set<string>(requested);
  needed.add("lag_banner");
  for (const key of requested) {
    const definition = metricDefinition(key);
    if (definition) {
      if (definition.numeratorKey) needed.add(definition.numeratorKey);
      if (definition.denominatorKey) needed.add(definition.denominatorKey);
      if (definition.valueKey) needed.add(definition.valueKey);
      if (definition.weightKey) needed.add(definition.weightKey);
      for (const extra of Object.values(definition.numeratorByPlatform ?? {})) {
        if (extra) needed.add(extra);
      }
      if (definition.formula === "zomato_ads_roi") {
        for (const part of [
          "ads_sales_paise",
          "discount_paise",
          "ad_orders",
          "ad_spend_paise",
          "delivered_orders",
        ]) {
          needed.add(part);
        }
      }
    }
    for (const part of DERIVED_DEPENDENCIES[key] ?? []) needed.add(part);
    if (key === "rating") needed.add("rated_orders");
  }
  return [...needed];
}

export function assembleOwnerMetrics(input: OwnerMetricsInput): OwnerMetricsResponse {
  const { query } = input;
  const days = daysBetween(query.from, query.to);
  const platforms = query.platform === "all" ? (["zomato", "swiggy"] as const) : [query.platform];
  const selected = resolveOutlets(input, days, platforms);
  const included = applyBothWindowLikeForLike(
    input,
    platforms,
    new Set(selected.filter((outlet) => outlet.included).map((outlet) => outlet.id)),
    selected,
  );
  const occupied = occupiedDays(input, included);
  const window = readWindow(input, query.from, query.to, included, platforms, days);
  const dayFacts = new Map<string, OwnerMetricFact[]>();
  const otherFacts: OwnerMetricFact[] = [];
  if (query.grain === "day") {
    for (const fact of input.facts) {
      if (fact.granularity !== "day") {
        otherFacts.push(fact);
        continue;
      }
      const list = dayFacts.get(fact.date);
      if (list) list.push(fact);
      else dayFacts.set(fact.date, [fact]);
    }
  }
  const grain = query.grain;
  const weekGrain = grain === "week_mon_sun" || grain === "week_sun_sat";
  const series = grain
    ? bucketRanges(query.from, query.to, grain).flatMap((whole) => {
        // The running week stays, cut at today, so the columns add up to the window the
        // cards total; it is marked as part of a week ("so far") below.
        const end = weekGrain && whole.to > input.today ? input.today : whole.to;
        if (end <= whole.from) return [];
        const bucket = { from: whole.from, to: end };
        const bucketDays = daysBetween(bucket.from, bucket.to);
        const scoped =
          query.grain === "day"
            ? {
                ...input,
                facts: [...(dayFacts.get(bucket.from) ?? []), ...otherFacts],
              }
            : input;
        const point = readWindow(scoped, bucket.from, bucket.to, included, platforms, bucketDays);
        return [
          {
            from: bucket.from,
            to: bucket.to,
            restated: point.values.some((value) => value.restated),
            provisional: point.values.some((value) => value.provisional),
            values: point.values,
            adjustments: point.adjustments,
            ...(weekGrain
              ? { daysInWeek: bucketDays.length, isPartialWeek: bucketDays.length < 7 }
              : {}),
          },
        ];
      })
    : null;
  const stored = applyStoredHealth(
    input,
    included,
    query.from,
    query.to,
    query.platform,
    lagBanner(input, query.from, query.to, included),
    window.values,
    isBlankWindow(input, included, query.from, query.to, occupied),
  );
  if (series) {
    for (const point of series) {
      applyStoredHealth(
        input,
        included,
        point.from,
        point.to,
        query.platform,
        lagBanner(input, point.from, point.to, included),
        point.values,
        isBlankWindow(input, included, point.from, point.to, occupied),
      );
      if (window.values.some((value) => value.restated) || stored.restated) {
        point.restated = point.restated || stored.restated;
      }
    }
  }
  sanitizeOfferOrderValues(window.values);
  if (series) {
    for (const point of series) sanitizeOfferOrderValues(point.values);
  }
  const compared = query.compare ? readComparison(input, included, platforms, query.compare) : null;
  if (compared) {
    compared.deltas = metricDeltas(window.values, compared.values, included.size);
  }
  const completeDays = completeDayInputs(input, included, platforms, query.from, query.to);
  const lastComplete = lastCompleteDay(completeDays, query.from, query.to);
  const headline = readHeadline(input, included, platforms, completeDays, occupied);
  return {
    basis: query.basis,
    platform: query.platform,
    from: query.from,
    to: query.to,
    grain: query.grain ?? null,
    likeForLike: query.likeForLike,
    compare: compared,
    includeOffers: query.includeOffers === true,
    lastCompleteDay: lastComplete,
    headline,
    provisional:
      window.values.some((value) => value.provisional) ||
      window.lagTouches ||
      stored.lagBanner === true,
    lagBanner: stored.lagBanner,
    outlets: selected,
    note: partialNote(selected, query.likeForLike),
    values: window.values,
    series,
    adjustments: window.adjustments,
    gap: window.gap,
    settlements:
      query.basis === "settlement_date" ? settlementsIn(input, query.from, query.to, included) : [],
    categories: categoriesIn(input, query, included),
    offers:
      query.includeOffers === true
        ? sanitizeOfferRows(input, included, query.from, query.to)
        : null,
    adsPortal: portalRollup(input, included, query.from, query.to),
    breakdown: buildBreakdown(input, included, platforms, selected, compared),
  };
}

function applyStoredHealth(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
  platform: OwnerPlatform,
  lag: boolean | null,
  values: OwnerMetricValue[],
  blank = false,
): { lagBanner: boolean | null; restated: boolean } {
  const rows = (input.healthDays ?? []).filter(
    (row) =>
      included.has(row.outletId) &&
      row.date >= from &&
      row.date < to &&
      (platform === "all" || row.platform === platform),
  );
  const storedLag = rows.some((row) => row.lagBanner);
  const restated = rows.some((row) => row.status === "restated");
  const extraMissing = rows
    .filter((row) => row.status === "missing" || row.status === "late")
    .map((row) => row.date);
  for (const value of values) {
    if (restated) value.restated = true;
    if (extraMissing.length > 0) {
      value.missingDates = [...new Set([...value.missingDates, ...extraMissing])].sort();
    }
    assignValueHealth(value, rows, blank);
  }
  if (platform === "zomato") return { lagBanner: null, restated };
  if (storedLag) return { lagBanner: true, restated };
  return { lagBanner: lag, restated };
}

function occupiedDays(input: OwnerMetricsInput, included: ReadonlySet<string>): Set<string> {
  const days = new Set<string>();
  const addRange = (start: string, end: string) => {
    for (const day of daysBetween(start, end)) days.add(day);
  };
  for (const fact of input.facts) {
    if (!included.has(fact.outletId)) continue;
    if (fact.granularity === "day") days.add(fact.date);
    else addRange(fact.date, fact.periodEnd);
  }
  for (const fetch of input.fetches) {
    if (included.has(fetch.outletId)) addRange(fetch.from, fetch.to);
  }
  for (const row of input.healthDays ?? []) {
    if (included.has(row.outletId)) days.add(row.date);
  }
  for (const order of input.orders) {
    if (!included.has(order.outletId)) continue;
    days.add(order.orderDate);
    if (order.settlementDate) days.add(order.settlementDate);
  }
  for (const cycle of input.cycles) {
    if (included.has(cycle.outletId) && cycle.settlementDate) days.add(cycle.settlementDate);
  }
  for (const mark of input.history) {
    if (included.has(mark.outletId)) addRange(mark.from, mark.to);
  }
  return days;
}

function isBlankWindow(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
  occupied?: ReadonlySet<string>,
): boolean {
  if (occupied) {
    for (const day of daysBetween(from, to)) {
      if (occupied.has(day)) return false;
    }
    return true;
  }
  const inWindow = (start: string, end = addIsoDays(start, 1)) => start < to && end > from;
  const facts = input.facts.some(
    (fact) =>
      included.has(fact.outletId) &&
      (fact.granularity === "day" ? inWindow(fact.date) : inWindow(fact.date, fact.periodEnd)),
  );
  const fetches = input.fetches.some(
    (fetch) => included.has(fetch.outletId) && inWindow(fetch.from, fetch.to),
  );
  const health = (input.healthDays ?? []).some(
    (row) => included.has(row.outletId) && inWindow(row.date),
  );
  const orders = input.orders.some((order) => {
    if (!included.has(order.outletId)) return false;
    if (inWindow(order.orderDate)) return true;
    return order.settlementDate != null && inWindow(order.settlementDate);
  });
  const cycles = input.cycles.some(
    (cycle) =>
      included.has(cycle.outletId) &&
      cycle.settlementDate != null &&
      inWindow(cycle.settlementDate),
  );
  const history = input.history.some(
    (mark) => included.has(mark.outletId) && mark.from < to && mark.to > from,
  );
  return !facts && !fetches && !health && !orders && !cycles && !history;
}

function assignValueHealth(
  value: OwnerMetricValue,
  rows: readonly { date: string; status: DataHealthStatus; platform: MetricPlatform }[],
  blank: boolean,
): void {
  if (blank) {
    value.health = "empty";
    // Cycle / estimate / minutes keys can be decided with no daily facts
    // (and payout_status stores its result in `code` with a null value).
    const keepBlankValue =
      value.code != null ||
      CYCLE_MONEY_KEYS.has(value.key) ||
      value.key === "next_payout_estimate_paise" ||
      value.key === "offline_time_minutes";
    if (!keepBlankValue && (value.value == null || value.value === 0)) {
      value.value = null;
      if (value.status === "ok") {
        value.status = "not_available";
        value.reason = "No stored days in this range yet.";
      }
    }
    return;
  }
  const matched = rows.filter((row) => value.platform === "all" || row.platform === value.platform);
  const statuses = new Set<DataHealthStatus>();
  for (const row of matched) statuses.add(row.status);
  for (const date of value.missingDates) {
    const known = matched.some((row) => row.date === date);
    if (!known) statuses.add("missing");
  }
  if (statuses.size === 0) {
    value.health =
      value.missingDates.length === value.expectedDays && value.expectedDays > 0
        ? "missing"
        : "fresh";
  } else if (statuses.size === 1) {
    value.health = [...statuses][0] ?? "fresh";
  } else {
    value.health = "mixed";
  }
  const onlyAbsent = [...statuses].every((status) => status === "missing" || status === "late");
  if (matched.length === 1 && value.expectedDays === 1) {
    const row = matched[0];
    if (row) {
      const stored =
        value.coverageDays === 0 && (value.value == null || value.value === 0) ? null : value.value;
      value.value = valueForHealth(row.status, stored);
    }
  } else if (onlyAbsent && statuses.size > 0 && value.coverageDays === 0) {
    const flag: DataHealthStatus = value.health === "late" ? "late" : "missing";
    value.value = valueForHealth(flag, null);
  }
  if (value.value == null && value.status === "ok") {
    value.status = "not_available";
    value.reason =
      value.health === "late"
        ? "This period is not in yet."
        : value.health === "missing" || onlyAbsent
          ? "This period was not reported."
          : "This figure is not available for this period.";
  }
}

function sanitizeOfferOrderValues(values: OwnerMetricValue[]): void {
  const delivered = new Map<string, number | null>();
  for (const value of values) {
    if (value.key === "delivered_orders") delivered.set(value.platform, value.value);
  }
  for (const value of values) {
    if (value.key !== "offer_orders" || value.value == null) continue;
    const checked = saneOfferOrders(
      value.value,
      delivered.get(value.platform) ?? delivered.get("all") ?? null,
    );
    if (checked.value == null) {
      value.value = null;
      value.status = "not_available";
      value.reason = checked.reason;
    }
  }
}

function funnelPartSum(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platform: OwnerPlatform,
  key: string,
  day: string,
): number | null {
  let total = 0;
  let any = false;
  for (const fact of input.facts) {
    if (!included.has(fact.outletId) || fact.granularity !== "day" || fact.date !== day) continue;
    if (fact.key !== key || fact.value == null) continue;
    if (platform !== "all" && fact.platform !== platform) continue;
    total += fact.value;
    any = true;
  }
  return any ? total : null;
}

function funnelReadings(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
): DashReading[] {
  const sums = new Map<string, number>();
  for (const fact of input.facts) {
    if (!included.has(fact.outletId) || fact.granularity !== "day") continue;
    if (fact.date < from || fact.date >= to || fact.value == null) continue;
    if (
      fact.key !== "cart_builds" &&
      fact.key !== "placed_orders" &&
      fact.key !== "swiggy_funnel_orders" &&
      fact.key !== "delivered_orders"
    ) {
      continue;
    }
    const slot = `${fact.platform}|${fact.date}|${fact.key}`;
    sums.set(slot, (sums.get(slot) ?? 0) + fact.value);
  }
  const readings: DashReading[] = [];
  for (const [slot, value] of sums) {
    const [platform, date, key] = slot.split("|") as [MetricPlatform, string, string];
    readings.push({
      from: date,
      grain: "day",
      platform,
      key,
      value,
      state: "ok",
    });
  }
  return readings;
}

function rebuildFunnelRates(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  values: OwnerMetricValue[],
): void {
  if (
    !values.some(
      (value) =>
        value.key === "impressions_to_menu_pct" ||
        value.key === "menu_to_cart_pct" ||
        value.key === "cart_to_orders_pct",
    )
  ) {
    return;
  }
  const drop = new Set<string>();
  const readings = funnelReadings(input, included, from, to);
  for (const platform of ["zomato", "swiggy"] as const) {
    for (const day of incomparableFunnelDays(readings.filter((row) => row.platform === platform))) {
      drop.add(`${platform}|${day}`);
    }
  }
  const days = daysBetween(from, to);
  for (const value of values) {
    if (value.status !== "ok") continue;
    const denominator =
      value.key === "impressions_to_menu_pct"
        ? "impressions"
        : value.key === "menu_to_cart_pct"
          ? "menu_opens"
          : value.key === "cart_to_orders_pct"
            ? "cart_builds"
            : null;
    if (!denominator) continue;
    const numerator =
      value.key === "impressions_to_menu_pct"
        ? "menu_opens"
        : value.key === "menu_to_cart_pct"
          ? "cart_builds"
          : value.platform === "swiggy"
            ? "swiggy_funnel_orders"
            : "placed_orders";
    let num = 0;
    let den = 0;
    let covered = 0;
    for (const day of days) {
      if (drop.has(`${value.platform}|${day}`)) continue;
      const left = funnelPartSum(input, included, value.platform, numerator, day);
      const right = funnelPartSum(input, included, value.platform, denominator, day);
      if (left == null || right == null) continue;
      num += left;
      den += right;
      covered += 1;
    }
    if (covered === 0 || den === 0) {
      value.value = null;
      if (value.status === "ok") {
        value.status = "not_available";
        value.reason = "This rate cannot be rebuilt from comparable days.";
      }
      continue;
    }
    value.value = (num / den) * 100;
    value.status = "ok";
    value.reason = undefined;
  }
}

function completeDayInputs(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  from: string,
  to: string,
): CompleteDayInput[] {
  const healthBySlot = new Map<string, DataHealthStatus>();
  for (const row of input.healthDays ?? []) {
    if (!included.has(row.outletId) || row.date < from || row.date >= to) continue;
    healthBySlot.set(`${row.platform}|${row.date}`, row.status);
  }
  const valueBySlot = new Map<string, { hasValue: boolean; hasSales: boolean }>();
  for (const fact of input.facts) {
    if (!included.has(fact.outletId) || fact.granularity !== "day") continue;
    if (fact.date < from || fact.date >= to || fact.value == null) continue;
    const slot = `${fact.platform}|${fact.date}`;
    const current = valueBySlot.get(slot) ?? { hasValue: false, hasSales: false };
    current.hasValue = true;
    if (
      (fact.key === "delivered_orders" ||
        fact.key === "ops_sales_paise" ||
        fact.key === "swiggy_net_sales_paise") &&
      fact.value > 0
    ) {
      current.hasSales = true;
    }
    valueBySlot.set(slot, current);
  }
  const rows: CompleteDayInput[] = [];
  for (const day of daysBetween(from, to)) {
    for (const platform of platforms) {
      const slot = `${platform}|${day}`;
      const found = valueBySlot.get(slot);
      const hasValue = found?.hasValue === true;
      const status = healthBySlot.get(slot) ?? (hasValue ? "fresh" : "missing");
      rows.push({ date: day, status, hasValue, hasSales: found?.hasSales === true });
    }
  }
  return rows;
}

function readHeadline(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  days: readonly CompleteDayInput[],
  occupied?: ReadonlySet<string>,
): OwnerMetricsHeadline | null {
  const range = lastDaysWithSales(days, input.query.from, input.query.to, 7);
  if (!range) return null;
  const window = readWindow(
    input,
    range.from,
    range.to,
    included,
    platforms,
    daysBetween(range.from, range.to),
  );
  applyStoredHealth(
    input,
    included,
    range.from,
    range.to,
    input.query.platform,
    lagBanner(input, range.from, range.to, included),
    window.values,
    isBlankWindow(input, included, range.from, range.to, occupied),
  );
  sanitizeOfferOrderValues(window.values);
  return {
    kind: "last_7_days_with_sales",
    from: range.from,
    to: range.to,
    lastCompleteDay: range.lastCompleteDay,
    values: window.values,
  };
}

function deliveredForOffer(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  row: OfferCampaignRow,
  from: string,
  to: string,
): number | null {
  const start = row.periodStart > from ? row.periodStart : from;
  const end = row.periodEnd < to ? row.periodEnd : to;
  let total = 0;
  let any = false;
  for (const fact of input.facts) {
    if (fact.key !== "delivered_orders" || fact.granularity !== "day" || fact.value == null) {
      continue;
    }
    if (!included.has(fact.outletId) || fact.platform !== row.platform) continue;
    if (row.outletId && fact.outletId !== row.outletId) continue;
    if (fact.date < start || fact.date >= end) continue;
    total += fact.value;
    any = true;
  }
  return any ? total : null;
}

function sanitizeOfferRows(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
): OfferCampaignRow[] {
  const rows: OfferCampaignRow[] = [];
  for (const row of input.offers ?? []) {
    if (row.outletId && !included.has(row.outletId)) continue;
    if (row.periodStart >= to || row.periodEnd <= from) continue;
    const checked = saneOfferOrders(row.orders, deliveredForOffer(input, included, row, from, to));
    if (row.orders == null || checked.value != null) {
      rows.push({
        ...row,
        status: "ok",
        reason: undefined,
      });
      continue;
    }
    rows.push({
      ...row,
      orders: null,
      status: "not_available",
      reason: checked.reason,
    });
  }
  return rows;
}

function readComparison(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  kind: NonNullable<OwnerMetricsQuery["compare"]>,
): OwnerMetricsResponse["compare"] {
  const range =
    ownerCompareRange(input.query) ?? comparisonRange(input.query.from, input.query.to, kind);
  const days = daysBetween(range.from, range.to);
  const window = readWindow(input, range.from, range.to, included, platforms, days);
  applyStoredHealth(
    input,
    included,
    range.from,
    range.to,
    input.query.platform,
    lagBanner(input, range.from, range.to, included),
    window.values,
    isBlankWindow(input, included, range.from, range.to, occupiedDays(input, included)),
  );
  sanitizeOfferOrderValues(window.values);
  return { kind, from: range.from, to: range.to, values: window.values, deltas: [] };
}

function resolveOutlets(
  input: OwnerMetricsInput,
  days: readonly string[],
  platforms: readonly MetricPlatform[],
): OwnerMetricsResponse["outlets"] {
  const listed = input.query.outletIds
    ? input.outlets.filter((outlet) => input.query.outletIds?.includes(outlet.id))
    : input.outlets.filter((outlet) => outlet.active !== false);
  return listed.map((outlet) => {
    const partialDates = uncoveredDays(input, outlet.id, days, platforms);
    const partial = partialDates.length > 0;
    const included = input.query.likeForLike ? !partial : true;
    return { ...outlet, partial, partialDates, included };
  });
}

const MISSING_PERIOD = /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/;

/** Stored `start/end` pairs for periods a business report left out. */
export function parseMissingPeriods(encoded: string | null): Array<{ start: string; end: string }> {
  if (!encoded) return [];
  return encoded.split(",").flatMap((part) => {
    const match = MISSING_PERIOD.exec(part);
    if (!match?.[1] || !match[2]) return [];
    return [{ start: match[1], end: match[2] }];
  });
}

/** Splits a stored fetch around periods the file did not contain. */
export function fetchCoverageSpans(
  from: string,
  to: string,
  gaps: readonly { start: string; end: string }[],
): Array<{ from: string; to: string }> {
  const spans: Array<{ from: string; to: string }> = [];
  let cursor = from;
  const ordered = [...gaps].sort((left, right) => left.start.localeCompare(right.start));
  for (const gap of ordered) {
    const start = gap.start < from ? from : gap.start;
    const end = gap.end > to ? to : gap.end;
    if (end <= cursor) continue;
    if (start > cursor) spans.push({ from: cursor, to: start });
    cursor = end;
  }
  if (cursor < to) spans.push({ from: cursor, to });
  return spans;
}

/** Days that already have a stored figure, a stored fetch, or a payout order. */
export function coveredCivilDays(
  input: {
    facts: readonly OwnerMetricFact[];
    fetches: readonly OwnerFetchSpan[];
    orders: readonly Pick<
      OwnerOrderFact,
      "outletId" | "platform" | "orderDate" | "settlementDate"
    >[];
    basis: "order_date" | "settlement_date";
  },
  outletId: string,
  days: readonly string[],
  platforms: readonly MetricPlatform[],
): Set<string> {
  const covered = new Set<string>();
  for (const fact of input.facts) {
    if (fact.outletId !== outletId || !platforms.includes(fact.platform)) continue;
    if (fact.state === "pending_label" || fact.state === "label_unrecoverable") {
      if (fact.granularity === "day") covered.add(fact.date);
      continue;
    }
    if (fact.value == null && fact.valueBoolean == null) continue;
    if (fact.granularity === "day") covered.add(fact.date);
  }
  for (const fetch of input.fetches) {
    if (fetch.outletId !== outletId || fetch.status !== "stored") continue;
    if (!platforms.includes(fetch.platform)) continue;
    for (const day of days) {
      if (day >= fetch.from && day < fetch.to) covered.add(day);
    }
  }
  for (const order of input.orders) {
    if (order.outletId !== outletId || !platforms.includes(order.platform)) continue;
    const date = input.basis === "settlement_date" ? order.settlementDate : order.orderDate;
    if (date) covered.add(date);
  }
  return covered;
}

function uncoveredDays(
  input: OwnerMetricsInput,
  outletId: string,
  days: readonly string[],
  platforms: readonly MetricPlatform[],
): string[] {
  const covered = coveredCivilDays(
    {
      facts: input.facts,
      fetches: input.fetches,
      orders: input.orders,
      basis: input.query.basis,
    },
    outletId,
    days,
    platforms,
  );
  return days.filter((day) => !covered.has(day));
}

function readWindow(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  days: readonly string[],
): {
  values: OwnerMetricValue[];
  adjustments: OwnerAdjustmentLine;
  gap: OwnerMetricsGap;
  lagTouches: boolean;
} {
  const adjustments = adjustmentLine(input, from, to, included);
  const gap = gapLine(input, from, to, included, adjustments.amountPaise);
  if (included.size === 0) {
    const reason = input.outlets.length === 0 ? NO_OUTLETS : NO_FULL_COVERAGE;
    return {
      values: input.query.keys.map((key) =>
        unavailable(key, input.query.platform, reason, days.length),
      ),
      adjustments,
      gap,
      lagTouches: false,
    };
  }
  const values =
    input.query.basis === "settlement_date"
      ? settlementValues(input, from, to, included, platforms, days)
      : orderValues(input, from, to, included, platforms, days);
  if (input.query.basis === "order_date") {
    rebuildFunnelRates(input, from, to, included, values);
  }
  return {
    values,
    adjustments,
    gap,
    lagTouches: values.some((value) => value.provisional),
  };
}

function orderValues(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  days: readonly string[],
): OwnerMetricValue[] {
  const prepared = prepareOrderFacts(input, from, to, included, platforms);
  const rolled = new Map<MetricPlatform, Map<string, RollupValue>>();
  for (const platform of platforms) {
    rolled.set(
      platform,
      indexRollup(
        rollupMetrics(prepared.byPlatform.get(platform) ?? [], {
          platform,
          from,
          to,
          today: input.today,
          basis: "order_date",
          keys: input.query.keys,
        }),
      ),
    );
  }
  const combined =
    input.query.platform === "all"
      ? indexRollup(
          rollupMetrics(
            platforms.flatMap((platform) => prepared.byPlatform.get(platform) ?? []),
            {
              platform: "combined",
              from,
              to,
              today: input.today,
              basis: "order_date",
              keys: input.query.keys,
            },
          ),
        )
      : undefined;
  const payoutPlatforms = new Set(
    input.orders.filter((order) => included.has(order.outletId)).map((order) => order.platform),
  );
  for (const cycle of input.cycles) {
    if (included.has(cycle.outletId)) payoutPlatforms.add(cycle.platform);
  }
  return input.query.keys.flatMap((key) =>
    placeKey(input, key, from, to, included, platforms, days, rolled, combined, (platform) => {
      const money = moneySnapshotKey(input, key, from, to, included, platform, days);
      if (money !== undefined) return money;
      if (
        (key === "paid_amount_paise" || key === "platform_net_payout_paise") &&
        payoutPlatforms.has(platform)
      ) {
        return unavailable(key, platform, NOT_CYCLE_TOTAL, days.length);
      }
      if (key === "unique_customers")
        return customers(input, from, to, included, platform, "order_date", days);
      if (key === "commission_pg_gst_paise" && payoutPlatforms.has(platform)) {
        return commissionGst(input, from, to, included, platform, "order_date", days);
      }
      return undefined;
    }),
  );
}

function settlementValues(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  days: readonly string[],
): OwnerMetricValue[] {
  const prepared = prepareSettlementFacts(input, from, to, included, platforms);
  const rolled = new Map<MetricPlatform, Map<string, RollupValue>>();
  for (const platform of platforms) {
    rolled.set(
      platform,
      indexRollup(
        rollupMetrics(prepared.get(platform) ?? [], {
          platform,
          from,
          to,
          today: input.today,
          basis: "order_date",
          keys: input.query.keys,
        }),
      ),
    );
  }
  const combined =
    input.query.platform === "all"
      ? indexRollup(
          rollupMetrics(
            platforms.flatMap((platform) => prepared.get(platform) ?? []),
            {
              platform: "combined",
              from,
              to,
              today: input.today,
              basis: "order_date",
              keys: input.query.keys,
            },
          ),
        )
      : undefined;
  return input.query.keys.flatMap((key) => {
    if (!SETTLEMENT_KEYS.has(key)) {
      const described = describeKey(key);
      const platform =
        input.query.platform === "all" && described?.crossPlatform && described.kind === "sum"
          ? "all"
          : (platformsForKey(input, key, platforms)[0] ?? "zomato");
      if (
        input.query.platform === "all" &&
        !(described?.crossPlatform && described.kind === "sum")
      ) {
        return platformsForKey(input, key, platforms).map((name) =>
          unavailable(key, name, NOT_SETTLEMENT_FIGURE, days.length),
        );
      }
      return [unavailable(key, platform, NOT_SETTLEMENT_FIGURE, days.length)];
    }
    return placeKey(
      input,
      key,
      from,
      to,
      included,
      platforms,
      days,
      rolled,
      combined,
      (platform) => {
        const money = moneySnapshotKey(input, key, from, to, included, platform, days);
        if (money !== undefined) return money;
        if (key === "paid_amount_paise")
          return paidAmount(input, from, to, included, platform, days);
        if (key === "platform_net_payout_paise") {
          return platformNet(input, from, to, included, platform, days);
        }
        if (key === "unique_customers") {
          return customers(input, from, to, included, platform, "settlement_date", days);
        }
        if (key === "commission_pg_gst_paise") {
          return commissionGst(input, from, to, included, platform, "settlement_date", days);
        }
        return undefined;
      },
    );
  });
}

function combineOverrides(
  key: string,
  overrides: readonly OwnerMetricValue[],
  expectedDays: number,
): OwnerMetricValue {
  const blocked = overrides.find((value) => value.status === "not_available");
  if (blocked) return { ...blocked, platform: "all" };
  const described = describeKey(key);
  return okValue(
    key,
    "all",
    described?.unit ?? "paise",
    "sum",
    described?.accuracy ?? "exact",
    overrides.reduce((total, value) => total + (value.value ?? 0), 0),
    expectedDays,
    [],
  );
}

function placeKey(
  input: OwnerMetricsInput,
  key: string,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  days: readonly string[],
  rolled: Map<MetricPlatform, Map<string, RollupValue>>,
  combined: Map<string, RollupValue> | undefined,
  special: (platform: MetricPlatform) => OwnerMetricValue | undefined,
): OwnerMetricValue[] {
  const described = describeKey(key);
  if (!described)
    return [
      unavailable(key, platforms[0] ?? "zomato", `Unknown metric key "${key}".`, days.length),
    ];
  const many = included.size > 1;
  if (input.query.platform === "all" && described.crossPlatform && described.kind === "sum") {
    const overrides = described.platforms
      .filter((platform) => platforms.includes(platform))
      .map((platform) => special(platform))
      .filter((value): value is OwnerMetricValue => value != null);
    if (overrides.length > 0) {
      return [
        finish(
          input,
          combineOverrides(key, overrides, days.length),
          key,
          "all",
          from,
          to,
          included,
        ),
      ];
    }
    const found = combined?.get(key);
    return [
      finish(
        input,
        found
          ? fromRollup(found, days.length)
          : unavailable(key, "all", NOT_SETTLEMENT_FIGURE, days.length),
        key,
        "all",
        from,
        to,
        included,
      ),
    ];
  }
  const targets =
    input.query.platform === "all"
      ? described.platforms.filter((platform) => platforms.includes(platform))
      : [input.query.platform];
  if (targets.length === 0) {
    const platform = input.query.platform === "all" ? "swiggy" : input.query.platform;
    return [unavailable(key, platform, NOT_PUBLISHED[platform], days.length)];
  }
  return targets.map((platform) => {
    if (input.query.platform !== "all" && !described.platforms.includes(platform)) {
      return finish(
        input,
        unavailable(key, platform, NOT_PUBLISHED[platform], days.length),
        key,
        platform,
        from,
        to,
        included,
      );
    }
    if (many && described.kind === "distinct") {
      return finish(
        input,
        unavailable(key, platform, NOT_ACROSS_OUTLETS, days.length),
        key,
        platform,
        from,
        to,
        included,
      );
    }
    if (many && key === "rating") {
      return finish(
        input,
        ratingAcrossOutlets(input, from, to, included, platform, days),
        key,
        platform,
        from,
        to,
        included,
      );
    }
    if (many && PER_OUTLET_KINDS.has(described.kind)) {
      return finish(
        input,
        unavailable(
          key,
          platform,
          described.kind === "platform_only" ? PER_OUTLET_ONLY : SNAPSHOT_OUTLET,
          days.length,
        ),
        key,
        platform,
        from,
        to,
        included,
      );
    }
    const override = special(platform);
    if (override) return finish(input, override, key, platform, from, to, included);
    const found = rolled.get(platform)?.get(key);
    return finish(
      input,
      found
        ? fromRollup(found, days.length)
        : unavailable(key, platform, NOT_SETTLEMENT_FIGURE, days.length),
      key,
      platform,
      from,
      to,
      included,
    );
  });
}

function prepareOrderFacts(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
): { byPlatform: Map<MetricPlatform, RollupFact[]> } {
  const perOutlet = new Map<string, Map<string, number>>();
  const single = included.size === 1 ? [...included][0] : undefined;
  const windows: RollupFact[] = [];
  const outletFacts = (outletId: string) => {
    const found = perOutlet.get(outletId);
    if (found) return found;
    const created = new Map<string, number>();
    perOutlet.set(outletId, created);
    return created;
  };
  for (const fact of input.facts) {
    if (!included.has(fact.outletId) || !platforms.includes(fact.platform)) continue;
    if (fact.granularity !== "day") {
      if (single && fact.periodEnd === to && fact.date === from && fact.value != null) {
        windows.push(
          toRollup(
            fact.platform,
            fact.key,
            fact.date,
            fact.periodEnd,
            fact.value,
            fact.granularity,
          ),
        );
      }
      continue;
    }
    if (fact.date < from || fact.date >= to || fact.value == null) continue;
    const slot = slotOf(fact.platform, fact.date, fact.key);
    const rows = outletFacts(fact.outletId);
    if (averagedKey(fact.key)) rows.set(slot, fact.value);
    else rows.set(slot, (rows.get(slot) ?? 0) + fact.value);
  }
  const grouped = new Map<string, OwnerOrderFact[]>();
  for (const order of input.orders) {
    if (!included.has(order.outletId) || !platforms.includes(order.platform)) continue;
    if (order.orderDate < from || order.orderDate >= to) continue;
    const slot = `${order.outletId}|${order.platform}|${order.orderDate}`;
    const list = grouped.get(slot) ?? [];
    list.push(order);
    grouped.set(slot, list);
  }
  for (const [slot, orders] of grouped) {
    const splitAt = slot.indexOf("|");
    const outletId = slot.slice(0, splitAt);
    const [platform, date] = slot.slice(splitAt + 1).split("|") as [MetricPlatform, string];
    const rows = outletFacts(outletId);
    for (const key of ORDER_SUM_KEYS) {
      if (ordersPending(orders, key)) continue;
      rows.set(slotOf(platform, date, key), sumOrderKey(orders, key));
    }
  }
  const totals = new Map<string, number>();
  const averages = new Map<string, { sum: number; count: number }>();
  for (const rows of perOutlet.values()) {
    for (const [slot, value] of rows) {
      const key = slot.slice(slot.lastIndexOf("|") + 1);
      if (averagedKey(key)) {
        const current = averages.get(slot) ?? { sum: 0, count: 0 };
        current.sum += value;
        current.count += 1;
        averages.set(slot, current);
      } else {
        totals.set(slot, (totals.get(slot) ?? 0) + value);
      }
    }
  }
  for (const [slot, average] of averages) {
    totals.set(slot, average.sum / average.count);
  }
  const byPlatform = new Map<MetricPlatform, RollupFact[]>();
  for (const platform of platforms) byPlatform.set(platform, []);
  for (const [slot, value] of totals) {
    const [platform, date, key] = slot.split("|") as [MetricPlatform, string, string];
    byPlatform
      .get(platform)
      ?.push(toRollup(platform, key, date, addIsoDays(date, 1), value, "day"));
  }
  for (const fact of windows) byPlatform.get(fact.platform)?.push(fact);
  return { byPlatform };
}

function averagedKey(key: string): boolean {
  return metricDefinition(key)?.kind === "weighted_avg";
}

function prepareSettlementFacts(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
): Map<MetricPlatform, RollupFact[]> {
  const grouped = new Map<string, OwnerOrderFact[]>();
  for (const order of input.orders) {
    if (!included.has(order.outletId) || !platforms.includes(order.platform)) continue;
    if (order.settlementStatus !== "settled" || !order.settlementDate) continue;
    if (order.settlementDate < from || order.settlementDate >= to) continue;
    const slot = `${order.platform}|${order.settlementDate}`;
    const list = grouped.get(slot) ?? [];
    list.push(order);
    grouped.set(slot, list);
  }
  const byPlatform = new Map<MetricPlatform, RollupFact[]>();
  for (const platform of platforms) byPlatform.set(platform, []);
  for (const [slot, orders] of grouped) {
    const [platform, date] = slot.split("|") as [MetricPlatform, string];
    for (const key of ORDER_SUM_KEYS) {
      if (ordersPending(orders, key)) continue;
      byPlatform
        .get(platform)
        ?.push(toRollup(platform, key, date, addIsoDays(date, 1), sumOrderKey(orders, key), "day"));
    }
  }
  return byPlatform;
}

function adjustmentLine(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): OwnerAdjustmentLine {
  const byDate = new Map<string, number>();
  for (const row of input.adjustments) {
    if (!included.has(row.outletId)) continue;
    if (input.query.platform !== "all" && row.platform !== input.query.platform) continue;
    if (input.query.basis === "settlement_date") {
      if (!row.settlementDate || row.settlementDate < from || row.settlementDate >= to) continue;
      byDate.set(row.settlementDate, (byDate.get(row.settlementDate) ?? 0) + row.amountPaise);
      continue;
    }
    for (const [date, share] of spreadShares(row.periodFrom, row.periodTo, row.amountPaise)) {
      if (date < from || date >= to) continue;
      byDate.set(date, (byDate.get(date) ?? 0) + share);
    }
  }
  const entries = [...byDate.entries()]
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, amountPaise]) => ({ date, amountPaise }));
  return {
    amountPaise: entries.reduce((total, entry) => total + entry.amountPaise, 0),
    byDate: entries,
  };
}

/** Integer paise spread across each civil day of the adjustment's own period. */
export function spreadShares(
  periodFrom: string,
  periodTo: string,
  amountPaise: number,
): Array<[string, number]> {
  const days = daysBetween(periodFrom, periodTo);
  if (days.length === 0) return [];
  const base = Math.trunc(amountPaise / days.length);
  let remainder = amountPaise - base * days.length;
  return days.map((day) => {
    let share = base;
    if (remainder > 0) {
      share += 1;
      remainder -= 1;
    } else if (remainder < 0) {
      share -= 1;
      remainder += 1;
    }
    return [day, share];
  });
}

function gapLine(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  adjustmentsPaise: number,
): OwnerMetricsGap {
  let settledFromEarlierPaise = 0;
  let notYetSettledPaise = 0;
  for (const order of input.orders) {
    if (!included.has(order.outletId)) continue;
    if (input.query.platform !== "all" && order.platform !== input.query.platform) continue;
    if (
      order.settlementStatus === "settled" &&
      order.settlementDate &&
      order.settlementDate >= from &&
      order.settlementDate < to &&
      order.orderDate < from
    ) {
      settledFromEarlierPaise += order.netPayoutPaise;
    }
    if (order.settlementStatus === "pending" && order.orderDate >= from && order.orderDate < to) {
      notYetSettledPaise += order.netPayoutPaise;
    }
  }
  return { settledFromEarlierPaise, notYetSettledPaise, adjustmentsPaise };
}

function customers(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  basis: "order_date" | "settlement_date",
  days: readonly string[],
): OwnerMetricValue {
  if (platform !== "zomato")
    return unavailable("unique_customers", platform, NOT_ZOMATO_CUSTOMERS, days.length);
  const orders = input.orders.filter((order) => {
    if (!included.has(order.outletId) || order.platform !== "zomato") return false;
    if (basis === "order_date") return order.orderDate >= from && order.orderDate < to;
    return (
      order.settlementStatus === "settled" &&
      order.settlementDate != null &&
      order.settlementDate >= from &&
      order.settlementDate < to
    );
  });
  if (orders.length === 0) {
    return {
      ...unavailable(
        "unique_customers",
        platform,
        "Distinct customers are counted from payout orders, which are not stored yet.",
        days.length,
      ),
      status: "not_available",
    };
  }
  if (orders.some((order) => order.customerHash == null)) {
    return unavailable("unique_customers", platform, NO_CUSTOMER_HASH, days.length);
  }
  return okValue(
    "unique_customers",
    platform,
    "count",
    "distinct",
    "exact",
    new Set(orders.map((order) => order.customerHash)).size,
    days.length,
    [],
  );
}

function moneySnapshotKey(
  input: OwnerMetricsInput,
  key: string,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue | undefined {
  if (CYCLE_MONEY_KEYS.has(key)) {
    return cycleMoneyValue(input, key, from, to, included, platform, days);
  }
  if (key === "next_payout_estimate_paise") {
    return nextPayoutEstimateValue(input, from, to, included, platform, days);
  }
  if (key === "offline_time_minutes") {
    return offlineMinutesValue(input, from, to, included, platform, days);
  }
  return undefined;
}

function overlappingCycles(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
): OwnerCycleFact[] {
  return input.cycles.filter(
    (cycle) =>
      included.has(cycle.outletId) &&
      cycle.platform === platform &&
      cycle.from < to &&
      cycle.to > from,
  );
}

function cycleExpectedPaise(input: OwnerMetricsInput, cycle: OwnerCycleFact): number | null {
  if (cycle.netPayoutPaise == null) return null;
  const adjustments = input.adjustments
    .filter((row) => row.bookedCycle === cycle.cycleId && row.platform === cycle.platform)
    .reduce((total, row) => total + row.amountPaise, 0);
  return cycle.netPayoutPaise - adjustments;
}

function cycleMoneyValue(
  input: OwnerMetricsInput,
  key: string,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue | undefined {
  const cycles = overlappingCycles(input, from, to, included, platform);
  if (cycles.length === 0) {
    // Let platform=all sums skip a platform that has no overlapping cycle.
    if (input.query.platform === "all" && key !== "payout_status") return undefined;
    return unavailable(key, platform, "No payout cycle overlaps this window.", days.length);
  }
  const rows = cycles.map((cycle) => {
    const expectedPaise = cycleExpectedPaise(input, cycle);
    const check = checkMoney({
      expectedPaise,
      paidAmountPaise: cycle.paidAmountPaise,
      from: cycle.from,
      to: cycle.to,
      orderCount: cycle.orderCount,
      settlementStatus: cycle.settlementStatus,
      pendingFields: cycle.pendingFields,
      today: input.today,
      settlementDate: cycle.settlementDate,
    });
    return {
      expectedPaise,
      check,
      contained: cycle.from >= from && cycle.to <= to,
    };
  });
  const overlapNote = rows.some((row) => !row.contained)
    ? "Includes at least one cycle that is only partly inside this window."
    : undefined;
  if (key === "expected_payout_paise") {
    const amounts = rows
      .map((row) => row.expectedPaise)
      .filter((value): value is number => value != null);
    if (amounts.length === 0) {
      return unavailable(
        key,
        platform,
        "The file's expected net is missing, so paid cannot be checked.",
        days.length,
      );
    }
    return okValue(
      key,
      platform,
      "paise",
      "sum",
      "exact",
      amounts.reduce((total, value) => total + value, 0),
      days.length,
      [],
      overlapNote ? { reason: overlapNote } : undefined,
    );
  }
  if (key === "payout_delta_paise") {
    if (
      rows.some(
        (row) =>
          row.check.status === "pending_settlement" ||
          row.check.status === "cannot_tell" ||
          row.check.deltaPaise == null,
      )
    ) {
      return unavailable(
        key,
        platform,
        "Paid cannot be checked until every overlapping cycle is settled.",
        days.length,
      );
    }
    return okValue(
      key,
      platform,
      "paise",
      "sum",
      "exact",
      rows.reduce((total, row) => total + (row.check.deltaPaise ?? 0), 0),
      days.length,
      [],
      overlapNote ? { reason: overlapNote } : undefined,
    );
  }
  const pending = rows.filter((row) => row.check.status === "pending_settlement");
  const unknown = rows.filter((row) => row.check.status === "cannot_tell");
  if (pending.length > 0) {
    return okValue(key, platform, "status", "snapshot_latest", "exact", null, days.length, [], {
      code: "pending_settlement",
      reason: pending[0]?.check.reason ?? "This payout has not settled yet.",
    });
  }
  if (unknown.length > 0) {
    return okValue(key, platform, "status", "snapshot_latest", "exact", null, days.length, [], {
      code: "cannot_tell",
      reason: unknown[0]?.check.reason ?? "The payout file is not in yet.",
    });
  }
  const expectedPaise = rows.every((row) => row.expectedPaise != null)
    ? rows.reduce((total, row) => total + (row.expectedPaise ?? 0), 0)
    : null;
  const paidAmountPaise = rows.every((row) => row.check.paidPaise != null)
    ? rows.reduce((total, row) => total + (row.check.paidPaise ?? 0), 0)
    : null;
  const first = rows[0];
  const last = rows[rows.length - 1] ?? first;
  const rolled = checkMoney({
    expectedPaise,
    paidAmountPaise,
    from: first?.check ? cycles[0]!.from : from,
    to: last ? cycles[cycles.length - 1]!.to : to,
    orderCount: cycles.reduce((total, cycle) => total + (cycle.orderCount ?? 0), 0),
    settlementStatus: "settled",
    today: input.today,
  });
  return okValue(key, platform, "status", "snapshot_latest", "exact", null, days.length, [], {
    code: rolled.status,
    reason: rolled.reason ?? overlapNote,
  });
}

function nextPayoutEstimateValue(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue {
  if (platform !== "swiggy") {
    return unavailable(
      "next_payout_estimate_paise",
      platform,
      "Zomato does not publish a next-payout estimate.",
      days.length,
    );
  }
  const visible = visibleEstimateWeeks(input, included, from, to);
  if (visible.length === 0) {
    const any = (input.estimates ?? []).some(
      (row) => included.has(row.outletId) && row.platform === "swiggy",
    );
    return unavailable(
      "next_payout_estimate_paise",
      platform,
      any
        ? "The settled payout file has replaced this estimate."
        : "No Swiggy payout estimate overlaps this window.",
      days.length,
    );
  }
  const picked = visible[visible.length - 1]!;
  const reasonParts = [
    "This is an estimate, not settled money.",
    picked.expectedPayoutDate ? `Expected by ${picked.expectedPayoutDate}.` : undefined,
  ].filter((part): part is string => part != null);
  return okValue(
    "next_payout_estimate_paise",
    platform,
    "paise",
    "snapshot_latest",
    "approx",
    picked.netPayoutPaise,
    days.length,
    [],
    { reason: reasonParts.join(" ") },
  );
}

function visibleEstimateWeeks(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
): Array<{
  weekStart: string;
  weekEnd: string;
  netPayoutPaise: number | null;
  expectedPayoutDate: string | null;
  asOf: string;
}> {
  const rows = (input.estimates ?? []).filter(
    (row) => included.has(row.outletId) && row.platform === "swiggy",
  );
  if (rows.length === 0) return [];
  const settled = input.cycles
    .filter(
      (cycle) =>
        included.has(cycle.outletId) &&
        cycle.platform === "swiggy" &&
        cycle.settlementStatus === "settled",
    )
    .map((cycle) => ({ cycleStart: cycle.from, cycleEnd: cycle.to }));
  const newest = new Map<string, string>();
  for (const row of rows) {
    if (row.asOf > (newest.get(row.weekStart) ?? "")) newest.set(row.weekStart, row.asOf);
  }
  const current = rows.filter((row) => row.asOf === newest.get(row.weekStart));
  const byAsOf = new Map<string, typeof current>();
  const meta = new Map<string, { expectedPayoutDate: string | null }>();
  for (const row of current) {
    const list = byAsOf.get(row.asOf) ?? [];
    list.push(row);
    byAsOf.set(row.asOf, list);
    meta.set(`${row.asOf}|${row.weekStart}`, { expectedPayoutDate: row.expectedPayoutDate });
  }
  const weeks = [...byAsOf.values()].flatMap((list) =>
    payoutEstimateWeeks(
      list.map((row) => ({
        asOf: row.asOf,
        channel: row.channel,
        weekStart: row.weekStart,
        weekEnd: row.weekEnd,
        orders: null,
        netPayoutPaise: row.netPayoutPaise,
      })),
    ),
  );
  return weeks
    .filter((week) => week.weekStart < to && week.weekEnd >= from)
    .filter((week) => !estimateIsSettled(week, settled))
    .map((week) => ({
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      netPayoutPaise: week.netPayoutPaise,
      expectedPayoutDate: meta.get(`${week.asOf}|${week.weekStart}`)?.expectedPayoutDate ?? null,
      asOf: week.asOf,
    }))
    .sort(
      (left, right) =>
        left.weekStart.localeCompare(right.weekStart) || left.asOf.localeCompare(right.asOf),
    );
}

function offlineMinutesValue(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue {
  if (platform !== "zomato") {
    return unavailable(
      "offline_time_minutes",
      platform,
      "Swiggy does not publish offline minutes. Online Availability % (online_pct) is the closest figure.",
      days.length,
    );
  }
  const daily: number[] = [];
  let windowHours: number | null = null;
  for (const fact of input.facts) {
    if (fact.key !== "offline_time_hours" || fact.platform !== "zomato") continue;
    if (!included.has(fact.outletId) || fact.value == null) continue;
    if (fact.granularity === "day") {
      if (fact.date >= from && fact.date < to) daily.push(fact.value);
      continue;
    }
    if (fact.date === from && fact.periodEnd === to) windowHours = fact.value;
  }
  const approx =
    "Approximate: Zomato reports whole hours only, so minutes move in 60-minute steps.";
  if (daily.length === 1 && windowHours == null) {
    return okValue(
      "offline_time_minutes",
      platform,
      "minutes",
      "platform_only",
      "approx",
      daily[0]! * 60,
      days.length,
      [],
      { reason: approx },
    );
  }
  if (daily.length > 1) {
    return unavailable(
      "offline_time_minutes",
      platform,
      "Zomato rounds offline hours to whole hours a day, so the days do not add up.",
      days.length,
    );
  }
  if (windowHours != null) {
    return okValue(
      "offline_time_minutes",
      platform,
      "minutes",
      "platform_only",
      "approx",
      windowHours * 60,
      days.length,
      [],
      {
        reason: `${approx} A weekly file is not the sum of daily hours.`,
      },
    );
  }
  return unavailable(
    "offline_time_minutes",
    platform,
    "No offline hours are stored for this window.",
    days.length,
  );
}

function paidAmount(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue {
  const cycles = input.cycles.filter(
    (cycle) =>
      included.has(cycle.outletId) &&
      cycle.platform === platform &&
      cycle.settlementDate != null &&
      cycle.settlementDate >= from &&
      cycle.settlementDate < to,
  );
  if (cycles.length === 0 || cycles.some((cycle) => cycle.paidAmountPaise == null)) {
    return unavailable("paid_amount_paise", platform, NO_SETTLED_AMOUNT, days.length);
  }
  return okValue(
    "paid_amount_paise",
    platform,
    "paise",
    "sum",
    "exact",
    cycles.reduce((total, cycle) => total + (cycle.paidAmountPaise ?? 0), 0),
    days.length,
    [],
  );
}

function platformNet(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue {
  const cycles = input.cycles.filter(
    (cycle) =>
      included.has(cycle.outletId) &&
      cycle.platform === platform &&
      cycle.settlementDate != null &&
      cycle.settlementDate >= from &&
      cycle.settlementDate < to,
  );
  if (cycles.length === 0 || cycles.some((cycle) => cycle.platformNetPayoutPaise == null)) {
    return unavailable(
      "platform_net_payout_paise",
      platform,
      "The platform's cycle total is not stored for this window.",
      days.length,
    );
  }
  return okValue(
    "platform_net_payout_paise",
    platform,
    "paise",
    "sum",
    "exact",
    cycles.reduce((total, cycle) => total + (cycle.platformNetPayoutPaise ?? 0), 0),
    days.length,
    [],
  );
}

function commissionGst(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  basis: "order_date" | "settlement_date",
  days: readonly string[],
): OwnerMetricValue {
  const orders = input.orders.filter((order) => {
    if (!included.has(order.outletId) || order.platform !== platform) return false;
    if (basis === "order_date") return order.orderDate >= from && order.orderDate < to;
    return (
      order.settlementStatus === "settled" &&
      order.settlementDate != null &&
      order.settlementDate >= from &&
      order.settlementDate < to
    );
  });
  const fees = orders.reduce(
    (total, order) =>
      total + knownAmount(order, "commissionPaise") + knownAmount(order, "platformFeesPaise"),
    0,
  );
  const taxes = orders.reduce((total, order) => total + knownAmount(order, "taxesPaise"), 0);
  return okValue(
    "commission_pg_gst_paise",
    platform,
    "paise",
    "sum",
    "exact",
    platform === "swiggy" ? fees : fees + taxes,
    days.length,
    [],
  );
}

function finish(
  input: OwnerMetricsInput,
  value: OwnerMetricValue,
  key: string,
  platform: OwnerPlatform,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): OwnerMetricValue {
  const refetch =
    input.query.basis === "order_date" &&
    overlaps(from, to, addIsoDays(input.today, -7), addIsoDays(input.today, 1));
  const pending = input.orders.some((order) => {
    if (!included.has(order.outletId) || order.settlementStatus !== "pending") return false;
    if (platform !== "all" && order.platform !== platform) return false;
    const date = input.query.basis === "settlement_date" ? order.settlementDate : order.orderDate;
    return date != null && date >= from && date < to;
  });
  const lagged =
    lagBanner(input, from, to, included) === true && (platform === "swiggy" || platform === "all");
  return applyLabelRead(
    input,
    {
      ...value,
      platform,
      provisional: value.status === "ok" && (refetch || pending || lagged),
      restated: restated(input, key, platform, from, to, included),
    },
    key,
    platform,
    from,
    to,
    included,
  );
}

function applyLabelRead(
  input: OwnerMetricsInput,
  value: OwnerMetricValue,
  key: string,
  platform: OwnerPlatform,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): OwnerMetricValue {
  const dates = labelDates(input, key, platform, from, to, included);
  if (dates.updating.length > 0) {
    const updatingDates = dates.updating;
    const known = value.value != null && updatingDates.length < value.expectedDays;
    return {
      ...value,
      status: "updating",
      value: known ? value.value : null,
      reason: undefined,
      missingDates: value.missingDates.filter((date) => !updatingDates.includes(date)),
      updatingDates,
      partialDates: [...new Set([...value.partialDates, ...updatingDates])],
    };
  }
  if (dates.unrecoverable.length === 0 || value.value != null)
    return { ...value, updatingDates: value.updatingDates ?? [] };
  const window = windowTotal(input, key, platform, from, to, included);
  return {
    ...value,
    status: "not_available",
    value: window,
    reason: undefined,
    updatingDates: [],
  };
}

function labelDates(
  input: OwnerMetricsInput,
  key: string,
  platform: OwnerPlatform,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): { updating: string[]; unrecoverable: string[] } {
  const updating = new Set<string>();
  const unrecoverable = new Set<string>();
  const watched = keysBehind(key);
  for (const fact of input.facts) {
    if (!watched.has(fact.key) || !included.has(fact.outletId) || fact.granularity !== "day")
      continue;
    if (platform !== "all" && fact.platform !== platform) continue;
    if (fact.date < from || fact.date >= to) continue;
    if (fact.state === "pending_label") updating.add(fact.date);
    if (fact.state === "label_unrecoverable") unrecoverable.add(fact.date);
  }
  const fields = pendingFieldsFor(key);
  for (const order of input.orders) {
    if (!included.has(order.outletId)) continue;
    if (platform !== "all" && order.platform !== platform) continue;
    const date = input.query.basis === "settlement_date" ? order.settlementDate : order.orderDate;
    if (!date || date < from || date >= to) continue;
    if (input.query.basis === "settlement_date" && order.settlementStatus !== "settled") continue;
    if (fields.some((field) => order.pendingFields.includes(field))) updating.add(date);
  }
  return { updating: [...updating].sort(), unrecoverable: [...unrecoverable].sort() };
}

function pendingFieldsFor(key: string): readonly string[] {
  const fields = new Set<string>();
  for (const part of keysBehind(key)) {
    if (part === "commission_pg_gst_paise") {
      for (const field of GST_COMPONENT_FIELDS) fields.add(field);
    }
    const field = ORDER_AMOUNT_FIELD[part as keyof typeof ORDER_AMOUNT_FIELD];
    if (field) fields.add(field);
  }
  return [...fields];
}

function ordersPending(orders: readonly OwnerOrderFact[], key: string): boolean {
  const field = ORDER_AMOUNT_FIELD[key as keyof typeof ORDER_AMOUNT_FIELD];
  if (!field) return false;
  return orders.some((order) => order.pendingFields.includes(field));
}

function knownAmount(
  order: OwnerOrderFact,
  field: (typeof ORDER_AMOUNT_FIELD)[keyof typeof ORDER_AMOUNT_FIELD],
): number {
  return order.pendingFields.includes(field) ? 0 : order[field];
}

function windowTotal(
  input: OwnerMetricsInput,
  key: string,
  platform: OwnerPlatform,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): number | null {
  const match = input.facts.find(
    (fact) =>
      fact.key === key &&
      included.has(fact.outletId) &&
      (platform === "all" || fact.platform === platform) &&
      (fact.granularity === "week" || fact.granularity === "month") &&
      fact.state !== "pending_label" &&
      fact.state !== "label_unrecoverable" &&
      fact.value != null &&
      fact.date <= from &&
      fact.periodEnd >= to,
  );
  return match?.value ?? null;
}

function restated(
  input: OwnerMetricsInput,
  key: string,
  platform: OwnerPlatform,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): boolean {
  const keys = keysBehind(key);
  return input.history.some(
    (mark) =>
      included.has(mark.outletId) &&
      keys.has(mark.key) &&
      (platform === "all" || mark.platform === platform) &&
      mark.from < to &&
      mark.to > from,
  );
}

function keysBehind(key: string): Set<string> {
  const keys = new Set<string>([key, ...(DERIVED_DEPENDENCIES[key] ?? [])]);
  const definition = metricDefinition(key);
  if (!definition) return keys;
  if (definition.numeratorKey) keys.add(definition.numeratorKey);
  if (definition.denominatorKey) keys.add(definition.denominatorKey);
  if (definition.valueKey) keys.add(definition.valueKey);
  if (definition.weightKey) keys.add(definition.weightKey);
  for (const extra of Object.values(definition.numeratorByPlatform ?? {})) {
    if (extra) keys.add(extra);
  }
  return keys;
}

/** Latest Swiggy lag-banner value inside [from, to). Null when none is stored. */
export function latestLagBanner(
  facts: readonly Pick<
    OwnerMetricFact,
    "outletId" | "platform" | "key" | "date" | "value" | "valueBoolean"
  >[],
  outletIds: ReadonlySet<string>,
  from: string,
  to: string,
): boolean | null {
  let latest: { date: string; value: boolean } | undefined;
  for (const fact of facts) {
    if (fact.key !== "lag_banner" || fact.platform !== "swiggy") continue;
    if (!outletIds.has(fact.outletId) || fact.date < from || fact.date >= to) continue;
    const value = fact.valueBoolean ?? (fact.value == null ? null : fact.value !== 0);
    if (value == null) continue;
    if (!latest || fact.date >= latest.date) latest = { date: fact.date, value };
  }
  return latest ? latest.value : null;
}

function latestStoredSwiggyDay(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
): string | null {
  let latest: string | null = null;
  const consider = (date: string) => {
    if (!latest || date > latest) latest = date;
  };
  for (const fact of input.facts) {
    if (fact.platform !== "swiggy" || !included.has(fact.outletId)) continue;
    if (fact.key === "lag_banner") continue;
    consider(fact.date);
  }
  for (const order of input.orders) {
    if (order.platform !== "swiggy" || !included.has(order.outletId)) continue;
    if (order.orderDate) consider(order.orderDate);
  }
  for (const row of input.healthDays ?? []) {
    if (row.platform !== "swiggy" || !included.has(row.outletId)) continue;
    if (row.status === "missing") continue;
    consider(row.date);
  }
  return latest;
}

function lagBanner(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): boolean | null {
  return swiggyWindowLagBanner(
    input.query.platform,
    from,
    to,
    input.today,
    latestStoredSwiggyDay(input, included),
  );
}

function settlementsIn(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
): OwnerMetricsResponse["settlements"] {
  const seen = new Set<string>();
  const rows: OwnerMetricsResponse["settlements"] = [];
  const push = (
    outletId: string,
    platform: MetricPlatform,
    settlementDate: string | null,
    utrLast4: string | null,
  ) => {
    if (!included.has(outletId) || !settlementDate) return;
    if (input.query.platform !== "all" && platform !== input.query.platform) return;
    if (settlementDate < from || settlementDate >= to) return;
    const slot = `${outletId}|${platform}|${settlementDate}|${utrLast4 ?? ""}`;
    if (seen.has(slot)) return;
    seen.add(slot);
    rows.push({ outletId, platform, settlementDate, utrLast4 });
  };
  for (const order of input.orders) {
    if (order.settlementStatus !== "settled") continue;
    push(order.outletId, order.platform, order.settlementDate, order.utrLast4);
  }
  for (const cycle of input.cycles) {
    if (cycle.settlementStatus !== "settled") continue;
    push(cycle.outletId, cycle.platform, cycle.settlementDate, cycle.utrLast4);
  }
  return rows.sort((a, b) =>
    `${a.settlementDate}|${a.outletId}|${a.platform}`.localeCompare(
      `${b.settlementDate}|${b.outletId}|${b.platform}`,
    ),
  );
}

function categoriesIn(
  input: OwnerMetricsInput,
  query: OwnerMetricsQuery,
  included: ReadonlySet<string>,
): OwnerMetricsResponse["categories"] {
  if (query.platform === "zomato") return [];
  const groups = new Map<
    string,
    { orders: number; grossSalesPaise: number; netPayoutPaise: number }
  >();
  for (const order of input.orders) {
    if (order.platform !== "swiggy" || !included.has(order.outletId)) continue;
    const date = query.basis === "settlement_date" ? order.settlementDate : order.orderDate;
    if (!date || date < query.from || date >= query.to) continue;
    if (query.basis === "settlement_date" && order.settlementStatus !== "settled") continue;
    const category = categoryLabel(order.category);
    const group = groups.get(category) ?? { orders: 0, grossSalesPaise: 0, netPayoutPaise: 0 };
    group.orders += 1;
    group.grossSalesPaise += knownAmount(order, "grossSalesPaise");
    group.netPayoutPaise += knownAmount(order, "netPayoutPaise");
    groups.set(category, group);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([category, group]) => ({ platform: "swiggy" as const, category, ...group }));
}

function categoryLabel(value: string | null): string {
  const text = value?.trim().toLowerCase() ?? "";
  if (text.includes("train")) return "train";
  if (text.includes("toing")) return "toing";
  return text || "other";
}

function partialNote(
  outlets: OwnerMetricsResponse["outlets"],
  likeForLike: boolean,
): string | null {
  const partial = outlets.filter((outlet) => outlet.partial);
  if (partial.length === 0) return null;
  const sentences = partial.map(
    (outlet) => `${outlet.name} has no data on ${listDates(outlet.partialDates)}.`,
  );
  if (likeForLike) sentences.push(LIKE_FOR_LIKE_NOTE);
  return sentences.join(" ");
}

function listDates(dates: readonly string[]): string {
  if (dates.length <= 8) return dates.join(", ");
  return `${dates.length} days, from ${dates[0]} through ${dates[dates.length - 1]}`;
}

export function bucketRanges(
  from: string,
  to: string,
  grain: OwnerGrain,
): Array<{ from: string; to: string }> {
  const buckets: Array<{ from: string; to: string }> = [];
  let cursor = from;
  while (cursor < to) {
    const start = bucketStart(cursor, grain);
    const end =
      grain === "day"
        ? addIsoDays(cursor, 1)
        : grain === "month"
          ? monthAfter(start)
          : addIsoDays(start, 7);
    const clippedFrom = start < from ? from : start;
    const clippedTo = end > to ? to : end;
    buckets.push({ from: clippedFrom, to: clippedTo });
    cursor = end > cursor ? end : addIsoDays(cursor, 1);
    if (cursor <= clippedFrom) cursor = addIsoDays(clippedFrom, 1);
  }
  return buckets;
}

function bucketStart(day: string, grain: OwnerGrain): string {
  if (grain === "day") return day;
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  const weekday = isoWeekday(day);
  if (grain === "week_mon_sun") return addIsoDays(day, weekday === 0 ? -6 : 1 - weekday);
  return addIsoDays(day, -weekday);
}

function monthAfter(first: string): string {
  const [year, month] = first.split("-").map(Number);
  const nextMonth = (month ?? 1) + 1;
  if (nextMonth === 13) return `${(year ?? 0) + 1}-01-01`;
  return `${year}-${String(nextMonth).padStart(2, "0")}-01`;
}

function platformsForKey(
  input: OwnerMetricsInput,
  key: string,
  platforms: readonly MetricPlatform[],
) {
  const described = describeKey(key);
  if (!described) return platforms;
  if (input.query.platform !== "all") return [input.query.platform];
  const published = described.platforms.filter((platform) => platforms.includes(platform));
  return published.length > 0 ? published : platforms;
}

interface KeyShape {
  unit: OwnerMetricValue["unit"];
  kind: AggregationKind;
  accuracy: MetricAccuracy;
  crossPlatform: boolean;
  platforms: readonly MetricPlatform[];
}

function describeKey(key: string): KeyShape | undefined {
  const definition = metricDefinition(key);
  if (definition) return definition;
  const derived: Record<string, KeyShape> = {
    effective_discount_pct: ratioShape(false),
    ads_pct: ratioShape(false),
    payout_pct: ratioShape(false),
    burn_pct: ratioShape(false),
    ops_aov_paise: {
      unit: "paise",
      kind: "ratio",
      accuracy: "exact",
      crossPlatform: false,
      platforms: ["zomato", "swiggy"],
    },
    gross_aov_paise: {
      unit: "paise",
      kind: "ratio",
      accuracy: "exact",
      crossPlatform: false,
      platforms: ["zomato", "swiggy"],
    },
    fees_incl_gst_paise: {
      unit: "paise",
      kind: "sum",
      accuracy: "exact",
      crossPlatform: false,
      platforms: ["zomato", "swiggy"],
    },
    charges_pct: ratioShape(false),
    commission_pct: ratioShape(false),
    avg_discount_per_order_paise: rebuiltShape("paise"),
    ad_days: rebuiltShape("count"),
    avg_ad_spend_per_ad_day_paise: rebuiltShape("paise"),
    ad_day_sales_paise: rebuiltShape("paise"),
    non_ad_day_sales_paise: rebuiltShape("paise"),
    weekday_sales_paise: { ...rebuiltShape("paise"), kind: "sum" },
    weekend_sales_paise: { ...rebuiltShape("paise"), kind: "sum" },
  };
  return derived[key];
}

/** Rebuilt per platform from day facts; never added across outlets or platforms. */
function rebuiltShape(unit: OwnerMetricValue["unit"]): KeyShape {
  return {
    unit,
    kind: "ratio",
    accuracy: "exact",
    crossPlatform: false,
    platforms: ["zomato", "swiggy"],
  };
}

function ratioShape(crossPlatform: boolean): KeyShape {
  return {
    unit: "pct",
    kind: "ratio",
    accuracy: "exact",
    crossPlatform,
    platforms: ["zomato", "swiggy"],
  };
}

function indexRollup(rollup: { values: RollupValue[] }): Map<string, RollupValue> {
  return new Map(rollup.values.map((value) => [value.key, value]));
}

function fromRollup(value: RollupValue, expectedDays: number): OwnerMetricValue {
  return {
    key: value.key,
    platform: value.platform === "combined" ? "all" : value.platform,
    unit: value.unit,
    kind: value.kind,
    accuracy: value.accuracy,
    value: value.value,
    status: value.status,
    reason: value.reason,
    coverageDays: value.coverageDays,
    expectedDays: value.expectedDays || expectedDays,
    missingDates: value.missingDays,
    updatingDates: [],
    partialDates: value.partialDays,
    provisional: false,
    restated: false,
    health: "fresh",
  };
}

function okValue(
  key: string,
  platform: OwnerPlatform,
  unit: OwnerMetricValue["unit"],
  kind: AggregationKind,
  accuracy: MetricAccuracy,
  value: number | null,
  expectedDays: number,
  missingDates: string[],
  extra?: { reason?: string; code?: string },
): OwnerMetricValue {
  return {
    key,
    platform,
    unit,
    kind,
    accuracy,
    value,
    status: "ok",
    reason: extra?.reason,
    ...(extra?.code ? { code: extra.code } : {}),
    coverageDays: expectedDays - missingDates.length,
    expectedDays,
    missingDates,
    updatingDates: [],
    partialDates: [],
    provisional: false,
    restated: false,
    health: "fresh",
  };
}

function unavailable(
  key: string,
  platform: OwnerPlatform,
  reason: string,
  expectedDays: number,
): OwnerMetricValue {
  const described = describeKey(key);
  return {
    key,
    platform,
    unit: described?.unit ?? "count",
    kind: described?.kind ?? "sum",
    accuracy: described?.accuracy ?? "exact",
    value: null,
    status: "not_available",
    reason,
    coverageDays: 0,
    expectedDays,
    missingDates: [],
    updatingDates: [],
    partialDates: [],
    provisional: false,
    restated: false,
    health: "missing",
  };
}

function sumOrderKey(
  orders: readonly OwnerOrderFact[],
  key: (typeof ORDER_SUM_KEYS)[number],
): number {
  if (key === "payout_orders") return orders.length;
  const name = ORDER_AMOUNT_FIELD[key as keyof typeof ORDER_AMOUNT_FIELD];
  return orders.reduce((total, order) => total + order[name], 0);
}

function toRollup(
  platform: MetricPlatform,
  key: string,
  periodStart: string,
  periodEnd: string,
  value: number,
  granularity: string,
): RollupFact {
  return { key, platform, granularity, periodStart, periodEnd, value, rowRole: "fact" };
}

function slotOf(platform: string, date: string, key: string): string {
  return `${platform}|${date}|${key}`;
}

function overlaps(from: string, to: string, start: string, end: string): boolean {
  return from < end && to > start;
}

function portalRollup(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  from: string,
  to: string,
): AdsPortalRollup | null {
  const rows = (input.adsPortalDays ?? []).filter(
    (row) => included.has(row.outletId) && row.date >= from && row.date < to,
  );
  if (rows.length === 0) return null;
  return rollupAdsPortal(rows);
}

function factSum(
  input: OwnerMetricsInput,
  outletId: string,
  platform: MetricPlatform,
  key: string,
  from: string,
  to: string,
): number | null {
  let total = 0;
  let seen = false;
  for (const fact of input.facts) {
    if (
      fact.outletId !== outletId ||
      fact.platform !== platform ||
      fact.key !== key ||
      fact.date < from ||
      fact.date >= to ||
      fact.value == null
    ) {
      continue;
    }
    total += fact.value;
    seen = true;
  }
  return seen ? total : null;
}

function ratingAcrossOutlets(
  input: OwnerMetricsInput,
  from: string,
  to: string,
  included: ReadonlySet<string>,
  platform: MetricPlatform,
  days: readonly string[],
): OwnerMetricValue {
  const rows: Array<{ rating: number; weight: number | null }> = [];
  for (const outletId of included) {
    const snapshotSum = factSum(input, outletId, platform, "rating_snapshot_sum", from, to);
    const snapshotDays = factSum(input, outletId, platform, "rating_snapshot_days", from, to);
    const rating =
      snapshotSum != null && snapshotDays != null && snapshotDays > 0
        ? snapshotSum / snapshotDays
        : factSum(input, outletId, platform, "rating", from, to) == null
          ? null
          : averageFact(input, outletId, platform, "rating", from, to);
    if (rating == null) continue;
    rows.push({
      rating,
      weight: factSum(input, outletId, platform, "rated_orders", from, to),
    });
  }
  if (rows.length === 0) {
    return unavailable("rating", platform, SNAPSHOT_OUTLET, days.length);
  }
  const min = Math.min(...rows.map((row) => row.rating));
  const max = Math.max(...rows.map((row) => row.rating));
  const range = min === max ? min.toFixed(1) : `${formatRating(min)} – ${formatRating(max)}`;
  const weighted = rows.every((row) => row.weight != null && row.weight > 0);
  if (weighted) {
    const weight = rows.reduce((sum, row) => sum + (row.weight ?? 0), 0);
    const value = rows.reduce((sum, row) => sum + row.rating * (row.weight ?? 0), 0) / weight;
    return okValue("rating", platform, "decimal", "snapshot_mean", "exact", value, days.length, []);
  }
  return unavailable("rating", platform, `Shown per outlet (${range}).`, days.length);
}

function averageFact(
  input: OwnerMetricsInput,
  outletId: string,
  platform: MetricPlatform,
  key: string,
  from: string,
  to: string,
): number | null {
  let total = 0;
  let count = 0;
  for (const fact of input.facts) {
    if (
      fact.outletId !== outletId ||
      fact.platform !== platform ||
      fact.key !== key ||
      fact.date < from ||
      fact.date >= to ||
      fact.value == null
    ) {
      continue;
    }
    total += fact.value;
    count += 1;
  }
  return count > 0 ? total / count : null;
}

function formatRating(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

function applyBothWindowLikeForLike(
  input: OwnerMetricsInput,
  platforms: readonly MetricPlatform[],
  included: Set<string>,
  selected: OwnerMetricsResponse["outlets"],
): Set<string> {
  if (!input.query.likeForLike || !input.query.compare) return included;
  const range = ownerCompareRange(input.query);
  if (!range) return included;
  const kept = new Set(
    [...included].filter(
      (id) =>
        presentInWindow(input, id, platforms, input.query.from, input.query.to) &&
        presentInWindow(input, id, platforms, range.from, range.to),
    ),
  );
  for (const outlet of selected) {
    if (!kept.has(outlet.id)) outlet.included = false;
  }
  return kept;
}

function presentInWindow(
  input: OwnerMetricsInput,
  outletId: string,
  platforms: readonly MetricPlatform[],
  from: string,
  to: string,
): boolean {
  for (const fact of input.facts) {
    if (
      fact.outletId === outletId &&
      platforms.includes(fact.platform) &&
      fact.date >= from &&
      fact.date < to
    ) {
      return true;
    }
  }
  for (const order of input.orders) {
    if (
      order.outletId === outletId &&
      platforms.includes(order.platform) &&
      order.orderDate >= from &&
      order.orderDate < to
    ) {
      return true;
    }
  }
  for (const fetch of input.fetches) {
    if (
      fetch.outletId === outletId &&
      platforms.includes(fetch.platform) &&
      fetch.from < to &&
      fetch.to > from
    ) {
      return true;
    }
  }
  for (const cycle of input.cycles) {
    if (
      cycle.outletId === outletId &&
      platforms.includes(cycle.platform) &&
      cycle.from < to &&
      cycle.to > from
    ) {
      return true;
    }
  }
  return false;
}

function metricDeltas(
  current: readonly OwnerMetricValue[],
  comparison: readonly OwnerMetricValue[],
  includedCount: number,
  /** When true, a new part (a mid-range outlet, like-for-like off) may contribute its current amount to a parent total that does have a comparison. The change figure itself stays null. */
  newPartContributes = false,
): OwnerMetricDelta[] {
  return current.map((row) => {
    const prior =
      comparison.find((value) => value.key === row.key && value.platform === row.platform) ?? null;
    const now = row.value;
    // A period with no data at all is not zero: it has no figure, so there is no change to show.
    const then = prior && prior.status === "ok" && prior.coverageDays > 0 ? prior.value : null;
    const hasNow = now != null;
    const hasThen = then != null;
    const delta = hasNow && hasThen ? now - then : null;
    const deltaPct = hasNow && hasThen && then !== 0 ? (now - then) / then : null;
    const summable = canSumAcrossDays(row.key) && row.kind === "sum";
    const contribution =
      !summable || includedCount === 0
        ? null
        : hasThen
          ? delta
          : newPartContributes && hasNow
            ? now
            : null;
    return {
      key: row.key,
      platform: row.platform,
      current: now,
      comparison: then,
      delta,
      deltaPct,
      contribution,
    };
  });
}

function buildBreakdown(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  selected: OwnerMetricsResponse["outlets"],
  compared: OwnerMetricsResponse["compare"],
): OwnerBreakdownRow[] | null {
  const grouping = input.query.breakdown;
  if (!grouping?.length) return null;
  const compareRange = compared ? { from: compared.from, to: compared.to } : null;
  const outer = grouping[0];
  const nested = grouping[1];
  if (outer === "outlet") {
    return selected
      .filter((outlet) => included.has(outlet.id))
      .map((outlet) => {
        const ids = new Set([outlet.id]);
        const row = breakdownRow(input, ids, platforms, compareRange, {
          outletId: outlet.id,
          name: outlet.name,
        });
        if (nested === "platform") {
          row.children = platforms.map((platform) =>
            breakdownRow(input, ids, [platform], compareRange, { platform }),
          );
        }
        return row;
      });
  }
  return platforms.map((platform) => {
    const row = breakdownRow(input, included, [platform], compareRange, { platform });
    if (nested === "outlet") {
      row.children = selected
        .filter((outlet) => included.has(outlet.id))
        .map((outlet) =>
          breakdownRow(input, new Set([outlet.id]), [platform], compareRange, {
            outletId: outlet.id,
            name: outlet.name,
            platform,
          }),
        );
    }
    return row;
  });
}

function breakdownRow(
  input: OwnerMetricsInput,
  included: ReadonlySet<string>,
  platforms: readonly MetricPlatform[],
  compareRange: { from: string; to: string } | null,
  identity: { outletId?: string; name?: string; platform?: OwnerPlatform },
): OwnerBreakdownRow {
  const days = daysBetween(input.query.from, input.query.to);
  const current = readWindow(input, input.query.from, input.query.to, included, platforms, days);
  const comparison = compareRange
    ? readWindow(
        input,
        compareRange.from,
        compareRange.to,
        included,
        platforms,
        daysBetween(compareRange.from, compareRange.to),
      )
    : null;
  return {
    ...identity,
    values: current.values,
    compare: comparison
      ? metricDeltas(current.values, comparison.values, included.size, true)
      : null,
    drivers: rowDrivers(current.values, comparison?.values ?? null, platforms),
  };
}

function pickValue(
  values: readonly OwnerMetricValue[] | null,
  key: string,
  platforms: readonly MetricPlatform[],
): number | null {
  if (!values) return null;
  for (const platform of [...platforms, "all" as const]) {
    const row = values.find((value) => value.key === key && value.platform === platform);
    if (row?.value != null) return row.value;
  }
  return null;
}

function pairDelta(
  current: number | null,
  comparison: number | null,
): { current: number | null; comparison: number | null; delta: number | null } {
  // No comparison figure is no change, never the whole current figure.
  const delta = current != null && comparison != null ? current - comparison : null;
  return { current, comparison, delta };
}

function rowDrivers(
  current: readonly OwnerMetricValue[],
  comparison: readonly OwnerMetricValue[] | null,
  platforms: readonly MetricPlatform[],
): OwnerBreakdownDrivers {
  const salesKey =
    platforms.length === 1 && platforms[0] === "swiggy"
      ? "swiggy_net_sales_paise"
      : "ops_sales_paise";
  let salesNow = pickValue(current, salesKey, platforms);
  if (salesNow == null) salesNow = pickValue(current, "gross_sales_paise", platforms);
  let salesThen = pickValue(comparison, salesKey, platforms);
  if (salesThen == null) salesThen = pickValue(comparison, "gross_sales_paise", platforms);
  const ordersNow = pickValue(current, "delivered_orders", platforms);
  const ordersThen = pickValue(comparison, "delivered_orders", platforms);
  const aovNow =
    pickValue(current, "aov_paise", platforms) ??
    (salesNow != null && ordersNow != null && ordersNow !== 0 ? salesNow / ordersNow : null);
  const aovThen =
    pickValue(comparison, "aov_paise", platforms) ??
    (salesThen != null && ordersThen != null && ordersThen !== 0 ? salesThen / ordersThen : null);
  const ordersEffect =
    ordersNow != null && ordersThen != null && aovThen != null
      ? (ordersNow - ordersThen) * aovThen
      : null;
  const aovEffect =
    aovNow != null && aovThen != null && ordersNow != null ? (aovNow - aovThen) * ordersNow : null;
  const sales =
    salesNow != null || salesThen != null
      ? {
          ...pairDelta(salesNow, salesThen),
          ordersEffectPaise: ordersEffect,
          aovEffectPaise: aovEffect,
        }
      : null;
  const online = pairDelta(
    pickValue(current, "online_pct", platforms),
    pickValue(comparison, "online_pct", platforms),
  );
  const offlineHours = pairDelta(
    pickValue(current, "offline_time_hours", platforms),
    pickValue(comparison, "offline_time_hours", platforms),
  );
  const offlineMins =
    offlineHours.current != null || offlineHours.comparison != null
      ? {
          current: offlineHours.current != null ? offlineHours.current * 60 : null,
          comparison: offlineHours.comparison != null ? offlineHours.comparison * 60 : null,
          delta: offlineHours.delta != null ? offlineHours.delta * 60 : null,
        }
      : null;
  const rating = pairDelta(
    pickValue(current, "rating", platforms),
    pickValue(comparison, "rating", platforms),
  );
  const ads = pairDelta(
    pickValue(current, "ad_spend_paise", platforms),
    pickValue(comparison, "ad_spend_paise", platforms),
  );
  const discount = pairDelta(
    pickValue(current, "discount_paise", platforms),
    pickValue(comparison, "discount_paise", platforms),
  );
  const present = (pair: { current: number | null; comparison: number | null }) =>
    pair.current != null || pair.comparison != null;
  return {
    salesPaise: sales,
    onlinePct: present(online) ? online : null,
    offlineMins,
    rating: present(rating) ? rating : null,
    adSpendPaise: present(ads) ? ads : null,
    discountPaise: present(discount) ? discount : null,
  };
}
