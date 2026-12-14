import type {
  AccountingApp,
  AccountingData,
  AccountingGstin,
  AccountingPaymentInput,
  OwnerDatePreset,
  PayoutEstimateBlock,
  PayoutParts,
} from "@rakazo/contracts";
import {
  addIsoDays,
  buildAccounting,
  comparisonRange,
  STARTING_PASS_TABLE,
} from "@rakazo/contracts";
import { overviewFixture } from "../overview/overview-fixture";
import type { PlatformBlock } from "../overview/overview-model";

/**
 * Made-up Accounting Summary figures for the dev page and tests. Outlets are "Outlet 1", "Outlet 2"…
 * Zomato is paid for every day; Swiggy's payout files stop 9 days before the range ends (the
 * rest is estimated). GSTINs are the sample 22AAAAA0000A1Z5 shape, never a real one.
 */
export type AccountingFixtureOptions = {
  outlets?: number;
  platforms?: AccountingApp[];
  /** Every day paid on both apps. */
  settled?: boolean;
  emptyPayout?: boolean;
  /** Zomato's first payout file starts part way into the range: Not complete. */
  lateStart?: boolean;
  /** Blank Zomato GST cells: the 9(5) split reads Not available. */
  gstUnknown?: boolean;
  /** ads_include_gst = false. */
  adsNoGst?: boolean;
  /** One Zomato payment that doesn't match its orders (+₹10,355). */
  gap?: boolean;
  /** One Zomato payment without a paid amount in the file. */
  noAmount?: boolean;
  /** GSTIN: none (default), restaurant (one for all), outlet (each its own). */
  gstin?: "none" | "restaurant" | "outlet";
};

export type AccountingFixtureQuery = {
  platform: "all" | AccountingApp;
  outletIds: string[] | null;
  preset: OwnerDatePreset;
  custom?: { from: string; toInclusive: string };
};

const DAY = {
  zomato: { cv: 1_773_600, ads: 291_200, gstLeftShare: 0.0021 },
  swiggy: { cv: 1_631_800, ads: 211_000, gstLeftShare: 0.0012 },
} as const;

function split(confirmed: number, estimated: number) {
  return { confirmed: Math.round(confirmed), estimated: Math.round(estimated) };
}

function days(from: string, toInclusive: string): number {
  return Math.round((Date.parse(toInclusive) - Date.parse(from)) / 86_400_000) + 1;
}

/** One app's parts for n confirmed and m estimated days, scaled by an outlet's share. */
function parts(
  app: AccountingApp,
  confirmedDays: number,
  estimatedDays: number,
  weight: number,
): PayoutParts {
  const day = DAY[app];
  const of = (perDay: number) =>
    split(perDay * confirmedDays * weight, perDay * estimatedDays * weight);
  const cv = day.cv;
  const commission = cv * 0.2;
  const fees = cv * 0.04;
  const taxes = (commission + fees) * 0.18;
  const gst = cv * 0.05;
  const left = gst * day.gstLeftShare;
  const tds = cv * 0.001;
  const tcs = app === "zomato" ? 17 : 0;
  const net = cv + gst - commission - fees - taxes - gst + left - tds - tcs - day.ads;
  return {
    net_payout: of(net),
    platform_charges: of(commission + fees + taxes + tds + tcs),
    refunds: of(0),
    cancelled_payout: of(0),
    order_value: of(cv * 1.12),
    ads: of(day.ads),
    discounts: of(cv * 0.12),
    commission: of(commission),
    fees: of(fees),
    taxes: of(taxes),
    tds_tcs: of(tds + tcs),
    cv: of(cv),
    gst_collected: of(gst),
    gst_paid_95: of(gst - left),
    gst_left: of(left),
    tds: of(tds),
    tcs: of(tcs),
  };
}

