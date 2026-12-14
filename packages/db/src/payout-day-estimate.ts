/**
 * Kind H payout estimate (METRIC-MAP §2–4), pure. Settled days use the payout files
 * exactly; days not settled yet are estimated from the daily report with ratios frozen
 * at the newest settled payout weeks. The Overview assembler uses it now; later pages
 * (Payouts, Charges, Refunds, P&L…) reuse the same function.
 */
import type {
  PayoutAdEstimate,
  PayoutAnyPart,
  PayoutCarryover,
  PayoutEstimateApp,
  PayoutEstimateBlock,
  PayoutEstimatePart,
  PayoutParts,
  PayoutPassList,
  PayoutPassMetric,
} from "@rakazo/contracts";
import {
  addIsoDays,
  PAYOUT_ACCOUNTING_PARTS,
  PAYOUT_AD_METRICS,
  PAYOUT_CARRYOVER_MIN_PAISE,
  PAYOUT_CHARGE_PARTS,
  PAYOUT_PASS_METRICS,
  zeroParts,
  zeroSplit,
} from "@rakazo/contracts";

/** Σ of current payout orders for one outlet, app, order day and cycle. */
export type PayoutDayRow = {
  outletId: string;
  platform: PayoutEstimateApp;
  date: string;
  cycleId: string;
  /** Before ads (the order rows' net payout). */
  netPayoutPaise: number;
  orderValuePaise: number;
  chargesPaise: number;
  refundsPaise: number;
  cancelledPayoutPaise: number;
  /** Discounts on the payout rows (restaurant-funded). */
  discountsPaise?: number;
  /** The four parts of chargesPaise (commission, fees, tax on fees, TDS + TCS). */
  commissionPaise?: number;
  feesPaise?: number;
  taxesPaise?: number;
  tdsTcsPaise?: number;
  /** Accounting parts: food sales after discounts, customers' GST and its 9(5) split, TDS, TCS. */
  cvPaise?: number;
  gstCollectedPaise?: number;
  gstPaid95Paise?: number;
  gstLeftPaise?: number;
  tdsPaise?: number;
  tcsPaise?: number;
};

/** One app's day on the Charges chart, summed over the included outlets. */
export type PayoutChartDay = {
  app: PayoutEstimateApp;
  date: string;
  kind: "actual" | "estimate";
  orderValuePaise: number;
  chargesPaise: number;
  commissionPaise: number;
};

/** A stored payout cycle. Settled = it has current order rows. Ads are spread evenly over its days. */
export type PayoutCycleSpan = {
  outletId: string;
  platform: PayoutEstimateApp;
  cycleId: string;
  from: string;
  toInclusive: string;
  adsPaise: number;
  /**
   * The file has an ad line for the cycle (a real ₹0 counts). False: none yet, so adsPaise is 0
   * only for want of a line. Missing (older callers): taken as adsPaise > 0.
   */
  hasAdLine?: boolean;
  hasOrders: boolean;
  /** What the app actually paid for the cycle (bank amount). Null when the file doesn't say. */
  paidPaise?: number | null;
  /** Σ of the cycle's order rows' net payout (before ads). */
  orderNetPaise?: number;
};

/** One daily-report value: the estimate's base (net sales) and Zomato's daily ad spend. */
export type PayoutBaseFact = {
  outletId: string;
  platform: PayoutEstimateApp;
  date: string;
  salesPaise: number | null;
  adSpendPaise: number | null;
  /** The daily report's discount: the base for estimating payout discounts (backtest row). */
  discountPaise?: number | null;
};

export type PayoutEstimateInput = {
  apps: readonly PayoutEstimateApp[];
  outlets: readonly { id: string; name: string }[];
  /** Which outlet-app should have figures on which days (its daily feed span). */
  spans: readonly {
    outletId: string;
    platform: PayoutEstimateApp;
    first: string;
    latest: string;
  }[];
  base: readonly PayoutBaseFact[];
  cycles: readonly PayoutCycleSpan[];
  orders: readonly PayoutDayRow[];
  /** Shown days, oldest first. Compare days pair by position; null when comparison is off. */
  current: readonly string[];
  compare: readonly string[] | null;
  /**
   * [current day, earlier day] pairs for the change. When absent, compare days pair with current
   * days by position. The current days are never cut because of a pair.
   */
  pairs?: ReadonlyArray<readonly [string, string]>;
  passList: PayoutPassList;
  trailingWeeks?: number;
  minWeeks?: number;
  maxLagDays?: number;
  /** Also send commission, fees, taxes and TDS + TCS (the Charges answer only). */
  chargeParts?: boolean;
  /** Also send the Accounting parts (food sales, GST and its 9(5) split, TDS, TCS). */
  accountingParts?: boolean;
  /** Days to work out per app for a chart (each day on its own, no like-for-like trimming). */
  chartDays?: readonly string[];
};

