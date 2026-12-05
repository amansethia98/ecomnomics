import { addIsoDays, daysBetween, isoWeekday } from "./metric-dates.js";
import type {
  AggregationKind,
  MetricAccuracy,
  MetricGranularity,
  MetricKey,
  MetricPlatform,
  MetricUnit,
} from "./metric-dictionary.js";
import {
  CROSS_PLATFORM_KEYS,
  METRIC_KEYS,
  metricDefinition,
  requireMetric,
  resolveCheck,
} from "./metric-dictionary.js";
import type {
  PayoutAdjustmentFact,
  PayoutCycleFact,
  PayoutGap,
  PayoutOrderFact,
} from "./payout-read.js";
import { NOT_SETTLEMENT_FIGURE, readPayoutWindow } from "./payout-read.js";

export interface RollupFact {
  key: string;
  platform: MetricPlatform;
  granularity: string;
  periodStart: string;
  periodEnd: string;
  value: number | null;
  rowRole: "fact" | "platform_check";
}

export interface RollupQuery {
  platform: MetricPlatform | "combined";
  /** Inclusive ISO date. */
  from: string;
  /** Exclusive ISO date. */
  to: string;
  /** ISO date used to mark the 7-day re-fetch window as provisional. */
  today: string;
  basis: "order_date" | "settlement_date";
  /** When set, only these keys are rolled. Omitted rolls the whole dictionary. */
  keys?: readonly string[];
}

export interface RollupValue {
  key: string;
  platform: MetricPlatform | "combined";
  unit: MetricUnit;
  kind: AggregationKind;
  accuracy: MetricAccuracy;
  value: number | null;
  status: "ok" | "not_available";
  reason?: string;
  coverageDays: number;
  expectedDays: number;
  missingDays: string[];
  partialDays: string[];
  asOf?: string;
  /** True when the value is a stored platform window, not a rollup of days. */
  windowMatch: boolean;
}

export interface MetricRollup {
  basis: "order_date" | "settlement_date";
  from: string;
  to: string;
  provisional: boolean;
  values: RollupValue[];
  /** Set when this outlet has payout orders. Explains the settlement and order-date gap. */
  gap?: PayoutGap;
}

export interface PayoutRollupInput {
  orders: readonly PayoutOrderFact[];
  adjustments: readonly PayoutAdjustmentFact[];
  cycles: readonly PayoutCycleFact[];
}

const NOT_COMBINED = "This figure is not combined across platforms.";
const NOT_WINDOW =
  "Not available for this date range. The platform only publishes this figure for a matching day, week, or month.";
const NOT_SETTLEMENT = "Settlement-date totals need payout orders, which are not stored yet.";
const NOT_DISTINCT = "Distinct customers are counted from payout orders, which are not stored yet.";
const NOT_HOURS =
  "Online percentage needs each day's scheduled hours. No platform figure is stored for this exact window.";

interface DayIndex {
  days: string[];
  /** platform, date, key → fact value. Missing means no row. */
  facts: Map<string, number | null>;
  /** Day-grain platform checks, such as a daily online percentage. */
  dayChecks: Map<string, number | null>;
  /** Exact [from, to) rows, facts and platform checks. */
  window: RollupFact[];
}

