import type { PayoutCardMetric, PayoutEstimateBlock, PayoutParts } from "@rakazo/contracts";
import { OWNER_FIGURES, payoutCard, STARTING_PASS_TABLE, zeroParts } from "@rakazo/contracts";
import type {
  OutletSeries,
  OverviewCard,
  OverviewData,
  OverviewOutlet,
  OverviewPoint,
  PlatformBlock,
  PlatformSeries,
} from "./overview-model";
import { aovPaise } from "./overview-model";

const TOOLTIPS: Record<string, string> = {
  sales: OWNER_FIGURES.sales.info,
  orders: OWNER_FIGURES.orders.info,
  aov: OWNER_FIGURES.avg_sale.info,
  net_payout: OWNER_FIGURES.net_payout.info,
  ad_spend: OWNER_FIGURES.ad_spend_daily.info,
  platform_charges: OWNER_FIGURES.platform_charges.info,
  discounts: OWNER_FIGURES.discounts_daily.info,
  refunds: OWNER_FIGURES.refunds.info,
  cancelled_payout: OWNER_FIGURES.cancelled_payout.info,
  payout_pct: OWNER_FIGURES.payout_pct.info,
};

const SALES = 17_771_300;
const SALES_PREV = 17_405_800;
const ORDERS = 363;
const ORDERS_PREV = 362;

function cards(
  overrides: Partial<Record<OverviewCard["key"], Partial<OverviewCard>>> = {},
): OverviewCard[] {
  const aov = aovPaise(SALES, ORDERS);
  const aovPrev = aovPaise(SALES_PREV, ORDERS_PREV);
  const base: OverviewCard[] = [
    {
      key: "sales",
      label: OWNER_FIGURES.sales.label,
      tooltip: TOOLTIPS.sales ?? "",
      basis: "daily",
      metricKey: "ops_sales_paise",
      value: SALES,
      previous: SALES_PREV,
      unit: "paise",
    },
    {
      key: "orders",
      label: OWNER_FIGURES.orders.label,
      tooltip: TOOLTIPS.orders ?? "",
      basis: "daily",
      metricKey: "delivered_orders",
      value: ORDERS,
      previous: ORDERS_PREV,
      unit: "count",
    },
    {
      key: "aov",
      label: OWNER_FIGURES.avg_sale.label,
      tooltip: TOOLTIPS.aov ?? "",
      basis: "daily",
      metricKey: "aov_paise",
      value: aov,
      previous: aovPrev,
      unit: "paise",
    },
    {
      key: "net_payout",
      label: OWNER_FIGURES.net_payout.label,
      tooltip: TOOLTIPS.net_payout ?? "",
      basis: "daily",
      metricKey: "net_payout_paise",
      value: 10_637_300,
      previous: 16_166_100,
      unit: "paise",
      waiting: true,
    },
    {
      key: "ad_spend",
      label: OWNER_FIGURES.ad_spend_daily.label,
      tooltip: TOOLTIPS.ad_spend ?? "",
      basis: "daily",
      metricKey: "ad_spend_paise",
      value: 1_539_500,
      previous: 1_564_500,
      unit: "paise",
    },
    {
      key: "platform_charges",
      label: OWNER_FIGURES.platform_charges.label,
      tooltip: TOOLTIPS.platform_charges ?? "",
      basis: "daily",
      metricKey: "platform_charges_paise",
      value: 6_153_800,
      previous: 8_716_400,
      unit: "paise",
    },
    {
      key: "discounts",
      label: OWNER_FIGURES.discounts_daily.label,
      tooltip: TOOLTIPS.discounts ?? "",
      basis: "daily",
      metricKey: "discount_paise",
      value: 5_396_000,
      previous: 5_173_500,
      unit: "paise",
    },
    {
      key: "refunds",
      label: OWNER_FIGURES.refunds.label,
      tooltip: TOOLTIPS.refunds ?? "",
      basis: "daily",
      metricKey: "complaints_cancellation_charges_paise",
      value: 38_100,
      previous: 137_500,
      unit: "paise",
    },
    {
      key: "cancelled_payout",
      label: OWNER_FIGURES.cancelled_payout.label,
      tooltip: TOOLTIPS.cancelled_payout ?? "",
      basis: "daily",
      metricKey: "cancelled_payout_paise",
      value: 39_000,
      previous: 82_100,
      unit: "paise",
    },
    {
      key: "payout_pct",
      label: OWNER_FIGURES.payout_pct.label,
      tooltip: TOOLTIPS.payout_pct ?? "",
      basis: "daily",
      metricKey: "payout_pct",
      value: 40.4,
      previous: 43.770314,
      unit: "pct",
    },
  ];
  // The change % compares matched figures; the made-up period has every day paired.
  return base.map((card) => {
    const merged = { ...card, ...overrides[card.key] };
    return merged.previous != null ? { ...merged, matched: merged.value } : merged;
  });
}

