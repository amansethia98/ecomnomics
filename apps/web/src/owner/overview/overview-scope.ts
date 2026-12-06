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
  return { salesPaise: scale(series.salesPaise, num, den), orders: scale(series.orders, num, den) };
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
  };
}

function sum(blocks: readonly PlatformBlock[], key: keyof PlatformBlock): number {
  return blocks.reduce(
    (total, block) => total + (typeof block[key] === "number" ? Number(block[key]) : 0),
    0,
  );
}

function sumPrev(blocks: readonly PlatformBlock[], key: keyof PlatformBlock["previous"]): number {
  return blocks.reduce((total, block) => total + block.previous[key], 0);
}

function cardsFromPlatforms(
  templates: readonly OverviewCard[],
  blocks: readonly PlatformBlock[],
  platform: OverviewPlatformFilter,
): OverviewCard[] {
  const sales = sum(blocks, "salesPaise");
  const orders = sum(blocks, "orders");
  const salesPrev = sumPrev(blocks, "salesPaise");
  const ordersPrev = sumPrev(blocks, "orders");
  const net = sum(blocks, "netPayoutPaise");
  const netPrev = sumPrev(blocks, "netPayoutPaise");
  const ads =
    platform === "swiggy"
      ? sum(blocks, "adsPaise")
      : platform === "zomato"
        ? sum(blocks, "adsPaise")
        : (blocks.find((item) => item.platform === "zomato")?.adsPaise ?? sum(blocks, "adsPaise"));
  const adsPrev =
    platform === "swiggy"
      ? sumPrev(blocks, "adsPaise")
      : platform === "zomato"
        ? sumPrev(blocks, "adsPaise")
        : (blocks.find((item) => item.platform === "zomato")?.previous.adsPaise ??
          sumPrev(blocks, "adsPaise"));
  const values: Record<string, { value: number | null; previous: number | null }> = {
    sales: { value: sales, previous: salesPrev },
    orders: { value: orders, previous: ordersPrev },
    aov: { value: aovPaise(sales, orders), previous: aovPaise(salesPrev, ordersPrev) },
    net_payout: { value: net, previous: netPrev },
    ad_spend: { value: ads, previous: adsPrev },
    platform_charges: {
      value: sum(blocks, "chargesPaise"),
      previous: sumPrev(blocks, "chargesPaise"),
    },
    discounts: {
      value: sum(blocks, "discountsPaise"),
      previous: sumPrev(blocks, "discountsPaise"),
    },
    refunds: { value: sum(blocks, "refundsPaise"), previous: sumPrev(blocks, "refundsPaise") },
    cancelled_payout: {
      value: sum(blocks, "cancelledPayoutPaise"),
      previous: sumPrev(blocks, "cancelledPayoutPaise"),
    },
    payout_pct: {
      value: payoutPct(net, sum(blocks, "grossSalesPaise")),
      previous: payoutPct(netPrev, sumPrev(blocks, "grossSalesPaise")),
    },
  };
  return templates.map((card) => {
    if (card.empty) return card;
    const next = values[card.key];
    return next ? { ...card, value: next.value, previous: next.previous } : card;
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
    latestPaidWeek: item.latestPaidWeek,
  }));
}

export function scopeOverview(
  data: OverviewData,
  filter: OverviewScope,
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
  const { num, den } = outletShare(data.outlets, filter.outletIds);
  const scaled = data.platforms.map((block) => scalePlatform(block, num, den));
  const platforms =
    filter.platform === "all"
      ? scaled
      : scaled.filter((block) => block.platform === filter.platform);
  const scaleSeries = (point: OverviewPoint) =>
    filterOutletParts(pickPoint(scalePoint(point, num, den), filter.platform), filter.outletIds);
  const daily = data.daily.map(scaleSeries);
  const compareDaily = data.compareDaily.map(scaleSeries);
  const historyDaily = (data.historyDaily ?? data.daily).map(scaleSeries);
  const unfiltered = filter.platform === "all" && num === den;
  return {
    cards: unfiltered ? data.cards : cardsFromPlatforms(data.cards, platforms, filter.platform),
    platforms,
    daily,
    compareDaily,
    historyDaily,
    outletLabel: outletScopeLabel(data.outlets, filter.outletIds),
    platformLabel: platformOnlyLabel(filter.platform),
    apps: appsFromPlatforms(platforms),
  };
}