export function rollupMetrics(
  rows: readonly RollupFact[],
  query: RollupQuery,
  payout?: PayoutRollupInput,
): MetricRollup {
  const days = daysBetween(query.from, query.to);
  const provisional =
    query.to > addIsoDays(query.today, -7) && query.from < addIsoDays(query.today, 1);
  if (query.basis === "settlement_date") {
    return applyPayout(
      {
        basis: query.basis,
        from: query.from,
        to: query.to,
        provisional,
        values: settlementValues(query.platform, days),
      },
      query,
      payout,
    );
  }
  const index = indexFacts(rows, query.from, query.to, days);
  if (payout) writePayoutOrderDays(index, query, payout);
  const platform = query.platform;
  const wanted = query.keys ? new Set(query.keys) : undefined;
  const keep = (key: string) => wanted == null || wanted.has(key);
  const values =
    platform === "combined"
      ? CROSS_PLATFORM_KEYS.filter((key) => keep(key)).map((key) => combinedSum(key, index))
      : METRIC_KEYS.filter(
          (key) => keep(key) && requireMetric(key).platforms.includes(platform),
        ).map((key) => rollOne(key, platform, index));
  if (
    platform !== "combined" &&
    DERIVED_RATIOS.some((item) => keep(item.key) || keep("burn_pct") || keep("fees_incl_gst_paise"))
  ) {
    values.push(...derivedPayouts(platform, index).filter((value) => keep(value.key)));
  }
  if (platform !== "combined" && DERIVED_FIGURE_KEYS.some((key) => keep(key))) {
    values.push(...derivedFigures(platform, index).filter((value) => keep(value.key)));
  }
  return applyPayout(
    { basis: query.basis, from: query.from, to: query.to, provisional, values },
    query,
    payout,
  );
}

function applyPayout(
  rollup: MetricRollup,
  query: RollupQuery,
  payout: PayoutRollupInput | undefined,
): MetricRollup {
  if (!payout) return rollup;
  if (query.basis !== "settlement_date" && !payoutCoversWindow(payout, query)) return rollup;
  const read = readPayoutWindow({
    platform: query.platform,
    basis: query.basis,
    from: query.from,
    to: query.to,
    orders: payout.orders,
    adjustments: payout.adjustments,
    cycles: payout.cycles,
  });
  const byKey = new Map(read.values.map((value) => [value.key, value]));
  if (query.basis !== "settlement_date") return overlayPayoutExtras(rollup, query, read, byKey);
  const values = rollup.values.map((value) => {
    const next = byKey.get(value.key);
    if (!next) {
      if (query.basis !== "settlement_date") return value;
      return {
        ...value,
        value: null,
        status: "not_available" as const,
        reason: NOT_SETTLEMENT_FIGURE,
        coverageDays: 0,
        missingDays: [],
        windowMatch: false,
      };
    }
    if (next.status === "not_available") {
      return {
        ...value,
        value: null,
        status: "not_available" as const,
        reason: next.reason,
        coverageDays: 0,
        missingDays: [],
        windowMatch: false,
      };
    }
    return {
      ...value,
      value: next.value,
      status: "ok" as const,
      reason: undefined,
      coverageDays: value.expectedDays,
      missingDays: [],
      windowMatch: false,
    };
  });
  appendCustomers(values, byKey.get("unique_customers"), query, rollup);
  return {
    ...rollup,
    provisional: rollup.provisional || read.provisional,
    values,
    gap: read.gap,
  };
}

function overlayPayoutExtras(
  rollup: MetricRollup,
  query: RollupQuery,
  read: ReturnType<typeof readPayoutWindow>,
  byKey: Map<string, ReturnType<typeof readPayoutWindow>["values"][number]>,
): MetricRollup {
  const extra = new Set(["platform_net_payout_paise", "paid_amount_paise", "unique_customers"]);
  const values = rollup.values.map((value) => {
    if (!extra.has(value.key)) return value;
    return payoutValue(value, byKey.get(value.key));
  });
  appendCustomers(values, byKey.get("unique_customers"), query, rollup);
  return {
    ...rollup,
    provisional: rollup.provisional || read.provisional,
    values,
    gap: read.gap,
  };
}

function payoutValue(
  value: MetricRollup["values"][number],
  next: ReturnType<typeof readPayoutWindow>["values"][number] | undefined,
): MetricRollup["values"][number] {
  if (!next) return value;
  if (next.status === "not_available") {
    return {
      ...value,
      value: null,
      status: "not_available",
      reason: next.reason,
      coverageDays: 0,
      missingDays: [],
      windowMatch: false,
    };
  }
  return {
    ...value,
    value: next.value,
    status: "ok",
    reason: undefined,
    coverageDays: value.expectedDays,
    missingDays: [],
    windowMatch: false,
  };
}

