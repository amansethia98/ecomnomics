// Chart scrubbing rules (round 7). Every number is made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  legendValue,
  scrubFeedback,
  scrubHaptic,
  scrubKey,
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
