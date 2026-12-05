import { describe, expect, it } from "vitest";
import {
  areaPath,
  areaSegments,
  bucketize,
  comparableBuckets,
  isPartMonth,
  isPartWeek,
  mondayOf,
} from "./overview-chart-path";

describe("areaPath matches the section 1 / reference tension", () => {
  it("uses tension 0.18 without halving, clamps to the baseline, and keeps flat spans flat", () => {
    // Three points, y down as in SVG, baseline 100 (y=0 in data).
    const xs = [0, 10, 20];
    const ys = [100, 40, 80];
    const baseline = 100;
    const [first, second] = areaSegments(xs, ys, baseline, 0.18);
    expect(first).toMatchObject({
      c1x: 0 + (10 - 0) * 0.18,
      c1y: 100 + (40 - 100) * 0.18,
      c2x: 10 - (20 - 0) * 0.18,
      c2y: 40 - (80 - 100) * 0.18,
    });
    expect(first?.c1x).toBeCloseTo(1.8);
    expect(first?.c1y).toBeCloseTo(89.2);
    expect(first?.c2x).toBeCloseTo(6.4);
    expect(first?.c2y).toBeCloseTo(43.6);
    // The halved-tension formula would have been 0.9 / 94.6 — the reference is twice as far.
    expect(Math.abs((first?.c1x ?? 0) - 0.9)).toBeGreaterThan(0.5);

    // Control points must not go below the zero line (y > baseline in SVG).
    const dipped = areaSegments([0, 10], [100, 90], 100, 0.18);
    expect(dipped[0]?.c1y).toBeLessThanOrEqual(100);
    expect(dipped[0]?.c2y).toBeLessThanOrEqual(100);

    const flat = areaSegments([0, 10, 20], [50, 50, 50], 100, 0.18);
    expect(flat[0]?.c1y).toBe(50);
    expect(flat[0]?.c2y).toBe(50);

    const path = areaPath(xs, ys, baseline);
    expect(path.line.startsWith("M0.0,100.0")).toBe(true);
    expect(path.line).toContain("C1.8,89.2 6.4,43.6 10.0,40.0");
  });
});

describe("part week and part month buckets", () => {
  it("tags unfinished first and last weeks and months, and drops them from comparisons", () => {
    const present = new Set([
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
    ]);
    expect(mondayOf("2026-11-25")).toBe("2026-11-23");
    expect(isPartWeek("2026-11-23", present)).toBe(true);
    expect(isPartWeek("2026-11-30", present)).toBe(true);
    const fullWeek = new Set([
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
    ]);
    expect(isPartWeek("2026-11-23", fullWeek)).toBe(false);
    expect(isPartMonth("2026-11", present)).toBe(true);
    expect(
      isPartMonth(
        "2026-02",
        new Set(Array.from({ length: 28 }, (_, i) => `2026-02-${String(i + 1).padStart(2, "0")}`)),
      ),
    ).toBe(false);

    const daily = [...present].sort().map((date, i) => ({
      date,
      salesPaise: (i + 1) * 100,
      orders: i + 1,
    }));
    const weekly = bucketize(daily, "week", "sales");
    expect(weekly.every((bucket) => bucket.part === "week")).toBe(true);
    expect(comparableBuckets(weekly)).toEqual([]);
    const days = bucketize(daily, "day", "sales");
    expect(days.every((bucket) => bucket.part === false)).toBe(true);
    expect(comparableBuckets(days)).toHaveLength(7);
  });
});