function appendCustomers(
  values: MetricRollup["values"],
  customers: ReturnType<typeof readPayoutWindow>["values"][number] | undefined,
  query: RollupQuery,
  rollup: MetricRollup,
): void {
  if (!customers || values.some((value) => value.key === "unique_customers")) return;
  const known = customers.status === "ok";
  values.push({
    key: "unique_customers",
    platform: query.platform,
    unit: "count",
    kind: "distinct",
    accuracy: "exact",
    value: known ? customers.value : null,
    status: known ? "ok" : "not_available",
    reason: customers.reason,
    coverageDays: known ? (rollup.values[0]?.expectedDays ?? 0) : 0,
    expectedDays: rollup.values[0]?.expectedDays ?? 0,
    missingDays: [],
    partialDays: [],
    windowMatch: false,
  });
}

function payoutCoversWindow(payout: PayoutRollupInput, query: RollupQuery): boolean {
  const platforms: MetricPlatform[] =
    query.platform === "combined" ? ["zomato", "swiggy"] : [query.platform];
  if (
    payout.orders.some(
      (order) =>
        platforms.includes(order.platform) &&
        order.orderDate >= query.from &&
        order.orderDate < query.to,
    )
  ) {
    return true;
  }
  return payout.adjustments.some((row) => {
    if (!platforms.includes(row.platform)) return false;
    return daysBetween(row.periodFrom, row.periodTo).some(
      (day) => day >= query.from && day < query.to,
    );
  });
}

function writePayoutOrderDays(
  index: DayIndex,
  query: RollupQuery,
  payout: PayoutRollupInput,
): void {
  const platforms: MetricPlatform[] =
    query.platform === "combined" ? ["zomato", "swiggy"] : [query.platform];
  const days = new Set(index.days);
  for (const platform of platforms) {
    const grouped = new Map<string, PayoutOrderFact[]>();
    for (const order of payout.orders) {
      if (order.platform !== platform || !days.has(order.orderDate)) continue;
      const list = grouped.get(order.orderDate) ?? [];
      list.push(order);
      grouped.set(order.orderDate, list);
    }
    for (const [day, orders] of grouped) {
      const put = (key: string, value: number) => {
        index.facts.set(`${platform}\t${day}\t${key}`, value);
      };
      put(
        "gross_sales_paise",
        orders.reduce((total, order) => total + order.grossSalesPaise, 0),
      );
      put(
        "discount_paise",
        orders.reduce((total, order) => total + order.discountPaise, 0),
      );
      put(
        "cv_paise",
        orders.reduce((total, order) => total + order.cvPaise, 0),
      );
      put(
        "commission_paise",
        orders.reduce((total, order) => total + order.commissionPaise, 0),
      );
      put(
        "platform_fees_paise",
        orders.reduce((total, order) => total + order.platformFeesPaise, 0),
      );
      put(
        "taxes_paise",
        orders.reduce((total, order) => total + order.taxesPaise, 0),
      );
      put(
        "tds_paise",
        orders.reduce((total, order) => total + order.tdsPaise, 0),
      );
      put(
        "tcs_paise",
        orders.reduce((total, order) => total + order.tcsPaise, 0),
      );
      put(
        "gst_collected_paise",
        orders.reduce((total, order) => total + order.gstCollectedPaise, 0),
      );
      put(
        "complaints_cancellation_charges_paise",
        orders.reduce((total, order) => total + order.complaintsCancellationChargesPaise, 0),
      );
      put(
        "net_payout_paise",
        orders.reduce((total, order) => total + order.netPayoutPaise, 0),
      );
      put("payout_orders", orders.length);
    }
    const adsDays = new Set<string>();
    for (const row of payout.adjustments) {
      if (
        row.platform !== platform ||
        !/\b(ads?|advertis\w*|cpc|sponsored)\b|growth|investment/i.test(row.type)
      ) {
        continue;
      }
      const period = daysBetween(row.periodFrom, row.periodTo);
      if (period.length === 0) continue;
      const base = Math.trunc(row.amountPaise / period.length);
      let remainder = row.amountPaise - base * period.length;
      for (const day of period) {
        let share = base;
        if (remainder > 0) {
          share += 1;
          remainder -= 1;
        } else if (remainder < 0) {
          share -= 1;
          remainder += 1;
        }
        if (!days.has(day)) continue;
        const slot = `${platform}\t${day}\tad_spend_paise`;
        const previous = adsDays.has(slot) ? (index.facts.get(slot) ?? 0) : 0;
        index.facts.set(slot, (previous ?? 0) + share);
        adsDays.add(slot);
      }
    }
  }
}

