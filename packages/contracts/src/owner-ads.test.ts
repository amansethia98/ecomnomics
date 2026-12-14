import { describe, expect, it } from "vitest";
import type { AdsDay, AdsPayoutWeek } from "./owner-ads.js";
import {
  adsAppTotals,
  adsCardValues,
  adsConfirmedCharges,
  adsConfirmedChargesOnDays,
  adsLastPaidWeek,
  adsRatio,
  adsShare,
  adsTypesInRange,
  adsWeekTotal,
  isPayoutAdLine,
} from "./owner-ads.js";

const day = (app: "zomato" | "swiggy", date: string, fields: Partial<AdsDay>): AdsDay => ({
  app,
  date,
  orders: 10,
  sales: 10_000,
  spend: null,
  adSales: null,
  adOrders: null,
  views: null,
  menuOpens: null,
  cbaSpend: null,
  cbaViews: null,
  cbaOrders: null,
  cbaSales: null,
  ...fields,
});

const week = (
  from: string,
  toInclusive: string,
  paid: boolean,
  amounts: number[],
): AdsPayoutWeek => ({
  app: "swiggy",
  from,
  toInclusive,
  paid,
  lines: amounts.map((amountPaise, index) => ({ type: "Type " + (index + 1), amountPaise })),
});

describe("isPayoutAdLine", () => {
  it("keeps ad, CPC, sponsored, HyperBoost, marketing and top-picks lines only", () => {
    for (const label of [
      "Ads",
      "CPC ads",
      "Sponsored listing",
      "HyperBoost",
      "Marketing pack",
      "Top picks banner",
      "Co-branded offer",
    ]) {
      expect(isPayoutAdLine(label)).toBe(true);
    }
    for (const label of ["Commission", "Packaging charges", "Roads tax", "Adjustments"]) {
      expect(isPayoutAdLine(label)).toBe(false);
    }
  });
});

describe("adsAppTotals", () => {
  it("rebuilds the return from the sums, never by averaging the days", () => {
    const days = [
      day("zomato", "2026-03-02", { spend: 100, adSales: 1_000 }),
      day("zomato", "2026-03-03", { spend: 300, adSales: 600 }),
    ];
    const { current, used } = adsAppTotals({
      days,
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-03" },
      compare: null,
    });
    expect(used).toEqual(["2026-03-02", "2026-03-03"]);
    expect(adsRatio(current.pairs.ret)).toBe(4);
  });

  it("keeps every chosen day; a missing earlier day only leaves it out of the change", () => {
    const days = [
      day("zomato", "2026-03-02", { spend: 100, adSales: 500 }),
      day("zomato", "2026-03-03", { spend: 200, adSales: 800 }),
      day("zomato", "2026-02-24", { spend: 50, adSales: 100 }),
    ];
    const result = adsAppTotals({
      days,
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-03" },
      compare: { from: "2026-02-23", toInclusive: "2026-02-24" },
    });
    expect(result.used).toEqual(["2026-03-02", "2026-03-03"]);
    expect(result.current.sums.spend).toBe(300);
    expect(result.matched?.sums.spend).toBe(200);
    expect(result.previous?.sums.spend).toBe(50);
  });

  it("counts ad days and non-ad days from the spend", () => {
    const days = [
      day("zomato", "2026-03-02", { spend: 100, sales: 4_000 }),
      day("zomato", "2026-03-03", { spend: 0, sales: 1_000 }),
      day("zomato", "2026-03-04", { spend: 0, sales: 3_000 }),
    ];
    const { current } = adsAppTotals({
      days,
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-04" },
      compare: null,
    });
    expect(current.adDays).toBe(1);
    expect(current.nonAdDays).toBe(2);
    expect(current.adDaySales).toBe(4_000);
    expect(current.nonAdDaySales).toBe(4_000);
  });
});

describe("adsCardValues", () => {
  it("takes spend and return from Zomato only and adds sales and orders over both apps", () => {
    const range = { from: "2026-03-02", toInclusive: "2026-03-02" };
    const zomato = adsAppTotals({
      days: [day("zomato", "2026-03-02", { spend: 200, adSales: 1_000, adOrders: 4 })],
      app: "zomato",
      current: range,
      compare: null,
    }).current;
    const swiggy = adsAppTotals({
      days: [day("swiggy", "2026-03-02", { adSales: 700, adOrders: 2 })],
      app: "swiggy",
      current: range,
      compare: null,
    }).current;
    expect(adsCardValues({ zomato, swiggy })).toEqual({
      spend: 200,
      sales: 1_700,
      return: 5,
      orders: 6,
    });
    expect(adsCardValues({ swiggy })).toEqual({ spend: null, sales: 700, return: null, orders: 2 });
  });

  it("shows a share as a percentage and no ratio on a zero base", () => {
    expect(adsShare({ num: 1, den: 4 })).toBe(25);
    expect(adsRatio({ num: 5, den: 0 })).toBeNull();
  });
});

