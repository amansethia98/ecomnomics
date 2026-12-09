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

describe("layoutAxisLabels keepAll", () => {
  it("labels every day, moving colliding middle labels to a second row", () => {
    const labels = Array.from({ length: 14 }, (_, i) => ({
      primary: `${8 + i} Nov`,
      secondary: "Mon",
    }));
    const xs = labels.map((_, i) => 50 + i * 60);
    const normal = layoutAxisLabels(labels, xs);
    const all = layoutAxisLabels(labels, xs, { keepAll: true });
    expect(all).toHaveLength(14);
    expect(all.map((item) => item.index)).toEqual(labels.map((_, i) => i));
    expect(normal.length).toBeLessThanOrEqual(14);
  });
});