const ZOMATO_PREV = {
  salesPaise: 9_480_000,
  orders: 190,
  adsPaise: 1_800_000,
  chargesPaise: 2_800_000,
  discountsPaise: 2_800_000,
  refundsPaise: 0,
  netPayoutPaise: 5_500_000,
  cancelledPayoutPaise: 25_000,
  grossSalesPaise: 19_000_000,
};

const SWIGGY_PREV = {
  salesPaise: 7_925_800,
  orders: 172,
  adsPaise: 1_680_000,
  chargesPaise: 5_916_400,
  discountsPaise: 2_373_500,
  refundsPaise: 137_500,
  netPayoutPaise: 10_666_100,
  cancelledPayoutPaise: 57_100,
  grossSalesPaise: 17_933_937,
};

const PLATFORM_BLOCKS: PlatformBlock[] = [
  {
    platform: "zomato",
    name: "Zomato",
    salesPaise: 10_237_300,
    orders: 207,
    adsPaise: 1_539_500,
    chargesPaise: 3_157_800,
    discountsPaise: 2_398_300,
    refundsPaise: 0,
    netPayoutPaise: 6_026_100,
    cancelledPayoutPaise: 21_000,
    grossSalesPaise: 13_541_798,
    payoutPct: 44.5,
    previous: ZOMATO_PREV,
    latestDaily: "2026-12-01",
    latestPaidWeek: { from: "2026-11-16", toInclusive: "2026-11-22" },
  },
  {
    platform: "swiggy",
    name: "Swiggy",
    salesPaise: 7_534_000,
    orders: 156,
    adsPaise: 1_743_800,
    adsWeekly: true,
    chargesPaise: 2_996_000,
    discountsPaise: 2_997_700,
    refundsPaise: 38_100,
    netPayoutPaise: 4_611_100,
    cancelledPayoutPaise: 18_000,
    grossSalesPaise: 12_808_611,
    payoutPct: 36.0,
    previous: SWIGGY_PREV,
    latestDaily: "2026-12-01",
    latestPaidWeek: { from: "2026-11-15", toInclusive: "2026-11-21" },
  },
];

// Every made-up day is paired, so the matched figures are the whole period's.
const PLATFORMS: PlatformBlock[] = PLATFORM_BLOCKS.map((block) => ({
  ...block,
  matched: {
    salesPaise: block.salesPaise,
    orders: block.orders,
    adsPaise: block.adsPaise,
    chargesPaise: block.chargesPaise,
    discountsPaise: block.discountsPaise,
    refundsPaise: block.refundsPaise,
    netPayoutPaise: block.netPayoutPaise,
    cancelledPayoutPaise: block.cancelledPayoutPaise,
    grossSalesPaise: block.grossSalesPaise,
  },
}));

type FixturePayoutTotals = {
  net_payout: number;
  platform_charges: number;
  refunds: number;
  cancelled_payout: number;
  order_value: number;
  ads: number;
  discounts: number;
};

