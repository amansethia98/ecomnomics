import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ADS_DEFINITIONS,
  civilDays,
  coverageForRange,
  estimateIsSettled,
  offerDailyTotals,
  payoutEstimateWeeks,
  rollupAdsPortal,
  rollupItemSales,
  rollupOfferRows,
  StagedAdsDailyRowSchema,
  StagedItemDailyRowSchema,
  StagedOfferDailyRowSchema,
  StagedOfferRowSchema,
  StagedPayoutEstimateRowSchema,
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
  "zomato-ads-daily.json",
  "zomato-items-daily.json",
  "swiggy-offers-daily-weekly.json",
  "swiggy-offers-daily-monthly.json",
  "swiggy-payout-estimate.json",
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
    for (const row of JSON.parse(fixture("zomato-ads-daily.json")).rows) {
      StagedAdsDailyRowSchema.parse(row);
    }
    for (const row of JSON.parse(fixture("zomato-items-daily.json")).rows) {
      StagedItemDailyRowSchema.parse(row);
    }
    for (const row of JSON.parse(fixture("swiggy-payout-estimate.json")).rows) {
      StagedPayoutEstimateRowSchema.parse(row);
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

describe("ads portal rebuild maths", () => {
  const ads = (date: string, spend: number, sales: number, adOrders: number, total: number) => ({
    date,
    definition: "ads_portal_attributed",
    adSpendPaise: spend,
    adSalesPaise: sales,
    totalSalesPaise: total * 30_000,
    adOrders,
    impressions: 1_000,
    menuVisits: 50,
    totalOrders: total,
    deliveryPct: 116,
  });

  it("rebuilds ROI and ad-orders % from sums, and keeps delivery % per day", () => {
    const total = rollupAdsPortal([
      ads("2026-03-02", 100_000, 150_000, 3, 20),
      ads("2026-03-03", 100_000, 50_000, 1, 25),
      ads("2026-03-04", 0, 0, 0, 18),
    ]);
    // 200,000 / 200,000 = 1.00, not the average of 1.5, 0.5 and nothing.
    expect(total.roi).toBe(1);
    // 4 / 63 orders.
    expect(total.adOrdersPct).toBe(6.35);
    expect(total.deliveryPct).toBeNull();
    expect(total.label).toBe(ADS_DEFINITIONS.ads_portal_attributed.label);
    expect(rollupAdsPortal([ads("2026-03-02", 100_000, 150_000, 3, 20)]).deliveryPct).toBe(116);
    expect(rollupAdsPortal([ads("2026-03-04", 0, 0, 0, 18)]).roi).toBeNull();
  });

  it("never adds the business-report ads to the ads-portal ads", () => {
    expect(() =>
      rollupAdsPortal([
        ads("2026-03-02", 100_000, 150_000, 3, 20),
        { ...ads("2026-03-02", 100_000, 900_000, 24, 20), definition: "ads_business_report" },
      ]),
    ).toThrow(/never added together/);
    expect(ADS_DEFINITIONS.ads_business_report.label).not.toBe(
      ADS_DEFINITIONS.ads_portal_attributed.label,
    );
    expect(ADS_DEFINITIONS.ads_business_report.store).toBe("restaurant_metric_values");
    expect(ADS_DEFINITIONS.ads_portal_attributed.store).toBe("ads_portal_daily");
  });
});

describe("item rebuild maths", () => {
  const item = (date: string, name: string, qty: number, price: number, orders: number) => ({
    date,
    itemName: name,
    category: "Sample Rolls",
    subcategory: "Veg",
    qtySold: qty,
    unitPricePaise: price,
    ordersWithItem: orders,
    itemRating: null as number | null,
  });

  it("weights the unit price by quantity and labels revenue as an estimate", () => {
    const total = rollupItemSales([
      item("2026-03-02", "Sample Masala Fries", 2, 9_000, 2),
      item("2026-03-03", "Sample Masala Fries", 6, 10_000, 4),
    ]);
    expect(total.qtySold).toBe(8);
    expect(total.ordersWithItem).toBe(6);
    // 8 / 6 = 1.33, not the average of 1 and 1.5.
    expect(total.qtyPerOrder).toBe(1.33);
    // (2 x 9,000 + 6 x 10,000) / 8 = 9,750.
    expect(total.unitPricePaise).toBe(9_750);
    expect(total.estimatedRevenuePaise).toBe(78_000);
    expect(total.revenueIsEstimate).toBe(true);
  });

  it("does not add orders-with-item across items, and keeps ratings as day values", () => {
    const total = rollupItemSales([
      { ...item("2026-03-02", "Sample Paneer Roll", 4, 15_000, 3), itemRating: 4.5 },
      item("2026-03-02", "Sample Masala Fries", 2, 9_000, 2),
    ]);
    expect(total.qtySold).toBe(6);
    expect(total.ordersWithItem).toBeNull();
    expect(total.qtyPerOrder).toBeNull();
    expect(total.latestRating).toBeNull();
    expect(
      rollupItemSales([
        { ...item("2026-03-02", "Sample Paneer Roll", 4, 15_000, 3), itemRating: 4.5 },
        { ...item("2026-03-03", "Sample Paneer Roll", 1, 15_000, 1), itemRating: 3.5 },
      ]).latestRating,
    ).toEqual({ date: "2026-03-03", rating: 3.5 });
  });
});

describe("payout estimate maths", () => {
  const row = (
    channel: string,
    orders: number | null,
    net: number | null,
    asOf = "2026-03-04",
  ) => ({
    asOf,
    channel,
    weekStart: "2026-03-03",
    weekEnd: "2026-03-09",
    orders,
    netPayoutPaise: net,
  });

  it("uses the portal total alone and never adds it to swiggy + toing", () => {
    const [week] = payoutEstimateWeeks([
      row("all", 10, 400_000),
      row("swiggy", 9, 380_000),
      row("toing", 1, 20_000),
    ]);
    expect(week).toMatchObject({
      netPayoutPaise: 400_000,
      orders: 10,
      totalFrom: "all",
      channelsDisagree: false,
      isEstimate: true,
    });
    expect(week?.channels.map((channel) => channel.channel)).toEqual(["swiggy", "toing"]);
  });

  it("flags a portal total that differs from its channels", () => {
    const [week] = payoutEstimateWeeks([row("all", 10, 400_000), row("swiggy", 9, 380_000)]);
    expect(week).toMatchObject({ netPayoutPaise: 400_000, channelsDisagree: true });
  });

  it("sums the channels when there is no portal total, and keeps an unknown part unknown", () => {
    expect(
      payoutEstimateWeeks([row("swiggy", 9, 380_000), row("toing", 1, 20_000)])[0],
    ).toMatchObject({ netPayoutPaise: 400_000, orders: 10, totalFrom: "channels" });
    expect(
      payoutEstimateWeeks([row("swiggy", 9, 380_000), row("toing", 1, null)])[0]?.netPayoutPaise,
    ).toBeNull();
  });

  it("never adds snapshots from different days", () => {
    expect(() =>
      payoutEstimateWeeks([row("all", 10, 400_000), row("all", 12, 500_000, "2026-03-05")]),
    ).toThrow(/different asOf/);
  });

  it("hides an estimate only when a settled cycle covers its own week", () => {
    const week = { weekStart: "2026-03-03", weekEnd: "2026-03-09" };
    expect(estimateIsSettled(week, [])).toBe(false);
    // Same week: weekStart matches, exclusive end is the day after inclusive weekEnd.
    expect(estimateIsSettled(week, [{ cycleStart: "2026-03-03", cycleEnd: "2026-03-10" }])).toBe(
      true,
    );
    // A longer cycle that still covers every day of the week.
    expect(estimateIsSettled(week, [{ cycleStart: "2026-03-02", cycleEnd: "2026-03-10" }])).toBe(
      true,
    );
    // An adjacent week never hides it (previous week ends when this one starts).
    expect(estimateIsSettled(week, [{ cycleStart: "2026-02-24", cycleEnd: "2026-03-03" }])).toBe(
      false,
    );
    expect(estimateIsSettled(week, [{ cycleStart: "2026-03-10", cycleEnd: "2026-03-17" }])).toBe(
      false,
    );
    // Partial overlap (starts mid-week, or ends before the last day) stays visible.
    expect(estimateIsSettled(week, [{ cycleStart: "2026-03-09", cycleEnd: "2026-03-16" }])).toBe(
      false,
    );
    expect(estimateIsSettled(week, [{ cycleStart: "2026-03-02", cycleEnd: "2026-03-09" }])).toBe(
      false,
    );
  });

  it("only takes rows that say they are estimates", () => {
    const good = JSON.parse(fixture("swiggy-payout-estimate.json")).rows[0];
    expect(StagedPayoutEstimateRowSchema.safeParse({ ...good, isEstimate: false }).success).toBe(
      false,
    );
    expect(StagedPayoutEstimateRowSchema.safeParse({ ...good, platform: "zomato" }).success).toBe(
      false,
    );
  });
});
