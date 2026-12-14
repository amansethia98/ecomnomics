import { describe, expect, it } from "vitest";
import type { RefundsDay } from "./owner-refunds.js";
import { refundsAppTotals, refundsCardValues, refundsShare } from "./owner-refunds.js";

// Made-up figures only.
function day(
  app: "zomato" | "swiggy",
  date: string,
  orders: number,
  complaints: number,
  refunded: number | null,
): RefundsDay {
  return {
    app,
    date,
    orders,
    complaints,
    refunded,
    missing: null,
    quality: null,
    wrong: null,
    packaging: null,
    quantity: null,
    restaurantCancelled: null,
    poorRated: null,
    rated: null,
    prepWeightedSum: orders * 9,
    readyOnTime: null,
    late10: null,
    boltLate5: null,
    boltOrders: null,
    ratingSum: null,
    ratingDays: null,
    badOrders: null,
    offlineHours: null,
  };
}

describe("refundsAppTotals", () => {
  const now = { from: "2026-11-08", toInclusive: "2026-11-14" };
  const before = { from: "2026-11-01", toInclusive: "2026-11-07" };

  it("compares the same days on both sides: a day missing on one side drops both", () => {
    const days = [
      day("swiggy", "2026-11-01", 50, 2, 1),
      day("swiggy", "2026-11-02", 50, 2, 1),
      day("swiggy", "2026-11-03", 50, 2, 1),
      day("swiggy", "2026-11-08", 60, 3, 2),
      day("swiggy", "2026-11-09", 60, 3, 2),
    ];
    const result = refundsAppTotals({ days, app: "swiggy", current: now, compare: before });
    expect(result.current.days).toBe(2);
    expect(result.previous?.days).toBe(2);
    expect(result.current.sums.complaints).toBe(6);
    expect(result.previous?.sums.complaints).toBe(4);
    expect(result.current.orders).toBe(120);
  });

  it("keeps a chosen day whose earlier day is missing; only the change leaves it out", () => {
    const days = [
      day("swiggy", "2026-11-01", 50, 2, 1),
      day("swiggy", "2026-11-08", 60, 3, 2),
      day("swiggy", "2026-11-09", 60, 3, 2),
    ];
    const result = refundsAppTotals({ days, app: "swiggy", current: now, compare: before });
    expect(result.current.days).toBe(2);
    expect(result.current.sums.complaints).toBe(6);
    expect(result.matched?.days).toBe(1);
    expect(result.matched?.sums.complaints).toBe(3);
    expect(result.previous?.sums.complaints).toBe(2);
  });

  it("leaves a Zomato day with no refund split out of Refunded, on both sides, and names it", () => {
    const days = [
      day("zomato", "2026-11-01", 40, 2, 1),
      day("zomato", "2026-11-02", 40, 2, 1),
      day("zomato", "2026-11-08", 40, 2, 1),
      day("zomato", "2026-11-09", 40, 4, null),
    ];
    const result = refundsAppTotals({ days, app: "zomato", current: now, compare: before });
    expect(result.current.sums.refunded).toBe(1);
    expect(result.previous?.sums.refunded).toBe(1);
    expect(result.current.refundedGapDays).toEqual(["2026-11-09"]);
    // Complaints still count every day.
    expect(result.current.sums.complaints).toBe(6);
  });

  it("gives no Refunded figure (never 0) when every day lacks the split", () => {
    const days = [day("zomato", "2026-11-08", 40, 4, null)];
    const result = refundsAppTotals({ days, app: "zomato", current: now, compare: null });
    expect(refundsCardValues(result.current).refunded_complaints).toBeNull();
    expect(refundsCardValues(result.current).complaints).toBe(4);
  });

  it("rebuilds shares from summed parts and gives no share on zero orders", () => {
    expect(refundsShare(3, 150)).toBe(2);
    expect(refundsShare(3, 0)).toBeNull();
    const days = [day("zomato", "2026-11-08", 100, 1, 1), day("zomato", "2026-11-09", 300, 9, 1)];
    const result = refundsAppTotals({ days, app: "zomato", current: now, compare: null });
    expect(refundsCardValues(result.current).complaints_pct).toBe(2.5);
  });
});
