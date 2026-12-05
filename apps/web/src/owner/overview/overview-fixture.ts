import type { OverviewCard, OverviewData, PlatformBlock } from "./overview-model";
import { aovPaise } from "./overview-model";

const TOOLTIPS: Record<string, string> = {
  sales:
    "Sales on delivered orders in this period, Zomato and Swiggy added together. Before the apps' charges.",
  orders: "Delivered orders only.",
  aov: "Sales divided by orders in this period.",
  net_payout: "What the apps paid into your bank for the latest paid week. Not profit.",
  ad_spend:
    "Zomato ad spend. Swiggy doesn't report daily ad spend; its weekly ad charge is in the platform cards.",
  platform_charges: "Commission, fees, tax on fees, TDS and TCS taken by the apps.",
  discounts: "Discounts you funded in this period.",
  refunds: "Money taken back for complaints on delivered orders.",
  cancelled_payout: "What the apps still paid you for orders that were cancelled.",
  payout_pct: "Share of order value that reached you. Not profit.",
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
      label: "Sales",
      tooltip: TOOLTIPS.sales ?? "",
      basis: "daily",
      metricKey: "ops_sales_paise",
      value: SALES,
      previous: SALES_PREV,
      unit: "paise",
    },
    {
      key: "orders",
      label: "Total Orders",
      tooltip: TOOLTIPS.orders ?? "",
      basis: "daily",
      metricKey: "delivered_orders",
      value: ORDERS,
      previous: ORDERS_PREV,
      unit: "count",
    },
    {
      key: "aov",
      label: "Average Order Value",
      tooltip: TOOLTIPS.aov ?? "",
      basis: "daily",
      metricKey: "aov_paise",
      value: aov,
      previous: aovPrev,
      unit: "paise",
    },
    {
      key: "net_payout",
      label: "Net Payout",
      tooltip: TOOLTIPS.net_payout ?? "",
      basis: "week",
      metricKey: "net_payout_paise",
      value: 10_637_300,
      previous: 16_166_100,
      unit: "paise",
      waiting: true,
    },
    {
      key: "ad_spend",
      label: "Ad Spend (Zomato)",
      tooltip: TOOLTIPS.ad_spend ?? "",
      basis: "daily",
      metricKey: "ad_spend_paise",
      value: 1_539_500,
      previous: 1_564_500,
      unit: "paise",
    },
    {
      key: "platform_charges",
      label: "Platform Charges",
      tooltip: TOOLTIPS.platform_charges ?? "",
      basis: "week",
      metricKey: "platform_charges_paise",
      value: 6_153_800,
      previous: 8_716_400,
      unit: "paise",
    },
    {
      key: "discounts",
      label: "Discounts",
      tooltip: TOOLTIPS.discounts ?? "",
      basis: "daily",
      metricKey: "discount_paise",
      value: 5_396_000,
      previous: 5_173_500,
      unit: "paise",
    },
    {
      key: "refunds",
      label: "Refund for Complaint",
      tooltip: TOOLTIPS.refunds ?? "",
      basis: "week",
      metricKey: "complaints_cancellation_charges_paise",
      value: 38_100,
      previous: 137_500,
      unit: "paise",
    },
    {
      key: "cancelled_payout",
      label: "Payout for Cancelled Orders",
      tooltip: TOOLTIPS.cancelled_payout ?? "",
      basis: "week",
      metricKey: "cancelled_payout_paise",
      value: 39_000,
      previous: 82_100,
      unit: "paise",
    },
    {
      key: "payout_pct",
      label: "Payout %",
      tooltip: TOOLTIPS.payout_pct ?? "",
      basis: "week",
      metricKey: "payout_pct",
      value: 40.4,
      previous: 43.770314,
      unit: "pct",
    },
  ];
  return base.map((card) => ({ ...card, ...overrides[card.key] }));
}

const PLATFORMS: PlatformBlock[] = [
  {
    platform: "zomato",
    salesPaise: 10_237_300,
    orders: 207,
    adsPaise: 1_539_500,
    chargesPaise: 3_157_800,
    discountsPaise: 2_398_300,
    refundsPaise: 0,
    netPayoutPaise: 6_026_100,
    payoutPct: 44.5,
  },
  {
    platform: "swiggy",
    salesPaise: 7_534_000,
    orders: 156,
    adsPaise: 1_743_800,
    adsWeekly: true,
    chargesPaise: 2_996_000,
    discountsPaise: 2_997_700,
    refundsPaise: 38_100,
    netPayoutPaise: 4_611_100,
    payoutPct: 36.0,
  },
];

/** Made-up Salt Lake fixture used by the Overview DEV page and tests. Not live restaurant data. */
export function overviewFixture(options?: {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  emptyPayout?: boolean;
}): OverviewData {
  const outletCount = options?.outlets ?? 1;
  const outlets =
    outletCount <= 1
      ? [{ id: "outlet-salt-lake", name: "Salt Lake" }]
      : [
          { id: "outlet-salt-lake", name: "Salt Lake" },
          { id: "outlet-park-street", name: "Park Street" },
          { id: "outlet-howrah", name: "Howrah" },
        ].slice(0, outletCount);
  const wanted = options?.platforms ?? (["zomato", "swiggy"] as const);
  const platforms = PLATFORMS.filter((item) => wanted.includes(item.platform));
  const empty = Boolean(options?.emptyPayout);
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
    note: empty
      ? "Payout figures will appear once a paid week is in."
      : wanted.length === 2
        ? "Payout figures are for 16–22 Nov, the latest week both apps have paid (Swiggy 15–21 Nov). Swiggy's daily data runs to 1 Dec."
        : wanted.includes("swiggy")
          ? "Payout figures are for 15–21 Nov, the latest week Swiggy has paid."
          : "Payout figures are for 16–22 Nov, the latest week Zomato has paid.",
    lagNote:
      "Swiggy figures after 1 Dec haven't come in yet, so changes compare 25 Nov–1 Dec with 18–24 Nov.",
    cards: cards(payoutEmpty),
    platforms,
    daily: [
      { date: "2026-11-25", salesPaise: 1_991_200, orders: 42 },
      { date: "2026-11-26", salesPaise: 2_380_900, orders: 49 },
      { date: "2026-11-27", salesPaise: 2_376_200, orders: 50 },
      { date: "2026-11-28", salesPaise: 2_649_400, orders: 54 },
      { date: "2026-11-29", salesPaise: 4_115_500, orders: 78 },
      { date: "2026-11-30", salesPaise: 2_098_100, orders: 45 },
      { date: "2026-12-01", salesPaise: 2_160_000, orders: 45 },
    ],
    payoutWeekLabel: "16–22 Nov",
  };
}