function indexFacts(
  rows: readonly RollupFact[],
  from: string,
  to: string,
  days: string[],
): DayIndex {
  const facts = new Map<string, number | null>();
  const dayChecks = new Map<string, number | null>();
  const window: RollupFact[] = [];
  const daySet = new Set(days);
  for (const row of rows) {
    if (row.periodStart === from && row.periodEnd === to) window.push(row);
    if (row.granularity !== "day" || !daySet.has(row.periodStart)) continue;
    const slot = `${row.platform}\t${row.periodStart}\t${row.key}`;
    if (row.rowRole === "fact") facts.set(slot, row.value);
    else if (row.rowRole === "platform_check") dayChecks.set(slot, row.value);
  }
  return { days, facts, dayChecks, window };
}

function fact(
  index: DayIndex,
  platform: MetricPlatform,
  day: string,
  key: string,
): number | null | undefined {
  const slot = `${platform}\t${day}\t${key}`;
  return index.facts.has(slot) ? index.facts.get(slot) : undefined;
}

function rollOne(key: MetricKey, platform: MetricPlatform, index: DayIndex): RollupValue {
  const definition = requireMetric(key);
  const base = shell(
    key,
    platform,
    definition.unit,
    definition.kind,
    definition.accuracy,
    index.days,
  );
  if (definition.kind === "platform_only") return exactOnly(base, index, platform, key, NOT_WINDOW);
  if (definition.kind === "distinct") return exactOnly(base, index, platform, key, NOT_DISTINCT);
  if (definition.kind === "snapshot_latest")
    return latest(base, index, platform, key, definition.skipZero === true);
  if (definition.kind === "snapshot_mean" || definition.kind === "weighted_avg") {
    return weighted(base, index, platform, key);
  }
  if (definition.kind === "ratio") return ratio(base, index, platform, key);
  return sum(base, index, platform, key);
}