/** Made-up kind H parts: `estimatedShare` of each total is estimated, the rest confirmed. */
function fixturePayout(options: {
  app: "zomato" | "swiggy";
  lastActual: string | null;
  totals: FixturePayoutTotals;
  previous: FixturePayoutTotals;
  estimatedShare: number;
  previousEstimatedShare: number;
  estimatedDays: number;
  previousEstimatedDays: number;
  confirmedFrom: string | null;
  confirmedTo: string | null;
  estimatedFrom: string | null;
  estimatedTo: string | null;
}): PayoutEstimateBlock {
  const split = (totals: FixturePayoutTotals, share: number): PayoutParts => {
    const parts = zeroParts();
    for (const key of Object.keys(totals) as Array<keyof FixturePayoutTotals>) {
      const estimated = Math.round(totals[key] * share);
      parts[key] = { confirmed: totals[key] - estimated, estimated };
    }
    return parts;
  };
  return {
    lastActual: options.lastActual,
    weeks: options.estimatedDays > 0 ? 4 : 0,
    days: options.lastActual ? 7 : 0,
    estimatedDays: options.estimatedDays,
    confirmedFrom: options.confirmedFrom,
    confirmedTo: options.confirmedTo,
    estimatedFrom: options.estimatedFrom,
    estimatedTo: options.estimatedTo,
    passes: { ...STARTING_PASS_TABLE[options.app] },
    current: split(options.totals, options.estimatedShare),
    previous: options.lastActual ? split(options.previous, options.previousEstimatedShare) : null,
    previousEstimatedDays: options.previousEstimatedDays,
    leftOutOutlets: [],
  };
}

function totalsOf(
  block: Pick<
    PlatformBlock,
    | "netPayoutPaise"
    | "chargesPaise"
    | "refundsPaise"
    | "cancelledPayoutPaise"
    | "grossSalesPaise"
    | "adsPaise"
    | "discountsPaise"
  >,
): FixturePayoutTotals {
  return {
    net_payout: block.netPayoutPaise,
    platform_charges: block.chargesPaise,
    refunds: block.refundsPaise,
    cancelled_payout: block.cancelledPayoutPaise,
    order_value: block.grossSalesPaise,
    ads: block.adsPaise,
    discounts: block.discountsPaise,
  };
}

/** Fixture payout parts per app: "estimate" (default, Last 7 Days), "settled" or "empty". */
function withFixturePayout(
  block: PlatformBlock,
  mode: "estimate" | "settled" | "empty",
): PlatformBlock {
  const totals = totalsOf(block);
  const previous = totalsOf({ ...block.previous, adsPaise: block.previous.adsPaise });
  if (mode === "empty") {
    return {
      ...block,
      payoutEstimate: fixturePayout({
        app: block.platform,
        lastActual: null,
        totals,
        previous,
        estimatedShare: 0,
        previousEstimatedShare: 0,
        estimatedDays: 0,
        previousEstimatedDays: 0,
        confirmedFrom: null,
        confirmedTo: null,
        estimatedFrom: null,
        estimatedTo: null,
      }),
    };
  }
  if (mode === "settled") {
    return {
      ...block,
      payoutEstimate: fixturePayout({
        app: block.platform,
        lastActual: "2026-12-01",
        totals,
        previous,
        estimatedShare: 0,
        previousEstimatedShare: 0,
        estimatedDays: 0,
        previousEstimatedDays: 0,
        confirmedFrom: "2026-11-25",
        confirmedTo: "2026-12-01",
        estimatedFrom: null,
        estimatedTo: null,
      }),
    };
  }
  const zomato = block.platform === "zomato";
  return {
    ...block,
    payoutEstimate: fixturePayout({
      app: block.platform,
      lastActual: zomato ? "2026-11-29" : "2026-11-21",
      totals,
      previous,
      estimatedShare: zomato ? 2 / 7 : 1,
      previousEstimatedShare: zomato ? 0 : 3 / 7,
      estimatedDays: zomato ? 2 : 7,
      previousEstimatedDays: zomato ? 0 : 3,
      confirmedFrom: zomato ? "2026-11-25" : null,
      confirmedTo: zomato ? "2026-11-29" : null,
      estimatedFrom: zomato ? "2026-11-30" : "2026-11-25",
      estimatedTo: "2026-12-01",
    }),
  };
}

const FIXTURE_PAYOUT_CARDS: Partial<Record<OverviewCard["key"], PayoutCardMetric>> = {
  net_payout: "net_payout",
  platform_charges: "platform_charges",
  refunds: "refunds",
  cancelled_payout: "cancelled_payout",
  payout_pct: "payout_pct",
};

/** Payout cards worked out from the platform parts, the same way the server does. */
function withPayoutCards(
  cardList: OverviewCard[],
  platforms: readonly PlatformBlock[],
): OverviewCard[] {
  return cardList.map((card) => {
    const metric = FIXTURE_PAYOUT_CARDS[card.key];
    if (!metric) return card;
    const result = payoutCard(metric, platforms);
    const { empty: _empty, waiting: _waiting, ...rest } = card;
    return {
      ...rest,
      value: result.value,
      previous: result.previous,
      ...(result.previous != null ? { matched: result.value } : {}),
      estimate: result.estimate,
    };
  });
}

