import type { PayoutCardEstimate } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { accuracyNote, payoutCalloutLine, payoutFace, payoutTooltip } from "./payout-estimate";

// Made-up figures only.
function estimate(overrides: Partial<PayoutCardEstimate> = {}): PayoutCardEstimate {
  return {
    state: "estimated",
    confirmed: 6_000_000,
    estimated: 4_637_200,
    weeks: 4,
    estimatedFrom: "2026-11-22",
    estimatedTo: "2026-12-01",
    confirmedFrom: "2026-11-25",
    lastActual: [
      { app: "zomato", date: "2026-11-29" },
      { app: "swiggy", date: "2026-11-21" },
    ],
    failing: [],
    previousEstimated: false,
    leftOutOutlets: [],
    ...overrides,
  };
}

describe("payout face", () => {
  it("shows the figure with the tag when the estimate passes", () => {
    expect(payoutFace(estimate(), 10_637_200, "paise")).toEqual({
      main: "₹1,06,372",
      second: { kind: "tag", text: "≈ Estimated" },
      showsChange: true,
    });
  });

  it("shows Not in yet with the full estimate underneath when the estimate fails", () => {
    const face = payoutFace(
      estimate({ state: "not-in-yet", failing: ["swiggy"] }),
      10_637_200,
      "paise",
    );
    expect(face.main).toBe("Not in yet");
    expect(face.second).toEqual({ kind: "estimate", text: "Estimated ≈ ₹1,06,372" });
    expect(face.showsChange).toBe(false);
  });

  it("writes payout % with one decimal", () => {
    const face = payoutFace(estimate({ state: "not-in-yet", failing: ["swiggy"] }), 40.37, "pct");
    expect(face.second).toEqual({ kind: "estimate", text: "Estimated ≈ 40.4%" });
  });

  it("shows Not in yet with no small line when nothing can be worked out", () => {
    expect(payoutFace(estimate({ state: "none" }), null, "paise")).toEqual({
      main: "Not in yet",
      second: null,
      showsChange: false,
    });
  });

  it("shows a settled figure plainly", () => {
    expect(payoutFace(estimate({ state: "exact", estimated: 0 }), 6_000_000, "paise")).toEqual({
      main: "₹60,000",
      second: null,
      showsChange: true,
    });
  });
});

describe("payout tooltip", () => {
  it("splits confirmed and estimated, names the last actual payouts, and adds the Swiggy note", () => {
    const text = payoutTooltip({
      base: "What the apps pay you.",
      estimate: estimate({ state: "not-in-yet", failing: ["swiggy"] }),
      unit: "paise",
      change: "+2.2% vs last period",
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("What the apps pay you.");
    expect(lines[1]).toMatch(
      /^₹60,000 confirmed \(.+\) \+ ₹46,372 estimated \(.+\), worked out from the last 4 settled payout weeks\.$/,
    );
    expect(lines[2]).toBe("Last actual payout: Zomato 29 Nov · Swiggy 21 Nov");
    expect(lines[3]).toBe(
      "Swiggy part can be off by up to ~10% if your Swiggy ad budget changed recently.",
    );
    expect(lines[4]).toContain("Change: +2.2% vs last period.");
  });

  it("leaves out the accuracy note on a passing estimate and names outlets left out", () => {
    const text = payoutTooltip({
      base: "Help.",
      estimate: estimate({ leftOutOutlets: ["Park Street"] }),
      unit: "paise",
    });
    expect(text).not.toContain("~10%");
    expect(text).toContain("Not included (no payout files yet): Park Street.");
  });

  it("keeps the plain help line on a fully settled range", () => {
    expect(
      payoutTooltip({ base: "Help.", estimate: estimate({ state: "exact" }), unit: "paise" }),
    ).toBe("Help.");
  });

  it("names Zomato when Zomato is the app that fails", () => {
    expect(accuracyNote(["zomato"])).toBe(
      "Zomato part can be off by more than our usual accuracy.",
    );
  });
});

describe("payout tooltip spans and cross-cycle lines", () => {
  it("splits the estimated days per app when the apps estimate different days", () => {
    const text = payoutTooltip({
      base: "Help.",
      unit: "paise",
      estimate: estimate({
        estimatedFrom: "2026-11-22",
        estimatedTo: "2026-12-01",
        estimatedSpans: [
          { app: "zomato", from: "2026-11-30", to: "2026-12-01" },
          { app: "swiggy", from: "2026-11-22", to: "2026-12-01" },
        ],
      }),
    });
    expect(text).toContain("(Zomato 30 Nov – 1 Dec · Swiggy 22 Nov – 1 Dec)");
  });

  it("keeps one span when one app estimates, or both estimate the same days", () => {
    const one = estimate({
      estimatedFrom: "2026-11-30",
      estimatedTo: "2026-12-01",
      estimatedSpans: [{ app: "zomato", from: "2026-11-30", to: "2026-12-01" }],
    });
    expect(payoutTooltip({ base: "Help.", unit: "paise", estimate: one })).toContain(
      "estimated (30 Nov – 1 Dec)",
    );
  });

  it("names a payment that took less or more ad charge than billed, with the cycle's days", () => {
    const more = payoutTooltip({
      base: "Help.",
      unit: "paise",
      estimate: estimate({
        state: "exact",
        estimated: 0,
        carryovers: [{ app: "zomato", from: "2026-11-23", to: "2026-11-29", paise: 1_035_538 }],
      }),
    });
    expect(more).toContain("Zomato paid ₹10,355 more than shown for 23 – 29 Nov");
    expect(more).toContain("isn't deducted in any payout we have yet");
    const less = payoutTooltip({
      base: "Help.",
      unit: "paise",
      estimate: estimate({
        state: "exact",
        estimated: 0,
        carryovers: [{ app: "swiggy", from: "2026-11-16", to: "2026-11-22", paise: -40_000 }],
      }),
    });
    expect(less).toContain("Swiggy paid ₹400 less than shown for 16 – 22 Nov");
  });

  it("says 'no payout files' rather than 'yet' when there is nothing to work from", () => {
    expect(
      payoutTooltip({ base: "Help.", unit: "paise", estimate: estimate({ state: "none" }) }),
    ).toContain("No payout files for these dates");
  });
});

describe("payout callout line", () => {
  it("names each app's last actual payout", () => {
    expect(
      payoutCalloutLine([
        { name: "Zomato", lastActual: "2026-11-29", estimated: true },
        { name: "Swiggy", lastActual: "2026-11-21", estimated: false },
      ]),
    ).toBe(
      "Payout figures: Zomato actual to 29 Nov, Swiggy actual to 21 Nov; later days are estimated.",
    );
  });
});
