import { describe, expect, it } from "vitest";
import type { OwnerDatePreset } from "./owner-shown-metrics.js";
import { comparisonRange, formatOwnerDateRange } from "./owner-shown-metrics.js";

const ASOF = {
  first: "2026-12-01",
  monthEnd: "2026-03-31",
  monday: "2026-11-30",
  sunday: "2026-11-29",
  leap: "2028-02-29",
} as const;

function presetRange(preset: OwnerDatePreset, asOf: string, extra: object = {}) {
  return comparisonRange({ preset, asOf, compare: "on", ...extra });
}

function iso(result: ReturnType<typeof presetRange>) {
  return {
    current: result.current,
    compare: result.compare,
    clamped: result.clamped,
  };
}

describe("formatOwnerDateRange", () => {
  it("writes plain dates, never ISO, with an en dash", () => {
    expect(formatOwnerDateRange("2026-11-25", "2026-12-01", "always")).toBe("25 Nov – 1 Dec 2026");
    expect(formatOwnerDateRange("2026-11-18", "2026-11-24", "never")).toBe("18 – 24 Nov");
    expect(formatOwnerDateRange("2026-12-01", "2026-12-01", "always")).toBe("1 Dec 2026");
    expect(formatOwnerDateRange("2025-12-28", "2026-01-03", "always")).toBe(
      "28 Dec 2025 – 3 Jan 2026",
    );
    // Year is added when a range crosses a year, even if the caller passed "never".
    expect(formatOwnerDateRange("2025-12-28", "2026-01-03", "never")).toBe(
      "28 Dec 2025 – 3 Jan 2026",
    );
    expect(formatOwnerDateRange("2026-11-25", "2026-12-01", "always")).not.toMatch(
      /\d{4}-\d{2}-\d{2}/,
    );
  });
});