const DAILY: OverviewPoint[] = [
  {
    date: "2026-11-25",
    salesPaise: 1_991_200,
    orders: 42,
    zomato: { salesPaise: 1_147_047, orders: 24 },
    swiggy: { salesPaise: 844_153, orders: 18 },
  },
  {
    date: "2026-11-26",
    salesPaise: 2_380_900,
    orders: 49,
    zomato: { salesPaise: 1_371_537, orders: 28 },
    swiggy: { salesPaise: 1_009_363, orders: 21 },
  },
  {
    date: "2026-11-27",
    salesPaise: 2_376_200,
    orders: 50,
    zomato: { salesPaise: 1_368_829, orders: 29 },
    swiggy: { salesPaise: 1_007_371, orders: 21 },
  },
  {
    date: "2026-11-28",
    salesPaise: 2_649_400,
    orders: 54,
    zomato: { salesPaise: 1_526_208, orders: 31 },
    swiggy: { salesPaise: 1_123_192, orders: 23 },
  },
  {
    date: "2026-11-29",
    salesPaise: 4_115_500,
    orders: 78,
    zomato: { salesPaise: 2_370_767, orders: 44 },
    swiggy: { salesPaise: 1_744_733, orders: 34 },
  },
  {
    date: "2026-11-30",
    salesPaise: 2_098_100,
    orders: 45,
    zomato: { salesPaise: 1_208_627, orders: 26 },
    swiggy: { salesPaise: 889_473, orders: 19 },
  },
  {
    date: "2026-12-01",
    salesPaise: 2_160_000,
    orders: 45,
    zomato: { salesPaise: 1_244_285, orders: 25 },
    swiggy: { salesPaise: 915_715, orders: 20 },
  },
];

const COMPARE_DAILY: OverviewPoint[] = [
  {
    date: "2026-11-18",
    salesPaise: 1_950_247,
    orders: 42,
    zomato: { salesPaise: 1_123_455, orders: 24 },
    swiggy: { salesPaise: 826_792, orders: 18 },
  },
  {
    date: "2026-11-19",
    salesPaise: 2_331_932,
    orders: 49,
    zomato: { salesPaise: 1_343_328, orders: 28 },
    swiggy: { salesPaise: 988_604, orders: 21 },
  },
  {
    date: "2026-11-20",
    salesPaise: 2_327_329,
    orders: 50,
    zomato: { salesPaise: 1_340_677, orders: 28 },
    swiggy: { salesPaise: 986_652, orders: 22 },
  },
  {
    date: "2026-11-21",
    salesPaise: 2_594_910,
    orders: 54,
    zomato: { salesPaise: 1_494_819, orders: 31 },
    swiggy: { salesPaise: 1_100_091, orders: 23 },
  },
  {
    date: "2026-11-22",
    salesPaise: 4_030_857,
    orders: 78,
    zomato: { salesPaise: 2_322_008, orders: 44 },
    swiggy: { salesPaise: 1_708_849, orders: 34 },
  },
  {
    date: "2026-11-23",
    salesPaise: 2_054_949,
    orders: 45,
    zomato: { salesPaise: 1_183_770, orders: 26 },
    swiggy: { salesPaise: 871_179, orders: 19 },
  },
  {
    date: "2026-11-24",
    salesPaise: 2_115_576,
    orders: 44,
    zomato: { salesPaise: 1_218_694, orders: 25 },
    swiggy: { salesPaise: 896_882, orders: 19 },
  },
];

/** Weights used to scope multi-outlet fixtures. The first three still sum to 10. */
export const OUTLET_WEIGHTS: Record<string, number> = {
  "outlet-salt-lake": 5,
  "outlet-park-street": 3,
  "outlet-howrah": 2,
};

