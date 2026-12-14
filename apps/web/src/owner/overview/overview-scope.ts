import type { PayoutCardMetric, PayoutEstimateBlock, PayoutSplit } from "@rakazo/contracts";
import { adSpendCard, payoutCard, shownPaise } from "@rakazo/contracts";
import type { AppDataSpan } from "../blocks/data-callout";
import { OUTLET_WEIGHTS } from "./overview-fixture";
import { platformOnlyLabel } from "./overview-labels";
import type {
  OutletSeries,
  OverviewCard,
  OverviewData,
  OverviewOutlet,
  OverviewPoint,
  PlatformBlock,
  PlatformSeries,
} from "./overview-model";
import { aovPaise, payoutPct } from "./overview-model";

/** Payout cards and the kind H metric each one shows. */
const PAYOUT_CARD_METRIC: Partial<Record<OverviewCard["key"], PayoutCardMetric>> = {
  net_payout: "net_payout",
  platform_charges: "platform_charges",
  refunds: "refunds",
  cancelled_payout: "cancelled_payout",
  payout_pct: "payout_pct",
};

function scaleSplit(split: PayoutSplit, num: number, den: number): PayoutSplit {
  return {
    confirmed: scale(split.confirmed, num, den),
    estimated: scale(split.estimated, num, den),
  };
}

function scaleParts(
  parts: PayoutEstimateBlock["current"],
  num: number,
  den: number,
): PayoutEstimateBlock["current"] {
  return {
    net_payout: scaleSplit(parts.net_payout, num, den),
    platform_charges: scaleSplit(parts.platform_charges, num, den),
    refunds: scaleSplit(parts.refunds, num, den),
    cancelled_payout: scaleSplit(parts.cancelled_payout, num, den),
    order_value: scaleSplit(parts.order_value, num, den),
    ads: scaleSplit(parts.ads, num, den),
    discounts: scaleSplit(parts.discounts, num, den),
  };
}

/** A payout card rebuilt from the shown platforms (kind H), or null when no block carries parts. */
function payoutCardFrom(
  template: OverviewCard,
  blocks: readonly PlatformBlock[],
): OverviewCard | null {
  const metric = PAYOUT_CARD_METRIC[template.key];
  if (!metric || !blocks.some((block) => block.payoutEstimate)) return null;
  const result = payoutCard(metric, blocks, { shown: true });
  const { empty: _empty, waiting: _waiting, ...rest } = template;
  return {
    ...rest,
    value: result.value,
    previous: result.previous,
    ...(result.matched !== undefined ? { matched: result.matched } : {}),
    estimate: result.estimate,
  };
}

/**
 * The Ad Spend card for the shown apps: label, help line and value cover the same apps.
 * `shown` are the blocks with data; `all` are the selected blocks (they name the card when none has data).
 */
function adSpendFrom(
  template: OverviewCard,
  shown: readonly PlatformBlock[],
  all: readonly PlatformBlock[],
): OverviewCard {
  const result = adSpendCard(shown, { shown: true });
  const names = shown.length > 0 ? result : adSpendCard(all);
  const { estimate: _estimate, empty: _empty, waiting: _waiting, ...rest } = template;
  return {
    ...rest,
    label: names.label,
    tooltip: names.tooltip,
    value: result.value,
    previous: result.previous,
    ...(result.matched !== undefined ? { matched: result.matched } : {}),
    ...(result.estimate ? { estimate: result.estimate } : {}),
  };
}

export type OverviewPlatformFilter = "all" | "zomato" | "swiggy";

export type OverviewScope = {
  platform: OverviewPlatformFilter;
  /** null = every outlet. An empty array = none. */
  outletIds: string[] | null;
};

function scale(value: number, num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((value * num) / den);
}

function scaleSeries(series: PlatformSeries, num: number, den: number): PlatformSeries {
  return {
    salesPaise: scale(series.salesPaise, num, den),
    orders: scale(series.orders, num, den),
    ...(series.missing ? { missing: true } : {}),
  };
}

