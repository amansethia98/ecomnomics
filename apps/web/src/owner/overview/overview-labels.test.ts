import { expect, it } from "vitest";
import { bucketize } from "./overview-chart-path";
import { overviewFixture } from "./overview-fixture";
import {
  dailyAxisLabel,
  grainShowsCompare,
  layoutAxisLabels,
  mondayOf,
  monthlyAxisLabel,
  rangeCrossesYear,
  sliceDaily,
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

it("places daily, weekly and monthly x labels so their boxes never overlap at 1280 or 390", () => {
  const data = overviewFixture();
  const rangeEnd = "2026-12-01";
  const widths = [
    { narrow: false, width: 910, left: 58, right: 886 },
    { narrow: true, width: 330, left: 40, right: 314 },
  ];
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
    const series = bucketize(daily, grain, "sales");
    const from = series[0]?.start ?? rangeEnd;
    const to = series[series.length - 1]?.end ?? rangeEnd;
    const withYear = rangeCrossesYear(from, to);
    for (const view of widths) {
      const labels = series.map((item) =>
        grain === "day"
          ? dailyAxisLabel(item.label, { narrow: view.narrow, withYear })
          : grain === "week"
            ? weeklyAxisLabel(mondayOf(item.start), {
                part: item.part === "week",
                withYear,
                toInclusive: item.end,
              })
            : monthlyAxisLabel(item.start.slice(0, 7), { asOf: rangeEnd, toInclusive: item.end }),
      );
      const xs = series.map((_, i) =>
        series.length === 1
          ? (view.left + view.right) / 2
          : view.left + ((view.right - view.left) * i) / (series.length - 1),
      );
      const placed = layoutAxisLabels(labels, xs);
      expect(placed[0]?.index, `${grain} ${view.width} first`).toBe(0);
      expect(placed[placed.length - 1]?.index, `${grain} ${view.width} last`).toBe(
        series.length - 1,
      );
      if (series.length > 1) {
        expect(placed[0]?.anchor).toBe("start");
        expect(placed[placed.length - 1]?.anchor).toBe("end");
      }
      if (grain === "week") {
        expect(placed[placed.length - 1]?.label.primary).toBe("30 Nov – 1 Dec");
      }
      for (let i = 1; i < placed.length; i++) {
        const prev = placed[i - 1];
        const next = placed[i];
        expect(
          prev && next && prev.right + 4 <= next.left,
          `${grain} ${view.width}: "${prev?.label.primary}" (${prev?.right}) overlaps "${next?.label.primary}" (${next?.left})`,
        ).toBe(true);
      }
    }
  }
});

it("keeps every axis label inside the chart box, even the last one at 320 and 390", () => {
  const width = 330;
  const labels = Array.from({ length: 7 }, (_, i) => ({
    primary: String(20 + i),
    secondary: i === 6 ? "no data" : "Mo",
  }));
  const xs = labels.map((_, i) => 30 + (i * (width - 50)) / 6);
  for (const options of [{}, { centered: true }, { evenSteps: true, centered: true }]) {
    const placed = layoutAxisLabels(labels, xs, { ...options, bounds: { left: 0, right: width } });
    expect(placed.length).toBeGreaterThan(0);
    for (const label of placed) {
      expect(label.left).toBeGreaterThanOrEqual(0);
      expect(label.right).toBeLessThanOrEqual(width);
    }
  }
  // Without bounds the wide last label runs past the box (the bug), so the clamp is what fixes it.
  const loose = layoutAxisLabels(labels, xs, { centered: true });
  expect(Math.max(...loose.map((label) => label.right))).toBeGreaterThan(width);
});