describe("adsConfirmedCharges", () => {
  const weeks = [
    week("2026-03-02", "2026-03-08", true, [500, 200]),
    week("2026-03-09", "2026-03-15", true, [1_400]),
    week("2026-03-16", "2026-03-22", false, [9_999]),
  ];

  it("spreads a paid week evenly over its days and counts the days inside the range", () => {
    const charges = adsConfirmedCharges({
      weeks,
      app: "swiggy",
      from: "2026-03-05",
      toInclusive: "2026-03-18",
    });
    expect(charges.paise).toBeCloseTo((700 * 4) / 7 + 1_400);
    expect(charges.days).toBe(11);
    expect(charges.coveredFrom).toBe("2026-03-05");
    expect(charges.coveredTo).toBe("2026-03-15");
    expect(charges.whole).toBe(false);
  });

  it("is exact (whole) when every day of the range is in a paid week", () => {
    const charges = adsConfirmedCharges({
      weeks,
      app: "swiggy",
      from: "2026-03-02",
      toInclusive: "2026-03-15",
    });
    expect(charges.paise).toBe(2_100);
    expect(charges.whole).toBe(true);
  });

  it("confirms nothing with no paid week in range", () => {
    const charges = adsConfirmedCharges({
      weeks,
      app: "swiggy",
      from: "2026-03-16",
      toInclusive: "2026-03-22",
    });
    expect(charges).toEqual({
      paise: 0,
      days: 0,
      coveredFrom: null,
      coveredTo: null,
      whole: false,
    });
  });
});

describe("adsTypesInRange", () => {
  it("splits only paid weeks wholly inside the range, biggest type first, and names the rest", () => {
    const weeks = [
      week("2026-03-02", "2026-03-08", true, [500, 200]),
      week("2026-03-09", "2026-03-15", true, [100, 900]),
      week("2026-03-16", "2026-03-22", true, [50]),
    ];
    const split = adsTypesInRange({
      weeks,
      app: "swiggy",
      from: "2026-03-02",
      toInclusive: "2026-03-18",
    });
    expect(split.weeks.map((item) => item.from)).toEqual(["2026-03-02", "2026-03-09"]);
    expect(split.rows).toEqual([
      { type: "Type 2", amountPaise: 1_100 },
      { type: "Type 1", amountPaise: 600 },
    ]);
    expect(split.leftOut.map((item) => item.from)).toEqual(["2026-03-16"]);
  });

  it("finds the newest paid week up to a day and totals its lines", () => {
    const weeks = [
      week("2026-03-02", "2026-03-08", true, [500, -100]),
      week("2026-03-09", "2026-03-15", false, [900]),
    ];
    const last = adsLastPaidWeek(weeks, "swiggy", "2026-03-20");
    expect(last?.from).toBe("2026-03-02");
    expect(last ? adsWeekTotal(last) : null).toBe(400);
  });
});

describe("adsConfirmedChargesOnDays", () => {
  it("counts only the given days, spreading each paid week evenly", () => {
    const weeks = [
      week("2026-03-01", "2026-03-07", true, [700]),
      week("2026-03-08", "2026-03-14", true, [1_400]),
      week("2026-03-15", "2026-03-21", false, [9_999]),
    ];
    const days = [
      "2026-03-07",
      "2026-03-08",
      "2026-03-09",
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ];
    const charges = adsConfirmedChargesOnDays({ weeks, app: "swiggy", days });
    expect(charges.paise).toBeCloseTo(100 + 1_400);
    expect(charges.days).toBe(8);
    expect(charges.coveredFrom).toBe("2026-03-07");
    expect(charges.coveredTo).toBe("2026-03-14");
    expect(charges.whole).toBe(false);
    // The whole range would also count 1-6 Mar.
    expect(
      adsConfirmedCharges({ weeks, app: "swiggy", from: "2026-03-01", toInclusive: "2026-03-15" })
        .paise,
    ).toBeCloseTo(2_100);
  });
});
