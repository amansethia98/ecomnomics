/**
 * Kind H payout estimate (METRIC-MAP §2–4), pure. Settled days use the payout files
 * exactly; days not settled yet are estimated from the daily report with ratios frozen
 * at the newest settled payout weeks. The Overview assembler uses it now; later pages
 * (Payouts, Charges, Refunds, P&L…) reuse the same function.
 */
import type {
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
  passList: PayoutPassList;
  trailingWeeks?: number;
  minWeeks?: number;
  maxLagDays?: number;
  /** Also send commission, fees, taxes and TDS + TCS (the Charges answer only). */
  chargeParts?: boolean;
  /** Days to work out per app for a chart (each day on its own, no like-for-like trimming). */
  chartDays?: readonly string[];
};

export type PayoutEstimateResult = {
  blocks: Map<PayoutEstimateApp, PayoutEstimateBlock>;
  /** Shown days left out of the payout figures (no actual and no estimate possible), with their pairs. */
  droppedDays: string[];
  /** The part of droppedDays that falls before an app's first payout file (nothing is pending there). */
  droppedBeforeFirstFile: string[];
  /** Per app and day for chartDays. A day an included outlet should report but has no value is left out (a gap). */
  chartDays: PayoutChartDay[];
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
};

type DayValue = { kind: "actual" | "estimate"; parts: DayParts } | null;

const PARTS: readonly PayoutEstimatePart[] = [
  "net_payout",
  "platform_charges",
  "refunds",
  "cancelled_payout",
  "order_value",
  "ads",
  "discounts",
];
const ALL_PARTS: readonly PayoutAnyPart[] = [...PARTS, ...PAYOUT_CHARGE_PARTS];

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
  const settled = new Map<string, DayParts>();
  for (const cycle of settledCycles) {
    const days = daysOf(cycle.from, cycle.toInclusive);
    const adsPerDay = days.length > 0 ? cycle.adsPaise / days.length : 0;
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
    let baseSum = 0;
    let spendSum = 0;
    let dailyDiscountSum = 0;
    let payoutDiscountSum = 0;
    const sums = emptyDay();
    for (const day of days) {
      const parts = settled.get(day);
      if (!parts) continue;
      const fact = base.get(day);
      spendSum += fact?.adSpendPaise ?? 0;
      sums.ads += parts.ads;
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
        ads: adsByDay
          ? { kind: "per_spend", value: sums.ads / spendSum }
          : { kind: "per_day", value: days.length > 0 ? sums.ads / days.length : 0 },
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
  if (actual) return { kind: "actual", parts: actual };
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
    },
  };
}

function minIso(values: Iterable<string>): string | null {
  return [...values].sort()[0] ?? null;
}
function maxIso(values: Iterable<string>): string | null {
  return [...values].sort().at(-1) ?? null;
}

function roundParts(parts: PayoutParts, chargeParts: boolean): PayoutParts {
  const out = zeroParts();
  for (const part of chargeParts ? ALL_PARTS : PARTS) {
    const split = parts[part] ?? zeroSplit();
    out[part] = {
      confirmed: Math.round(split.confirmed),
      estimated: Math.round(split.estimated),
    };
  }
  return out;
}

/** Empty parts, with the charge parts when the answer carries them. */
function startParts(chargeParts: boolean): PayoutParts {
  const out = zeroParts();
  if (chargeParts) for (const part of PAYOUT_CHARGE_PARTS) out[part] = zeroSplit();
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
  const outParts = chargeParts ? ALL_PARTS : PARTS;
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
  const dayOk = (day: string) =>
    models.every((model) => !reportsOn(model, day) || cachedValue(model, day) != null);

  const keptCurrent: string[] = [];
  const keptCompare: string[] = [];
  const droppedDays: string[] = [];
  if (input.compare) {
    const limit = Math.max(input.current.length, input.compare.length);
    for (let i = 0; i < limit; i++) {
      const cur = input.current[i];
      const cmp = input.compare[i];
      if (cur && cmp) {
        if (dayOk(cur) && dayOk(cmp)) {
          keptCurrent.push(cur);
          keptCompare.push(cmp);
        } else droppedDays.push(cur, cmp);
      } else if (cur) {
        if (dayOk(cur)) keptCurrent.push(cur);
        else droppedDays.push(cur);
      }
    }
  } else {
    for (const day of input.current) (dayOk(day) ? keptCurrent : droppedDays).push(day);
  }

  const droppedBeforeFirstFile = [...new Set(droppedDays)].filter((day) =>
    models.some(
      (model) => reportsOn(model, day) && model.firstSettled != null && day < model.firstSettled,
    ),
  );

  const blocks = new Map<PayoutEstimateApp, PayoutEstimateBlock>();
  for (const app of input.apps) {
    const appModels = models.filter((model) => model.app === app);
    const current = startParts(chargeParts);
    const previous = startParts(chargeParts);
    const confirmedDays = new Set<string>();
    const estimatedDays = new Set<string>();
    const previousEstimated = new Set<string>();
    const estimatingModels = new Set<Model>();
    const add = (
      target: PayoutParts,
      days: readonly string[],
      onDay: (model: Model, day: string, kind: "actual" | "estimate") => void,
    ) => {
      for (const day of days) {
        for (const model of appModels) {
          if (!reportsOn(model, day)) continue;
          const value = cachedValue(model, day);
          if (!value) continue;
          const side = value.kind === "actual" ? "confirmed" : "estimated";
          for (const part of outParts) {
            const split = target[part] ?? zeroSplit();
            split[side] += value.parts[part];
            target[part] = split;
          }
          onDay(model, day, value.kind);
        }
      }
    };
    add(current, keptCurrent, (model, day, kind) => {
      if (kind === "actual") confirmedDays.add(day);
      else {
        estimatedDays.add(day);
        estimatingModels.add(model);
      }
    });
    if (input.compare) {
      add(previous, keptCompare, (_model, day, kind) => {
        if (kind === "estimate") previousEstimated.add(day);
      });
    }
    const passes = Object.fromEntries(
      [...PAYOUT_PASS_METRICS, ...(chargeParts ? PAYOUT_CHARGE_PARTS : [])].map(
        (metric: PayoutPassMetric) => [
          metric,
          [...estimatingModels].every((model) => input.passList(model.outletId, app, metric)),
        ],
      ),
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
            item.from <= day && day <= item.to && model.settled.has(day) && reportsOn(model, day),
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
      current: roundParts(current, chargeParts),
      previous:
        input.compare && keptCompare.length > 0 && hasFigures
          ? roundParts(previous, chargeParts)
          : null,
      previousEstimatedDays: previousEstimated.size,
      leftOutOutlets: leftOut.get(app) ?? [],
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
  return { blocks, droppedDays, droppedBeforeFirstFile, chartDays };
}