export type PayoutEstimateResult = {
  blocks: Map<PayoutEstimateApp, PayoutEstimateBlock>;
  /** Current days left out of the payout figures (no actual and no estimate possible). */
  droppedDays: string[];
  /** Earlier days that no app could pair with a current day (the comparison is shorter). */
  compareDroppedDays: string[];
  /** The part of droppedDays that falls before an app's first payout file (nothing is pending there). */
  droppedBeforeFirstFile: string[];
  /** Per app and day for chartDays. A day an included outlet should report but has no value is left out (a gap). */
  chartDays: PayoutChartDay[];
  /**
   * Cycles with orders but no ad line yet, while the daily report shows ad spend on their days:
   * the worked-out ad charge (daily spend × the earlier cycles' ratio), or null when too few
   * earlier cycles have an ad line. Keyed `outletId|platform|cycleId`.
   */
  cycleAdCharges: Map<string, number | null>;
};

type DayParts = Record<PayoutAnyPart, number>;
type Ratios = {
  netBeforeAds: number;
  order_value: number;
  platform_charges: number;
  refunds: number;
  cancelled_payout: number;
  /** Payout discount per ₹ of daily-report discount. */
  discounts: number;
  commission: number;
  fees: number;
  taxes: number;
  tds_tcs: number;
  /** Accounting parts per ₹ of daily net sales. */
  cv: number;
  gst_collected: number;
  gst_paid_95: number;
  tcs: number;
  /** Zomato: payout ad charge per ₹ of daily ad spend. Swiggy (or no daily spend): paise per day. */
  ads: { kind: "per_spend" | "per_day"; value: number };
};

type Model = {
  outletId: string;
  app: PayoutEstimateApp;
  settled: Map<string, DayParts>;
  firstSettled: string | null;
  lastSettled: string | null;
  ratios: Ratios | null;
  weeks: number;
  /** Settled cycles paid more or less than their order rows minus their ad invoices. */
  carryovers: PayoutCarryover[];
  /** Per day: the worked-out ad charge of a cycle with orders but no ad line yet (estimated side). */
  adsEstimated: Map<string, number>;
  /** Per day: the cycle's ad charge is missing and can't be worked out (too few earlier ad lines). */
  adsMissing: Set<string>;
  /** Those cycles, oldest first. */
  adCycles: { from: string; to: string; ratio: number | null }[];
  /** By cycle id: the worked-out ad charge of such a cycle (Σ of its days), or null when missing. */
  cycleAdCharge: Map<string, number | null>;
};

type DayValue = {
  kind: "actual" | "estimate";
  parts: DayParts;
  /** A settled day whose cycle's ad charge is worked out: added to ads, taken off net (estimated side). */
  estimatedAds?: number;
  adsMissing?: boolean;
} | null;

const PARTS: readonly PayoutEstimatePart[] = [
  "net_payout",
  "platform_charges",
  "refunds",
  "cancelled_payout",
  "order_value",
  "ads",
  "discounts",
];
const ALL_PARTS: readonly PayoutAnyPart[] = [
  ...PARTS,
  ...PAYOUT_CHARGE_PARTS,
  ...PAYOUT_ACCOUNTING_PARTS,
];

/** The parts an answer carries: the shared ones, plus the charge and Accounting parts when asked. */
function partsFor(chargeParts: boolean, accountingParts: boolean): readonly PayoutAnyPart[] {
  return [
    ...PARTS,
    ...(chargeParts ? PAYOUT_CHARGE_PARTS : []),
    ...(accountingParts ? PAYOUT_ACCOUNTING_PARTS : []),
  ];
}

function emptyDay(): DayParts {
  return {
    net_payout: 0,
    platform_charges: 0,
    refunds: 0,
    cancelled_payout: 0,
    order_value: 0,
    ads: 0,
    discounts: 0,
    commission: 0,
    fees: 0,
    taxes: 0,
    tds_tcs: 0,
    cv: 0,
    gst_collected: 0,
    gst_paid_95: 0,
    gst_left: 0,
    tds: 0,
    tcs: 0,
  };
}

