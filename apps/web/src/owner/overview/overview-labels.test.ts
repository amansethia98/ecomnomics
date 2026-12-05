import { expect, it } from "vitest";
import {
  dailyAxisLabel,
  monthlyAxisLabel,
  rangeCrossesYear,
  thinAxisIndexes,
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
    secondary: "W",
  });
  expect(dailyAxisLabel("2026-01-03", { narrow: false, withYear: true })).toEqual({
    primary: "3 Jan 2026",
    secondary: "Sat",
  });
  const all = thinAxisIndexes(7, 280, 22);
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
  expect(weeklyAxisLabel("2026-11-30", { part: true, withYear: false })).toEqual({
    primary: "30 Nov–6 Dec",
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
    primary: "Dec 2026",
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
