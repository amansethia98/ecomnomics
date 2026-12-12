import type {
  DiscountsData,
  DiscountsDay,
  DiscountsOffer,
  DiscountsOfferDay,
} from "@rakazo/contracts";
import { addIsoDays, comparisonRange } from "@rakazo/contracts";
import { mondayOf } from "../overview/overview-chart-path";
import { overviewFixture } from "../overview/overview-fixture";

export type DiscountsFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  emptyPayout?: boolean;
  /** Days Swiggy's daily reports run behind (default 9, so its newest weeks are partial). */
  swiggyLag?: number;
  /** Days Zomato's offer files run behind the newest day (default 4). */
  offerLag?: number;
  /** Outlets (by number, from 1) with no offer file. */
  noOfferFile?: number[];
};

/** Made-up offers: name, share of the week's offer orders, off-order share. Never real names. */
const OFFERS: readonly [string, number, number][] = [
  ["SmartPromos SAVE60ON199", 0.22, 0.3],
  ["SmartPromos FLAT80ON299", 0.18, 0.27],
  ["SmartPromos TRY100ON349", 0.14, 0.29],
  ["SmartPromos DEAL40ON149", 0.12, 0.26],
  ["SmartPromos MEAL50ON249", 0.1, 0.2],
  ["SmartPromos SNACK30", 0.08, 0.18],
  ["SmartPromos LUNCH45", 0.06, 0.22],
  ["WELCOME25", 0.05, 0.25],
  ["FESTIVE15", 0.05, 0.15],
];

/** A made-up app day. Wobbles by weekday and day number; never real figures. */
function fixtureDay(
  app: "zomato" | "swiggy",
  date: string,
  index: number,
  outlets: number,
): DiscountsDay {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const orders = Math.round(
    ((app === "zomato" ? 40 : 30) + ((weekday * 7 + index * 3) % 17)) * outlets,
  );
  const avgOrder = app === "zomato" ? 52_000 : 60_000;
  const orderValue = orders * avgOrder + ((index * 7_919) % 90_000);
  const rate = app === "zomato" ? 0.2 + (index % 5) * 0.005 : 0.28 + (index % 4) * 0.004;
  const discount = Math.round(orderValue * rate);
  const discountedOrders = Math.round(orders * (app === "zomato" ? 0.78 : 0.82));
  return {
    app,
    date,
    orders,
    discount,
    sales: app === "zomato" ? orderValue - discount : orderValue - discount - 1_500 * orders,
    orderValue,
    discountedOrders,
    offerSales: app === "zomato" ? Math.round(orderValue * 0.76) : null,
  };
}

/** Discounts on made-up figures: the Overview fixture's payout blocks plus 200 days of reports. */
export function discountsFixture(options?: DiscountsFixtureOptions): DiscountsData {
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
  const days: DiscountsDay[] = [];
  const latestDaily: { app: "zomato" | "swiggy"; date: string | null }[] = [];
  const offers: DiscountsOffer[] = [];
  const offerDays: DiscountsOfferDay[] = [];
  const skip = new Set(options?.noOfferFile ?? []);
  const withFile = outlets.filter((_, index) => !skip.has(index + 1));
  const share = outlets.length > 0 ? withFile.length / outlets.length : 0;
  for (const block of overview.platforms) {
    const app = block.platform;
    const last = app === "swiggy" ? addIsoDays(overview.asOf, -lag) : overview.asOf;
    latestDaily.push({ app, date: last });
    let index = 0;
    for (let date = addIsoDays(overview.asOf, -199); date <= last; date = addIsoDays(date, 1)) {
      const row = fixtureDay(app, date, index, outlets.length);
      days.push(row);
      if (app === "zomato" && share > 0) {
        const offerEnd = addIsoDays(overview.asOf, -(options?.offerLag ?? 4));
        if (date <= offerEnd) {
          const promo = Math.round((row.discount ?? 0) * 0.62 * share);
          offerDays.push({
            app,
            date,
            orders: Math.round((row.discountedOrders ?? 0) * share),
            promoPaise: promo,
            otherPaise: Math.round((row.discount ?? 0) * share) - promo,
          });
        }
      }
      index += 1;
    }
  }
  // Whole payout weeks (Mon–Sun) from the offer days.
  const byWeek = new Map<string, DiscountsOfferDay[]>();
  for (const row of offerDays) {
    const week = mondayOf(row.date);
    byWeek.set(week, [...(byWeek.get(week) ?? []), row]);
  }
  for (const [week, list] of byWeek) {
    if (list.length < 7) continue;
    const promo = list.reduce((sum, row) => sum + row.promoPaise, 0);
    const other = list.reduce((sum, row) => sum + row.otherPaise, 0);
    const orders = list.reduce((sum, row) => sum + row.orders, 0);
    const offerOrders = Math.round(orders * 0.7);
    for (const [name, part, off] of OFFERS) {
      const offerPromo = Math.round(promo * part);
      offers.push({
        app: "zomato",
        from: week,
        toInclusive: addIsoDays(week, 6),
        name,
        noOffer: false,
        orders: Math.round(offerOrders * part),
        promoPaise: offerPromo,
        otherPaise: Math.round(other * 0.6 * part),
        subtotalPaise: Math.round(offerPromo / off),
      });
    }
    offers.push({
      app: "zomato",
      from: week,
      toInclusive: addIsoDays(week, 6),
      name: "No offer",
      noOffer: true,
      orders: orders - offerOrders,
      promoPaise: 0,
      otherPaise: Math.round(other * 0.4),
      subtotalPaise: (orders - offerOrders) * 45_000,
    });
  }
  return {
    ...overview,
    outlets,
    discounts: {
      from: range.current.from,
      toInclusive: addIsoDays(range.current.to, -1),
      compareFrom: range.compare?.from ?? null,
      compareToInclusive: range.compare ? addIsoDays(range.compare.to, -1) : null,
      days,
      offers,
      offerDays,
      offerOutlets: withFile.map((outlet) => ({ app: "zomato" as const, outletId: outlet.id })),
      latestDaily,
    },
  };
}

export function discountsFixtureOptionsFromSearch(search: string): DiscountsFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const lag = params.get("lag");
  const noFile = params.get("nooffer");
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
    noOfferFile: noFile ? noFile.split(",").map(Number).filter(Number.isFinite) : undefined,
  };
}