function scalePoint(point: OverviewPoint, num: number, den: number): OverviewPoint {
  const zomato = scaleSeries(point.zomato, num, den);
  const swiggy = scaleSeries(point.swiggy, num, den);
  return {
    ...point,
    zomato,
    swiggy,
    salesPaise: zomato.salesPaise + swiggy.salesPaise,
    orders: zomato.orders + swiggy.orders,
  };
}

function pickOutletPart(part: OutletSeries, platform: OverviewPlatformFilter): OutletSeries {
  if (platform === "all") return part;
  const chosen = part[platform];
  const empty: PlatformSeries = { salesPaise: 0, orders: 0 };
  return {
    salesPaise: chosen.salesPaise,
    orders: chosen.orders,
    zomato: platform === "zomato" ? chosen : empty,
    swiggy: platform === "swiggy" ? chosen : empty,
  };
}

function pickPoint(point: OverviewPoint, platform: OverviewPlatformFilter): OverviewPoint {
  const outlets = point.outlets
    ? Object.fromEntries(
        Object.entries(point.outlets).map(([id, part]) => [id, pickOutletPart(part, platform)]),
      )
    : point.outlets;
  if (platform === "all") return outlets === point.outlets ? point : { ...point, outlets };
  const part = point[platform];
  const empty: PlatformSeries = { salesPaise: 0, orders: 0 };
  return {
    ...point,
    salesPaise: part.salesPaise,
    orders: part.orders,
    // The picked app has no report that day: the whole line breaks there.
    ...(part.missing ? { missing: true } : {}),
    zomato: platform === "zomato" ? part : empty,
    swiggy: platform === "swiggy" ? part : empty,
    outlets,
  };
}

/** Keep only the selected outlets' parts. The day's totals stay as they were scaled. */
function filterOutletParts(point: OverviewPoint, outletIds: string[] | null): OverviewPoint {
  if (outletIds === null || !point.outlets) return point;
  const allowed = new Set(outletIds);
  const outlets = Object.fromEntries(
    Object.entries(point.outlets).filter(([id]) => allowed.has(id)),
  );
  return { ...point, outlets };
}

function outletShare(
  outlets: readonly OverviewOutlet[],
  outletIds: string[] | null,
): {
  num: number;
  den: number;
} {
  const den =
    outlets.reduce((sum, item) => sum + (OUTLET_WEIGHTS[item.id] ?? 1), 0) || outlets.length;
  if (outletIds !== null && outletIds.length === 0) return { num: 0, den: den || 1 };
  if (outlets.length <= 1) return { num: 1, den: 1 };
  const selected =
    outletIds === null ? outlets : outlets.filter((item) => outletIds.includes(item.id));
  const num = selected.reduce((sum, item) => sum + (OUTLET_WEIGHTS[item.id] ?? 1), 0);
  return { num: num || den, den };
}

