import { expect, it } from "vitest";
import {
  dailyAxisLabel,
  grainShowsCompare,
  monthlyAxisLabel,
  rangeCrossesYear,
  thinAxisIndexes,
  trendGrainRange,
  trendSubtitle,
  weeklyAxisLabel,
} from "./overview-labels";

it("formats daily labels with the weekday on a second line, and thins at 390", () => {
  expect(dailyAxisLabel("2026-11-25", { narrow: false, withYear: false })).toEqual({
    primary: "25 Nov",
    secondary: "Wed",
  });
  expect(dailyAxisLabel("2026-11-25", { narrow: true, withYear: false })).toEqual({
    primary: "25",
    secondary: "We",
  });
  expect(dailyAxisLabel("2026-11-28", { narrow: true, withYear: false }).secondary).toBe("Sa");
  expect(dailyAxisLabel("2026-11-29", { narrow: true, withYear: false }).secondary).toBe("Su");
  expect(dailyAxisLabel("2026-11-26", { narrow: true, withYear: false }).secondary).toBe("Th");
  expect(dailyAxisLabel("2026-01-03", { narrow: false, withYear: true })).toEqual({
    primary: "3 Jan 2026",
    secondary: "Sat",
  });
  const all = thinAxisIndexes(7, 280, 28);
  expect(all).toEqual([0, 1, 2, 3, 4, 5, 6]);
  const thinned = thinAxisIndexes(30, 280, 28);
  expect(thinned[0]).toBe(0);
  expect(thinned[thinned.length - 1]).toBe(29);
  expect(thinned.length).toBeLessThan(30);
  expect(thinned.length).toBeGreaterThanOrEqual(2);
});

it("formats weekly Mon–Sun ranges and marks part weeks", () => {
  expect(weeklyAxisLabel("2026-11-16", { part: false, withYear: false })).toEqual({
    primary: "16–22 Nov",
    secondary: null,
  });
  expect(
    weeklyAxisLabel("2026-11-30", { part: true, withYear: false, toInclusive: "2026-12-01" }),
  ).toEqual({
    primary: "30 Nov – 1 Dec",
    secondary: "part week",
  });
  expect(weeklyAxisLabel("2025-12-29", { part: false, withYear: true }).primary).toBe(
    "29 Dec 2025 – 4 Jan 2026",
  );
});

it("formats monthly labels and marks the current month as so far", () => {
  expect(monthlyAxisLabel("2026-11", { asOf: "2026-12-01" })).toEqual({
    primary: "Nov 2026",
    secondary: null,
  });
  expect(monthlyAxisLabel("2026-12", { asOf: "2026-12-01" })).toEqual({
    primary: "1 Dec",
    secondary: "so far",
  });
  expect(monthlyAxisLabel("2026-12", { asOf: "2026-12-15", toInclusive: "2026-12-15" })).toEqual({
    primary: "1 – 15 Dec",
    secondary: "so far",
  });
});

it("adds a year to labels only when the range crosses a year", () => {
  expect(rangeCrossesYear("2026-11-25", "2026-12-01")).toBe(false);
  expect(rangeCrossesYear("2025-12-28", "2026-01-03")).toBe(true);
});

it("builds the Trends subtitle with the exact range, compare, and single-app filter", () => {
  expect(
    trendSubtitle({
      metric: "sales",
      grain: "day",
      currentLabel: "25 Nov – 1 Dec 2026",
      compareLabel: "vs 18 – 24 Nov",
      compareOff: false,
    }),
  ).toBe("Sales · Daily · 25 Nov – 1 Dec 2026 · vs 18 – 24 Nov");
  expect(
    trendSubtitle({
      metric: "sales",
      grain: "day",
      currentLabel: "25 Nov – 1 Dec 2026",
      compareLabel: "vs 18 – 24 Nov",
      compareOff: true,
    }),
  ).toBe("Sales · Daily · 25 Nov – 1 Dec 2026");
  expect(
    trendSubtitle({
      metric: "sales",
      grain: "day",
      currentLabel: "25 Nov – 1 Dec 2026",
      compareLabel: "vs 18 – 24 Nov",
      compareOff: false,
      platform: "zomato",
    }),
  ).toBe("Sales · Daily · 25 Nov – 1 Dec 2026 · vs 18 – 24 Nov · Zomato only");
  expect(
    trendSubtitle({
      metric: "platform",
      grain: "week",
      currentLabel: "25 Nov – 1 Dec 2026",
      compareLabel: "vs 18 – 24 Nov",
      compareOff: false,
    }),
  ).toBe("Platform · Weekly · 25 Nov – 1 Dec 2026 · vs 18 – 24 Nov");
});

it("gives Weekly the last 8 weeks and Monthly the last 6 months ending at the range end", () => {
  expect(trendGrainRange("week", "2026-12-01")).toEqual({
    from: "2026-10-05",
    toInclusive: "2026-12-01",
  });
  expect(trendGrainRange("month", "2026-12-01")).toEqual({
    from: "2026-07-01",
    toInclusive: "2026-12-01",
  });
  expect(grainShowsCompare("day", false)).toBe(true);
  expect(grainShowsCompare("week", false)).toBe(false);
  expect(grainShowsCompare("month", false)).toBe(false);
  expect(grainShowsCompare("day", true)).toBe(false);
});
