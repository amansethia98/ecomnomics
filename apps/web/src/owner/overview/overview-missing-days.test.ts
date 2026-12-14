import { describe, expect, it } from "vitest";
import { bucketize } from "./overview-chart-path";
import { hasDailyFigures } from "./overview-scope";

// Made-up figures only.
describe("an app's own missing days", () => {
  it("counts an app as having figures from the server's day count, not its newest day", () => {
    expect(hasDailyFigures({ latestDaily: null, daysShown: 20 })).toBe(true);
    expect(hasDailyFigures({ latestDaily: null, daysShown: 0 })).toBe(false);
    expect(hasDailyFigures({ latestDaily: "2026-12-12", daysShown: 0 })).toBe(false);
    // Older answers without the count keep the old rule.
    expect(hasDailyFigures({ latestDaily: "2026-12-12" })).toBe(true);
  });

  it("gives a missing day no value (a gap, left out of the y axis), never 0", () => {
    const points = [
      { date: "2026-12-01", salesPaise: 50_000, orders: 5 },
      { date: "2026-12-02", salesPaise: 0, orders: 0, missing: true },
    ];
    const buckets = bucketize(points, "day", "sales");
    expect(buckets[0]?.value).toBe(500);
    expect(buckets[1]?.missing).toBe(true);
    expect(Number.isNaN(buckets[1]?.value)).toBe(true);
  });
});