function scalePlatform(block: PlatformBlock, num: number, den: number): PlatformBlock {
  const salesPaise = scale(block.salesPaise, num, den);
  const orders = scale(block.orders, num, den);
  const netPayoutPaise = scale(block.netPayoutPaise, num, den);
  const grossSalesPaise = scale(block.grossSalesPaise, num, den);
  const previous = {
    salesPaise: scale(block.previous.salesPaise, num, den),
    orders: scale(block.previous.orders, num, den),
    adsPaise: scale(block.previous.adsPaise, num, den),
    chargesPaise: scale(block.previous.chargesPaise, num, den),
    discountsPaise: scale(block.previous.discountsPaise, num, den),
    refundsPaise: scale(block.previous.refundsPaise, num, den),
    netPayoutPaise: scale(block.previous.netPayoutPaise, num, den),
    cancelledPayoutPaise: scale(block.previous.cancelledPayoutPaise, num, den),
    grossSalesPaise: scale(block.previous.grossSalesPaise, num, den),
  };
  return {
    ...block,
    salesPaise,
    orders,
    adsPaise: scale(block.adsPaise, num, den),
    chargesPaise: scale(block.chargesPaise, num, den),
    discountsPaise: scale(block.discountsPaise, num, den),
    refundsPaise: scale(block.refundsPaise, num, den),
    netPayoutPaise,
    cancelledPayoutPaise: scale(block.cancelledPayoutPaise, num, den),
    grossSalesPaise,
    payoutPct: payoutPct(netPayoutPaise, grossSalesPaise) ?? 0,
    previous,
    ...(block.matched
      ? {
          matched: Object.fromEntries(
            Object.entries(block.matched).map(([key, value]) => [key, scale(value, num, den)]),
          ) as typeof block.matched,
        }
      : {}),
    ...(block.payoutEstimate
      ? {
          payoutEstimate: {
            ...block.payoutEstimate,
            current: scaleParts(block.payoutEstimate.current, num, den),
            previous: block.payoutEstimate.previous
              ? scaleParts(block.payoutEstimate.previous, num, den)
              : null,
            ...(block.payoutEstimate.matched
              ? { matched: scaleParts(block.payoutEstimate.matched, num, den) }
              : {}),
          },
        }
      : {}),
  };
}

/** Money adds up as each app's shown (whole-rupee) figure, so Both is exactly Zomato + Swiggy. */
function addShown(key: string, value: number): number {
  return key.endsWith("Paise") ? shownPaise(value) : value;
}

function sum(blocks: readonly PlatformBlock[], key: keyof PlatformBlock): number {
  return blocks.reduce(
    (total, block) =>
      total + (typeof block[key] === "number" ? addShown(key, Number(block[key])) : 0),
    0,
  );
}

function sumPrev(blocks: readonly PlatformBlock[], key: keyof PlatformBlock["previous"]): number {
  return blocks.reduce((total, block) => total + addShown(key, block.previous[key]), 0);
}

/** Compare on: the current figure over only the paired days (the change % base). */
function sumMatched(
  blocks: readonly PlatformBlock[],
  key: keyof PlatformBlock["previous"],
): number | null {
  if (!blocks.some((block) => block.matched)) return null;
  return blocks.reduce(
    (total, block) => total + (block.matched ? addShown(key, block.matched[key]) : 0),
    0,
  );
}

function cardsFromPlatforms(
  templates: readonly OverviewCard[],
  blocks: readonly PlatformBlock[],
  platform: OverviewPlatformFilter,
  live = false,
): OverviewCard[] {
  if (live) return liveCardsFromPlatforms(templates, blocks, platform);
  const sales = sum(blocks, "salesPaise");
  const orders = sum(blocks, "orders");
  const salesPrev = sumPrev(blocks, "salesPaise");
  const ordersPrev = sumPrev(blocks, "orders");
  const net = sum(blocks, "netPayoutPaise");
  const netPrev = sumPrev(blocks, "netPayoutPaise");
  const m = (key: keyof PlatformBlock["previous"]) => sumMatched(blocks, key);
  const salesM = m("salesPaise");
  const ordersM = m("orders");
  const netM = m("netPayoutPaise");
  const grossM = m("grossSalesPaise");
  const values: Record<
    string,
    { value: number | null; previous: number | null; matched: number | null }
  > = {
    sales: { value: sales, previous: salesPrev, matched: salesM },
    orders: { value: orders, previous: ordersPrev, matched: ordersM },
    aov: {
      value: aovPaise(sales, orders),
      previous: aovPaise(salesPrev, ordersPrev),
      matched: salesM == null || ordersM == null ? null : aovPaise(salesM, ordersM),
    },
    net_payout: { value: net, previous: netPrev, matched: netM },
    platform_charges: {
      value: sum(blocks, "chargesPaise"),
      previous: sumPrev(blocks, "chargesPaise"),
      matched: m("chargesPaise"),
    },
    discounts: {
      value: sum(blocks, "discountsPaise"),
      previous: sumPrev(blocks, "discountsPaise"),
      matched: m("discountsPaise"),
    },
    refunds: {
      value: sum(blocks, "refundsPaise"),
      previous: sumPrev(blocks, "refundsPaise"),
      matched: m("refundsPaise"),
    },
    cancelled_payout: {
      value: sum(blocks, "cancelledPayoutPaise"),
      previous: sumPrev(blocks, "cancelledPayoutPaise"),
      matched: m("cancelledPayoutPaise"),
    },
    payout_pct: {
      value: payoutPct(net, sum(blocks, "grossSalesPaise")),
      previous: payoutPct(netPrev, sumPrev(blocks, "grossSalesPaise")),
      matched: netM == null || grossM == null ? null : payoutPct(netM, grossM),
    },
  };
  return templates.map((card) => {
    if (card.key === "ad_spend") {
      // The approved made-up page keeps Zomato's daily ad spend for All; each app filter is its own.
      const shown =
        platform === "all" ? blocks.filter((block) => block.platform === "zomato") : blocks;
      return adSpendFrom(card, shown, blocks);
    }
    const payout = payoutCardFrom(card, blocks);
    if (payout) return payout;
    if (card.empty) return card;
    const next = values[card.key];
    return next
      ? { ...card, value: next.value, previous: next.previous, matched: next.matched }
      : card;
  });
}

