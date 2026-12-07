import { describe, expect, it } from "vitest";
import type { ToplineOrder } from "./owner-topline.js";
import {
  inToplineScope,
  medianPaise,
  roundHalfAwayFromZero,
  toplineStats,
} from "./owner-topline.js";

const order = (
  valuePaise: number,
  packagingPaise: number | null = 0,
  outletId = "o1",
): ToplineOrder => ({
  outletId,
  platform: "zomato",
  valuePaise,
  packagingPaise,
});

describe("Topline stats", () => {
  it("takes the middle order for an odd count", () => {
    expect(medianPaise([300, 100, 200])).toBe(200);
  });

  it("averages the two middle orders for an even count, rounded half away from zero", () => {
    expect(medianPaise([100, 200, 301, 400])).toBe(251);
    expect(medianPaise([100, 101])).toBe(101);
    expect(roundHalfAwayFromZero(-2.5)).toBe(-3);
    expect(roundHalfAwayFromZero(2.5)).toBe(3);
  });

  it("handles one order and all-equal orders", () => {
    expect(toplineStats([order(500)])).toMatchObject({
      maxPaise: 500,
      minPaise: 500,
      medianPaise: 500,
    });
    expect(toplineStats([order(700), order(700), order(700)])).toMatchObject({
      aovPaise: 700,
      medianPaise: 700,
      maxPaise: 700,
      minPaise: 700,
    });
  });

  it("shows no AOV, max, min, median or share for zero orders, never 0 or infinity", () => {
    expect(toplineStats([])).toEqual({
      govPaise: 0,
      orders: 0,
      aovPaise: null,
      maxPaise: null,
      minPaise: null,
      medianPaise: null,
      packagingPaise: null,
      packagingPct: null,
    });
  });

  it("rebuilds AOV from the pool, never an average of averages", () => {
    const pool = [order(10_000, 0, "a"), order(30_000, 0, "b"), order(30_000, 0, "b")];
    // Outlet a alone 100; outlet b 300: average of AOVs would be 200.
    expect(toplineStats(pool).aovPaise).toBe(23_333);
  });

  it("sums real packaging and its share; any unknown packaging leaves both empty", () => {
    expect(toplineStats([order(10_000, 500), order(30_000, 1_500)])).toMatchObject({
      packagingPaise: 2_000,
      // 2,000 over the item total (40,000 - 2,000), not over the 40,000 gross.
      packagingPct: (2_000 / 38_000) * 100,
    });
    expect(toplineStats([order(10_000, 500), order(30_000, null)])).toMatchObject({
      packagingPaise: null,
      packagingPct: null,
    });
  });

  it("pins the packaging % denominator to the item total (₹33,988 of ₹7,47,256 is 4.5%, not 4.4%)", () => {
    // Gross ₹7,81,244 = item ₹7,47,256 + packaging ₹33,988, in two orders.
    const stats = toplineStats([order(78_124_400 - 10_000, 3_398_800 - 400), order(10_000, 400)]);
    expect(stats.govPaise).toBe(78_124_400);
    expect(stats.packagingPaise).toBe(3_398_800);
    expect(stats.packagingPct).toBeCloseTo((3_398_800 / 74_725_600) * 100, 10);
    expect(Math.round((stats.packagingPct ?? 0) * 10) / 10).toBe(4.5);
    expect(Math.round((3_398_800 / 78_124_400) * 100 * 10) / 10).toBe(4.4);
  });

  it("filters by platform and outlet", () => {
    expect(inToplineScope(order(1), { platform: "swiggy", outletIds: null })).toBe(false);
    expect(inToplineScope(order(1), { platform: "all", outletIds: ["o2"] })).toBe(false);
    expect(inToplineScope(order(1), { platform: "zomato", outletIds: ["o1"] })).toBe(true);
  });
});
