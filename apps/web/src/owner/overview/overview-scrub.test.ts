import { expect, it } from "vitest";
import type { ScrubPoint } from "./overview-scrub";
import { buildTrendTooltip, formatTooltipText, nearestIndex, placeTooltip } from "./overview-scrub";

const xs = [58, 196, 334, 472, 610, 748, 886];

it("snaps to the nearest point on the x axis", () => {
  expect(nearestIndex(xs, 58)).toBe(0);
  expect(nearestIndex(xs, 90)).toBe(0);
  expect(nearestIndex(xs, 126)).toBe(0);
  expect(nearestIndex(xs, 140)).toBe(1);
  expect(nearestIndex(xs, 886)).toBe(6);
  expect(nearestIndex(xs, 850)).toBe(6);
  expect(nearestIndex([], 10)).toBe(0);
});

const weekPoint: ScrubPoint = {
  labelDate: "2026-11-24",
  endDate: "2026-11-30",
  part: "week",
  total: 1561.13,
  zomato: 899.0,
  swiggy: 662.13,
  compare: 1400,
  compareDate: "2026-11-17",
  compareEndDate: "2026-11-23",
};

it("lists the part-week date first, then visible values, then the compare date", () => {
  const content = buildTrendTooltip({
    point: weekPoint,
    grain: "week",
    metric: "sales",
    visible: ["total", "zomato", "swiggy", "compare"],
    compareOff: false,
  });
  expect(content.title).toMatch(/part week/);
  expect(content.title).toMatch(/24/);
  expect(content.rows.map((row) => row.name)).toEqual(["Total", "Zomato", "Swiggy"]);
  expect(content.compare?.date).toMatch(/17/);
  expect(content.compare?.name).toMatch(/Last period/);
  expect(formatTooltipText(content)).toContain("part week");
});

it("omits the compare row when comparison is off", () => {
  const content = buildTrendTooltip({
    point: weekPoint,
    grain: "week",
    metric: "sales",
    visible: ["total", "zomato", "swiggy", "compare"],
    compareOff: true,
  });
  expect(content.compare).toBeNull();
  expect(formatTooltipText(content)).not.toMatch(/Last period/);
});

it("lists only the filtered app's line on a single-app filter", () => {
  const content = buildTrendTooltip({
    point: weekPoint,
    grain: "day",
    metric: "aov",
    visible: ["zomato"],
    compareOff: false,
  });
  expect(content.rows.map((row) => row.name)).toEqual(["Zomato"]);
  expect(content.compare).toBeNull();
});

it("keeps the tooltip inside the plot at both edges and at 390", () => {
  const wide = 910;
  const tip = 200;
  expect(placeTooltip(58, wide, tip).left).toBe(8);
  expect(placeTooltip(58, wide, tip).align).toBe("left");
  const right = placeTooltip(886, wide, tip);
  expect(right.left + tip).toBeLessThanOrEqual(wide - 8);
  expect(right.align).toBe("right");
  const mid = placeTooltip(455, wide, tip);
  expect(mid.left).toBeCloseTo(455 - 100, 0);
  const phone = placeTooltip(20, 330, 200);
  expect(phone.left).toBeGreaterThanOrEqual(8);
  expect(phone.left + 200).toBeLessThanOrEqual(330);
  const tight = placeTooltip(160, 330, 320);
  expect(tight.left).toBeGreaterThanOrEqual(0);
  expect(tight.left + 320).toBeLessThanOrEqual(330);
});