describe("comparisonRange preset matrix", () => {
  it("Latest full day: that day vs the same weekday last week", () => {
    expect(iso(presetRange("latest_day", ASOF.first))).toEqual({
      current: { from: "2026-12-01", to: "2026-12-02" },
      compare: { from: "2026-11-24", to: "2026-11-25" },
      clamped: false,
    });
    expect(iso(presetRange("latest_day", ASOF.monthEnd))).toEqual({
      current: { from: "2026-03-31", to: "2026-04-01" },
      compare: { from: "2026-03-24", to: "2026-03-25" },
      clamped: false,
    });
    expect(iso(presetRange("latest_day", ASOF.monday))).toEqual({
      current: { from: "2026-11-30", to: "2026-12-01" },
      compare: { from: "2026-11-23", to: "2026-11-24" },
      clamped: false,
    });
    expect(iso(presetRange("latest_day", ASOF.sunday))).toEqual({
      current: { from: "2026-11-29", to: "2026-11-30" },
      compare: { from: "2026-11-22", to: "2026-11-23" },
      clamped: false,
    });
    expect(iso(presetRange("latest_day", ASOF.leap))).toEqual({
      current: { from: "2028-02-29", to: "2028-03-01" },
      compare: { from: "2028-02-22", to: "2028-02-23" },
      clamped: false,
    });
  });

  it("Last 7 days: previous equal-length block, including the Overview window", () => {
    const first = presetRange("last_7", ASOF.first);
    expect(iso(first)).toEqual({
      current: { from: "2026-11-25", to: "2026-12-02" },
      compare: { from: "2026-11-18", to: "2026-11-25" },
      clamped: false,
    });
    expect(first.currentLabel).toBe("25 Nov – 1 Dec 2026");
    expect(first.compareLabel).toBe("vs 18 – 24 Nov");
    expect(iso(presetRange("last_7", ASOF.monthEnd))).toEqual({
      current: { from: "2026-03-25", to: "2026-04-01" },
      compare: { from: "2026-03-18", to: "2026-03-25" },
      clamped: false,
    });
    expect(iso(presetRange("last_7", ASOF.monday))).toEqual({
      current: { from: "2026-11-24", to: "2026-12-01" },
      compare: { from: "2026-11-17", to: "2026-11-24" },
      clamped: false,
    });
    expect(iso(presetRange("last_7", ASOF.sunday))).toEqual({
      current: { from: "2026-11-23", to: "2026-11-30" },
      compare: { from: "2026-11-16", to: "2026-11-23" },
      clamped: false,
    });
    expect(iso(presetRange("last_7", ASOF.leap))).toEqual({
      current: { from: "2028-02-23", to: "2028-03-01" },
      compare: { from: "2028-02-16", to: "2028-02-23" },
      clamped: false,
    });
  });

  it("Last 30 days: previous equal-length block", () => {
    expect(iso(presetRange("last_30", ASOF.first))).toEqual({
      current: { from: "2026-11-02", to: "2026-12-02" },
      compare: { from: "2026-10-03", to: "2026-11-02" },
      clamped: false,
    });
    expect(iso(presetRange("last_30", ASOF.monthEnd))).toEqual({
      current: { from: "2026-03-02", to: "2026-04-01" },
      compare: { from: "2026-01-31", to: "2026-03-02" },
      clamped: false,
    });
    expect(iso(presetRange("last_30", ASOF.monday))).toEqual({
      current: { from: "2026-11-01", to: "2026-12-01" },
      compare: { from: "2026-10-02", to: "2026-11-01" },
      clamped: false,
    });
    expect(iso(presetRange("last_30", ASOF.sunday))).toEqual({
      current: { from: "2026-10-31", to: "2026-11-30" },
      compare: { from: "2026-10-01", to: "2026-10-31" },
      clamped: false,
    });
    expect(iso(presetRange("last_30", ASOF.leap))).toEqual({
      current: { from: "2028-01-31", to: "2028-03-01" },
      compare: { from: "2028-01-01", to: "2028-01-31" },
      clamped: false,
    });
  });

  it("Last week is the most recent complete Mon–Sun; a Sunday asOf counts as that week", () => {
    const expectedNov = {
      current: { from: "2026-11-23", to: "2026-11-30" },
      compare: { from: "2026-11-16", to: "2026-11-23" },
      clamped: false,
    };
    expect(iso(presetRange("last_week", ASOF.first))).toEqual(expectedNov);
    expect(iso(presetRange("last_week", ASOF.monday))).toEqual(expectedNov);
    expect(iso(presetRange("last_week", ASOF.sunday))).toEqual(expectedNov);
    expect(iso(presetRange("last_week", ASOF.monthEnd))).toEqual({
      current: { from: "2026-03-23", to: "2026-03-30" },
      compare: { from: "2026-03-16", to: "2026-03-23" },
      clamped: false,
    });
    expect(iso(presetRange("last_week", ASOF.leap))).toEqual({
      current: { from: "2028-02-21", to: "2028-02-28" },
      compare: { from: "2028-02-14", to: "2028-02-21" },
      clamped: false,
    });
  });

  it("Last week skips an incomplete latest week and uses the most recent complete one in the data", () => {
    // 23–29 Nov is missing Sunday 29 Nov, so the complete week is 16–22 Nov.
    const days = [
      "2026-11-09",
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-30",
      "2026-12-01",
    ];
    const result = comparisonRange({
      preset: "last_week",
      asOf: "2026-12-01",
      compare: "on",
      availableDays: days,
    });
    expect(iso(result)).toEqual({
      current: { from: "2026-11-16", to: "2026-11-23" },
      compare: { from: "2026-11-09", to: "2026-11-16" },
      clamped: false,
    });
  });

  it("Last month compares with the full previous calendar month, not same day numbers", () => {
    const first = presetRange("last_month", ASOF.first);
    expect(iso(first)).toEqual({
      current: { from: "2026-11-01", to: "2026-12-01" },
      compare: { from: "2026-10-01", to: "2026-11-01" },
      clamped: false,
    });
    expect(first.compareLabel).toBe("vs 1 – 31 Oct");
    expect(first.compareLabel).not.toMatch(/shorter/);
    const monthEnd = presetRange("last_month", ASOF.monthEnd);
    expect(iso(monthEnd)).toEqual({
      current: { from: "2026-02-01", to: "2026-03-01" },
      compare: { from: "2026-01-01", to: "2026-02-01" },
      clamped: false,
    });
    expect(monthEnd.compareLabel).toBe("vs 1 – 31 Jan");
    expect(monthEnd.compareLabel).not.toMatch(/shorter/);
    const monday = presetRange("last_month", ASOF.monday);
    expect(iso(monday)).toEqual({
      current: { from: "2026-10-01", to: "2026-11-01" },
      compare: { from: "2026-09-01", to: "2026-10-01" },
      clamped: false,
    });
    expect(monday.compareLabel).toBe("vs 1 – 30 Sep");
    expect(monday.compareLabel).not.toMatch(/shorter/);
    expect(iso(presetRange("last_month", ASOF.sunday))).toEqual(iso(monday));
    expect(iso(presetRange("last_month", ASOF.leap))).toEqual({
      current: { from: "2028-01-01", to: "2028-02-01" },
      compare: { from: "2027-12-01", to: "2028-01-01" },
      clamped: false,
    });
  });

  it("This month so far uses same day numbers, clamped at month end", () => {
    expect(iso(presetRange("this_month", ASOF.first))).toEqual({
      current: { from: "2026-12-01", to: "2026-12-02" },
      compare: { from: "2026-11-01", to: "2026-11-02" },
      clamped: false,
    });
    const monthEnd = presetRange("this_month", ASOF.monthEnd);
    expect(iso(monthEnd)).toEqual({
      current: { from: "2026-03-01", to: "2026-04-01" },
      compare: { from: "2026-02-01", to: "2026-03-01" },
      clamped: true,
    });
    expect(monthEnd.compareLabel).toBe("vs 1 – 28 Feb (Feb is shorter)");
    expect(iso(presetRange("this_month", ASOF.monday))).toEqual({
      current: { from: "2026-11-01", to: "2026-12-01" },
      compare: { from: "2026-10-01", to: "2026-10-31" },
      clamped: false,
    });
    expect(iso(presetRange("this_month", ASOF.sunday))).toEqual({
      current: { from: "2026-11-01", to: "2026-11-30" },
      compare: { from: "2026-10-01", to: "2026-10-30" },
      clamped: false,
    });
    expect(iso(presetRange("this_month", ASOF.leap))).toEqual({
      current: { from: "2028-02-01", to: "2028-03-01" },
      compare: { from: "2028-01-01", to: "2028-01-30" },
      clamped: false,
    });
  });

  it("Last 90 days is a rolling 90 days vs the previous equal-length block", () => {
    const first = presetRange("last_90", ASOF.first);
    expect(iso(first)).toEqual({
      current: { from: "2026-09-03", to: "2026-12-02" },
      compare: { from: "2026-06-05", to: "2026-09-03" },
      clamped: false,
    });
    expect(first.currentLabel).toBe("3 Sep – 1 Dec 2026");
    expect(first.compareLabel).toBe("vs 5 Jun – 2 Sep");
    const monthEnd = presetRange("last_90", ASOF.monthEnd);
    expect(iso(monthEnd)).toEqual({
      current: { from: "2026-01-01", to: "2026-04-01" },
      compare: { from: "2025-10-03", to: "2026-01-01" },
      clamped: false,
    });
    expect(monthEnd.currentLabel).toBe("1 Jan – 31 Mar 2026");
    expect(monthEnd.compareLabel).toBe("vs 3 Oct – 31 Dec 2025");
    expect(iso(presetRange("last_90", ASOF.monday))).toEqual({
      current: { from: "2026-09-02", to: "2026-12-01" },
      compare: { from: "2026-06-04", to: "2026-09-02" },
      clamped: false,
    });
    expect(iso(presetRange("last_90", ASOF.sunday))).toEqual({
      current: { from: "2026-09-01", to: "2026-11-30" },
      compare: { from: "2026-06-03", to: "2026-09-01" },
      clamped: false,
    });
    const leap = presetRange("last_90", ASOF.leap);
    expect(iso(leap)).toEqual({
      current: { from: "2027-12-02", to: "2028-03-01" },
      compare: { from: "2027-09-03", to: "2027-12-02" },
      clamped: false,
    });
    expect(leap.currentLabel).toBe("2 Dec 2027 – 29 Feb 2028");
    expect(leap.compareLabel).toBe("vs 3 Sep – 1 Dec 2027");
  });

  it("Custom uses the previous equal-length block and can cross a month", () => {
    const result = comparisonRange({
      preset: "custom",
      asOf: "2026-12-01",
      custom: { from: "2026-11-25", toInclusive: "2026-12-05" },
      compare: "on",
    });
    expect(iso(result)).toEqual({
      current: { from: "2026-11-25", to: "2026-12-06" },
      compare: { from: "2026-11-14", to: "2026-11-25" },
      clamped: false,
    });
    expect(result.currentLabel).toBe("25 Nov – 5 Dec 2026");
    expect(result.compareLabel).toBe("vs 14 – 24 Nov");
  });

  it("drops like-for-like missing days and shortens the chip dates", () => {
    const days = [
      "2026-11-25",
      "2026-11-26",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-11-18",
      "2026-11-19",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
    ];
    const result = comparisonRange({
      preset: "last_7",
      asOf: "2026-12-01",
      compare: "on",
      availableDays: days,
    });
    // 27 Nov has no data of its own (left out); 20 Nov has none either, so 27 Nov has no pair.
    expect(result.droppedDays).toEqual(expect.arrayContaining(["2026-11-27", "2026-11-20"]));
    expect(result.current).toEqual({ from: "2026-11-25", to: "2026-12-02" });
    expect(result.compare).toEqual({ from: "2026-11-18", to: "2026-11-25" });
    expect(result.compareCut).toBe(true);
    expect(result.note).toMatch(/comparison uses fewer days/i);
  });

  it("never cuts the chosen period because the earlier side has no data (only the comparison shrinks)", () => {
    // Data from 15 Aug; Last 90 days to 12 Dec compares with 15 Jun – 13 Sep.
    const days: string[] = [];
    for (
      let d = new Date("2026-08-15T00:00:00Z");
      d <= new Date("2026-12-12T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      days.push(d.toISOString().slice(0, 10));
    }
    const result = comparisonRange({
      preset: "last_90",
      asOf: "2026-12-12",
      compare: "on",
      availableDays: days,
      firstDataDay: "2026-08-15",
    });
    expect(result.current).toEqual({ from: "2026-09-14", to: "2026-12-13" });
    expect(result.currentLabel).toBe("14 Sep – 12 Dec 2026");
    // Only the earlier side is shortened: 15 Aug – 13 Sep pairs with 14 Nov – 12 Dec.
    expect(result.compare).toEqual({ from: "2026-08-15", to: "2026-09-14" });
    expect(result.compareCut).toBe(true);
    expect(result.pairs?.length).toBe(30);
    expect(result.pairs?.[0]).toEqual(["2026-11-13", "2026-08-15"]);
    expect(result.droppedDays.every((day) => day < "2026-09-14")).toBe(true);
  });

  it("keeps every current day when the earlier month has a gap (Last month)", () => {
    const days: string[] = [];
    for (
      let d = new Date("2026-10-12T00:00:00Z");
      d <= new Date("2026-11-30T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      days.push(d.toISOString().slice(0, 10));
    }
    const result = comparisonRange({
      preset: "last_month",
      asOf: "2026-12-12",
      compare: "on",
      availableDays: days,
    });
    expect(result.current).toEqual({ from: "2026-11-01", to: "2026-12-01" });
    expect(result.compare).toEqual({ from: "2026-10-12", to: "2026-10-31" });
    expect(result.pairs?.length).toBe(19);
    expect(result.compareLabel).toBe("vs 12 – 30 Oct");
  });

  it("says there is no earlier data when the comparison sits before the first data day", () => {
    const result = comparisonRange({
      preset: "last_7",
      asOf: "2026-12-01",
      compare: "on",
      firstDataDay: "2026-11-28",
    });
    expect(result.compare).toBeNull();
    expect(result.compareLabel).toBe("No earlier data to compare");
    expect(result.current).toEqual({ from: "2026-11-28", to: "2026-12-02" });
    expect(result.currentLabel).toBe("28 Nov – 1 Dec 2026");
  });

  it("keeps comparison dates when it is switched off, and marks compareOff", () => {
    const result = comparisonRange({
      preset: "last_7",
      asOf: "2026-12-01",
      compare: "off",
    });
    expect(result.compareOff).toBe(true);
    expect(result.compare).toEqual({ from: "2026-11-18", to: "2026-11-25" });
    expect(result.compareLabel).toBe("vs 18 – 24 Nov");
    expect(result.currentLabel).toBe("25 Nov – 1 Dec 2026");
    expect(result.current).toEqual({ from: "2026-11-25", to: "2026-12-02" });
  });
});

describe("comparisonRange legacy form is unchanged", () => {
  it("keeps exclusive-to windows for previous_period, wow, mom, and custom", () => {
    expect(comparisonRange("2026-10-08", "2026-10-15", "previous_period")).toEqual({
      from: "2026-10-01",
      to: "2026-10-08",
    });
    expect(comparisonRange("2026-11-21", "2026-12-05", "wow")).toEqual({
      from: "2026-11-14",
      to: "2026-11-28",
    });
    expect(comparisonRange("2026-03-31", "2026-04-30", "mom")).toEqual({
      from: "2026-02-28",
      to: "2026-03-30",
    });
    expect(
      comparisonRange("2026-10-08", "2026-10-15", "custom", {
        from: "2026-09-01",
        to: "2026-09-08",
      }),
    ).toEqual({ from: "2026-09-01", to: "2026-09-08" });
  });
});
