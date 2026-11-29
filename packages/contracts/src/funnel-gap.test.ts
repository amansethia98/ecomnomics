import { describe, expect, it } from "vitest";
import type { DashReading } from "./funnel-gap.js";
import { incomparableFunnelDays } from "./funnel-gap.js";

function day(from: string, platform: "zomato" | "swiggy", key: string, value: number): DashReading {
  return { from, grain: "day", platform, key, value, state: "ok" };
}

describe("incomparableFunnelDays", () => {
  it("drops a day where orders exceed carts, and a day where carts are zero", () => {
    const readings = [
      day("2026-11-16", "zomato", "cart_builds", 8),
      day("2026-11-16", "zomato", "placed_orders", 19),
      day("2026-11-15", "zomato", "cart_builds", 40),
      day("2026-11-15", "zomato", "placed_orders", 20),
      day("2026-11-14", "zomato", "cart_builds", 0),
      day("2026-11-14", "zomato", "placed_orders", 0),
    ];
    expect(incomparableFunnelDays(readings)).toEqual(["2026-11-14", "2026-11-16"]);
  });
});