function estimateFor(
  app: AccountingApp,
  options: AccountingFixtureOptions,
  from: string,
  toInclusive: string,
  asOf: string,
  weight: number,
): PayoutEstimateBlock | null {
  if (options.emptyPayout) return null;
  const start = app === "zomato" && options.lateStart ? addIsoDays(from, 11) : from;
  const end = toInclusive > asOf ? asOf : toInclusive;
  if (start > end) return null;
  // Swiggy's payout files stop 10 days before the newest daily report.
  const swiggyPaidTo = addIsoDays(asOf, -10);
  const paidTo =
    options.settled || app === "zomato" ? end : swiggyPaidTo < end ? swiggyPaidTo : end;
  const confirmedTo = paidTo < start ? null : paidTo;
  const confirmedDays = confirmedTo ? days(start, confirmedTo) : 0;
  const total = days(start, end);
  const estimatedDays = total - confirmedDays;
  const table = STARTING_PASS_TABLE[app];
  return {
    lastActual: confirmedTo,
    weeks: estimatedDays > 0 ? 4 : 0,
    days: total,
    estimatedDays,
    confirmedFrom: confirmedTo ? start : null,
    confirmedTo,
    estimatedFrom: estimatedDays > 0 ? (confirmedTo ? addIsoDays(confirmedTo, 1) : start) : null,
    estimatedTo: estimatedDays > 0 ? end : null,
    passes: { ...table },
    current: parts(app, confirmedDays, estimatedDays, weight),
    previous: null,
    previousEstimatedDays: 0,
    leftOutOutlets: [],
  } as PayoutEstimateBlock;
}

function weights(count: number): number[] {
  const raw = Array.from({ length: count }, (_, index) => count - index + 1);
  const sum = raw.reduce((total, item) => total + item, 0);
  return raw.map((item) => item / sum);
}

/** Weekly payments: Monday–Sunday cycles, Zomato paid 3 days after, Swiggy 1 day after. */
function payments(
  apps: readonly AccountingApp[],
  outlets: readonly { id: string; name: string; weight: number }[],
  options: AccountingFixtureOptions,
  from: string,
  toInclusive: string,
  asOf: string,
): AccountingPaymentInput[] {
  if (options.emptyPayout) return [];
  const out: AccountingPaymentInput[] = [];
  let monday = addIsoDays(from, -21);
  while (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) monday = addIsoDays(monday, 1);
  let first = true;
  for (let start = monday; start <= toInclusive; start = addIsoDays(start, 7)) {
    const end = addIsoDays(start, 6);
    for (const app of apps) {
      const paidOn = addIsoDays(end, app === "zomato" ? 3 : 1);
      if (paidOn < from || paidOn > toInclusive || paidOn > asOf) continue;
      const swiggyPaidTo = options.settled ? toInclusive : addIsoDays(asOf, -10);
      if (app === "swiggy" && end > swiggyPaidTo) continue;
      for (const outlet of outlets) {
        const week = parts(app, 7, 0, outlet.weight);
        const orders = week.net_payout.confirmed + week.ads.confirmed;
        const worked = orders - week.ads.confirmed;
        let paid: number | null = worked;
        if (app === "zomato" && first && options.noAmount) paid = null;
        else if (
          app === "zomato" &&
          options.gap &&
          paidOn > addIsoDays(from, 12) &&
          !out.some(
            (item) =>
              item.paidPaise != null &&
              item.paidPaise - (item.ordersNetPaise - item.adsPaise) > 100,
          )
        )
          paid = worked + 1_035_538;
        out.push({
          app,
          outletId: outlet.id,
          outletName: outlet.name,
          paidOn,
          from: start,
          toInclusive: end,
          paidPaise: paid,
          ordersNetPaise: orders,
          adsPaise: week.ads.confirmed,
        });
      }
      if (app === "zomato") first = false;
    }
  }
  return out;
}

