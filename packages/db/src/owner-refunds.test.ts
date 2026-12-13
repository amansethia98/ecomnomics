import { describe, expect, it } from "vitest";
import { assembleRefundsDays, REFUNDS_KEYS } from "./owner-refunds.js";

// Made-up figures only.
const row = (platform: string, key: string, date: string, total: number, outlets = 1) => ({
  platform,
  key,
  date,
  total,
  outlets,
});

describe("assembleRefundsDays", () => {
  it("builds Zomato refunded as complaints less not refunded, and keeps Swiggy's stored figure", () => {
    const days = assembleRefundsDays([
      row("zomato", "delivered_orders", "2026-11-02", 40),
      row("zomato", "complaints", "2026-11-02", 3),
      row("zomato", "non_refunded_complaints", "2026-11-02", 1),
      row("swiggy", "delivered_orders", "2026-11-02", 60),
      row("swiggy", "complaints", "2026-11-02", 4),
      row("swiggy", "refunded_complaints", "2026-11-02", 3),
    ]);
    expect(days.find((day) => day.app === "zomato")).toMatchObject({
      orders: 40,
      complaints: 3,
      refunded: 2,
    });
    expect(days.find((day) => day.app === "swiggy")).toMatchObject({ complaints: 4, refunded: 3 });
  });

  it("gives no figure, never 0, when a key is missing or only some outlets have it", () => {
    const days = assembleRefundsDays([
      row("zomato", "delivered_orders", "2026-11-03", 80, 2),
      row("zomato", "complaints", "2026-11-03", 5, 2),
      row("zomato", "non_refunded_complaints", "2026-11-03", 1, 1),
    ]);
    expect(days[0]?.complaints).toBe(5);
    expect(days[0]?.refunded).toBeNull();
    expect(days[0]?.missing).toBeNull();
  });

  it("only makes a day where delivered orders came in", () => {
    const days = assembleRefundsDays([row("zomato", "complaints", "2026-11-04", 2)]);
    expect(days).toEqual([]);
  });

  it("never goes below zero refunded when the parts disagree", () => {
    const days = assembleRefundsDays([
      row("zomato", "delivered_orders", "2026-11-05", 10),
      row("zomato", "complaints", "2026-11-05", 1),
      row("zomato", "non_refunded_complaints", "2026-11-05", 2),
    ]);
    expect(days[0]?.refunded).toBe(0);
  });

  it("reads only the keys it needs, orders included", () => {
    expect(REFUNDS_KEYS).toContain("delivered_orders");
    expect(REFUNDS_KEYS).toContain("non_refunded_complaints");
    expect(REFUNDS_KEYS).not.toContain("ops_sales_paise");
  });
  it("adds rows of one civil day stored on India midnight and on UTC midnight", () => {
    const days = assembleRefundsDays([
      row("swiggy", "delivered_orders", "2026-11-02", 30),
      row("swiggy", "delivered_orders", "2026-11-02", 30),
      row("swiggy", "complaints", "2026-11-02", 2),
      row("swiggy", "complaints", "2026-11-02", 3),
      row("swiggy", "refunded_complaints", "2026-11-02", 1),
      row("swiggy", "refunded_complaints", "2026-11-02", 2),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ orders: 60, complaints: 5, refunded: 3 });
  });
});