/** Made-up outlets only. The first three stay area-less so 1- and 3-outlet lists are flat. */
const MORE_OUTLETS: OverviewOutlet[] = [
  { id: "outlet-cedar-lane", name: "Cedar Lane", area: "Salt Lake City", platforms: ["zomato"] },
  {
    id: "outlet-maple-yard",
    name: "Maple Yard",
    area: "Salt Lake City",
    platforms: ["zomato", "swiggy"],
  },
  { id: "outlet-lake-end", name: "Lake End", area: "Salt Lake City", platforms: ["swiggy"] },
  { id: "outlet-east-court", name: "East Court", area: "Central", platforms: ["zomato", "swiggy"] },
  { id: "outlet-clock-tower", name: "Clock Tower", area: "Central", platforms: ["zomato"] },
  { id: "outlet-orchard-row", name: "Orchard Row", area: "Central", platforms: ["swiggy"] },
  {
    id: "outlet-amber-court",
    name: "Amber Court",
    area: "Central",
    platforms: ["zomato", "swiggy"],
  },
  {
    id: "outlet-west-bridge",
    name: "West Bridge",
    area: "Howrah",
    platforms: ["zomato", "swiggy"],
  },
  { id: "outlet-stone-bridge", name: "Stone Bridge", area: "Howrah", platforms: ["zomato"] },
  { id: "outlet-ferry-ghat", name: "Ferry Ghat", area: "Howrah", platforms: ["swiggy"] },
  {
    id: "outlet-harbour-view",
    name: "Harbour View",
    area: "Howrah",
    platforms: ["zomato", "swiggy"],
  },
  { id: "outlet-river-walk", name: "River Walk", area: "South", platforms: ["zomato"] },
  { id: "outlet-hill-view", name: "Hill View", area: "South", platforms: ["zomato", "swiggy"] },
  { id: "outlet-south-gate", name: "South Gate", area: "South", platforms: ["swiggy"] },
  { id: "outlet-meadow-lane", name: "Meadow Lane", area: "South", platforms: ["zomato", "swiggy"] },
  { id: "outlet-palm-grove", name: "Palm Grove", area: "South", platforms: ["zomato"] },
  { id: "outlet-north-park", name: "North Park", area: "North", platforms: ["zomato", "swiggy"] },
  { id: "outlet-pine-crescent", name: "Pine Crescent", area: "North", platforms: ["swiggy"] },
  { id: "outlet-willow-bend", name: "Willow Bend", area: "North", platforms: ["zomato"] },
  { id: "outlet-canal-side", name: "Canal Side", area: "North", platforms: ["zomato", "swiggy"] },
  { id: "outlet-garden-reach", name: "Garden Reach", area: "North", platforms: ["swiggy"] },
  { id: "outlet-ridge-road", name: "Ridge Road", area: "North", platforms: ["zomato", "swiggy"] },
];

const BASE_OUTLETS: OverviewOutlet[] = [
  { id: "outlet-salt-lake", name: "Salt Lake", platforms: ["zomato", "swiggy"] },
  { id: "outlet-park-street", name: "Park Street", platforms: ["zomato", "swiggy"] },
  { id: "outlet-howrah", name: "Howrah", platforms: ["zomato", "swiggy"] },
];

const BASE_AREAS: Record<string, string> = {
  "outlet-salt-lake": "Salt Lake City",
  "outlet-park-street": "Central",
  "outlet-howrah": "Howrah",
};

/** Made-up fixture list. Counts of 1 and 3 are a flat list; 25 is grouped by area. */
export function fixtureOutlets(count: number): OverviewOutlet[] {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 1;
  if (n <= 3) return BASE_OUTLETS.slice(0, n).map((item) => ({ ...item }));
  const bases = BASE_OUTLETS.map((item) => ({ ...item, area: BASE_AREAS[item.id] }));
  const list = [...bases, ...MORE_OUTLETS.map((item) => ({ ...item }))];
  return list.slice(0, Math.min(n, list.length));
}

// Unique made-up weights so a 25-outlet rank is stable. The first three stay 5, 3, 2.
{
  const taken = new Set(Object.values(OUTLET_WEIGHTS));
  let weight = 25;
  for (const item of MORE_OUTLETS) {
    while (taken.has(weight) || weight <= 0) weight -= 1;
    OUTLET_WEIGHTS[item.id] = weight;
    taken.add(weight);
    weight -= 1;
  }
}

function scaleInt(value: number, num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((value * num) / den);
}

