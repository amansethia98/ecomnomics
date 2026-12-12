import { describe, expect, it } from "vitest";
import { chargesCycleId, chargesPct } from "./owner-charges.js";
import { figureLabel, figureShort } from "./owner-figures.js";
import type { PayoutEstimateBlock, PayoutParts } from "./payout-estimate.js";
import { payoutCard, STARTING_PASS_TABLE, zeroParts } from "./payout-estimate.js";

// Made-up fixtures whose sums match the approved Charges mock (paise).
type Key = keyof PayoutParts;
function parts(values: Partial<Record<Key, [number, number]>>): PayoutParts {
  const out = zeroParts();
  for (const key of Object.keys(values) as Key[]) {
    const [confirmed, estimated] = values[key] ?? [0, 0];
    out[key] = { confirmed, estimated };
  }
  return out;
}
function block(
  app: "zomato" | "swiggy",
  days: [number, number],
  current: PayoutParts,
): PayoutEstimateBlock {
  const [total, estimatedDays] = days;
  return {
    lastActual: app === "zomato" ? "2026-12-06" : "2026-11-21",
    weeks: 4,
    days: total,
    estimatedDays,
    confirmedFrom: "2026-11-11",
    confirmedTo: app === "zomato" ? "2026-12-06" : "2026-11-21",
    estimatedFrom: estimatedDays > 0 ? (app === "zomato" ? "2026-12-07" : "2026-11-22") : null,
    estimatedTo: estimatedDays > 0 ? "2026-12-10" : null,
    carryovers: [],
    passes: { ...STARTING_PASS_TABLE[app] },
    current,
    previous: null,
    previousEstimatedDays: 0,
    leftOutOutlets: [],
  };
}

// Last 30 days: Zomato 26 actual + 4 estimated days, Swiggy 11 + 10 (to 1 Dec, the rest is in range too).
const ZOMATO = block(
  "zomato",
  [30, 4],
  parts({
    order_value: [49_900_000, 5_422_037],
    platform_charges: [11_483_296, 1_278_956],
    commission: [8_900_000, 1_006_655],
    fees: [780_000, 89_984],
    taxes: [1_760_000, 179_799],
    tds_tcs: [43_296, 2_518],
  }),
);
const SWIGGY = block(
  "swiggy",
  [21, 10],
  parts({
    order_value: [21_900_000, 15_078_827],
    platform_charges: [5_228_897, 3_543_113],
    commission: [3_800_000, 2_535_253],
    fees: [640_000, 435_466],
    taxes: [772_897, 561_000],
    tds_tcs: [16_000, 11_406],
  }),
);
const BOTH = [
  { platform: "zomato" as const, payoutEstimate: ZOMATO },
  { platform: "swiggy" as const, payoutEstimate: SWIGGY },
];

describe("Charges cards", () => {
  it("matches the mock's Last 30 days: ₹9,23,009 order value, ₹2,15,343 charges, 23.33%", () => {
    expect(payoutCard("order_value", BOTH).value).toBe(92_300_864);
    expect(payoutCard("platform_charges", BOTH).value).toBe(21_534_262);
    expect(payoutCard("charges_pct", BOTH).value).toBeCloseTo(23.33, 2);
    expect(payoutCard("charges_pct", BOTH).estimate.state).toBe("estimated");
  });

  it("rebuilds each app's share from its own sums: Zomato 23.07%, Swiggy 23.72%", () => {
    expect(payoutCard("charges_pct", [BOTH[0]!]).value).toBeCloseTo(23.07, 2);
    expect(payoutCard("charges_pct", [BOTH[1]!]).value).toBeCloseTo(23.72, 2);
  });

  it("shows Commission % as Not in yet while Swiggy's commission can't be estimated, with the ≈ figure", () => {
    const card = payoutCard("commission_pct", BOTH);
    expect(card.estimate.state).toBe("not-in-yet");
    expect(card.value).toBeCloseTo(17.6, 1);
    expect(payoutCard("taxes", [BOTH[1]!]).estimate.state).toBe("estimated");
    expect(payoutCard("fees", [BOTH[1]!]).estimate.state).toBe("not-in-yet");
  });

  it("matches the settled 8–21 Nov range: Zomato 23.29%, Swiggy 23.78%, no estimate", () => {
    const settled = (app: "zomato" | "swiggy", ov: number, ch: number) => ({
      platform: app,
      payoutEstimate: block(
        app,
        [14, 0],
        parts({ order_value: [ov, 0], platform_charges: [ch, 0] }),
      ),
    });
    const z = settled("zomato", 31_097_300, 7_241_700);
    const s = settled("swiggy", 32_144_400, 7_644_600);
    expect(payoutCard("charges_pct", [z]).value).toBeCloseTo(23.29, 2);
    expect(payoutCard("charges_pct", [s]).value).toBeCloseTo(23.78, 2);
    expect(payoutCard("charges_pct", [z, s]).estimate.state).toBe("exact");
  });

  it("matches Last 7 days with Swiggy left out: ₹1,02,803 / ₹23,751 / 23.1%", () => {
    const z = {
      platform: "zomato" as const,
      payoutEstimate: block(
        "zomato",
        [7, 4],
        parts({ order_value: [4_400_000, 5_880_300], platform_charges: [1_015_000, 1_360_100] }),
      ),
    };
    expect(payoutCard("order_value", [z]).value).toBe(10_280_300);
    expect(payoutCard("platform_charges", [z]).value).toBe(2_375_100);
    expect(payoutCard("charges_pct", [z]).value).toBeCloseTo(23.1, 1);
  });

  it("shows no share when there are no orders", () => {
    const empty = {
      platform: "zomato" as const,
      payoutEstimate: block("zomato", [7, 0], parts({})),
    };
    expect(payoutCard("charges_pct", [empty]).value).toBeNull();
    expect(chargesPct(0, 0)).toBeNull();
  });
});

describe("Charges ids and labels", () => {
  it("gives a cycle a stable link id, numbered for the next outlet", () => {
    expect(chargesCycleId("zomato", "2026-11-23")).toBe("zomato-2026-11-23");
    expect(chargesCycleId("swiggy", "2026-11-22", 2)).toBe("swiggy-2026-11-22-2");
  });

  it("keeps (payout) in the full labels and drops it from the short faces", () => {
    expect(figureLabel("charges_pct")).toBe("Platform Charges % (payout)");
    expect(figureShort("charges_pct")).toBe("Platform Charges %");
    expect(figureShort("tds_tcs")).toBe("TDS + TCS");
  });
});
