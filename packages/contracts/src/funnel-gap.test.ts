import { describe, expect, it } from "vitest";
import type { DashReading } from "./funnel-gap.js";
import { incomparableFunnelDays, nullZeroedFunnelWhenDelivered } from "./funnel-gap.js";

function day(from: string, platform: "zomato" | "swiggy", key: string, value: number): DashReading {
  return { from, grain: "day", platform, key, value, state: "ok" };
}

describe("incomparableFunnelDays", () => {
  it("drops a day where orders exceed carts", () => {
    const readings = [
      day("2026-11-16", "zomato", "cart_builds", 8),
      day("2026-11-16", "zomato", "placed_orders", 19),
      day("2026-11-15", "zomato", "cart_builds", 40),
      day("2026-11-15", "zomato", "placed_orders", 20),
    ];
    expect(incomparableFunnelDays(readings)).toEqual(["2026-11-16"]);
  });

  it("keeps a genuine quiet day and only drops carts === 0 when delivered > 0", () => {
    const readings = [
      day("2026-11-20", "swiggy", "impressions", 200),
      day("2026-11-20", "swiggy", "menu_opens", 20),
      day("2026-11-20", "swiggy", "cart_builds", 0),
      day("2026-11-20", "swiggy", "swiggy_funnel_orders", 0),
      day("2026-11-20", "swiggy", "delivered_orders", 0),
      day("2026-11-21", "swiggy", "impressions", 400),
      day("2026-11-21", "swiggy", "menu_opens", 40),
      day("2026-11-21", "swiggy", "cart_builds", 0),
      day("2026-11-21", "swiggy", "swiggy_funnel_orders", 0),
      day("2026-11-21", "swiggy", "delivered_orders", 12),
    ];
    expect(incomparableFunnelDays(readings)).toEqual(["2026-11-21"]);
    expect(incomparableFunnelDays(readings)).not.toContain("2026-11-20");
  });

  it("drops a delivered day whose carts or funnel orders were stored as zero", () => {
    const readings = [
      day("2026-11-27", "swiggy", "impressions", 1000),
      day("2026-11-27", "swiggy", "menu_opens", 80),
      day("2026-11-27", "swiggy", "cart_builds", 0),
      day("2026-11-27", "swiggy", "swiggy_funnel_orders", 0),
      day("2026-11-27", "swiggy", "delivered_orders", 20),
      day("2026-11-26", "swiggy", "impressions", 900),
      day("2026-11-26", "swiggy", "menu_opens", 70),
      day("2026-11-26", "swiggy", "cart_builds", 25),
      day("2026-11-26", "swiggy", "swiggy_funnel_orders", 18),
      day("2026-11-26", "swiggy", "delivered_orders", 16),
    ];
    expect(incomparableFunnelDays(readings)).toEqual(["2026-11-27"]);
  });
});

describe("nullZeroedFunnelWhenDelivered", () => {
  it("clears lagged funnel zeros on a day that has deliveries, and leaves a genuine closed day alone", () => {
    const rows = [
      { key: "delivered_orders", periodStart: "2026-11-27", value: 20 as number | null },
      { key: "impressions", periodStart: "2026-11-27", value: 1000 as number | null },
      { key: "menu_opens", periodStart: "2026-11-27", value: 80 as number | null },
      { key: "cart_builds", periodStart: "2026-11-27", value: 0 as number | null },
      { key: "swiggy_funnel_orders", periodStart: "2026-11-27", value: 0 as number | null },
      { key: "delivered_orders", periodStart: "2026-11-20", value: 0 as number | null },
      { key: "cart_builds", periodStart: "2026-11-20", value: 0 as number | null },
    ];
    nullZeroedFunnelWhenDelivered(rows);
    expect(
      rows.find((row) => row.periodStart === "2026-11-27" && row.key === "cart_builds")?.value,
    ).toBeNull();
    expect(
      rows.find((row) => row.periodStart === "2026-11-27" && row.key === "swiggy_funnel_orders")
        ?.value,
    ).toBeNull();
    expect(
      rows.find((row) => row.periodStart === "2026-11-27" && row.key === "impressions")?.value,
    ).toBe(1000);
    expect(
      rows.find((row) => row.periodStart === "2026-11-20" && row.key === "cart_builds")?.value,
    ).toBe(0);
  });
});