const emptySeries = (): PlatformSeries => ({ salesPaise: 0, orders: 0 });

function hasApp(outlet: OverviewOutlet, app: "zomato" | "swiggy"): boolean {
  return (outlet.platforms ?? (["zomato", "swiggy"] as const)).includes(app);
}

/**
 * Split a day's totals across the fixture's outlets by weight (and by which apps
 * that outlet is linked to). Remainders from rounding go to the heaviest outlet
 * so the parts still add up to the day.
 */
export function attachOutletParts(
  daily: readonly OverviewPoint[],
  outlets: readonly OverviewOutlet[],
): OverviewPoint[] {
  if (outlets.length === 0) return daily.map((point) => ({ ...point }));
  return daily.map((point) => {
    const split = (app: "zomato" | "swiggy"): Map<string, PlatformSeries> => {
      const members = outlets.filter((outlet) => hasApp(outlet, app));
      const den =
        members.reduce((sum, outlet) => sum + (OUTLET_WEIGHTS[outlet.id] ?? 1), 0) ||
        members.length;
      const raw = members.map((outlet) => ({
        id: outlet.id,
        salesPaise: scaleInt(point[app].salesPaise, OUTLET_WEIGHTS[outlet.id] ?? 1, den),
        orders: scaleInt(point[app].orders, OUTLET_WEIGHTS[outlet.id] ?? 1, den),
      }));
      const fix = (key: "salesPaise" | "orders", target: number) => {
        const sum = raw.reduce((total, row) => total + row[key], 0);
        const delta = target - sum;
        if (!delta || raw.length === 0) return;
        const biggest = raw.reduce((lead, row) =>
          (OUTLET_WEIGHTS[row.id] ?? 1) > (OUTLET_WEIGHTS[lead.id] ?? 1) ? row : lead,
        );
        biggest[key] += delta;
      };
      fix("salesPaise", point[app].salesPaise);
      fix("orders", point[app].orders);
      return new Map(
        raw.map((row) => [row.id, { salesPaise: row.salesPaise, orders: row.orders }]),
      );
    };
    const zomatoParts = split("zomato");
    const swiggyParts = split("swiggy");
    const outletsParts: Record<string, OutletSeries> = {};
    for (const outlet of outlets) {
      const zomato = zomatoParts.get(outlet.id) ?? emptySeries();
      const swiggy = swiggyParts.get(outlet.id) ?? emptySeries();
      outletsParts[outlet.id] = {
        salesPaise: zomato.salesPaise + swiggy.salesPaise,
        orders: zomato.orders + swiggy.orders,
        zomato,
        swiggy,
      };
    }
    return { ...point, outlets: outletsParts };
  });
}

/** Made-up peaks (paise) for the lakh-axis pair: about ₹20K and ₹2.5L. */
const LAKH_AXIS_PEAKS_PAISE: Record<string, number> = {
  "outlet-salt-lake": 2_000_000,
  "outlet-park-street": 25_000_000,
};

/** Rescale each outlet's series so its peak matches the lakh-axis targets. */
function scaleLakhOutletParts(
  daily: readonly OverviewPoint[],
  outlets: readonly OverviewOutlet[],
): OverviewPoint[] {
  const factors = new Map<string, number>();
  for (const outlet of outlets) {
    const peak = Math.max(0, ...daily.map((point) => point.outlets?.[outlet.id]?.salesPaise ?? 0));
    const target = LAKH_AXIS_PEAKS_PAISE[outlet.id];
    factors.set(outlet.id, peak > 0 && target ? target / peak : 1);
  }
  return daily.map((point) => {
    const outletsParts: Record<string, OutletSeries> = {};
    for (const outlet of outlets) {
      const part = point.outlets?.[outlet.id];
      const factor = factors.get(outlet.id) ?? 1;
      if (!part) continue;
      const salesPaise = Math.round(part.salesPaise * factor);
      const zomatoSales = Math.round(part.zomato.salesPaise * factor);
      outletsParts[outlet.id] = {
        salesPaise,
        orders: part.orders,
        zomato: { salesPaise: zomatoSales, orders: part.zomato.orders },
        swiggy: { salesPaise: salesPaise - zomatoSales, orders: part.swiggy.orders },
      };
    }
    const salesPaise = Object.values(outletsParts).reduce((sum, part) => sum + part.salesPaise, 0);
    const orders = Object.values(outletsParts).reduce((sum, part) => sum + part.orders, 0);
    return { ...point, salesPaise, orders, outlets: outletsParts };
  });
}

