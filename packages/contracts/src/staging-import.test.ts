import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  civilDays,
  coverageForRange,
  offerDailyTotals,
  rollupOfferRows,
  StagedOfferDailyRowSchema,
  StagedOfferRowSchema,
  StagingEnvelopeSchema,
  stagingRowsCanonicalJson,
} from "./staging-import.js";

function fixture(name: string): string {
  return readFileSync(new URL(`../fixtures/staging/${name}`, import.meta.url), "utf8");
}

function sha(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const FIXTURES = [
  "zomato-offers.json",
  "zomato-offers-daily.json",
  "swiggy-offers.json",
  "swiggy-offers-daily-weekly.json",
  "swiggy-offers-daily-monthly.json",
];

describe("staging envelope", () => {
  it.each(FIXTURES)("rebuilds the fetch job's rowsSha256 for %s", (name) => {
    const text = fixture(name);
    const envelope = StagingEnvelopeSchema.parse(JSON.parse(text));
    expect(sha(stagingRowsCanonicalJson(text))).toBe(envelope.rowsSha256);
    expect(envelope.rows).toHaveLength(envelope.rowCount);
  });

  it("keeps a float's digits, so 100.0 is not hashed as 100", () => {
    const text = fixture("swiggy-offers.json");
    expect(stagingRowsCanonicalJson(text)).toContain('"restaurantSharePct": 100.0');
  });

  it("catches a changed row", () => {
    const text = fixture("zomato-offers.json").replace(
      '"ordersDelivered": 8',
      '"ordersDelivered": 9',
    );
    const envelope = StagingEnvelopeSchema.parse(JSON.parse(text));
    expect(sha(stagingRowsCanonicalJson(text))).not.toBe(envelope.rowsSha256);
  });

  it("parses every fixture row", () => {
    for (const name of ["zomato-offers.json", "swiggy-offers.json"]) {
      for (const row of JSON.parse(fixture(name)).rows) StagedOfferRowSchema.parse(row);
    }
    for (const name of [
      "zomato-offers-daily.json",
      "swiggy-offers-daily-weekly.json",
      "swiggy-offers-daily-monthly.json",
    ]) {
      for (const row of JSON.parse(fixture(name)).rows) StagedOfferDailyRowSchema.parse(row);
    }
  });
});

describe("offer rebuild maths", () => {
  const zomato = (promo: number, subtotal: number, delivered = 1) => ({
    platform: "zomato" as const,
    ordersDelivered: delivered,
    ordersAll: delivered,
    subtotalDeliveredPaise: subtotal,
    promoDiscountPaise: promo,
    otherDiscountPaise: 0,
  });

  it("rebuilds the effective discount from summed parts, never by adding percentages", () => {
    const total = rollupOfferRows([
      zomato(0, 250_000),
      zomato(25_000, 200_000),
      zomato(8_000, 80_000),
    ]);
    expect(total.promoDiscountPaise).toBe(33_000);
    expect(total.subtotalDeliveredPaise).toBe(530_000);
    // 33,000 / 530,000 = 6.23%, not 0 + 12.5 + 10 = 22.5.
    expect(total.effectiveDiscountPct).toBe(6.23);
  });

  it("leaves a sum unknown when one part is unknown, and a zero subtotal has no ratio", () => {
    const total = rollupOfferRows([
      zomato(100, 1_000),
      { ...zomato(0, 0), promoDiscountPaise: null },
    ]);
    expect(total.promoDiscountPaise).toBeNull();
    expect(total.effectiveDiscountPct).toBeNull();
    expect(rollupOfferRows([zomato(0, 0)]).effectiveDiscountPct).toBeNull();
    expect(rollupOfferRows([]).ordersDelivered).toBeNull();
  });

  it("does not add Swiggy order counts across offers", () => {
    const swiggy = (orders: number) => ({
      platform: "swiggy" as const,
      ordersDelivered: null,
      ordersAll: orders,
      subtotalDeliveredPaise: null,
      promoDiscountPaise: null,
      otherDiscountPaise: null,
      discountPaise: 1_000,
    });
    expect(rollupOfferRows([swiggy(7), swiggy(3)]).ordersAll).toBeNull();
    expect(rollupOfferRows([swiggy(7), swiggy(3)]).discountPaise).toBe(2_000);
    expect(rollupOfferRows([swiggy(7), swiggy(3)], { sameOffer: true }).ordersAll).toBe(10);
  });

  it("adds one order date across two payout cycles", () => {
    const day = (date: string, promo: number, subtotal: number) => ({
      ...zomato(promo, subtotal, 2),
      date,
      channel: "",
      offerKey: "TRYNEW50",
    });
    const totals = offerDailyTotals([
      day("2026-03-08", 1_000, 10_000),
      day("2026-03-08", 3_000, 10_000),
      day("2026-03-07", 500, 5_000),
    ]);
    expect(totals.map((row) => row.date)).toEqual(["2026-03-07", "2026-03-08"]);
    expect(totals[1]).toMatchObject({
      ordersDelivered: 4,
      promoDiscountPaise: 4_000,
      subtotalDeliveredPaise: 20_000,
      effectiveDiscountPct: 20,
    });
  });
});

describe("overlapping payout cycles", () => {
  const day = (cycleStart: string, cycleEnd: string, orders: number) => ({
    platform: "swiggy" as const,
    date: "2026-10-27",
    channel: "swiggy",
    offerKey: "TESTSAVE",
    cycleStart,
    cycleEnd,
    ordersDelivered: orders,
    ordersAll: orders,
    subtotalDeliveredPaise: orders * 10_000,
    promoDiscountPaise: null,
    otherDiscountPaise: null,
  });

  it("refuses to add a month annexure and a weekly one that both have the same day", () => {
    expect(() =>
      offerDailyTotals([day("2026-10-25", "2026-11-01", 4), day("2026-10-01", "2026-11-01", 5)]),
    ).toThrow(/never added together/);
  });

  it("adds cycles that follow each other", () => {
    const [total] = offerDailyTotals([
      day("2026-10-20", "2026-10-27", 4),
      day("2026-10-27", "2026-11-03", 5),
    ]);
    expect(total).toMatchObject({ ordersAll: 9 });
  });
});

describe("coverage", () => {
  it("tells a confirmed zero from a day with no data", () => {
    expect(
      coverageForRange("2026-03-01", "2026-03-04", [
        { date: "2026-03-01", status: "has_rows" },
        { date: "2026-03-02", status: "empty_confirmed" },
      ]),
    ).toEqual([
      { date: "2026-03-01", state: "has_rows" },
      { date: "2026-03-02", state: "empty_confirmed" },
      { date: "2026-03-03", state: "missing" },
    ]);
  });

  it("lists civil days with an exclusive end across a month", () => {
    expect(civilDays("2026-02-27", "2026-03-02")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
    ]);
    expect(civilDays("2026-03-02", "2026-03-02")).toEqual([]);
  });
});