function daysOf(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function key(outletId: string, app: PayoutEstimateApp): string {
  return `${outletId}|${app}`;
}

function buildModel(
  outletId: string,
  app: PayoutEstimateApp,
  cycles: readonly PayoutCycleSpan[],
  orders: readonly PayoutDayRow[],
  base: ReadonlyMap<string, PayoutBaseFact>,
  trailingWeeks: number,
  minWeeks: number,
): Model {
  const settledCycles = cycles
    .filter((cycle) => cycle.hasOrders)
    .sort((a, b) => a.from.localeCompare(b.from));
  // A cycle with orders but no ad line yet, while the daily report shows ad spend on its days: its
  // ad charge is worked out as spend × (Σ ad charge ÷ Σ daily spend) of the earlier cycles of this
  // outlet and app that have an ad line (the last `trailingWeeks` of them). Earlier cycles only, so
  // a past range reads the same whenever it is opened. With fewer than `minWeeks` such cycles the
  // charge is missing (shown as Not in yet), never an unmarked ₹0. A real line (even ₹0) replaces it.
  const hasLine = (cycle: PayoutCycleSpan) => cycle.hasAdLine ?? cycle.adsPaise > 0;
  const spendOf = (cycle: PayoutCycleSpan) =>
    daysOf(cycle.from, cycle.toInclusive).reduce(
      (sum, day) => sum + Math.max(0, base.get(day)?.adSpendPaise ?? 0),
      0,
    );
  const adsEstimated = new Map<string, number>();
  const adsMissing = new Set<string>();
  const adCycles: Model["adCycles"] = [];
  const noLineIds = new Set<string>();
  const cycleAdCharge = new Map<string, number | null>();
  settledCycles.forEach((cycle, index) => {
    if (hasLine(cycle)) return;
    const spend = spendOf(cycle);
    if (spend <= 0) return;
    noLineIds.add(cycle.cycleId);
    const days = daysOf(cycle.from, cycle.toInclusive);
    const earlier = settledCycles
      .slice(0, index)
      .filter((item) => hasLine(item) && spendOf(item) > 0)
      .slice(-trailingWeeks);
    const earlierSpend = earlier.reduce((sum, item) => sum + spendOf(item), 0);
    if (earlier.length < minWeeks || earlierSpend <= 0) {
      for (const day of days) adsMissing.add(day);
      cycleAdCharge.set(cycle.cycleId, null);
      adCycles.push({ from: cycle.from, to: cycle.toInclusive, ratio: null });
      return;
    }
    const ratio = earlier.reduce((sum, item) => sum + item.adsPaise, 0) / earlierSpend;
    const perDay = Math.round(ratio * spend) / days.length;
    for (const day of days) adsEstimated.set(day, (adsEstimated.get(day) ?? 0) + perDay);
    cycleAdCharge.set(cycle.cycleId, Math.round(ratio * spend));
    adCycles.push({ from: cycle.from, to: cycle.toInclusive, ratio });
  });
  const settled = new Map<string, DayParts>();
  for (const cycle of settledCycles) {
    const days = daysOf(cycle.from, cycle.toInclusive);
    const adsPerDay =
      days.length > 0 && !noLineIds.has(cycle.cycleId) ? cycle.adsPaise / days.length : 0;
    for (const day of days) {
      const parts = settled.get(day) ?? emptyDay();
      parts.ads += adsPerDay;
      parts.net_payout -= adsPerDay;
      settled.set(day, parts);
    }
  }
  const settledIds = new Set(settledCycles.map((cycle) => cycle.cycleId));
  for (const row of orders) {
    if (!settledIds.has(row.cycleId)) continue;
    const parts = settled.get(row.date) ?? emptyDay();
    parts.net_payout += row.netPayoutPaise;
    parts.order_value += row.orderValuePaise;
    parts.platform_charges += row.chargesPaise;
    parts.refunds += row.refundsPaise;
    parts.cancelled_payout += row.cancelledPayoutPaise;
    parts.discounts += row.discountsPaise ?? 0;
    parts.commission += row.commissionPaise ?? 0;
    parts.fees += row.feesPaise ?? 0;
    parts.taxes += row.taxesPaise ?? 0;
    parts.tds_tcs += row.tdsTcsPaise ?? 0;
    parts.cv += row.cvPaise ?? 0;
    parts.gst_collected += row.gstCollectedPaise ?? 0;
    parts.gst_paid_95 += row.gstPaid95Paise ?? 0;
    parts.gst_left += row.gstLeftPaise ?? 0;
    parts.tds += row.tdsPaise ?? 0;
    parts.tcs += row.tcsPaise ?? 0;
    settled.set(row.date, parts);
  }
  // A cycle's bank payment should equal its order rows minus its ad invoices. When it doesn't,
  // a deduction was settled in another cycle: it is shown as its own line, not folded into days.
  const carryovers: PayoutCarryover[] = [];
  for (const cycle of settledCycles) {
    if (cycle.paidPaise == null || cycle.orderNetPaise == null) continue;
    const paise = Math.round(cycle.paidPaise - (cycle.orderNetPaise - cycle.adsPaise));
    if (Math.abs(paise) >= PAYOUT_CARRYOVER_MIN_PAISE) {
      carryovers.push({ from: cycle.from, to: cycle.toInclusive, paise });
    }
  }
  const settledDays = [...settled.keys()].sort();
  const trailing = settledCycles.slice(-trailingWeeks);
  let ratios: Ratios | null = null;
  if (trailing.length >= minWeeks) {
    const days = trailing.flatMap((cycle) => daysOf(cycle.from, cycle.toInclusive));
    // The ad ratio leaves out cycles whose ad line isn't in yet (their ads are worked out, or missing).
    const adDays = trailing
      .filter((cycle) => !noLineIds.has(cycle.cycleId))
      .flatMap((cycle) => daysOf(cycle.from, cycle.toInclusive));
    let adSum = 0;
    let spendSum = 0;
    for (const day of adDays) {
      if (!settled.has(day)) continue;
      spendSum += base.get(day)?.adSpendPaise ?? 0;
      adSum += settled.get(day)?.ads ?? 0;
    }
    let baseSum = 0;
    let dailyDiscountSum = 0;
    let payoutDiscountSum = 0;
    const sums = emptyDay();
    for (const day of days) {
      const parts = settled.get(day);
      if (!parts) continue;
      const fact = base.get(day);
      if (fact?.discountPaise != null) {
        dailyDiscountSum += fact.discountPaise;
        payoutDiscountSum += parts.discounts;
      }
      if (fact?.salesPaise == null) continue;
      baseSum += fact.salesPaise;
      for (const part of ALL_PARTS)
        if (part !== "ads" && part !== "discounts") sums[part] += parts[part];
    }
    if (baseSum > 0) {
      // Net here is after ads; the ratio is taken before ads so ads can follow their own rule.
      const netBeforeAds = sums.net_payout + sumAdsOnBaseDays(days, settled, base);
      const adsByDay = app === "zomato" && spendSum > 0;
      ratios = {
        netBeforeAds: netBeforeAds / baseSum,
        order_value: sums.order_value / baseSum,
        platform_charges: sums.platform_charges / baseSum,
        refunds: sums.refunds / baseSum,
        cancelled_payout: sums.cancelled_payout / baseSum,
        discounts: dailyDiscountSum > 0 ? payoutDiscountSum / dailyDiscountSum : 0,
        commission: sums.commission / baseSum,
        fees: sums.fees / baseSum,
        taxes: sums.taxes / baseSum,
        tds_tcs: sums.tds_tcs / baseSum,
        cv: sums.cv / baseSum,
        gst_collected: sums.gst_collected / baseSum,
        gst_paid_95: sums.gst_paid_95 / baseSum,
        tcs: sums.tcs / baseSum,
        ads: adsByDay
          ? { kind: "per_spend", value: adSum / spendSum }
          : { kind: "per_day", value: adDays.length > 0 ? adSum / adDays.length : 0 },
      };
    }
  }
  return {
    outletId,
    app,
    settled,
    firstSettled: settledDays[0] ?? null,
    lastSettled: settledDays.at(-1) ?? null,
    ratios,
    weeks: ratios ? trailing.length : 0,
    carryovers,
    adsEstimated,
    adsMissing,
    adCycles,
    cycleAdCharge,
  };
}

function sumAdsOnBaseDays(
  days: readonly string[],
  settled: ReadonlyMap<string, DayParts>,
  base: ReadonlyMap<string, PayoutBaseFact>,
): number {
  let total = 0;
  for (const day of days) {
    if (base.get(day)?.salesPaise == null) continue;
    total += settled.get(day)?.ads ?? 0;
  }
  return total;
}

function dayValue(
  model: Model,
  day: string,
  base: ReadonlyMap<string, PayoutBaseFact>,
  maxLagDays: number,
): DayValue {
  const actual = model.settled.get(day);
  if (actual) {
    const estimatedAds = model.adsEstimated.get(day);
    return {
      kind: "actual",
      parts: actual,
      ...(estimatedAds != null ? { estimatedAds } : {}),
      ...(model.adsMissing.has(day) ? { adsMissing: true } : {}),
    };
  }
  const { ratios, firstSettled, lastSettled } = model;
  if (!ratios || !firstSettled || !lastSettled) return null;
  if (day < firstSettled || day > addIsoDays(lastSettled, maxLagDays)) return null;
  const fact = base.get(day);
  if (fact?.salesPaise == null) return null;
  const sales = fact.salesPaise;
  const ads =
    ratios.ads.kind === "per_spend"
      ? Math.round(ratios.ads.value * (fact.adSpendPaise ?? 0))
      : Math.round(ratios.ads.value);
  const netBeforeAds = Math.round(ratios.netBeforeAds * sales);
  // The four charge parts add up to Platform Charges to the paisa: commission (the largest)
  // takes the rounding.
  const charges = Math.round(ratios.platform_charges * sales);
  const fees = Math.round(ratios.fees * sales);
  const taxes = Math.round(ratios.taxes * sales);
  const tdsTcs = Math.round(ratios.tds_tcs * sales);
  // Accounting parts: the 9(5) split and TDS/TCS stay inside their totals to the paisa.
  const gstCollected = Math.round(ratios.gst_collected * sales);
  const gstPaid95 = Math.round(ratios.gst_paid_95 * sales);
  const tcs = Math.round(ratios.tcs * sales);
  return {
    kind: "estimate",
    parts: {
      net_payout: netBeforeAds - ads,
      order_value: Math.round(ratios.order_value * sales),
      platform_charges: charges,
      commission: charges - fees - taxes - tdsTcs,
      fees,
      taxes,
      tds_tcs: tdsTcs,
      refunds: Math.round(ratios.refunds * sales),
      cancelled_payout: Math.round(ratios.cancelled_payout * sales),
      ads,
      discounts: Math.round(ratios.discounts * (fact.discountPaise ?? 0)),
      cv: Math.round(ratios.cv * sales),
      gst_collected: gstCollected,
      gst_paid_95: gstPaid95,
      gst_left: gstCollected - gstPaid95,
      tds: tdsTcs - tcs,
      tcs,
    },
  };
}

/** The shown cycles whose ad charge is worked out or missing, per app (one entry per span and ratio). */
function adCycleFields(
  models: readonly Model[],
  shown: ReadonlySet<string>,
  flags: { previousEstimated: boolean; previousMissing: boolean },
  compare: boolean,
): Pick<
  PayoutEstimateBlock,
  "adsEstimatedCycles" | "adsMissingCycles" | "previousAdsEstimated" | "previousAdsMissing"
> {
  const estimated = new Map<string, PayoutAdEstimate>();
  const missing = new Map<string, { from: string; to: string }>();
  for (const model of models) {
    for (const cycle of model.adCycles) {
      const inRange = daysOf(cycle.from, cycle.to).some((day) =>
        shown.has(`${key(model.outletId, model.app)}|${day}`),
      );
      if (!inRange) continue;
      if (cycle.ratio == null) {
        missing.set(`${cycle.from}|${cycle.to}`, { from: cycle.from, to: cycle.to });
      } else {
        const ratio = Math.round(cycle.ratio * 10000) / 10000;
        estimated.set(`${cycle.from}|${cycle.to}|${ratio}`, {
          from: cycle.from,
          to: cycle.to,
          ratio,
        });
      }
    }
  }
  const byFrom = <T extends { from: string }>(list: T[]) =>
    list.sort((a, b) => a.from.localeCompare(b.from));
  return {
    ...(estimated.size > 0 ? { adsEstimatedCycles: byFrom([...estimated.values()]) } : {}),
    ...(missing.size > 0 ? { adsMissingCycles: byFrom([...missing.values()]) } : {}),
    ...(compare && flags.previousEstimated ? { previousAdsEstimated: true } : {}),
    ...(compare && flags.previousMissing ? { previousAdsMissing: true } : {}),
  };
}

function minIso(values: Iterable<string>): string | null {
  return [...values].sort()[0] ?? null;
}
function maxIso(values: Iterable<string>): string | null {
  return [...values].sort().at(-1) ?? null;
}

function roundParts(parts: PayoutParts, list: readonly PayoutAnyPart[]): PayoutParts {
  const out = zeroParts();
  for (const part of list) {
    const split = parts[part] ?? zeroSplit();
    out[part] = {
      confirmed: Math.round(split.confirmed),
      estimated: Math.round(split.estimated),
    };
  }
  return out;
}

/** Empty parts, with the charge and Accounting parts when the answer carries them. */
function startParts(list: readonly PayoutAnyPart[]): PayoutParts {
  const out = zeroParts();
  for (const part of list) out[part] ??= zeroSplit();
  return out;
}

/**
 * Estimates stop this many days after an outlet-app's last settled payout day (METRIC-MAP §4).
 * Every kind-H page (Overview, Payouts, Charges, Refunds) reads it from here.
 */
export const PAYOUT_ESTIMATE_MAX_LAG_DAYS = 21;

/** Works out confirmed and estimated payout parts per app for the shown days. */
export function estimatePayouts(input: PayoutEstimateInput): PayoutEstimateResult {
  const trailingWeeks = input.trailingWeeks ?? 4;
  const minWeeks = input.minWeeks ?? 2;
  const maxLagDays = input.maxLagDays ?? PAYOUT_ESTIMATE_MAX_LAG_DAYS;
  const chargeParts = input.chargeParts ?? false;
  const accountingParts = input.accountingParts ?? false;
  const outParts = partsFor(chargeParts, accountingParts);
  const outletIds = new Set(input.outlets.map((outlet) => outlet.id));
  const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  const spans = input.spans.filter(
    (span) => outletIds.has(span.outletId) && input.apps.includes(span.platform),
  );

  const baseBy = new Map<string, Map<string, PayoutBaseFact>>();
  for (const fact of input.base) {
    const map = baseBy.get(key(fact.outletId, fact.platform)) ?? new Map();
    map.set(fact.date, fact);
    baseBy.set(key(fact.outletId, fact.platform), map);
  }
  const baseOf = (outletId: string, app: PayoutEstimateApp) =>
    baseBy.get(key(outletId, app)) ?? new Map<string, PayoutBaseFact>();

  const shownDays = [...input.current, ...(input.compare ?? [])];
  const models: Model[] = [];
  const cycleAdCharges = new Map<string, number | null>();
  const leftOut = new Map<PayoutEstimateApp, string[]>();
  for (const span of spans) {
    const cycles = input.cycles.filter(
      (cycle) => cycle.outletId === span.outletId && cycle.platform === span.platform,
    );
    const orders = input.orders.filter(
      (row) => row.outletId === span.outletId && row.platform === span.platform,
    );
    const model = buildModel(
      span.outletId,
      span.platform,
      cycles,
      orders,
      baseOf(span.outletId, span.platform),
      trailingWeeks,
      minWeeks,
    );
    for (const [cycleId, paise] of model.cycleAdCharge) {
      cycleAdCharges.set(`${key(span.outletId, span.platform)}|${cycleId}`, paise);
    }
    const reports = shownDays.filter((day) => span.first <= day && day <= span.latest);
    const coveredExactly =
      model.lastSettled != null && reports.every((day) => model.settled.has(day));
    if (model.firstSettled && (model.ratios || coveredExactly)) {
      models.push(model);
    } else {
      const list = leftOut.get(span.platform) ?? [];
      list.push(nameOf.get(span.outletId) ?? "One outlet");
      leftOut.set(span.platform, list);
    }
  }
  const spanOf = new Map(spans.map((span) => [key(span.outletId, span.platform), span]));
  const reportsOn = (model: Model, day: string) => {
    const span = spanOf.get(key(model.outletId, model.app));
    return Boolean(span && span.first <= day && day <= span.latest);
  };

  const values = new Map<string, Map<string, DayValue>>();
  const cachedValue = (model: Model, day: string): DayValue => {
    const id = key(model.outletId, model.app);
    const map = values.get(id) ?? new Map<string, DayValue>();
    values.set(id, map);
    if (!map.has(day))
      map.set(day, dayValue(model, day, baseOf(model.outletId, model.app), maxLagDays));
    return map.get(day) ?? null;
  };
  // A feed is due from its first daily day on, also after its newest report (a lagging app):
  // a due day with no actual and no estimate is that app's gap, never a zero.
  const dueOn = (model: Model, day: string) => {
    const span = spanOf.get(key(model.outletId, model.app));
    return Boolean(span && span.first <= day);
  };
  // Per app and day: ok (every due outlet has a figure), pending (a due outlet has none yet),
  // no-file (a due outlet has none and never will: before its first payout file), or none due.
  const appDayState = (
    app: PayoutEstimateApp,
    day: string,
  ): "ok" | "pending" | "no-file" | "not-due" => {
    const due = models.filter((model) => model.app === app && dueOn(model, day));
    if (due.length === 0) return "not-due";
    const missing = due.filter((model) => cachedValue(model, day) == null);
    if (missing.length === 0) return "ok";
    return missing.every((model) => model.firstSettled != null && day < model.firstSettled)
      ? "no-file"
      : "pending";
  };
  const appDayOk = (app: PayoutEstimateApp, day: string) => appDayState(app, day) === "ok";
  // Each app keeps its own days: a day one app can't work out never drops the other app's figures.
  const keptOf = (app: PayoutEstimateApp) => input.current.filter((day) => appDayOk(app, day));
  const droppedDays = input.current.filter((day) =>
    input.apps.some((app) => {
      const state = appDayState(app, day);
      return state === "pending" || state === "no-file";
    }),
  );
  const keptSet = new Set(input.current);
  let pairs: Array<readonly [string, string]> = [];
  if (input.compare) {
    if (input.pairs) {
      const compareSet = new Set(input.compare);
      pairs = input.pairs.filter(([cur, cmp]) => keptSet.has(cur) && compareSet.has(cmp));
    } else {
      input.current.forEach((cur, index) => {
        const cmp = input.compare?.[index];
        if (cmp && keptSet.has(cur)) pairs.push([cur, cmp]);
      });
    }
  }
  // An app counts a pair only when it has figures on both days, so an app missing from one side
  // (a lagging feed, a day with no file) never compares against a side that holds it.
  const pairsOf = (app: PayoutEstimateApp) =>
    pairs.filter(([cur, cmp]) => appDayOk(app, cur) && appDayOk(app, cmp));
  const pairedCompare = new Set(input.apps.flatMap((app) => pairsOf(app).map(([, cmp]) => cmp)));
  const compareDroppedDays = (input.compare ?? []).filter((day) => !pairedCompare.has(day));

  const droppedBeforeFirstFile = [...new Set([...droppedDays, ...compareDroppedDays])].filter(
    (day) =>
      models.some(
        (model) => dueOn(model, day) && model.firstSettled != null && day < model.firstSettled,
      ),
  );

  const blocks = new Map<PayoutEstimateApp, PayoutEstimateBlock>();
  for (const app of input.apps) {
    const appModels = models.filter((model) => model.app === app);
    const keptCurrent = keptOf(app);
    const pendingDays = input.current.filter((day) => appDayState(app, day) === "pending");
    const noFileDays = input.current.filter((day) => appDayState(app, day) === "no-file");
    const current = startParts(outParts);
    const previous = startParts(outParts);
    const matched = startParts(outParts);
    const appPairs = input.compare ? pairsOf(app) : [];
    const confirmedDays = new Set<string>();
    const estimatedDays = new Set<string>();
    const previousEstimated = new Set<string>();
    const estimatingModels = new Set<Model>();
    const adEstimatingModels = new Set<Model>();
    const adCycleDays = { current: new Set<string>(), previous: new Set<string>() };
    const adFlags = { previousEstimated: false, previousMissing: false };
    const add = (
      target: PayoutParts,
      days: readonly string[],
      onDay: (model: Model, day: string, kind: "actual" | "estimate") => void,
      which: "current" | "previous",
    ) => {
      for (const day of days) {
        for (const model of appModels) {
          if (!dueOn(model, day)) continue;
          const value = cachedValue(model, day);
          if (!value) continue;
          const side = value.kind === "actual" ? "confirmed" : "estimated";
          for (const part of outParts) {
            const split = target[part] ?? zeroSplit();
            split[side] += value.parts[part];
            target[part] = split;
          }
          if (value.estimatedAds != null) {
            // The day's orders are settled; only its cycle's ad charge is worked out.
            target.ads.estimated += value.estimatedAds;
            target.net_payout.estimated -= value.estimatedAds;
          }
          if (value.estimatedAds != null || value.adsMissing) {
            adCycleDays[which].add(`${key(model.outletId, model.app)}|${day}`);
            if (which === "current" && value.estimatedAds != null) adEstimatingModels.add(model);
            if (which === "previous") {
              if (value.estimatedAds != null) adFlags.previousEstimated = true;
              if (value.adsMissing) adFlags.previousMissing = true;
            }
          }
          onDay(model, day, value.kind);
        }
      }
    };
    add(
      current,
      keptCurrent,
      (model, day, kind) => {
        if (kind === "actual") confirmedDays.add(day);
        else {
          estimatedDays.add(day);
          estimatingModels.add(model);
        }
      },
      "current",
    );
    if (input.compare) {
      add(
        matched,
        appPairs.map(([cur]) => cur),
        () => {},
        "current",
      );
      add(
        previous,
        appPairs.map(([, cmp]) => cmp),
        (_model, day, kind) => {
          if (kind === "estimate") previousEstimated.add(day);
        },
        "previous",
      );
    }
    const passes = Object.fromEntries(
      [
        ...PAYOUT_PASS_METRICS,
        ...(chargeParts ? PAYOUT_CHARGE_PARTS : []),
        ...(accountingParts ? PAYOUT_ACCOUNTING_PARTS : []),
      ].map((metric: PayoutPassMetric) => [
        metric,
        [
          ...estimatingModels,
          // A worked-out ad charge moves Net Payout, Payout % and Ads only.
          ...((PAYOUT_AD_METRICS as readonly string[]).includes(metric) ? adEstimatingModels : []),
        ].every((model) => input.passList(model.outletId, app, metric)),
      ]),
    ) as PayoutEstimateBlock["passes"];
    const lastActuals = appModels
      .map((model) => model.lastSettled)
      .filter((day): day is string => Boolean(day));
    const hasFigures = appModels.length > 0 && keptCurrent.length > 0;
    const carryovers = new Map<string, PayoutCarryover>();
    for (const model of appModels) {
      for (const item of model.carryovers) {
        const shown = keptCurrent.some(
          (day) =>
            item.from <= day && day <= item.to && model.settled.has(day) && dueOn(model, day),
        );
        if (!shown) continue;
        const id = `${item.from}|${item.to}`;
        const have = carryovers.get(id);
        carryovers.set(id, { ...item, paise: (have?.paise ?? 0) + item.paise });
      }
    }
    blocks.set(app, {
      lastActual: minIso(lastActuals),
      weeks:
        estimatingModels.size > 0
          ? Math.min(...[...estimatingModels].map((model) => model.weeks))
          : 0,
      days: hasFigures ? keptCurrent.length : 0,
      estimatedDays: estimatedDays.size,
      confirmedFrom: minIso(confirmedDays),
      confirmedTo: maxIso(confirmedDays),
      estimatedFrom: minIso(estimatedDays),
      estimatedTo: maxIso(estimatedDays),
      carryovers: [...carryovers.values()].sort((a, b) => a.from.localeCompare(b.from)),
      passes,
      current: roundParts(current, outParts),
      previous:
        input.compare && appPairs.length > 0 && hasFigures ? roundParts(previous, outParts) : null,
      matched:
        input.compare && appPairs.length > 0 && hasFigures ? roundParts(matched, outParts) : null,
      previousEstimatedDays: previousEstimated.size,
      leftOutOutlets: leftOut.get(app) ?? [],
      ...(appModels.length > 0 ? { pendingDays, noFileDays } : {}),
      ...adCycleFields(appModels, adCycleDays.current, adFlags, Boolean(input.compare)),
    });
  }
  // Chart days: each app-day on its own. A day where an included outlet should report but
  // has no actual and no estimate is a gap, never a zero.
  const chartDays: PayoutChartDay[] = [];
  for (const day of input.chartDays ?? []) {
    for (const app of input.apps) {
      const reporting = models.filter((model) => model.app === app && reportsOn(model, day));
      if (reporting.length === 0) continue;
      const found = reporting.map((model) => cachedValue(model, day));
      if (found.some((value) => value == null)) continue;
      let orderValue = 0;
      let charges = 0;
      let commission = 0;
      let estimated = false;
      for (const value of found) {
        if (!value) continue;
        orderValue += value.parts.order_value;
        charges += value.parts.platform_charges;
        commission += value.parts.commission;
        if (value.kind === "estimate") estimated = true;
      }
      chartDays.push({
        app,
        date: day,
        kind: estimated ? "estimate" : "actual",
        orderValuePaise: Math.round(orderValue),
        chargesPaise: Math.round(charges),
        commissionPaise: Math.round(commission),
      });
    }
  }
  return {
    blocks,
    droppedDays,
    compareDroppedDays,
    droppedBeforeFirstFile,
    chartDays,
    cycleAdCharges,
  };
}
