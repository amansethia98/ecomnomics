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
  return { block, droppedDays: result.droppedDays, result };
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

  it("stops estimating 21 days after the last actual; the earlier day loses its pair, not the reverse", () => {
    const current = days("2026-11-28", 3); // 20, 21 and 22 days after 8 Nov
    const compare = days("2026-11-02", 3);
    const { block, result } = run({}, current, compare);
    expect(result.droppedDays).toEqual(["2026-11-30"]);
    expect(result.compareDroppedDays).toEqual(["2026-11-04"]);
    expect(block?.days).toBe(2);
    expect(block?.previous?.net_payout.confirmed).toBe(2 * (6_000 - 1_180));
  });

  it("never cuts the current days because the earlier days can't be worked out", () => {
    // Earlier days before the first payout file: no pair, but every current day still counts.
    const current = days("2026-11-10", 4);
    const compare = days("2026-10-01", 4);
    const { block, result } = run({}, current, compare);
    expect(result.droppedDays).toEqual([]);
    expect(result.compareDroppedDays).toEqual(compare);
    expect(block?.days).toBe(4);
    expect(block?.previous).toBeNull();
    expect(block?.matched).toBeNull();
    const alone = run({}, current, null).block;
    expect(block?.current.net_payout).toEqual(alone?.current.net_payout);
  });

  it("works the change out on matched days only when part of the earlier side is missing", () => {
    const current = days("2026-11-10", 4);
    const compare = ["2026-10-01", "2026-10-02", "2026-10-06", "2026-10-07"];
    const { block, result } = run({}, current, compare);
    expect(block.days).toBe(4);
    expect(result.compareDroppedDays).toEqual(["2026-10-01", "2026-10-02"]);
    expect(block.previous).not.toBeNull();
    // matched is the current side over 12 and 13 Nov only (the days with a usable pair)
    const twoDays = run({}, current.slice(2), null).block;
    expect(block.matched?.net_payout).toEqual(twoDays.current.net_payout);
    expect(block.current.net_payout).toEqual(run({}, current, null).block.current.net_payout);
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

  describe("cross-cycle deductions", () => {
    // A settled week's bank payment should equal its order net less its ad invoices.
    const withPaid = (paidFor: (from: string, expected: number) => number | null) => {
      const { cycles } = scenario();
      return cycles.map((cycle) => ({
        ...cycle,
        orderNetPaise: cycle.hasOrders ? 7 * 6_000 : 0,
        paidPaise: cycle.hasOrders ? paidFor(cycle.from, 7 * 6_000 - cycle.adsPaise) : null,
      }));
    };

    it("shows a payment above orders-less-ads as its own line, and leaves the day figures alone", () => {
      const cycles = withPaid((from, expected) =>
        from === "2026-11-02" ? expected + 10_000 : expected,
      );
      const { block } = run({}, days("2026-11-02", 7), null, { cycles });
      expect(block.carryovers).toEqual([{ from: "2026-11-02", to: "2026-11-08", paise: 10_000 }]);
      expect(block.current.net_payout.confirmed).toBe(7 * (6_000 - 1_180));
    });

    it("shows a payment below it as a negative line, only for cycles inside the shown days", () => {
      const cycles = withPaid((from, expected) =>
        from === "2026-10-26" ? expected - 4_000 : expected,
      );
      expect(run({}, days("2026-11-02", 7), null, { cycles }).block.carryovers).toEqual([]);
      expect(run({}, days("2026-10-28", 3), null, { cycles }).block.carryovers).toEqual([
        { from: "2026-10-26", to: "2026-11-01", paise: -4_000 },
      ]);
    });

    it("ignores rounding gaps and cycles whose payment is not in the file", () => {
      const cycles = withPaid((from, expected) => (from === "2026-11-02" ? expected + 40 : null));
      expect(run({}, days("2026-11-02", 7), null, { cycles }).block.carryovers).toEqual([]);
    });

    it("adds up outlets' payments for the same weeks", () => {
      const first = withPaid((_from, expected) => expected + 1_000);
      const second = first.map((cycle) => ({
        ...cycle,
        outletId: "o2",
        cycleId: `${cycle.cycleId}-2`,
      }));
      const { orders, base } = scenario();
      const result = estimatePayouts({
        apps: ["zomato"],
        outlets: [
          { id: "o1", name: "Alpha Road" },
          { id: "o2", name: "Beta Road" },
        ],
        spans: ["o1", "o2"].map((outletId) => ({
          outletId,
          platform: "zomato" as const,
          first: WEEKS[0] ?? "",
          latest: "2026-12-31",
        })),
        base: [...base, ...base.map((fact) => ({ ...fact, outletId: "o2" }))],
        cycles: [...first, ...second],
        orders: [
          ...orders,
          ...orders.map((row) => ({ ...row, outletId: "o2", cycleId: `${row.cycleId}-2` })),
        ],
        current: days("2026-11-02", 7),
        compare: null,
        passList: staticPassList(new Map(), STARTING_PASS_TABLE),
      });
      expect(result.blocks.get("zomato")?.carryovers).toEqual([
        { from: "2026-11-02", to: "2026-11-08", paise: 2_000 },
      ]);
    });
  });

  it("tells days before the first payout file apart from days still pending", () => {
    const current = [...days("2026-10-01", 2), ...days("2026-12-05", 2)];
    const result = (() => {
      const { app, cycles, orders, base } = scenario();
      return estimatePayouts({
        apps: [app],
        outlets: [{ id: "o1", name: "Alpha Road" }],
        spans: [{ outletId: "o1", platform: app, first: "2026-10-01", latest: "2026-12-31" }],
        base: [
          ...base,
          ...days("2026-10-01", 4).map((date) => ({
            outletId: "o1",
            platform: app,
            date,
            salesPaise: 10_000,
            adSpendPaise: 1_000,
          })),
        ],
        cycles,
        orders,
        current,
        compare: null,
        passList: staticPassList(new Map(), STARTING_PASS_TABLE),
      });
    })();
    expect(result.droppedDays.sort()).toEqual([
      "2026-10-01",
      "2026-10-02",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(result.droppedBeforeFirstFile.sort()).toEqual(["2026-10-01", "2026-10-02"]);
  });
});

describe("estimatePayouts discounts (daily-discount base)", () => {
  it("is exact on settled days and estimates later days from the daily report's discount", () => {
    for (const app of ["zomato", "swiggy"] as const) {
      const { cycles, orders, base } = scenario({ app });
      const result = estimatePayouts({
        apps: [app],
        outlets: [{ id: "o1", name: "Alpha Road" }],
        spans: [{ outletId: "o1", platform: app, first: WEEKS[0] ?? "", latest: "2026-12-31" }],
        // Payout discount is twice the daily report's discount on settled days.
        base: base.map((fact) => ({
          ...fact,
          discountPaise: fact.date >= PENDING ? 1_500 : 1_000,
        })),
        cycles,
        orders: orders.map((row) => ({ ...row, discountsPaise: 2_000 })),
        current: [...days("2026-11-02", 7), ...days(PENDING, 7)],
        compare: null,
        passList: staticPassList(new Map(), STARTING_PASS_TABLE),
      });
      const block = result.blocks.get(app);
      expect(block?.current.discounts).toEqual({ confirmed: 7 * 2_000, estimated: 7 * 3_000 });
      // backtest-final.json: Zomato passes "Discounts (daily-discount base)", Swiggy fails it.
      expect(block?.passes.discounts).toBe(app === "zomato");
    }
  });
});

describe("a cycle with orders but no ad line yet (worked out from daily ad spend)", () => {
  // Made-up figures only. Weeks of 5 Oct – 2 Nov carry an ad line of 1.18 × the daily spend of
  // 1,000 a day. The week of 9 Nov has orders (it's in the payout file) but its ad line isn't in yet.
  type AdCase = {
    app?: PayoutEstimateApp;
    /** Earlier weeks that have an ad line (default: all five). */
    lineWeeks?: readonly string[];
    /** The 9 Nov week's ad line: null = not in the file yet. */
    pendingLine?: number | null;
    /** Daily ad spend on the 9 Nov week's days (default 1,000). */
    pendingSpend?: number;
    outletId?: string;
  };
  const WEEK_ADS = 7 * 1_180;

  function adCase(setup: AdCase = {}) {
    const app = setup.app ?? "zomato";
    const outletId = setup.outletId ?? "o1";
    const lineWeeks = setup.lineWeeks ?? WEEKS;
    const pendingLine = setup.pendingLine === undefined ? null : setup.pendingLine;
    const settledWeeks = [...WEEKS, PENDING];
    const cycles: PayoutCycleSpan[] = settledWeeks.map((from) => {
      const line = from === PENDING ? pendingLine : lineWeeks.includes(from) ? WEEK_ADS : null;
      return {
        outletId,
        platform: app,
        cycleId: `${outletId}-${from}`,
        from,
        toInclusive: addIsoDays(from, 6),
        adsPaise: line ?? 0,
        hasAdLine: line != null,
        hasOrders: true,
      };
    });
    const orders: PayoutDayRow[] = settledWeeks.flatMap((week) =>
      days(week, 7).map((date) => ({
        outletId,
        platform: app,
        date,
        cycleId: `${outletId}-${week}`,
        netPayoutPaise: 6_000,
        orderValuePaise: 9_000,
        chargesPaise: 1_500,
        refundsPaise: 70,
        cancelledPayoutPaise: 20,
      })),
    );
    const base: PayoutBaseFact[] = days(WEEKS[0] ?? "", 70).map((date) => ({
      outletId,
      platform: app,
      date,
      salesPaise: 10_000,
      adSpendPaise:
        date >= PENDING && date <= addIsoDays(PENDING, 6) ? (setup.pendingSpend ?? 1_000) : 1_000,
    }));
    return { app, outletId, cycles, orders, base };
  }

  function estimate(
    cases: ReturnType<typeof adCase>[],
    current: readonly string[],
    compare: readonly string[] | null = null,
  ) {
    const apps = [...new Set(cases.map((item) => item.app))];
    const outlets = [...new Set(cases.map((item) => item.outletId))];
    return estimatePayouts({
      apps,
      outlets: outlets.map((id, index) => ({ id, name: `Outlet ${index + 1}` })),
      spans: cases.map((item) => ({
        outletId: item.outletId,
        platform: item.app,
        first: WEEKS[0] ?? "",
        latest: "2026-12-31",
      })),
      base: cases.flatMap((item) => item.base),
      cycles: cases.flatMap((item) => item.cycles),
      orders: cases.flatMap((item) => item.orders),
      current,
      compare,
      passList: staticPassList(new Map(), STARTING_PASS_TABLE),
    });
  }
  const blockOf = (
    result: ReturnType<typeof estimatePayouts>,
    app: PayoutEstimateApp = "zomato",
  ) => {
    const block = result.blocks.get(app);
    if (!block) throw new Error("no block");
    return block;
  };

  it("works its ad charge out as spend × the earlier cycles' ratio, on the estimated side", () => {
    const block = blockOf(estimate([adCase()], days(PENDING, 7)));
    expect(block.current.ads).toEqual({ confirmed: 0, estimated: WEEK_ADS });
    expect(block.current.net_payout).toEqual({ confirmed: 7 * 6_000, estimated: -WEEK_ADS });
    // The orders are in the file: order value, charges and refunds stay confirmed.
    expect(block.current.order_value).toEqual({ confirmed: 7 * 9_000, estimated: 0 });
    expect(block.current.platform_charges).toEqual({ confirmed: 7 * 1_500, estimated: 0 });
    expect(block.estimatedDays).toBe(0);
    expect(block.adsEstimatedCycles).toEqual([{ from: PENDING, to: "2026-11-15", ratio: 1.18 }]);
    expect(block.adsMissingCycles).toBeUndefined();
  });

  it("leaves that cycle out of the ad ratio, so later estimated days keep 1.18", () => {
    const later = days("2026-11-16", 7);
    const block = blockOf(estimate([adCase()], later));
    expect(block.estimatedDays).toBe(7);
    expect(block.current.ads.estimated).toBe(7 * 1_180);
    expect(block.current.net_payout.estimated).toBe(7 * (6_000 - 1_180));
    // The cycle itself is not in the range, so no line about it.
    expect(block.adsEstimatedCycles).toBeUndefined();
  });

  it("uses the real ad line as soon as it is in the file", () => {
    const block = blockOf(estimate([adCase({ pendingLine: 9_100 })], days(PENDING, 7)));
    expect(block.current.ads).toEqual({ confirmed: 9_100, estimated: 0 });
    expect(block.current.net_payout).toEqual({ confirmed: 7 * 6_000 - 9_100, estimated: 0 });
    expect(block.adsEstimatedCycles).toBeUndefined();
  });

  it("keeps a real ₹0 ad line at ₹0, with nothing marked", () => {
    const block = blockOf(estimate([adCase({ pendingLine: 0 })], days(PENDING, 7)));
    expect(block.current.ads).toEqual({ confirmed: 0, estimated: 0 });
    expect(block.current.net_payout).toEqual({ confirmed: 7 * 6_000, estimated: 0 });
    expect(block.adsEstimatedCycles).toBeUndefined();
    expect(block.adsMissingCycles).toBeUndefined();
  });

  it("changes nothing when the daily report shows no ad spend on the cycle's days", () => {
    const block = blockOf(estimate([adCase({ pendingSpend: 0 })], days(PENDING, 7)));
    expect(block.current.ads).toEqual({ confirmed: 0, estimated: 0 });
    expect(block.current.net_payout).toEqual({ confirmed: 7 * 6_000, estimated: 0 });
    expect(block.adsEstimatedCycles).toBeUndefined();
    expect(block.adsMissingCycles).toBeUndefined();
  });

  it("marks the cycle missing (Not in yet) when fewer than 2 earlier cycles have an ad line", () => {
    const block = blockOf(estimate([adCase({ lineWeeks: ["2026-11-02"] })], days(PENDING, 7)));
    expect(block.current.ads).toEqual({ confirmed: 0, estimated: 0 });
    expect(block.adsEstimatedCycles).toBeUndefined();
    expect(block.adsMissingCycles).toEqual([{ from: PENDING, to: "2026-11-15" }]);
  });

  it("only uses earlier cycles, the last four with an ad line", () => {
    // 5 Oct paid a much higher ad charge; it is the fifth-newest line, so it is left out.
    const item = adCase();
    item.cycles = item.cycles.map((cycle) =>
      cycle.from === WEEKS[0] ? { ...cycle, adsPaise: 7 * 5_000 } : cycle,
    );
    expect(blockOf(estimate([item], days(PENDING, 7))).current.ads.estimated).toBe(WEEK_ADS);
  });

  it("works the same for a second outlet: only the outlet without a line is estimated", () => {
    const result = estimate(
      [adCase({ outletId: "o1" }), adCase({ outletId: "o2", pendingLine: 8_000 })],
      days(PENDING, 7),
    );
    const block = blockOf(result);
    expect(block.current.ads).toEqual({ confirmed: 8_000, estimated: WEEK_ADS });
    expect(block.adsEstimatedCycles).toEqual([{ from: PENDING, to: "2026-11-15", ratio: 1.18 }]);
  });

  it("works for any app with daily ad spend, and follows that app's pass list", () => {
    const block = blockOf(estimate([adCase({ app: "swiggy" })], days(PENDING, 7)), "swiggy");
    expect(block.current.ads).toEqual({ confirmed: 0, estimated: WEEK_ADS });
    expect(block.adsEstimatedCycles).toEqual([{ from: PENDING, to: "2026-11-15", ratio: 1.18 }]);
    // Swiggy fails Net Payout and Ads in the starting table; Order Value is untouched.
    expect(block.passes).toMatchObject({ net_payout: false, ads: false, order_value: true });
  });

  it("flags the comparison side when it holds such a cycle", () => {
    const block = blockOf(estimate([adCase()], days("2026-11-16", 7), days(PENDING, 7)));
    expect(block.previousAdsEstimated).toBe(true);
    expect(block.previous?.ads).toEqual({ confirmed: 0, estimated: WEEK_ADS });
  });

  it("treats a cycle with no flag as having a line when its ads are above 0 (older callers)", () => {
    const item = adCase();
    item.cycles = item.cycles.map(({ hasAdLine: _flag, ...cycle }) => cycle);
    const block = blockOf(estimate([item], days(PENDING, 7)));
    expect(block.adsEstimatedCycles).toEqual([{ from: PENDING, to: "2026-11-15", ratio: 1.18 }]);
  });
});

describe("estimatePayouts accounting parts", () => {
  it("adds food sales, GST and its split, TDS and TCS, exact on settled days and estimated after", () => {
    const { app, cycles, orders, base } = scenario({});
    const withParts = orders.map((row) => ({
      ...row,
      cvPaise: 8_000,
      gstCollectedPaise: 400,
      gstPaid95Paise: 398,
      gstLeftPaise: 2,
      tdsPaise: 8,
      tcsPaise: 1,
      tdsTcsPaise: 9,
    }));
    const range = days("2026-11-06", 7); // 6–8 Nov settled, 9–12 Nov estimated
    const result = estimatePayouts({
      apps: [app],
      outlets: [{ id: "o1", name: "Outlet 1" }],
      spans: [{ outletId: "o1", platform: app, first: WEEKS[0] ?? "", latest: "2026-12-31" }],
      base,
      cycles,
      orders: withParts,
      current: range,
      compare: null,
      passList: staticPassList(new Map(), STARTING_PASS_TABLE),
      chargeParts: true,
      accountingParts: true,
    });
    const block = result.blocks.get(app);
    expect(block?.current.cv).toEqual({ confirmed: 3 * 8_000, estimated: 4 * 8_000 });
    expect(block?.current.gst_collected?.confirmed).toBe(3 * 400);
    expect(block?.current.gst_left?.confirmed).toBe(3 * 2);
    const estimated = block?.current;
    // Worked-out parts on estimated days keep the split adding up.
    expect((estimated?.gst_paid_95?.estimated ?? 0) + (estimated?.gst_left?.estimated ?? 0)).toBe(
      estimated?.gst_collected?.estimated,
    );
    expect(block?.passes).toMatchObject({ cv: true, gst_left: true, tds: true });
  });

  it("leaves the accounting parts out unless asked", () => {
    const { block } = run({}, days("2026-11-02", 7), null);
    expect(block.current.cv).toBeUndefined();
  });
});

describe("per-app payout days (one app's gap never drops the other app's days)", () => {
  // Made-up: Outlet 1 on both apps; Swiggy's daily reports stop on 5 Nov (a lagging feed).
  function twoApps(current: readonly string[]) {
    const zomato = scenario({ app: "zomato" });
    const swiggy = scenario({ app: "swiggy" });
    return estimatePayouts({
      apps: ["zomato", "swiggy"],
      outlets: [{ id: "o1", name: "Outlet 1" }],
      spans: [
        { outletId: "o1", platform: "zomato", first: WEEKS[0] ?? "", latest: "2026-12-13" },
        { outletId: "o1", platform: "swiggy", first: WEEKS[0] ?? "", latest: "2026-11-05" },
      ],
      base: [...zomato.base, ...swiggy.base.filter((fact) => fact.date <= "2026-11-05")],
      cycles: [...zomato.cycles, ...swiggy.cycles],
      orders: [...zomato.orders, ...swiggy.orders],
      current,
      compare: null,
      passList: staticPassList(new Map(), STARTING_PASS_TABLE),
    });
  }

  it("keeps every Zomato day and marks the lagging app's days it can't work out as pending", () => {
    const result = twoApps(days("2026-11-02", 14));
    const zomato = result.blocks.get("zomato");
    const swiggy = result.blocks.get("swiggy");
    expect(zomato?.pendingDays).toEqual([]);
    expect(zomato?.estimatedDays).toBe(7);
    expect(zomato?.current.net_payout.confirmed).toBe(7 * (6_000 - 1_180));
    // Swiggy: 2-8 Nov are in its payout file; 9-15 Nov have no file and no daily report.
    expect(swiggy?.pendingDays).toEqual(days("2026-11-09", 7));
    expect(swiggy?.noFileDays).toEqual([]);
    expect(swiggy?.current.net_payout.confirmed).toBeGreaterThan(0);
    expect(swiggy?.estimatedDays).toBe(0);
    expect(result.droppedDays).toEqual(days("2026-11-09", 7));
  });

  it("leaves days before an app.s feed starts out of both lists", () => {
    const result = twoApps(days("2026-10-01", 3));
    expect(result.blocks.get("swiggy")?.pendingDays).toEqual([]);
    expect(result.blocks.get("zomato")?.noFileDays).toEqual([]);
  });
});
