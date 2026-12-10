import { describe, expect, it } from "vitest";
import type { PayoutEstimateBlock } from "./payout-estimate.js";
import {
  adSpendCard,
  PAYOUT_PASS_METRICS,
  payoutCard,
  STARTING_PASS_TABLE,
  staticPassList,
  zeroParts,
} from "./payout-estimate.js";

// Made-up figures only.
function block(overrides: Partial<PayoutEstimateBlock> = {}): PayoutEstimateBlock {
  const current = zeroParts();
  current.net_payout = { confirmed: 30_000, estimated: 10_000 };
  current.order_value = { confirmed: 60_000, estimated: 20_000 };
  current.platform_charges = { confirmed: 9_000, estimated: 3_000 };
  const previous = zeroParts();
  previous.net_payout = { confirmed: 38_000, estimated: 0 };
  previous.order_value = { confirmed: 76_000, estimated: 0 };
  return {
    lastActual: "2026-11-29",
    weeks: 4,
    days: 7,
    estimatedDays: 2,
    confirmedFrom: "2026-11-25",
    confirmedTo: "2026-11-29",
    estimatedFrom: "2026-11-30",
    estimatedTo: "2026-12-01",
    passes: Object.fromEntries(
      PAYOUT_PASS_METRICS.map((m) => [m, true]),
    ) as PayoutEstimateBlock["passes"],
    current,
    previous,
    previousEstimatedDays: 0,
    leftOutOutlets: [],
    ...overrides,
  };
}

describe("payoutCard", () => {
  it("is exact when no day is estimated", () => {
    const card = payoutCard("net_payout", [
      { platform: "zomato", payoutEstimate: block({ estimatedDays: 0 }) },
    ]);
    expect(card.estimate.state).toBe("exact");
    expect(card.value).toBe(40_000);
    expect(card.previous).toBe(38_000);
  });

  it("is an estimate when estimated days all pass the backtest", () => {
    const card = payoutCard("net_payout", [{ platform: "zomato", payoutEstimate: block() }]);
    expect(card.estimate).toMatchObject({
      state: "estimated",
      confirmed: 30_000,
      estimated: 10_000,
      weeks: 4,
      failing: [],
    });
  });

  it("is not in yet when any app with estimated days fails, but still carries the full estimate", () => {
    const swiggy = block({
      lastActual: "2026-11-21",
      passes: { ...block().passes, net_payout: false },
    });
    const card = payoutCard("net_payout", [
      { platform: "zomato", payoutEstimate: block() },
      { platform: "swiggy", payoutEstimate: swiggy },
    ]);
    expect(card.estimate.state).toBe("not-in-yet");
    expect(card.estimate.failing).toEqual(["swiggy"]);
    expect(card.value).toBe(80_000);
    expect(card.estimate.lastActual).toEqual([
      { app: "zomato", date: "2026-11-29" },
      { app: "swiggy", date: "2026-11-21" },
    ]);
  });

  it("ignores a failing metric for an app with no estimated days", () => {
    const settled = block({ estimatedDays: 0, passes: { ...block().passes, net_payout: false } });
    const card = payoutCard("net_payout", [{ platform: "swiggy", payoutEstimate: settled }]);
    expect(card.estimate.state).toBe("exact");
  });

  it("rebuilds payout % from summed net payout and order value", () => {
    const card = payoutCard("payout_pct", [
      { platform: "zomato", payoutEstimate: block() },
      { platform: "swiggy", payoutEstimate: block() },
    ]);
    expect(card.value).toBeCloseTo(50, 6);
    expect(card.previous).toBeCloseTo(50, 6);
  });

  it("has no figure when no app has payout data", () => {
    const card = payoutCard("refunds", [
      { platform: "zomato", payoutEstimate: block({ days: 0 }) },
      { platform: "swiggy", payoutEstimate: null },
    ]);
    expect(card).toMatchObject({ value: null, previous: null });
    expect(card.estimate.state).toBe("none");
  });
});

