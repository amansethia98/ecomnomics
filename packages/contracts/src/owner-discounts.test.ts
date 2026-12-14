import { describe, expect, it } from "vitest";
import type { DiscountsDay, DiscountsOffer } from "./owner-discounts.js";
import {
  addDiscountsTotals,
  discountsAppTotals,
  discountsCardValues,
  discountsOffersInRange,
  discountsPer100,
} from "./owner-discounts.js";

function d(app: "zomato" | "swiggy", date: string, over: Partial<DiscountsDay> = {}): DiscountsDay {
  return {
    app,
    date,
    orders: 10,
    discount: 2_000,
    sales: 8_000,
    orderValue: 10_000,
    discountedOrders: 8,
    offerSales: app === "zomato" ? 7_000 : null,
    ...over,
  };
}

describe("discounts totals", () => {
  it("rebuilds per ₹100 of order value from the summed parts, never averaging the days", () => {
    const days = [
      d("zomato", "2026-03-02", { discount: 1_000, orderValue: 10_000 }),
      d("zomato", "2026-03-03", { discount: 9_000, orderValue: 30_000 }),
    ];
    const { current } = discountsAppTotals({
      days,
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-03" },
      compare: null,
    });
    const cards = discountsCardValues(current);
    expect(cards.per100).toBeCloseTo(25, 6); // 10,000 / 40,000, not the mean of 10 and 30
    expect(cards.discounts).toBe(10_000);
    expect(cards.avg).toBe(500);
    expect(cards.orders).toBe(80);
  });

  it("keeps every chosen day; the change compares only paired days", () => {
    const days = [
      d("swiggy", "2026-03-09"),
      d("swiggy", "2026-03-10"),
      d("swiggy", "2026-03-02"),
      // 3 Mar (the pair of 10 Mar) is missing.
    ];
    const out = discountsAppTotals({
      days,
      app: "swiggy",
      current: { from: "2026-03-09", toInclusive: "2026-03-10" },
      compare: { from: "2026-03-02", toInclusive: "2026-03-03" },
    });
    expect(out.used).toEqual(["2026-03-09", "2026-03-10"]);
    expect(out.current.days).toBe(2);
    expect(out.matched?.days).toBe(1);
    expect(out.previous?.days).toBe(1);
  });

  it("keeps per ₹100 to days with both figures, and shows no figure on a zero base", () => {
    const days = [
      d("zomato", "2026-03-02", { orderValue: null }),
      d("zomato", "2026-03-03", { discount: 500, orderValue: 5_000 }),
    ];
    const { current } = discountsAppTotals({
      days,
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-03" },
      compare: null,
    });
    expect(discountsCardValues(current).per100).toBeCloseTo(10, 6);
    expect(discountsPer100(5, 0)).toBeNull();
    expect(discountsCardValues(addDiscountsTotals([]))).toEqual({
      discounts: null,
      per100: null,
      orders: null,
      avg: null,
    });
  });

  it("adds both apps from their sums", () => {
    const z = discountsAppTotals({
      days: [d("zomato", "2026-03-02", { discount: 2_000, orderValue: 10_000 })],
      app: "zomato",
      current: { from: "2026-03-02", toInclusive: "2026-03-02" },
      compare: null,
    }).current;
    const s = discountsAppTotals({
      days: [d("swiggy", "2026-03-02", { discount: 3_000, orderValue: 10_000 })],
      app: "swiggy",
      current: { from: "2026-03-02", toInclusive: "2026-03-02" },
      compare: null,
    }).current;
    expect(discountsCardValues(addDiscountsTotals([z, s])).per100).toBeCloseTo(25, 6);
  });
});

describe("discountsOffersInRange", () => {
  const offer = (from: string, name: string, promo: number): DiscountsOffer => ({
    app: "zomato",
    from,
    toInclusive: from === "2026-03-02" ? "2026-03-08" : "2026-03-15",
    name,
    noOffer: name === "No offer",
    orders: 2,
    promoPaise: promo,
    otherPaise: 100,
    subtotalPaise: promo * 4,
  });
  it("uses only whole weeks inside the range and merges each name across them", () => {
    const offers = [
      offer("2026-03-02", "SmartPromos A", 1_000),
      offer("2026-03-09", "SmartPromos A", 500),
      offer("2026-03-09", "No offer", 0),
    ];
    const inside = discountsOffersInRange({
      offers,
      app: "zomato",
      from: "2026-03-02",
      toInclusive: "2026-03-15",
    });
    expect(inside.weeks).toHaveLength(2);
    const a = inside.rows.find((row) => row.name === "SmartPromos A");
    expect(a?.promoPaise).toBe(1_500);
    expect(a?.orders).toBe(4);
    const part = discountsOffersInRange({
      offers,
      app: "zomato",
      from: "2026-03-03",
      toInclusive: "2026-03-15",
    });
    expect(part.weeks.map((week) => week.from)).toEqual(["2026-03-09"]);
  });
});
