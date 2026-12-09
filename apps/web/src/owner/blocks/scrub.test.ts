// @vitest-environment jsdom
// Chart scrubbing rules (round 7). Every number is made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  legendIndex,
  legendValue,
  scrubFeedback,
  scrubHaptic,
  scrubKey,
  scrubLabelAnchor,
  scrubOutside,
  scrubReleases,
  setScrubHaptic,
  snapIndex,
} from "./scrub";

describe("scrub · snapping", () => {
  it("snaps to the period under the pointer, clamped to the ends, for any count", () => {
    // Plot starts at 40, four periods of 100 each.
    expect(snapIndex(40, 40, 100, 4)).toBe(0);
    expect(snapIndex(139, 40, 100, 4)).toBe(0);
    expect(snapIndex(140, 40, 100, 4)).toBe(1);
    expect(snapIndex(-50, 40, 100, 4)).toBe(0);
    expect(snapIndex(9999, 40, 100, 4)).toBe(3);
    expect(snapIndex(4040, 40, 1, 4000)).toBe(3999);
    expect(snapIndex(100, 40, 100, 0)).toBeNull();
  });
});

describe("scrub · legend", () => {
  it("shows the scrubbed period, and goes back to the latest settled figure on release", () => {
    const values = [10, null, 30, 4];
    const settled = (index: number) => index !== 3; // the last is a part month
    expect(legendValue(values, 1, settled)).toBeNull();
    expect(legendValue(values, 2, settled)).toBe(30);
    expect(legendValue(values, null, settled)).toBe(30);
    expect(legendValue(values, null)).toBe(4);
    expect(legendValue([null, null], null)).toBeNull();
  });
});

describe("scrub · keyboard", () => {
  it("steps with the arrows, jumps with Home and End, and lets go on Escape", () => {
    expect(scrubKey("ArrowLeft", null, 5)).toBe(4);
    expect(scrubKey("ArrowLeft", 2, 5)).toBe(1);
    expect(scrubKey("ArrowLeft", 0, 5)).toBe(0);
    expect(scrubKey("ArrowRight", 4, 5)).toBe(4);
    expect(scrubKey("ArrowRight", 1, 5)).toBe(2);
    expect(scrubKey("Home", 3, 5)).toBe(0);
    expect(scrubKey("End", 0, 5)).toBe(4);
    expect(scrubKey("Escape", 2, 5)).toBeNull();
    expect(scrubKey("a", 2, 5)).toBeUndefined();
    expect(scrubKey("Home", null, 0)).toBeUndefined();
  });
});

describe("scrub · feedback on a new point", () => {
  const phone = { canVibrate: true, reducedMotion: false };
  const desktop = { canVibrate: false, reducedMotion: false };
  it("ticks only when the crosshair reaches another period", () => {
    expect(scrubFeedback(null, 2, phone)).toBe("vibrate");
    expect(scrubFeedback(2, 2, phone)).toBeNull();
    expect(scrubFeedback(2, 3, phone)).toBe("vibrate");
    expect(scrubFeedback(3, null, phone)).toBeNull();
  });
  it("pulses the dots where there is no haptic, never on a phone that vibrates", () => {
    expect(scrubFeedback(1, 2, desktop)).toBe("pulse");
    expect(scrubFeedback(2, 2, desktop)).toBeNull();
    expect(scrubFeedback(1, 2, phone)).not.toBe("pulse");
  });
  it("gives no pulse under reduced motion", () => {
    expect(scrubFeedback(1, 2, { canVibrate: false, reducedMotion: true })).toBeNull();
  });
});

describe("scrub · haptic adapter", () => {
  afterEach(() => {
    setScrubHaptic(null);
    vi.unstubAllGlobals();
  });
  it("uses navigator.vibrate(5) on the web, and a native tick when the app registers one", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });
    scrubHaptic()?.();
    expect(vibrate).toHaveBeenCalledWith(5);
    const native = vi.fn();
    setScrubHaptic(native);
    scrubHaptic()?.();
    expect(native).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
  it("has no haptic where the browser has no vibration (desktop, iOS Safari)", () => {
    vi.stubGlobal("navigator", {});
    expect(scrubHaptic()).toBeNull();
  });
});

describe("scrub · touch stays pinned", () => {
  it("a finger never lets go on lift, leave, cancel or blur; a mouse lets go on leave and blur", () => {
    for (const event of ["up", "leave", "cancel", "blur"] as const) {
      expect(scrubReleases(event, "touch")).toBe(false);
    }
    expect(scrubReleases("leave", "mouse")).toBe(true);
    expect(scrubReleases("blur", "mouse")).toBe(true);
    expect(scrubReleases("up", "mouse")).toBe(false);
    expect(scrubReleases("up", "pen")).toBe(true);
    expect(scrubReleases("blur", undefined)).toBe(true);
  });
  it("only a tap outside the chart lets a pinned scrub go", () => {
    const chart = document.createElement("div");
    const inside = document.createElement("span");
    chart.append(inside);
    const outside = document.createElement("p");
    document.body.append(chart, outside);
    expect(scrubOutside(inside, chart)).toBe(false);
    expect(scrubOutside(outside, chart)).toBe(true);
    expect(scrubOutside(null, chart)).toBe(false);
    chart.remove();
    outside.remove();
  });
});

describe("scrub · label anchor", () => {
  it("keeps the crosshair label inside the plot and off the y axis", () => {
    const bounds = { left: 58, right: 886 };
    expect(scrubLabelAnchor(58, 60, bounds)).toBe("start");
    expect(scrubLabelAnchor(80, 60, bounds)).toBe("start");
    expect(scrubLabelAnchor(886, 60, bounds)).toBe("end");
    expect(scrubLabelAnchor(450, 60, bounds)).toBe("middle");
  });
});

describe("legendIndex", () => {
  it("names the scrubbed bucket, else the newest settled one with a value", () => {
    const values = [10, 20, null];
    expect(legendIndex(values, 0)).toBe(0);
    expect(legendIndex(values, null)).toBe(1);
    expect(legendIndex([10, 20, 30], null, (at) => at < 2)).toBe(1);
    expect(legendIndex([null, null], null)).toBeNull();
  });
});
