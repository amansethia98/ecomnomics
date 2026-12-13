import { describe, expect, it } from "vitest";
import {
  axisStep,
  fittedDomain,
  niceStep,
  rupeeTick,
  zeroBasedDomain,
  zeroBasedNiceDomain,
} from "./axis";

describe("fittedDomain", () => {
  it("fits AOV that moves a little, without forcing zero", () => {
    const domain = fittedDomain([402, 418, 431, 409, 425, 440, 415]);
    expect(domain.min).toBeGreaterThan(300);
    expect(domain.min).toBeLessThanOrEqual(402);
    expect(domain.max).toBeGreaterThanOrEqual(440);
    expect(domain.max).toBeLessThan(500);
    expect(domain.ticks[0]).toBe(domain.min);
    expect(domain.ticks.at(-1)).toBe(domain.max);
  });

  it("pads so the lowest and highest points do not sit on the first and last tick", () => {
    const domain = fittedDomain([400, 440]);
    expect(domain.min).toBeLessThan(400);
    expect(domain.max).toBeGreaterThan(440);
  });

  it("uses round ticks with 3 to 7 labels", () => {
    for (const values of [
      [402, 418],
      [1200, 1900, 1500],
      [88, 91],
      [0.41, 0.52, 0.47],
    ]) {
      const domain = fittedDomain(values);
      expect(domain.ticks.length).toBeGreaterThanOrEqual(3);
      expect(domain.ticks.length).toBeLessThanOrEqual(7);
      const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
      for (let i = 1; i < domain.ticks.length; i += 1) {
        expect((domain.ticks[i] ?? 0) - (domain.ticks[i - 1] ?? 0)).toBeCloseTo(step, 6);
      }
    }
  });

  it("does not go below zero when the data does not", () => {
    expect(fittedDomain([3, 9, 5]).min).toBeGreaterThanOrEqual(0);
    expect(fittedDomain([0.2, 9]).min).toBe(0);
  });

  it("gives flat data a band around its value", () => {
    const domain = fittedDomain([420, 420, 420]);
    expect(domain.min).toBeLessThan(420);
    expect(domain.max).toBeGreaterThan(420);
  });

  it("answers empty and single values", () => {
    expect(fittedDomain([]).max).toBeGreaterThan(fittedDomain([]).min);
    const one = fittedDomain([500]);
    expect(one.min).toBeLessThan(500);
    expect(one.max).toBeGreaterThan(500);
  });
});

describe("niceStep and zeroBasedDomain", () => {
  it("rounds up to 1, 2, 5 × a power of ten", () => {
    expect(niceStep(7)).toBe(10);
    expect(niceStep(12)).toBe(20);
    expect(niceStep(31)).toBe(50);
    expect(niceStep(0.3)).toBeCloseTo(0.5, 6);
    expect(niceStep(0)).toBe(1);
  });
  it("starts at zero for additive metrics", () => {
    expect(zeroBasedDomain(8000).ticks).toEqual([0, 2000, 4000, 6000, 8000]);
  });
});