/**
 * Live data: a block with no daily data or no paid week adds nothing, and when no
 * selected block has any, the card says so ("—" / first payout not in yet)
 * instead of showing ₹0.
 */
/**
 * An app has daily figures in the shown days when the server counted any (a lagging app still has
 * its earlier days). Older payloads without the count fall back to "has a newest day".
 */
export function hasDailyFigures(block: Pick<PlatformBlock, "daysShown" | "latestDaily">): boolean {
  return block.daysShown != null ? block.daysShown > 0 : Boolean(block.latestDaily);
}

function liveCardsFromPlatforms(
  templates: readonly OverviewCard[],
  blocks: readonly PlatformBlock[],
  platform: OverviewPlatformFilter,
): OverviewCard[] {
  const daily = blocks.filter(hasDailyFigures);
  const paid = blocks.filter((block) => block.latestPaidWeek);
  const computed = cardsFromPlatforms(templates, daily, platform);
  const weekly = cardsFromPlatforms(templates, paid, platform);
  return templates.map((template, index) => {
    const fromDaily = computed[index] ?? template;
    const fromWeek = weekly[index] ?? template;
    if (template.key === "ad_spend") {
      return adSpendFrom(template, daily, blocks);
    }
    const payout = payoutCardFrom(template, blocks);
    if (payout) return payout;
    if (template.basis === "week") {
      if (paid.length === 0) {
        return { ...template, value: null, previous: null, empty: "no-payout", waiting: true };
      }
      const { empty: _empty, ...rest } = template;
      return {
        ...rest,
        value: fromWeek.value,
        previous: fromWeek.previous,
        matched: fromWeek.matched ?? null,
      };
    }
    // Nothing to show yet (e.g. the app just switched and its figures are still loading): a
    // plain dash, never the old figures' "Not in yet" or estimate line.
    if (daily.length === 0) return { ...withoutEstimate(template), value: null, previous: null };
    return fromDaily;
  });
}

export function outletScopeLabel(
  outlets: readonly OverviewOutlet[],
  outletIds: string[] | null,
): string {
  if (outletIds !== null && outletIds.length === 0) return "Select outlets";
  if (outlets.length <= 1) {
    return outlets[0] ? `${outlets[0].name} (1 outlet)` : "1 outlet";
  }
  const selected =
    outletIds === null ? outlets : outlets.filter((item) => outletIds.includes(item.id));
  if (selected.length === outlets.length || outletIds === null) return `${outlets.length} outlets`;
  if (selected.length === 1) return selected[0]?.name ?? "1 outlet";
  return `${selected.length} of ${outlets.length} outlets`;
}

