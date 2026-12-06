import { describe, expect, it } from "vitest";
import type { AreaSegment } from "./overview-chart-path";
import {
  alignedPoints,
  areaPath,
  areaSegments,
  bucketize,
  comparableBuckets,
  curveYAt,
  isPartMonth,
  isPartWeek,
  mondayOf,
  sampleCubicY,
} from "./overview-chart-path";
import { overviewFixture } from "./overview-fixture";
import { sliceDaily, trendGrainRange } from "./overview-labels";
import type { OverviewPoint } from "./overview-model";

function assertSegmentsStayInNeighbors(segments: readonly AreaSegment[], samples = 40) {
  for (const segment of segments) {
    const lo = Math.min(segment.y1, segment.y2);
    const hi = Math.max(segment.y1, segment.y2);
    for (let i = 0; i <= samples; i++) {
      const y = sampleCubicY(segment, i / samples);
      expect(y).toBeGreaterThanOrEqual(lo - 1e-6);
      expect(y).toBeLessThanOrEqual(hi + 1e-6);
    }
  }
}

function asSeries(
  daily: readonly OverviewPoint[],
  id: "total" | "zomato" | "swiggy",
): OverviewPoint[] {
  return daily.map((point) => {
    if (id === "total") return point;
    const part = point[id];
    return { ...point, salesPaise: part.salesPaise, orders: part.orders };
  });
}

describe("areaPath uses monotone-X smoothing", () => {
  it("keeps a flat span flat, clamps to the baseline, and does not overshoot a peak", () => {
    const baseline = 100;
    const flat = areaSegments([0, 10, 20, 30], [50, 50, 50, 50], baseline);
    expect(flat).toHaveLength(3);
    for (const segment of flat) {
      expect(segment.c1y).toBe(50);
      expect(segment.c2y).toBe(50);
    }
    assertSegmentsStayInNeighbors(flat);

    const dipped = areaSegments([0, 10], [100, 90], baseline);
    expect(dipped[0]?.c1y).toBeLessThanOrEqual(baseline);
    expect(dipped[0]?.c2y).toBeLessThanOrEqual(baseline);
    assertSegmentsStayInNeighbors(dipped);

    // A peak at the middle-right point: the curve must not go above it (smaller y in SVG).
    const peak = areaSegments([0, 10, 20, 30], [80, 80, 20, 80], baseline);
    assertSegmentsStayInNeighbors(peak);
    const sampled = peak.flatMap((segment) =>
      Array.from({ length: 41 }, (_, i) => sampleCubicY(segment, i / 40)),
    );
    expect(Math.min(...sampled)).toBeGreaterThanOrEqual(20 - 1e-6);

    const path = areaPath([0, 10, 20], [100, 40, 80], baseline);
    expect(path.line.startsWith("M0.0,100.0")).toBe(true);
    expect(path.line).toMatch(/C[\d.]+,[\d.]+ [\d.]+,[\d.]+ 10\.0,40\.0/);
  });

  it("keeps every line, at every grain, within the min/max of neighbouring points", () => {
    const data = overviewFixture();
    const rangeEnd = "2026-12-01";
    for (const grain of ["day", "week", "month"] as const) {
      const span =
        grain === "day"
          ? { from: "2026-11-25", toInclusive: rangeEnd }
          : trendGrainRange(grain, rangeEnd);
      const daily = sliceDaily(
        grain === "day" ? data.daily : (data.historyDaily ?? data.daily),
        span.from,
        span.toInclusive,
      );
      const lines: Array<{ name: string; points: OverviewPoint[] }> = [
        { name: "total", points: daily },
        { name: "zomato", points: asSeries(daily, "zomato") },
        { name: "swiggy", points: asSeries(daily, "swiggy") },
      ];
      if (grain === "day") lines.push({ name: "compare", points: data.compareDaily });
      for (const line of lines) {
        const buckets = bucketize(line.points, grain, "sales");
        const xs = buckets.map((_, i) => i * 10);
        const ys = buckets.map((bucket) => bucket.value);
        const baseline = Math.max(0, ...ys) + 10;
        const segments = areaSegments(xs, ys, baseline);
        expect(segments.length, `${grain} ${line.name}`).toBeGreaterThan(0);
        assertSegmentsStayInNeighbors(segments);
      }
    }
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

describe("alignedPoints", () => {
  const bucket = (value: number) => ({ value, part: false as const });
  const yOf = (value: number) => 100 - value;
  const xs = [10, 20, 30, 40, 50, 60, 70];

  it("plots only min(lengths) when the last period is shorter than the x axis", () => {
    const points = alignedPoints([bucket(1), bucket(2), bucket(3), bucket(4), bucket(5)], xs, yOf);
    expect(points.map((point) => point.x)).toEqual([10, 20, 30, 40, 50]);
  });

  it("plots only min(lengths) when the last period is longer than the x axis", () => {
    const longer = Array.from({ length: 10 }, (_, i) => bucket(i));
    const points = alignedPoints(longer, xs, yOf);
    expect(points).toHaveLength(7);
    expect(points.at(-1)?.x).toBe(70);
  });

  it("never invents a point at x = 0", () => {
    const points = alignedPoints(
      Array.from({ length: 12 }, () => bucket(5)),
      xs,
      yOf,
    );
    expect(points.every((point) => point.x > 0)).toBe(true);
    expect(alignedPoints([], xs, yOf)).toEqual([]);
    expect(alignedPoints([bucket(1)], [], yOf)).toEqual([]);
  });
});

describe("curveYAt", () => {
  it("sits on the painted cubic, not on the chord", () => {
    const xs = [0, 100, 200, 300];
    const ys = [200, 40, 40, 200];
    const segments = areaSegments(xs, ys, 216);
    const points = xs.map((x, i) => ({ x, y: ys[i] ?? 0 }));
    expect(curveYAt(points, segments, 0)).toBeCloseTo(200, 5);
    expect(curveYAt(points, segments, 100)).toBeCloseTo(40, 5);
    expect(curveYAt(points, segments, 300)).toBeCloseTo(200, 5);
    const mid = curveYAt(points, segments, 50) ?? 0;
    expect(mid).toBeGreaterThan(40);
    expect(mid).toBeLessThan(200);
    expect(curveYAt(points, segments, -5)).toBeNull();
    expect(curveYAt(points, segments, 400)).toBeNull();
  });
  it("answers a single point and no points", () => {
    expect(curveYAt([{ x: 10, y: 33 }], [], 10)).toBe(33);
    expect(curveYAt([], [], 10)).toBeNull();
  });
});
