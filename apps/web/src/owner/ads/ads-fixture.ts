import type { AdsData, AdsDay, AdsPayoutWeek } from "@rakazo/contracts";
import { ADS_GST_RATE, addIsoDays, comparisonRange } from "@rakazo/contracts";
import { mondayOf } from "../overview/overview-chart-path";
import { overviewFixture } from "../overview/overview-fixture";

export type AdsFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  emptyPayout?: boolean;
  /** Days Swiggy's daily reports run behind (default 9, so its newest weeks are partial). */
  swiggyLag?: number;
  /** Paid Swiggy payout weeks end this many days before the newest day (default 16). */
  swiggyPaidLag?: number;
  /** Swiggy runs impression ads (default no: all its impression-ad figures are 0). */
  impressionAds?: boolean;
  /** Zomato daily reports missing this many days counted back from 60 days before the newest. */
  zomatoGapBack?: number[];
  /** Days missing from both apps' daily reports, counted back from the newest day. */
  gapBack?: number[];
  /** Zomato days with no ad spend, counted back from the newest day (default none). */
  noAdDays?: number[];
};

/** Made-up Swiggy ad line types with their share of the week. Never real figures. */
const SWIGGY_TYPES: readonly [string, number][] = [
  ["Ad-click ads", 0.46],
  ["Sponsored listing", 0.2],
  ["Top picks banner", 0.14],
  ["HyperBoost", 0.1],
  ["Marketing pack", 0.06],
  ["Co-branded offer ads", 0.04],
];

/** A made-up app day. Wobbles by weekday and day number; never real figures. */
function fixtureDay(
  app: "zomato" | "swiggy",
  date: string,
  index: number,
  outlets: number,
  options: AdsFixtureOptions | undefined,
  back: number,
): AdsDay {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const orders = Math.round(
    ((app === "zomato" ? 40 : 30) + ((weekday * 7 + index * 3) % 17)) * outlets,
  );
  const sales = orders * (app === "zomato" ? 42_000 : 48_000) + ((index * 7_919) % 90_000);
  if (app === "zomato") {
    const off = options?.noAdDays?.includes(back) ?? false;
    const spend = off
      ? 0
      : Math.round(sales * (0.12 + (weekday === 0 ? 0.05 : 0) + (index % 4) * 0.004));
    const adOrders = off ? 0 : Math.round(orders * (0.6 + (index % 5) * 0.03));
    const adSales = off ? 0 : Math.round(spend * (5 + (index % 7) * 0.3));
    const menuOpens = off ? 0 : adOrders * 12 + (index % 9) * outlets;
    return {
      app,
      date,
      orders,
      sales,
      spend,
      adSales,
      adOrders,
      views: off ? 0 : menuOpens * 15,
      menuOpens,
      cbaSpend: null,
      cbaViews: null,
      cbaOrders: null,
      cbaSales: null,
    };
  }
  const adOrders = Math.round(orders * (0.28 + (index % 3) * 0.02));
  const impressions = options?.impressionAds ?? false;
  return {
    app,
    date,
    orders,
    sales,
    spend: null,
    adSales: adOrders * 55_000 + (index % 5) * 1_000,
    adOrders,
    views: null,
    menuOpens: adOrders * 11,
    cbaSpend: impressions ? 20_000 * outlets : 0,
    cbaViews: impressions ? 900 * outlets : 0,
    cbaOrders: impressions ? 2 * outlets : 0,
    cbaSales: impressions ? 110_000 * outlets : 0,
  };
}

/** Ads on made-up figures: the Overview fixture's blocks plus 200 days of reports and payout weeks. */
export function adsFixture(options?: AdsFixtureOptions): AdsData {
  const overview = overviewFixture({
    outlets: options?.outlets,
    platforms: options?.platforms,
    settled: options?.settled,
    emptyPayout: options?.emptyPayout,
  });
  const outlets = overview.outlets.map((outlet, index) => ({
    ...outlet,
    name: "Outlet " + (index + 1),
  }));
  const range = comparisonRange({ preset: "last_7", asOf: overview.asOf, compare: "on" });
  const lag = options?.swiggyLag ?? 9;
  const paidTo = addIsoDays(overview.asOf, -(options?.swiggyPaidLag ?? 16));
  const days: AdsDay[] = [];
  const weeks: AdsPayoutWeek[] = [];
  const latestDaily: { app: "zomato" | "swiggy"; date: string | null }[] = [];
  for (const block of overview.platforms) {
    const app = block.platform;
    const last = app === "swiggy" ? addIsoDays(overview.asOf, -lag) : overview.asOf;
    latestDaily.push({ app, date: last });
    let index = 0;
    let back = 199;
    for (let date = addIsoDays(overview.asOf, -199); date <= last; date = addIsoDays(date, 1)) {
      if (
        !(app === "zomato" && options?.zomatoGapBack?.includes(back)) &&
        !options?.gapBack?.includes(back)
      ) {
        days.push(fixtureDay(app, date, index, outlets.length, options, back));
      }
      index += 1;
      back -= 1;
    }
  }
  // Payout weeks (Mon–Sun): Zomato takes spend × 1.18, Swiggy has its own ad lines.
  const firstMonday = mondayOf(addIsoDays(overview.asOf, -190));
  for (let week = firstMonday; addIsoDays(week, 6) <= overview.asOf; week = addIsoDays(week, 7)) {
    const weekEnd = addIsoDays(week, 6);
    const zomatoDays = days.filter(
      (row) => row.app === "zomato" && row.date >= week && row.date <= weekEnd,
    );
    if (zomatoDays.length === 7) {
      const spend = zomatoDays.reduce((sum, row) => sum + (row.spend ?? 0), 0);
      weeks.push({
        app: "zomato",
        from: week,
        toInclusive: weekEnd,
        paid: weekEnd <= addIsoDays(overview.asOf, -7),
        lines: [{ type: "Ads", amountPaise: Math.round(spend * (1 + ADS_GST_RATE)) }],
      });
    }
    if (overview.platforms.some((block) => block.platform === "swiggy")) {
      const n = (Date.parse(week) / 86_400_000) % 4;
      const total = (1_400_000 + n * 60_000) * outlets.length;
      weeks.push({
        app: "swiggy",
        from: week,
        toInclusive: weekEnd,
        paid: weekEnd <= paidTo,
        lines: SWIGGY_TYPES.map(([type, part]) => ({
          type,
          amountPaise: Math.round(total * part),
        })),
      });
    }
  }
  return {
    ...overview,
    outlets,
    ads: {
      from: range.current.from,
      toInclusive: addIsoDays(range.current.to, -1),
      compareFrom: range.compare?.from ?? null,
      compareToInclusive: range.compare ? addIsoDays(range.compare.to, -1) : null,
      days,
      weeks,
      latestDaily,
    },
  };
}

export function adsFixtureOptionsFromSearch(search: string): AdsFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const lag = params.get("lag");
  const paidLag = params.get("paidlag");
  return {
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: platforms
      ? (platforms.split(",").filter((item) => item === "zomato" || item === "swiggy") as Array<
          "zomato" | "swiggy"
        >)
      : undefined,
    settled: params.get("settled") === "all",
    emptyPayout: params.get("empty") === "payout",
    swiggyLag: lag != null && Number.isFinite(Number(lag)) ? Number(lag) : undefined,
    swiggyPaidLag:
      paidLag != null && Number.isFinite(Number(paidLag)) ? Number(paidLag) : undefined,
    impressionAds: params.get("cba") === "on",
  };
}