export function appsFromPlatforms(platforms: readonly PlatformBlock[]): AppDataSpan[] {
  return platforms.map((item) => ({
    name: item.name,
    latestDaily: item.latestDaily,
    ...(item.lastDaily ? { lastDaily: item.lastDaily } : {}),
    latestPaidWeek: item.latestPaidWeek,
    ...(item.pendingWeek ? { pendingWeek: item.pendingWeek } : {}),
    ...(item.payoutEstimate !== undefined
      ? {
          lastActualPayout: item.payoutEstimate?.lastActual ?? null,
          payoutEstimated: (item.payoutEstimate?.estimatedDays ?? 0) > 0,
        }
      : {}),
  }));
}

export function scopeOverview(
  data: OverviewData,
  filter: OverviewScope,
  options?: { live?: boolean },
): {
  cards: OverviewCard[];
  platforms: PlatformBlock[];
  daily: OverviewPoint[];
  compareDaily: OverviewPoint[];
  historyDaily: OverviewPoint[];
  outletLabel: string;
  platformLabel: string | null;
  apps: AppDataSpan[];
} {
  const live = Boolean(options?.live);
  // Live data is already scoped to the selected outlets by the server: never scale it.
  const { num, den } = live ? { num: 1, den: 1 } : outletShare(data.outlets, filter.outletIds);
  const noneSelected = live && filter.outletIds !== null && filter.outletIds.length === 0;
  // Made-up data with no outlet picked scales to zero; payout figures then have nothing to
  // estimate from, so they show "—" like a live page with no outlet picked.
  const noPayoutScope = !live && num === 0;
  const scaled = live
    ? data.platforms
    : data.platforms.map((block) => scalePlatform(block, num, den));
  const picked =
    filter.platform === "all"
      ? scaled
      : scaled.filter((block) => block.platform === filter.platform);
  // No outlet picked (live): keep the layout, show "—" in every figure.
  const platforms =
    noneSelected || noPayoutScope
      ? picked.map((block) => ({
          ...block,
          ...(noneSelected
            ? {
                latestDaily: null,
                lastDaily: null,
                daysShown: 0,
                latestPaidWeek: null,
                pendingWeek: null,
              }
            : {}),
          payoutEstimate: null,
        }))
      : picked;
  const scaleSeries = (point: OverviewPoint) =>
    filterOutletParts(pickPoint(scalePoint(point, num, den), filter.platform), filter.outletIds);
  const series = (points: readonly OverviewPoint[]) =>
    noneSelected ? [] : points.map(scaleSeries);
  const daily = series(data.daily);
  const compareDaily = series(data.compareDaily);
  const historyDaily = series(data.historyDaily ?? data.daily);
  const unfiltered = filter.platform === "all" && num === den;
  const cards = noneSelected
    ? data.cards.map(({ estimate: _estimate, ...card }) => ({
        ...card,
        value: null,
        previous: null,
      }))
    : unfiltered
      ? // Live answers carry exact paise. Payout cards are rebuilt from the shown apps so the
        // rounding rule is the same as on the other pages: the sum of each app's rounded figure.
        live
        ? data.cards.map((card) => payoutCardFrom(card, platforms) ?? card)
        : data.cards
      : cardsFromPlatforms(data.cards, platforms, filter.platform, live).map((card) =>
          noPayoutScope && card.key in PAYOUT_CARD_METRIC
            ? { ...withoutEstimate(card), value: null, previous: null }
            : card,
        );
  return {
    cards,
    platforms,
    daily,
    compareDaily,
    historyDaily,
    outletLabel: outletScopeLabel(data.outlets, filter.outletIds),
    platformLabel: platformOnlyLabel(filter.platform),
    apps: appsFromPlatforms(noneSelected || noPayoutScope ? picked : platforms),
  };
}

function withoutEstimate(card: OverviewCard): OverviewCard {
  const { estimate: _estimate, ...rest } = card;
  return rest;
}