function sum(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  key: string,
): RollupValue {
  let total = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const value = fact(index, platform, day, key);
    if (value == null) missing.push(day);
    else {
      total += value;
      covered += 1;
    }
  }
  return {
    ...base,
    value: covered === 0 ? null : round4(total),
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

function ratio(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  key: MetricKey,
): RollupValue {
  const definition = requireMetric(key);
  if (definition.formula === "zomato_ads_roi") return adsRoi(base, index, platform);
  const numerator = definition.numeratorByPlatform?.[platform] ?? definition.numeratorKey;
  const denominator = definition.denominatorKey;
  if (!numerator || !denominator) {
    return { ...base, status: "not_available", reason: "This rate has no stored parts." };
  }
  return divideParts(base, index, platform, numerator, denominator, definition.presentAs === "pct");
}

function divideParts(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  numerator: string,
  denominator: string,
  asPct: boolean,
): RollupValue {
  let num = 0;
  let den = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const left = fact(index, platform, day, numerator);
    const right = fact(index, platform, day, denominator);
    if (left == null || right == null) missing.push(day);
    else {
      num += left;
      den += right;
      covered += 1;
    }
  }
  if (covered === 0 || den === 0) {
    return { ...base, value: null, missingDays: missing, coverageDays: covered, status: "ok" };
  }
  const value = asPct ? (num / den) * 100 : num / den;
  return {
    ...base,
    value: round4(value),
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

function adsRoi(base: RollupValue, index: DayIndex, platform: MetricPlatform): RollupValue {
  let sales = 0;
  let spend = 0;
  let adjustment = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const adSales = fact(index, platform, day, "ads_sales_paise");
    const discount = fact(index, platform, day, "discount_paise");
    const orders = fact(index, platform, day, "ad_orders");
    const adSpend = fact(index, platform, day, "ad_spend_paise");
    const delivered = fact(index, platform, day, "delivered_orders");
    if (
      adSales == null ||
      discount == null ||
      orders == null ||
      adSpend == null ||
      delivered == null
    ) {
      missing.push(day);
      continue;
    }
    sales += adSales;
    spend += adSpend;
    adjustment += delivered === 0 ? 0 : (discount * orders) / delivered;
    covered += 1;
  }
  if (covered === 0 || spend === 0) {
    return { ...base, value: null, missingDays: missing, coverageDays: covered, status: "ok" };
  }
  return {
    ...base,
    value: round4((sales + adjustment) / spend),
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

function weighted(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  key: MetricKey,
): RollupValue {
  const definition = requireMetric(key);
  const valueKey = definition.valueKey;
  const weightKey = definition.weightKey;
  if (key === "online_pct") return onlinePercent(base, index, platform);
  if (!valueKey || !weightKey) return exactOnly(base, index, platform, key, NOT_WINDOW);
  const divided = divideParts(
    base,
    index,
    platform,
    valueKey,
    weightKey,
    definition.presentAs === "pct",
  );
  return divided.value != null ? divided : exactOnly(divided, index, platform, key, NOT_WINDOW);
}

function dailyCheck(
  index: DayIndex,
  platform: MetricPlatform,
  day: string,
  key: string,
): number | null | undefined {
  const slot = `${platform}\t${day}\t${key}`;
  return index.dayChecks.has(slot) ? index.dayChecks.get(slot) : undefined;
}

/** Hours when every covered day has them. A day without hours counts as weight 1. */
function onlinePercent(base: RollupValue, index: DayIndex, platform: MetricPlatform): RollupValue {
  let weighted = 0;
  let weight = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const hours = fact(index, platform, day, "scheduled_hours");
    const online = fact(index, platform, day, "online_hours");
    if (hours != null && hours > 0 && online != null) {
      weighted += online * 100;
      weight += hours;
      covered += 1;
      continue;
    }
    const pct =
      fact(index, platform, day, "online_pct") ?? dailyCheck(index, platform, day, "online_pct");
    if (pct != null) {
      weighted += pct;
      weight += 1;
      covered += 1;
      continue;
    }
    missing.push(day);
  }
  if (covered === 0 || weight === 0) {
    const fallback = exactOnly(base, index, platform, "online_pct", NOT_HOURS, true);
    return fallback.windowMatch ? fallback : { ...fallback, reason: NOT_HOURS };
  }
  return {
    ...base,
    value: round4(weighted / weight),
    accuracy: "approx",
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

function latest(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  key: string,
  skipZero: boolean,
): RollupValue {
  const missing: string[] = [];
  let found: { day: string; value: number } | undefined;
  for (const day of [...index.days].reverse()) {
    const value = fact(index, platform, day, key);
    const usable = value != null && !(skipZero && value === 0);
    if (!usable) missing.push(day);
    else if (!found) found = { day, value };
  }
  missing.reverse();
  if (found) {
    return {
      ...base,
      value: found.value,
      asOf: found.day,
      coverageDays: index.days.length - missing.length,
      missingDays: missing,
      status: "ok",
    };
  }
  return exactOnly({ ...base, missingDays: missing }, index, platform, key, NOT_WINDOW);
}

function exactOnly(
  base: RollupValue,
  index: DayIndex,
  platform: MetricPlatform,
  key: string,
  reason: string,
  allowCheck = false,
): RollupValue {
  const stored = index.window.find(
    (row) =>
      row.platform === platform && row.key === key && row.value != null && row.rowRole === "fact",
  );
  const check = allowCheck
    ? index.window.find(
        (row) =>
          row.platform === platform &&
          row.key === key &&
          row.value != null &&
          row.rowRole === "platform_check",
      )
    : undefined;
  const match = stored ?? check;
  if (!match || match.value == null) {
    return { ...base, value: null, status: "not_available", reason, windowMatch: false };
  }
  const definition = metricDefinition(key);
  return {
    ...base,
    value: match.value,
    asOf: definition?.kind === "snapshot_latest" ? addIsoDays(match.periodEnd, -1) : undefined,
    coverageDays: base.expectedDays,
    missingDays: [],
    status: "ok",
    windowMatch: true,
  };
}

function combinedSum(key: MetricKey, index: DayIndex): RollupValue {
  const definition = requireMetric(key);
  const base = shell(key, "combined", definition.unit, "sum", definition.accuracy, index.days);
  if (definition.kind !== "sum") {
    return { ...base, status: "not_available", reason: NOT_COMBINED };
  }
  let total = 0;
  let any = false;
  const missing: string[] = [];
  const partial: string[] = [];
  let covered = 0;
  for (const day of index.days) {
    const zomato = fact(index, "zomato", day, key);
    const swiggy = fact(index, "swiggy", day, key);
    if (zomato == null && swiggy == null) missing.push(day);
    else {
      if (zomato == null || swiggy == null) partial.push(day);
      else covered += 1;
      total += (zomato ?? 0) + (swiggy ?? 0);
      any = true;
    }
  }
  if (!any) return { ...base, missingDays: missing, status: "ok", value: null };
  return {
    ...base,
    value: round4(total),
    coverageDays: covered,
    missingDays: missing,
    partialDays: partial,
    status: "ok",
  };
}

interface DerivedRatio {
  key: string;
  numerator: string;
  denominator: string;
  pct: boolean;
  /** When the denominator is 0 the result is 0, matching the payout table. */
  zeroWhenEmpty: boolean;
}

const DERIVED_RATIOS: readonly DerivedRatio[] = [
  {
    key: "effective_discount_pct",
    numerator: "discount_paise",
    denominator: "gross_sales_paise",
    pct: true,
    zeroWhenEmpty: false,
  },
  {
    key: "ads_pct",
    numerator: "ad_spend_paise",
    denominator: "gross_sales_paise",
    pct: true,
    zeroWhenEmpty: false,
  },
  {
    key: "payout_pct",
    numerator: "net_payout_paise",
    denominator: "gross_sales_paise",
    pct: true,
    zeroWhenEmpty: true,
  },
  {
    key: "ops_aov_paise",
    numerator: "ops_sales_paise",
    denominator: "delivered_orders",
    pct: false,
    zeroWhenEmpty: false,
  },
  {
    key: "gross_aov_paise",
    numerator: "gross_sales_paise",
    denominator: "delivered_orders",
    pct: false,
    zeroWhenEmpty: false,
  },
];

function derivedPayouts(platform: MetricPlatform, index: DayIndex): RollupValue[] {
  const values = DERIVED_RATIOS.map((item) => {
    const base = shell(
      item.key,
      platform,
      item.pct ? "pct" : "paise",
      "ratio",
      "exact",
      index.days,
    );
    const value = divideParts(base, index, platform, item.numerator, item.denominator, item.pct);
    if (value.value == null && item.zeroWhenEmpty && value.coverageDays > 0) {
      return { ...value, value: 0, status: "ok" as const, reason: undefined, windowMatch: false };
    }
    return value;
  });
  const payout = values.find((value) => value.key === "payout_pct");
  const burn = shell("burn_pct", platform, "pct", "ratio", "exact", index.days);
  values.push(
    payout?.value == null
      ? { ...burn, value: null, status: "not_available", reason: NOT_WINDOW }
      : {
          ...burn,
          value: round4(100 - payout.value),
          coverageDays: payout.coverageDays,
          missingDays: payout.missingDays,
          status: "ok",
        },
  );
  const fees = feeSum(platform, index);
  values.push(fees);
  return values;
}

function feeSum(platform: MetricPlatform, index: DayIndex): RollupValue {
  const base = shell("fees_incl_gst_paise", platform, "paise", "sum", "exact", index.days);
  const parts = ["commission_paise", "platform_fees_paise", "taxes_paise"];
  let total = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const numbers = parts.map((key) => fact(index, platform, day, key));
    if (numbers.some((value) => value == null)) missing.push(day);
    else {
      total += numbers.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      covered += 1;
    }
  }
  if (covered === 0) return { ...base, missingDays: missing, value: null, status: "ok" };
  return {
    ...base,
    value: round4(total),
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

/**
 * Stage 5 figures rebuilt from stored day facts. Each is per platform. A day
 * whose inputs are not all stored is left out and listed as missing; it never
 * counts as a zero day.
 */
export const DERIVED_FIGURE_KEYS = [
  "charges_pct",
  "commission_pct",
  "avg_discount_per_order_paise",
  "ad_days",
  "avg_ad_spend_per_ad_day_paise",
  "ad_day_sales_paise",
  "non_ad_day_sales_paise",
  "weekday_sales_paise",
  "weekend_sales_paise",
] as const;

const CHARGE_PARTS = ["commission_paise", "platform_fees_paise", "taxes_paise"] as const;

function derivedFigures(platform: MetricPlatform, index: DayIndex): RollupValue[] {
  const values: RollupValue[] = [];
  values.push(chargesPct(platform, index));
  values.push(
    divideParts(
      shell("commission_pct", platform, "pct", "ratio", "exact", index.days),
      index,
      platform,
      "commission_paise",
      "gross_sales_paise",
      true,
    ),
  );
  values.push(
    divideParts(
      shell("avg_discount_per_order_paise", platform, "paise", "ratio", "exact", index.days),
      index,
      platform,
      "discount_paise",
      "delivered_orders",
      false,
    ),
  );
  values.push(...adDayFigures(platform, index));
  values.push(...dayTypeSales(platform, index));
  return values;
}

function chargesPct(platform: MetricPlatform, index: DayIndex): RollupValue {
  const base = shell("charges_pct", platform, "pct", "ratio", "exact", index.days);
  let charges = 0;
  let sales = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const parts = CHARGE_PARTS.map((key) => fact(index, platform, day, key));
    const gross = fact(index, platform, day, "gross_sales_paise");
    if (gross == null || parts.some((value) => value == null)) {
      missing.push(day);
      continue;
    }
    charges += parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    sales += gross;
    covered += 1;
  }
  if (covered === 0 || sales === 0) {
    return { ...base, value: null, coverageDays: covered, missingDays: missing, status: "ok" };
  }
  return {
    ...base,
    value: round4((charges / sales) * 100),
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  };
}

function adDayFigures(platform: MetricPlatform, index: DayIndex): RollupValue[] {
  let adDays = 0;
  let spend = 0;
  let adSales = 0;
  let plainSales = 0;
  let covered = 0;
  const missing: string[] = [];
  for (const day of index.days) {
    const daySpend = fact(index, platform, day, "ad_spend_paise");
    const gross = fact(index, platform, day, "gross_sales_paise");
    if (daySpend == null || gross == null) {
      missing.push(day);
      continue;
    }
    covered += 1;
    if (daySpend > 0) {
      adDays += 1;
      spend += daySpend;
      adSales += gross;
    } else {
      plainSales += gross;
    }
  }
  const make = (key: string, unit: MetricUnit, value: number | null): RollupValue => ({
    ...shell(key, platform, unit, "ratio", "exact", index.days),
    value: covered === 0 ? null : value,
    coverageDays: covered,
    missingDays: missing,
    status: "ok",
  });
  return [
    make("ad_days", "count", adDays),
    make("avg_ad_spend_per_ad_day_paise", "paise", adDays === 0 ? null : round4(spend / adDays)),
    make("ad_day_sales_paise", "paise", round4(adSales)),
    make("non_ad_day_sales_paise", "paise", round4(plainSales)),
  ];
}

function dayTypeSales(platform: MetricPlatform, index: DayIndex): RollupValue[] {
  const totals = { weekday: 0, weekend: 0 };
  const covered = { weekday: 0, weekend: 0 };
  const missing = { weekday: [] as string[], weekend: [] as string[] };
  for (const day of index.days) {
    const weekday = isoWeekday(day);
    const type = weekday === 0 || weekday === 6 ? "weekend" : "weekday";
    const gross = fact(index, platform, day, "gross_sales_paise");
    if (gross == null) {
      missing[type].push(day);
      continue;
    }
    totals[type] += gross;
    covered[type] += 1;
  }
  return (["weekday", "weekend"] as const).map((type) => {
    const days = index.days.filter((day) => {
      const weekday = isoWeekday(day);
      return (weekday === 0 || weekday === 6) === (type === "weekend");
    });
    return {
      ...shell(`${type}_sales_paise`, platform, "paise", "sum", "exact", days),
      value: covered[type] === 0 ? null : round4(totals[type]),
      coverageDays: covered[type],
      missingDays: missing[type],
      status: "ok" as const,
    };
  });
}

function settlementValues(platform: RollupQuery["platform"], days: string[]): RollupValue[] {
  const keys = platform === "combined" ? CROSS_PLATFORM_KEYS : METRIC_KEYS;
  return keys
    .filter((key) => {
      if (platform === "combined") return true;
      return requireMetric(key).platforms.includes(platform);
    })
    .map((key) => {
      const definition = requireMetric(key);
      return {
        ...shell(
          key,
          platform,
          definition.unit,
          platform === "combined" ? "sum" : definition.kind,
          definition.accuracy,
          days,
        ),
        status: "not_available" as const,
        reason: NOT_SETTLEMENT,
      };
    });
}

function shell(
  key: string,
  platform: MetricPlatform | "combined",
  unit: MetricUnit,
  kind: AggregationKind,
  accuracy: MetricAccuracy,
  days: string[],
): RollupValue {
  return {
    key,
    platform,
    unit,
    kind,
    accuracy,
    value: null,
    status: "ok",
    coverageDays: 0,
    expectedDays: days.length,
    missingDays: [],
    partialDays: [],
    windowMatch: false,
  };
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function comparePlatformValue(
  key: string,
  platform: MetricPlatform,
  granularity: MetricGranularity,
  rebuilt: number | null,
  platformValue: number | null,
):
  | { action: "skip" }
  | { action: "excluded"; reason: string }
  | { action: "check"; gap: number; tolerance: number; pass: boolean } {
  if (rebuilt == null || platformValue == null) return { action: "skip" };
  const definition = metricDefinition(key);
  if (!definition) return { action: "skip" };
  if (
    definition.kind === "platform_only" ||
    definition.kind === "snapshot_latest" ||
    definition.kind === "distinct"
  ) {
    return { action: "skip" };
  }
  const rule = resolveCheck(key as MetricKey, platform, granularity);
  if (rule.mode === "excluded") return { action: "excluded", reason: rule.reason };
  const gap = Math.abs(rebuilt - platformValue);
  const relative = rule.relative ?? (rule.mode === "relative" ? rule.amount : 0);
  const absolute = rule.mode === "relative" ? 0 : rule.amount;
  const tolerance = absolute + Math.abs(platformValue) * relative;
  return {
    action: "check",
    gap: round4(gap),
    tolerance: round4(tolerance),
    pass: gap <= tolerance + 1e-9,
  };
}