describe("zeroBasedNiceDomain", () => {
  function isNiceStep(step: number): boolean {
    if (!(step > 0)) return false;
    const pow = 10 ** Math.floor(Math.log10(step));
    const mult = step / pow;
    return [1, 2, 2.5, 5, 10].some((value) => Math.abs(mult - value) < 1e-9);
  }

  it("gives 0/10K/20K/30K/40K/50K for a 41K data max, not 12K steps", () => {
    const domain = zeroBasedNiceDomain(41_155);
    expect(domain.min).toBe(0);
    expect(domain.ticks).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000]);
    expect(domain.max).toBe(50_000);
    expect(domain.max).toBeGreaterThanOrEqual(41_155 * 1.08);
  });

  it("covers small counts like orders 0–9 with 4–6 exact integer ticks", () => {
    const domain = zeroBasedNiceDomain(9);
    expect(domain.min).toBe(0);
    expect(domain.ticks).toEqual([0, 2, 4, 6, 8, 10]);
    expect(domain.max).toBeGreaterThanOrEqual(9 * 1.1);
    expect(domain.ticks.every((tick) => Number.isInteger(tick))).toBe(true);
  });

  it("keeps at least 1.1× headroom when the data max is already a round value", () => {
    for (const dataMax of [10_000, 40_000, 50_000]) {
      const domain = zeroBasedNiceDomain(dataMax);
      expect(domain.max).toBeGreaterThanOrEqual(dataMax * 1.1);
      expect(domain.max).toBeGreaterThan(dataMax);
      expect(domain.ticks.at(-1)).toBe(domain.max);
    }
  });

  it("stays zero-based with 4–6 gridlines on 1-2-5 or 2.5 steps", () => {
    for (const dataMax of [1, 3, 9, 41_000, 41_155, 80, 21600, 100_000, 250_000]) {
      const domain = zeroBasedNiceDomain(dataMax);
      expect(domain.min).toBe(0);
      expect(domain.ticks[0]).toBe(0);
      expect(domain.ticks.length).toBeGreaterThanOrEqual(4);
      expect(domain.ticks.length).toBeLessThanOrEqual(6);
      expect(domain.max).toBeGreaterThanOrEqual(dataMax * 1.1);
      const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
      expect(isNiceStep(step)).toBe(true);
      for (let i = 1; i < domain.ticks.length; i += 1) {
        expect((domain.ticks[i] ?? 0) - (domain.ticks[i - 1] ?? 0)).toBeCloseTo(step, 6);
      }
    }
  });

  it("labels the 41K case exactly", () => {
    const domain = zeroBasedNiceDomain(41_155);
    const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
    const labels = domain.ticks.map((tick) => rupeeTick(tick, step));
    expect(labels).toEqual(["₹0", "₹10K", "₹20K", "₹30K", "₹40K", "₹50K"]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("tops a ₹98K tallest bar at ₹1.25L in ₹25K steps, not ₹1.5L", () => {
    const domain = zeroBasedNiceDomain(98_000);
    expect(domain.min).toBe(0);
    expect(domain.ticks).toEqual([0, 25_000, 50_000, 75_000, 100_000, 125_000]);
    expect(domain.max).toBeGreaterThanOrEqual(98_000 * 1.1);
    const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
    expect(domain.ticks.map((tick) => rupeeTick(tick, step))).toEqual([
      "₹0",
      "₹25K",
      "₹50K",
      "₹75K",
      "₹1L",
      "₹1.25L",
    ]);
  });

  it("allows 2.5 steps only from 25 up, so small count axes keep whole 1-2-5 steps", () => {
    expect(axisStep(2.2)).toBe(5);
    expect(axisStep(0.22)).toBeCloseTo(0.5, 9);
    expect(axisStep(22)).toBe(25);
    expect(axisStep(22_000)).toBe(25_000);
    expect(axisStep(26_000)).toBe(50_000);
    for (const dataMax of [1, 3, 4, 7, 9, 12, 18]) {
      const domain = zeroBasedNiceDomain(dataMax);
      expect(domain.ticks.every((tick) => Number.isInteger(tick))).toBe(true);
    }
  });

  it("fits ₹2.5L with exact lakh ticks", () => {
    const domain = zeroBasedNiceDomain(250_000);
    expect(domain.min).toBe(0);
    expect(domain.ticks).toEqual([0, 100_000, 200_000, 300_000]);
    expect(domain.max).toBeGreaterThanOrEqual(250_000 * 1.08);
    const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
    expect(domain.ticks.map((tick) => rupeeTick(tick, step))).toEqual(["₹0", "₹1L", "₹2L", "₹3L"]);
  });
});

describe("rupeeTick", () => {
  it("never labels two neighbouring ticks the same", () => {
    const domain = fittedDomain([1180, 1260, 1310]);
    const step = (domain.ticks[1] ?? 0) - (domain.ticks[0] ?? 0);
    const labels = domain.ticks.map((tick) => rupeeTick(tick, step));
    expect(new Set(labels).size).toBe(labels.length);
  });
  it("writes rupees, thousands and lakhs exactly", () => {
    expect(rupeeTick(420, 10)).toBe("₹420");
    expect(rupeeTick(1250, 50)).toBe("₹1.25K");
    expect(rupeeTick(2000, 1000)).toBe("₹2K");
    expect(rupeeTick(100_000, 50_000)).toBe("₹1L");
    expect(rupeeTick(150_000, 50_000)).toBe("₹1.5L");
    expect(rupeeTick(200_000, 50_000)).toBe("₹2L");
    expect(rupeeTick(250_000, 50_000)).toBe("₹2.5L");
    expect(rupeeTick(300_000, 100_000)).toBe("₹3L");
    expect(rupeeTick(0, 10)).toBe("₹0");
  });
});