describe("staticPassList", () => {
  it("starts from the backtest table: Swiggy passes order value and charges only", () => {
    const list = staticPassList();
    expect(list("o1", "zomato", "net_payout")).toBe(true);
    expect(list("o1", "swiggy", "platform_charges")).toBe(true);
    expect(list("o1", "swiggy", "order_value")).toBe(true);
    for (const metric of [
      "net_payout",
      "refunds",
      "cancelled_payout",
      "ads",
      "payout_pct",
    ] as const)
      expect(list("o1", "swiggy", metric)).toBe(false);
  });

  it("lets one outlet and app differ from the table", () => {
    const list = staticPassList(
      new Map([["o2|swiggy", { net_payout: true }]]),
      STARTING_PASS_TABLE,
    );
    expect(list("o2", "swiggy", "net_payout")).toBe(true);
    expect(list("o1", "swiggy", "net_payout")).toBe(false);
    expect(list("o2", "zomato", "net_payout")).toBe(true);
  });
});

describe("payoutCard spans and carryovers", () => {
  it("keeps each app's estimated days apart and carries cross-cycle lines on Net Payout only", () => {
    const zomato = block({
      carryovers: [{ from: "2026-11-23", to: "2026-11-29", paise: 10_000 }],
    });
    const swiggy = block({ estimatedFrom: "2026-11-22", estimatedTo: "2026-12-01" });
    const blocks = [
      { platform: "zomato" as const, payoutEstimate: zomato },
      { platform: "swiggy" as const, payoutEstimate: swiggy },
    ];
    const net = payoutCard("net_payout", blocks).estimate;
    expect(net.estimatedSpans).toEqual([
      { app: "zomato", from: "2026-11-30", to: "2026-12-01" },
      { app: "swiggy", from: "2026-11-22", to: "2026-12-01" },
    ]);
    expect(net.estimatedFrom).toBe("2026-11-22");
    expect(net.carryovers).toEqual([
      { app: "zomato", from: "2026-11-23", to: "2026-11-29", paise: 10_000 },
    ]);
    expect(payoutCard("payout_pct", blocks).estimate.carryovers).toHaveLength(1);
    expect(payoutCard("platform_charges", blocks).estimate.carryovers).toEqual([]);
  });
});

describe("adSpendCard", () => {
  const adBlock = (platform: "zomato" | "swiggy", ads: number, payout?: PayoutEstimateBlock) => ({
    platform,
    adsPaise: ads,
    previous: { adsPaise: ads / 2 },
    payoutEstimate: payout ?? null,
  });

  it("names the apps it covers and adds exactly those apps' ads", () => {
    const z = adBlock("zomato", 1_000);
    const sw = adBlock("swiggy", 400);
    expect(adSpendCard([z])).toMatchObject({
      label: "Zomato Ad Spend (daily report)",
      value: 1_000,
      previous: 500,
    });
    expect(adSpendCard([sw])).toMatchObject({
      label: "Ads Charged (payout)",
      value: 400,
      previous: 200,
    });
    expect(adSpendCard([z, sw])).toMatchObject({
      label: "Ad Spend (daily report + payout)",
      value: 1_400,
      previous: 700,
    });
    expect(adSpendCard([z]).tooltip).not.toContain("Swiggy's weekly ad charge (from");
    expect(adSpendCard([sw]).tooltip).toContain("payout files");
    expect(adSpendCard([]).value).toBeNull();
  });

  it("follows the payout estimate rule for Swiggy's part, and leaves Zomato-only plain", () => {
    const parts = zeroParts();
    parts.ads = { confirmed: 100, estimated: 300 };
    const swiggy = adBlock(
      "swiggy",
      400,
      block({ current: parts, passes: { ...block().passes, ads: false } }),
    );
    const both = adSpendCard([adBlock("zomato", 1_000), swiggy]);
    expect(both.estimate?.state).toBe("not-in-yet");
    expect(both.estimate?.estimated).toBe(300);
    expect((both.estimate?.confirmed ?? 0) + (both.estimate?.estimated ?? 0)).toBe(both.value);
    expect(adSpendCard([adBlock("zomato", 1_000)]).estimate).toBeUndefined();
  });
});