/** The Accounting answer the API would give for this query, from made-up figures. */
export function accountingFixture(
  options: AccountingFixtureOptions = {},
  query: AccountingFixtureQuery = { platform: "all", outletIds: null, preset: "last_month" },
): AccountingData {
  const base = overviewFixture({
    outlets: options.outlets,
    platforms: options.platforms,
    emptyPayout: options.emptyPayout,
  });
  const range = comparisonRange({
    preset: query.preset,
    asOf: base.asOf,
    compare: "off",
    custom: query.preset === "custom" ? query.custom : undefined,
  });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);
  // Made-up names only: "Outlet 1", "Outlet 2", …
  const allOutlets = base.outlets.map((outlet, index) => ({
    ...outlet,
    name: `Outlet ${index + 1}`,
  }));
  const picked = query.outletIds
    ? allOutlets.filter((outlet) => query.outletIds?.includes(outlet.id))
    : allOutlets;
  const weight = weights(allOutlets.length);
  const share = (id: string) =>
    allOutlets.length > 1 ? (weight[allOutlets.findIndex((outlet) => outlet.id === id)] ?? 0) : 1;
  const pickedShare = picked.reduce((sum, outlet) => sum + share(outlet.id), 0);
  const wanted = (block: PlatformBlock) =>
    query.platform === "all" || block.platform === query.platform;
  const blocksFor = (fraction: number): PlatformBlock[] =>
    base.platforms.filter(wanted).map((block) => ({
      ...block,
      payoutEstimate: estimateFor(
        block.platform as AccountingApp,
        options,
        from,
        toInclusive,
        base.asOf,
        fraction,
      ),
    }));
  const platforms = blocksFor(pickedShare);
  const apps = platforms.map((block) => block.platform as AccountingApp);
  const gstins: AccountingGstin[] = picked.map((outlet, index) => {
    if (options.gstin === "outlet")
      return {
        outletId: outlet.id,
        name: outlet.name,
        gstin: `22AAAAA000${index}A1Z5`,
        source: "outlet",
      };
    if (options.gstin === "restaurant")
      return {
        outletId: outlet.id,
        name: outlet.name,
        gstin: "22AAAAA0000A1Z5",
        source: "restaurant",
      };
    return { outletId: outlet.id, name: outlet.name, gstin: null, source: null };
  });
  const accounting = buildAccounting({
    restaurantName: "Sample Kitchen",
    from,
    toInclusive,
    asOf: base.asOf,
    today: addIsoDays(base.asOf, 2),
    filter: query.platform,
    platforms,
    adsIncludeGst: { zomato: !options.adsNoGst, swiggy: !options.adsNoGst },
    gstUnknown: { zomato: Boolean(options.gstUnknown) },
    payments: payments(
      apps,
      picked.map((outlet) => ({ id: outlet.id, name: outlet.name, weight: share(outlet.id) })),
      options,
      from,
      toInclusive,
      base.asOf,
    ),
    payoutStops: [
      { app: "zomato", ordersTo: base.asOf },
      { app: "swiggy", ordersTo: options.settled ? base.asOf : addIsoDays(base.asOf, -10) },
    ],
    gstins,
    outlets:
      allOutlets.length > 1
        ? picked.map((outlet) => ({
            id: outlet.id,
            name: outlet.name,
            platforms: blocksFor(share(outlet.id)),
            gstUnknown: { zomato: Boolean(options.gstUnknown) },
          }))
        : undefined,
  });
  return { ...base, outlets: allOutlets, platforms, accounting } as AccountingData;
}

export function accountingFixtureOptionsFromSearch(search: string): AccountingFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const gstin = params.get("gstin");
  return {
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: platforms
      ? (platforms
          .split(",")
          .filter((item) => item === "zomato" || item === "swiggy") as AccountingApp[])
      : undefined,
    settled: params.get("settled") === "all",
    emptyPayout: params.get("empty") === "payout",
    lateStart: params.get("late") === "1",
    gstUnknown: params.get("gst") === "blank",
    adsNoGst: params.get("adsgst") === "0",
    gap: params.get("gap") === "1",
    noAmount: params.get("noamount") === "1",
    gstin: gstin === "restaurant" || gstin === "outlet" ? gstin : "none",
  };
}
