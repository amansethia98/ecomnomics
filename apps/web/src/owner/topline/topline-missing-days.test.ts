import { describe, expect, it } from "vitest";
import { layoutAxisLabels } from "../overview/overview-labels";
import { fillMissingDays, missingDaysText } from "./topline-missing-days";

const point = (date: string) => ({
  date,
  salesPaise: 100,
  orders: 1,
  zomato: { salesPaise: 50, orders: 1 },
  swiggy: { salesPaise: 50, orders: 0 },
});

describe("fillMissingDays", () => {
  it("adds a missing placeholder for any calendar day with no stored point", () => {
    const filled = fillMissingDays(
      [point("2026-11-18"), point("2026-11-19"), point("2026-11-21")],
      "2026-11-18",
      "2026-11-22",
    );
    expect(filled.current.map((item) => [item.date, item.missing === true])).toEqual([
      ["2026-11-18", false],
      ["2026-11-19", false],
      ["2026-11-20", true],
      ["2026-11-21", false],
      ["2026-11-22", true],
    ]);
    expect(filled.missing).toEqual(["2026-11-20", "2026-11-22"]);
  });

  it("keeps the compare line slot-aligned with the current one", () => {
    const filled = fillMissingDays(
      [point("2026-11-18"), point("2026-11-19"), point("2026-11-21")],
      "2026-11-18",
      "2026-11-21",
      [point("2026-11-11"), point("2026-11-12"), point("2026-11-14")],
    );
    expect(filled.compare).toHaveLength(4);
    expect(filled.compare[2]?.missing).toBe(true);
    expect(filled.compare[3]?.date).toBe("2026-11-14");
  });

  it("names missing days", () => {
    expect(missingDaysText(["2026-11-20"])).toBe("20 Nov");
    expect(missingDaysText(["2026-10-03", "2026-11-20", "2026-11-22"])).toBe(
      "3 Oct, 20 Nov and 22 Nov",
    );
  });
});

describe("layoutAxisLabels evenSteps", () => {
  const labels = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ primary: `${1 + i} Nov`, secondary: "Mon" }));
  const xsFor = (n: number, width: number) =>
    Array.from({ length: n }, (_, i) => 50 + (i * (width - 80)) / Math.max(1, n - 1));
  const noOverlap = (placed: ReturnType<typeof layoutAxisLabels>) =>
    placed.every((item, i) => i === 0 || placed[i - 1]!.right + 4 <= item.left);

  const gapsOf = (idx: number[]) => idx.slice(1).map((value, i) => value - (idx[i] ?? 0));

  it("always keeps the first and last day, spreads the rest evenly, and never overlaps", () => {
    for (const [n, width] of [
      [7, 860],
      [14, 860],
      [30, 860],
      [14, 270],
      [30, 270],
    ] as const) {
      const placed = layoutAxisLabels(labels(n), xsFor(n, width), { evenSteps: true });
      const idx = placed.map((item) => item.index);
      expect(idx[0]).toBe(0);
      expect(idx[idx.length - 1]).toBe(n - 1);
      expect(noOverlap(placed)).toBe(true);
      const gaps = gapsOf(idx);
      const smallest = Math.min(...gaps);
      // Every gap is the step or one day more; step 1 means every day.
      expect(Math.max(...gaps) - smallest).toBeLessThanOrEqual(smallest === 1 ? 0 : 1);
    }
  });

  it("14 days on a wide (1280) chart: every 2nd day, one 3-day gap in the middle, no dropped label at the end", () => {
    // Real chart geometry at 1280: dots from x 58 to x 886.
    const xs = Array.from({ length: 14 }, (_, i) => 58 + (i * (886 - 58)) / 13);
    const placed = layoutAxisLabels(labels(14), xs, { evenSteps: true });
    expect(placed.map((item) => item.index)).toEqual([0, 2, 4, 7, 9, 11, 13]);
    expect(gapsOf(placed.map((item) => item.index))).toEqual([2, 2, 3, 2, 2, 2]);
    expect(noOverlap(placed)).toBe(true);
  });

  it("uses a bigger step on a narrow chart than on a wide one for 30 days", () => {
    const wide = layoutAxisLabels(labels(30), xsFor(30, 860), { evenSteps: true });
    const narrow = layoutAxisLabels(labels(30), xsFor(30, 270), { evenSteps: true });
    expect(narrow.length).toBeLessThan(wide.length);
  });
});
