import { describe, expect, it } from "vitest";
import { overviewFixture } from "./overview-fixture";
import { scopeOverview } from "./overview-scope";

// Made-up figures. A live answer carries exact paise; the card for both apps must read the same as
// the Payouts page: the sum of each app's rounded figure, never the rounded total.
describe("Both apps' Net Payout rounding on Overview", () => {
  it("adds the rounded parts (₹2,94,990 + ₹2,57,148 = ₹5,52,138), not the rounded total (₹5,52,139)", () => {
    const data = structuredClone(overviewFixture());
    const paise = [29_499_040, 25_714_840];
    data.platforms.forEach((block, index) => {
      const parts = block.payoutEstimate?.current.net_payout;
      if (!parts) throw new Error("fixture has no payout parts");
      parts.confirmed = paise[index] ?? 0;
      parts.estimated = 0;
    });
    const total = paise.reduce((sum, value) => sum + value, 0);
    expect(Math.round(total / 100)).toBe(552_139);
    const scoped = scopeOverview(data, { platform: "all", outletIds: null }, { live: true });
    const net = scoped.cards.find((card) => card.key === "net_payout");
    expect(net?.value).toBe(
      Math.round((paise[0] ?? 0) / 100) * 100 + Math.round((paise[1] ?? 0) / 100) * 100,
    );
    expect((net?.value ?? 0) / 100).toBe(552_138);
  });
});
