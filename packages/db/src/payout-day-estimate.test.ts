import type { PayoutEstimateApp } from "@rakazo/contracts";
import { addIsoDays, STARTING_PASS_TABLE, staticPassList } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { PayoutBaseFact, PayoutCycleSpan, PayoutDayRow } from "./payout-day-estimate.js";
import { estimatePayouts } from "./payout-day-estimate.js";

// Made-up figures only. Weeks start on Monday 5 Oct 2026; the week of 9 Nov has no payout file.
const WEEKS = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"];
const PENDING = "2026-11-09";

function days(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addIsoDays(from, i));
}

type Setup = {
  app?: PayoutEstimateApp;
  settledWeeks?: readonly string[];
  /** Net before ads per day for a week, if not the usual 6,000. */
  netFor?: (week: string) => number;
  weekAds?: number;
};

function scenario(setup: Setup = {}) {
  const app = setup.app ?? "zomato";
  const settledWeeks = setup.settledWeeks ?? WEEKS;
  const weekAds = setup.weekAds ?? 7 * 1_180;
  const cycles: PayoutCycleSpan[] = [...WEEKS, PENDING].map((from) => ({
    outletId: "o1",
    platform: app,
    cycleId: `c-${from}`,
    from,
    toInclusive: addIsoDays(from, 6),
    adsPaise: settledWeeks.includes(from) ? weekAds : 0,
    hasOrders: settledWeeks.includes(from),
  }));
  const orders: PayoutDayRow[] = settledWeeks.flatMap((week) =>
    days(week, 7).map((date) => ({
      outletId: "o1",
      platform: app,
      date,
      cycleId: `c-${week}`,
      netPayoutPaise: setup.netFor?.(week) ?? 6_000,
      orderValuePaise: 9_000,
      chargesPaise: 1_500,
      refundsPaise: 70,
      cancelledPayoutPaise: 20,
    })),
  );
  const base: PayoutBaseFact[] = days(WEEKS[0] ?? "", 70).map((date) => ({
    outletId: "o1",
    platform: app,
    date,
    salesPaise: 10_000,
    adSpendPaise: app === "zomato" ? 1_000 : null,
  }));
  return { app, cycles, orders, base };
}

function run(
  setup: Setup,
  current: readonly string[],
  compare: readonly string[] | null,
  extra: Partial<Parameters<typeof estimatePayouts>[0]> = {},
) {
  const { app, cycles, orders, base } = scenario(setup);
  const result = estimatePayouts({
    apps: [app],
    outlets: [{ id: "o1", name: "Alpha Road" }],
    spans: [{ outletId: "o1", platform: app, first: WEEKS[0] ?? "", latest: "2026-12-31" }],
    base,
    cycles,
    orders,
    current,
    compare,
    passList: staticPassList(new Map(), STARTING_PASS_TABLE),
    ...extra,
  });
  const block = result.blocks.get(app);
  if (!block) throw new Error("no block");
  return { block, droppedDays: result.droppedDays };
}

describe("estimatePayouts (kind H)", () => {
  it("is exact on settled days: order net less the week's ads spread over its days", () => {
    const { block } = run({}, days("2026-11-02", 7), days("2026-10-26", 7));
    expect(block.estimatedDays).toBe(0);
    expect(block.current.net_payout).toEqual({ confirmed: 7 * (6_000 - 1_180), estimated: 0 });
    expect(block.current.ads).toEqual({ confirmed: 7 * 1_180, estimated: 0 });
    expect(block.current.platform_charges.confirmed).toBe(7 * 1_500);
    expect(block.previous?.net_payout.confirmed).toBe(7 * (6_000 - 1_180));
    expect(block.lastActual).toBe("2026-11-08");
  });

  it("estimates unsettled days from net sales, with Zomato ads following daily ad spend", () => {
    const { block } = run({}, days(PENDING, 7), days("2026-11-02", 7));
    // 0.6 of net sales before ads; ads are 1.18 x the daily spend of 1,000.
    expect(block.current.net_payout).toEqual({ confirmed: 0, estimated: 7 * (6_000 - 1_180) });
    expect(block.current.ads.estimated).toBe(7 * 1_180);
    expect(block.current.order_value.estimated).toBe(7 * 9_000);
    expect(block.current.refunds.estimated).toBe(7 * 70);
    expect(block.weeks).toBe(4);
    expect(block).toMatchObject({
      estimatedDays: 7,
      estimatedFrom: PENDING,
      estimatedTo: "2026-11-15",
      confirmedFrom: null,
    });
  });

  it("splits a range across settled and estimated days so the two add up to the total", () => {
    const range = days("2026-11-06", 7); // 6–8 Nov settled, 9–12 Nov estimated
    const { block } = run({}, range, null);
    expect(block.current.net_payout.confirmed).toBe(3 * (6_000 - 1_180));
    expect(block.current.net_payout.estimated).toBe(4 * (6_000 - 1_180));
    expect(block.confirmedTo).toBe("2026-11-08");
    expect(block.estimatedFrom).toBe(PENDING);
  });

  it("freezes ratios at the newest four settled weeks", () => {
    // The oldest week paid much less; it falls outside the four newest weeks.
    const { block } = run(
      { netFor: (week) => (week === WEEKS[0] ? 1_000 : 6_000) },
      days(PENDING, 7),
      null,
    );
    expect(block.current.net_payout.estimated).toBe(7 * (6_000 - 1_180));
  });

  it("needs at least two settled weeks before it estimates", () => {
    const one = run({ settledWeeks: ["2026-11-02"] }, days(PENDING, 7), null);
    expect(one.block.days).toBe(0);
    expect(one.block.leftOutOutlets).toEqual(["Alpha Road"]);
    const two = run({ settledWeeks: ["2026-10-26", "2026-11-02"] }, days(PENDING, 7), null);
    expect(two.block.weeks).toBe(2);
    expect(two.block.current.net_payout.estimated).toBe(7 * (6_000 - 1_180));
  });

  it("stops estimating 21 days after the last actual, and drops those days with their pair", () => {
    const current = days("2026-11-28", 3); // 20, 21 and 22 days after 8 Nov
    const compare = days("2026-11-02", 3);
    const { block, droppedDays } = run({}, current, compare);
    expect(droppedDays).toEqual(["2026-11-30", "2026-11-04"]);
    expect(block.days).toBe(2);
    expect(block.previous?.net_payout.confirmed).toBe(2 * (6_000 - 1_180));
  });

  it("does not estimate days before the first settled day", () => {
    const { droppedDays } = run({ settledWeeks: WEEKS.slice(2) }, days("2026-10-15", 3), null);
    expect(droppedDays).toEqual(days("2026-10-15", 3));
  });

  it("spreads Swiggy ads per day and marks its failing metrics from the pass list", () => {
    const { block } = run({ app: "swiggy", weekAds: 7_000 }, days(PENDING, 7), null);
    expect(block.current.ads.estimated).toBe(7 * 1_000);
    expect(block.current.net_payout.estimated).toBe(7 * (6_000 - 1_000));
    expect(block.passes).toMatchObject({
      order_value: true,
      platform_charges: true,
      net_payout: false,
      payout_pct: false,
      ads: false,
    });
  });

  it("asks the pass list per outlet and app", () => {
    const passList = staticPassList(
      new Map([["o1|zomato", { ...STARTING_PASS_TABLE.zomato, net_payout: false }]]),
      STARTING_PASS_TABLE,
    );
    const { block } = run({}, days(PENDING, 7), null, { passList });
    expect(block.passes.net_payout).toBe(false);
    expect(block.passes.platform_charges).toBe(true);
  });
});
