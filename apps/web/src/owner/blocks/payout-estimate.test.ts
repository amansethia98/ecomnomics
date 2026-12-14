import type { PayoutCardEstimate, PayoutEstimateBlock } from "@rakazo/contracts";
import { zeroParts } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  accuracyNote,
  adChargeNotes,
  payoutCalloutLine,
  payoutFace,
  payoutTooltip,
} from "./payout-estimate";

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
    confirmedSpans: [{ app: "zomato", from: "2026-11-25", to: "2026-11-29" }],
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
  it("splits confirmed and estimated, names the last actual payouts, and adds the Swiggy note on ad-affected rows", () => {
    const text = payoutTooltip({
      base: "What the apps pay you.",
      estimate: estimate({ state: "not-in-yet", failing: ["swiggy"] }),
      unit: "paise",
      change: "+2.2% vs last period",
      adAffected: true,
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("What the apps pay you.");
    expect(lines[1]).toMatch(
      /^₹60,000 confirmed \(Zomato to 29 Nov\) \+ ₹46,372 estimated \(.+\), worked out from the last 4 settled payout weeks\.$/,
    );
    expect(lines[2]).toBe("Swiggy: none confirmed in this range (last payout 21 Nov)");
    expect(lines[3]).toBe("Last actual payout: Zomato 29 Nov · Swiggy 21 Nov");
    expect(lines[4]).toBe(
      "Swiggy part can be off by up to ~10% if your Swiggy ad budget changed recently.",
    );
    expect(lines[5]).toContain("Change: +2.2% vs last period.");
  });

  it("keeps the ~10% Swiggy ad-budget note off rows an ad change does not move", () => {
    const text = payoutTooltip({
      base: "Discounts.",
      estimate: estimate({ state: "not-in-yet", failing: ["swiggy"] }),
      unit: "paise",
    });
    expect(text).not.toContain("~10%");
    expect(text).not.toContain("ad budget");
    expect(text).toContain("Swiggy part can be off by more than our usual accuracy");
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
    expect(accuracyNote(["zomato"], true)).toBe(
      "Zomato part can be off by more than our usual accuracy, so it isn't shown as a number yet.",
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
    expect(more).toContain("Zomato took ₹10,355 less ad charge in its 23 – 29 Nov payout");
    const less = payoutTooltip({
      base: "Help.",
      unit: "paise",
      estimate: estimate({
        state: "exact",
        estimated: 0,
        carryovers: [{ app: "swiggy", from: "2026-11-16", to: "2026-11-22", paise: -40_000 }],
      }),
    });
    expect(less).toContain("Swiggy took ₹400 more ad charge in its 16 – 22 Nov payout");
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

describe("a cycle whose ad charge is worked out or missing", () => {
  it("says which cycle's ad charge is worked out, and how, in the (i)", () => {
    const tip = payoutTooltip({
      base: "Net Payout",
      unit: "paise",
      estimate: estimate({
        confirmed: 6_003_000,
        estimated: -1_586_600,
        estimatedFrom: null,
        estimatedTo: null,
        weeks: 0,
        adsEstimatedCycles: [{ app: "zomato", from: "2026-11-30", to: "2026-12-06", ratio: 1.18 }],
      }),
    });
    expect(tip).toContain("₹60,030 confirmed");
    expect(tip).toContain("− ₹15,866 estimated");
    expect(tip).toContain(
      "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet, so it is worked out as ad spend × 1.18.",
    );
  });

  it("shows Not in yet with no ≈ line when the ad charge can't be worked out", () => {
    const missing = estimate({
      state: "not-in-yet",
      adsMissingCycles: [{ app: "zomato", from: "2026-11-30", to: "2026-12-06" }],
    });
    expect(payoutFace(missing, 6_003_000, "paise")).toEqual({
      main: "Not in yet",
      second: null,
      showsChange: false,
    });
    const tip = payoutTooltip({ base: "Net Payout", unit: "paise", estimate: missing });
    expect(tip).toContain("there aren't enough earlier payouts with an ad charge to work it out");
    expect(tip).not.toContain("confirmed +");
  });

  it("builds the callout lines from the answer, only when they apply", () => {
    const base = {
      lastActual: "2026-11-29",
      weeks: 4,
      days: 7,
      estimatedDays: 0,
      confirmedFrom: "2026-11-30",
      confirmedTo: "2026-12-06",
      estimatedFrom: null,
      estimatedTo: null,
      passes: {} as PayoutEstimateBlock["passes"],
      current: zeroParts(),
      previous: null,
      previousEstimatedDays: 0,
      leftOutOutlets: [],
    };
    expect(adChargeNotes([{ platform: "zomato", payoutEstimate: base }])).toEqual([]);
    expect(
      adChargeNotes([
        {
          platform: "swiggy",
          payoutEstimate: {
            ...base,
            adsEstimatedCycles: [{ from: "2026-11-23", to: "2026-11-29", ratio: 1.0449 }],
          },
        },
        {
          platform: "zomato",
          payoutEstimate: { ...base, adsMissingCycles: [{ from: "2026-11-30", to: "2026-12-06" }] },
        },
      ]),
    ).toEqual([
      "Swiggy's ad charge for 23 – 29 Nov isn't in its payout file yet, so it is worked out as ad spend × 1.04.",
      "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet, and there aren't enough earlier payouts with an ad charge to work it out, so Net Payout and Ads show Not in yet.",
    ]);
  });
});

describe("payout face for per-app missing days", () => {
  it("shows Not in yet with the known part and the app's missing days", () => {
    const face = payoutFace(
      estimate({
        state: "not-in-yet",
        pending: [{ app: "swiggy", from: "2026-12-02", to: "2026-12-12" }],
      }),
      29_499_012,
      "paise",
    );
    expect(face.main).toBe("Not in yet");
    expect(face.second?.text).toBe("₹2,94,990 so far · Swiggy not in yet 2 – 12 Dec");
    expect(face.showsChange).toBe(false);
  });

  it("leaves the app name out when only that app is shown", () => {
    const face = payoutFace(
      estimate({
        state: "not-in-yet",
        lastActual: [{ app: "swiggy", date: "2026-11-21" }],
        pending: [{ app: "swiggy", from: "2026-12-05", to: "2026-12-05" }],
      }),
      100_000,
      "paise",
    );
    expect(face.second?.text).toBe("₹1,000 so far · not in yet 5 Dec");
  });

  it("says there are no payout files for days before the first file", () => {
    const face = payoutFace(estimate({ state: "none", noFiles: true }), null, "paise");
    expect(face.main).toBe("No payout files for these days");
  });
});
