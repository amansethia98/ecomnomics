import type { RefundsCancelledDay, RefundsData, RefundsDay } from "@rakazo/contracts";
import { addIsoDays, comparisonRange } from "@rakazo/contracts";
import { overviewFixture } from "../overview/overview-fixture";

export type RefundsFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  emptyPayout?: boolean;
  /** Days Swiggy's daily reports run behind (default 9, so its newest weeks are partial). */
  swiggyLag?: number;
  /** Days back from the newest day where Zomato has no refund split (default [3]). */
  refundGaps?: number[];
};

/** A made-up app day. Wobbles by weekday and day number; never real figures. */
function fixtureDay(
  app: "zomato" | "swiggy",
  date: string,
  index: number,
  outlets: number,
  gap: boolean,
): RefundsDay {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const orders = Math.round(
    ((app === "zomato" ? 46 : 70) + ((weekday * 7 + index * 3) % 19)) * outlets,
  );
  const complaints = Math.round(orders * (app === "zomato" ? 0.02 : 0.03) + ((index * 5) % 3) - 1);
  const c = Math.max(0, complaints);
  const refunded = gap ? null : Math.round(c * 0.6);
  const missing = Math.round(c * 0.45);
  const quality = Math.round(c * 0.3);
  const wrong = Math.round(c * 0.15);
  const packaging = Math.max(0, c - missing - quality - wrong);
  return {
    app,
    date,
    orders,
    complaints: c,
    refunded,
    missing,
    quality,
    wrong,
    packaging,
    quantity: app === "swiggy" ? (index % 4 === 0 ? 1 : 0) : null,
    restaurantCancelled: index % 3 === 0 ? 1 : 0,
    poorRated: Math.round(orders * 0.05),
    rated: Math.round(orders * 0.3),
    prepWeightedSum: orders * (app === "zomato" ? 9 + (index % 3) * 0.2 : 10.4),
    readyOnTime: Math.round(orders * 0.82),
    late10: Math.round(orders * 0.04),
    boltLate5: app === "swiggy" ? index % 3 : null,
    boltOrders: app === "swiggy" ? 3 + (index % 4) : null,
    ratingSum: app === "zomato" ? 4.3 * outlets : null,
    ratingDays: app === "zomato" ? outlets : null,
    badOrders: app === "zomato" ? index % 5 : null,
    offlineHours: app === "zomato" ? (index % 9 === 0 ? 1 : 0) : null,
  };
}

/** Refunds on made-up figures: the Overview fixture's payout blocks plus 200 days of reports. */
export function refundsFixture(options?: RefundsFixtureOptions): RefundsData {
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
  const gaps = new Set(
    (options?.refundGaps ?? [3]).map((back) => addIsoDays(overview.asOf, -back)),
  );
  const days: RefundsDay[] = [];
  const cancelled: RefundsCancelledDay[] = [];
  const latestDaily: { app: "zomato" | "swiggy"; date: string | null }[] = [];
  for (const block of overview.platforms) {
    const app = block.platform;
    const last = app === "swiggy" ? addIsoDays(overview.asOf, -lag) : overview.asOf;
    latestDaily.push({ app, date: last });
    let index = 0;
    for (let date = addIsoDays(overview.asOf, -199); date <= last; date = addIsoDays(date, 1)) {
      days.push(fixtureDay(app, date, index, outlets.length, app === "zomato" && gaps.has(date)));
      if (index % 3 === 1) {
        cancelled.push({
          app,
          date,
          count: 1,
          chargesPaise: app === "swiggy" ? 4_500 : 0,
        });
      }
      index += 1;
    }
  }
  return {
    ...overview,
    outlets,
    refunds: {
      from: range.current.from,
      toInclusive: addIsoDays(range.current.to, -1),
      compareFrom: range.compare?.from ?? null,
      compareToInclusive: range.compare ? addIsoDays(range.compare.to, -1) : null,
      days,
      cancelled,
      latestDaily,
    },
  };
}

export function refundsFixtureOptionsFromSearch(search: string): RefundsFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const lag = params.get("lag");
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
  };
}