/** Made-up Salt Lake fixture used by the Overview DEV page and tests. Not live restaurant data. */

function addDays(iso: string, days: number): string {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function historyPoint(date: string): OverviewPoint {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const index = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(2026, 6, 1)) / 86_400_000);
  const sales = 2_050_000 + (weekday % 6) * 90_000 + (index % 11) * 15_000;
  const orders = 38 + (weekday % 5) + (index % 4);
  const zShare = 0.56 + ((index % 7) - 3) * 0.01;
  const zSales = Math.round(sales * zShare);
  const zOrders = Math.min(orders, Math.max(0, Math.round(orders * zShare)));
  return {
    date,
    salesPaise: sales,
    orders,
    zomato: { salesPaise: zSales, orders: zOrders },
    swiggy: { salesPaise: sales - zSales, orders: orders - zOrders },
  };
}

function buildHistoryDaily(): OverviewPoint[] {
  const override = new Map([...COMPARE_DAILY, ...DAILY].map((point) => [point.date, point]));
  const out: OverviewPoint[] = [];
  for (let date = "2026-07-01"; date <= "2026-12-01"; date = addDays(date, 1)) {
    out.push(override.get(date) ?? historyPoint(date));
  }
  return out;
}

const HISTORY_DAILY = buildHistoryDaily();

export function overviewFixture(options?: {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  emptyPayout?: boolean;
  lakhAxis?: boolean;
  /** Every shown day settled: payout cards exact, no tag. */
  settled?: boolean;
}): OverviewData {
  const outletCount = options?.lakhAxis ? 2 : (options?.outlets ?? 1);
  const outlets = fixtureOutlets(outletCount);
  const wanted = options?.platforms ?? (["zomato", "swiggy"] as const);
  const empty = Boolean(options?.emptyPayout);
  const payoutMode = empty ? "empty" : options?.settled ? "settled" : "estimate";
  const platforms = PLATFORMS.filter((item) => wanted.includes(item.platform)).map((item) =>
    withFixturePayout(item, payoutMode),
  );
  const payoutEmpty = empty
    ? {
        net_payout: { value: null, previous: null, empty: "no-payout" as const, waiting: true },
        platform_charges: {
          value: null,
          previous: null,
          empty: "no-payout" as const,
          waiting: true,
        },
        refunds: { value: null, previous: null, empty: "no-payout" as const, waiting: true },
        cancelled_payout: {
          value: null,
          previous: null,
          empty: "no-payout" as const,
          waiting: true,
        },
        payout_pct: { value: null, previous: null, empty: "no-payout" as const, waiting: true },
      }
    : {};
  return {
    asOf: "2026-12-01",
    lastUpdatedLabel: "Dec 1, 2026",
    outletLabel:
      outlets.length === 1 ? `${outlets[0]?.name} (1 outlet)` : `${outlets.length} outlets`,
    outlets,
    note: empty ? "Payout figures will appear once the first payout file is in." : "",
    lagNote:
      "Swiggy figures after 1 Dec haven't come in yet, so changes compare 25 Nov–1 Dec with 18–24 Nov.",
    cards: withPayoutCards(cards(payoutEmpty), platforms),
    platforms: platforms.map((item) =>
      empty
        ? {
            ...item,
            latestPaidWeek: null,
            netPayoutPaise: 0,
            cancelledPayoutPaise: 0,
            payoutPct: 0,
          }
        : item,
    ),
    daily: options?.lakhAxis
      ? scaleLakhOutletParts(attachOutletParts(DAILY, outlets), outlets)
      : attachOutletParts(DAILY, outlets),
    compareDaily: options?.lakhAxis
      ? scaleLakhOutletParts(attachOutletParts(COMPARE_DAILY, outlets), outlets)
      : attachOutletParts(COMPARE_DAILY, outlets),
    historyDaily: options?.lakhAxis
      ? scaleLakhOutletParts(attachOutletParts(HISTORY_DAILY, outlets), outlets)
      : attachOutletParts(HISTORY_DAILY, outlets),
    payoutWeekLabel: "16–22 Nov",
  };
}
