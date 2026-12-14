import { describe, expect, it } from "vitest";
import type { AccountingBuildInput, AccountingExact } from "./owner-accounting.js";
import {
  bankPayment,
  buildAccounting,
  effectiveGstin,
  gstInsideAds,
  gstSplit,
  gstSplitSums,
  isGstinShape,
  lastFullMonth,
  normaliseGstin,
  rangeMonth,
  roundRupee,
  tieAppRows,
} from "./owner-accounting.js";
import type { PayoutEstimateBlock, PayoutParts } from "./payout-estimate.js";
import { STARTING_PASS_TABLE } from "./payout-estimate.js";

// Made-up figures only ("Outlet N"). GSTINs are the sample shape, never real ones.

describe("gstSplit: what the app paid for you (9(5)) and what is left with you", () => {
  it("Zomato: the cell is GST left with you, so 9(5) = collected − cell", () => {
    expect(gstSplit("zomato", { collectedPaise: 10_000, deductionPaise: 21 })).toEqual({
      paidByAppPaise: 9_979,
      leftWithYouPaise: 21,
    });
  });
  it("Zomato: a blank cell is unknown", () => {
    expect(gstSplit("zomato", { collectedPaise: 10_000, deductionPaise: null })).toBeNull();
  });
  it("Swiggy: the cell is 9(5) deducted; a blank cell means all of it was deducted", () => {
    expect(gstSplit("swiggy", { collectedPaise: 10_000, deductionPaise: 9_990 })).toEqual({
      paidByAppPaise: 9_990,
      leftWithYouPaise: 10,
    });
    expect(gstSplit("swiggy", { collectedPaise: 10_000, deductionPaise: null })).toEqual({
      paidByAppPaise: 10_000,
      leftWithYouPaise: 0,
    });
  });
  it("sums: Swiggy blank rows count as all paid; Zomato blank rows stay out", () => {
    expect(
      gstSplitSums("swiggy", {
        collectedPaise: 20_000,
        deductionPaise: 19_000,
        collectedBlankPaise: 500,
      }),
    ).toEqual({ paidByAppPaise: 19_500, leftWithYouPaise: 1_000 });
    expect(
      gstSplitSums("zomato", {
        collectedPaise: 20_000,
        deductionPaise: 40,
        collectedBlankPaise: 500,
      }),
    ).toEqual({ paidByAppPaise: 19_960, leftWithYouPaise: 40 });
  });
});

function exact(partial: Partial<AccountingExact>): AccountingExact {
  return {
    food_sales: 0,
    gst_collected: 0,
    gst_paid_95: 0,
    gst_left: 0,
    gst_fees: 0,
    gst_ads: 0,
    gst_charged: 0,
    tds: 0,
    tcs: 0,
    tax_held: 0,
    money_to_bank: 0,
    feeBase: 0,
    ads: 0,
    orderValue: 0,
    ...partial,
  };
}

describe("D6 rounding: totals half up, the worked-out part takes the ₹1", () => {
  it("rounds half up, away from zero", () => {
    expect(roundRupee(2_660_450)).toBe(2_660_500);
    expect(roundRupee(-150)).toBe(-200);
    expect(roundRupee(149)).toBe(100);
  });
  it("Zomato: collected and left are read, 9(5) is collected − left", () => {
    const shown = tieAppRows(
      "zomato",
      exact({ gst_collected: 2_660_450, gst_left: 5_460, gst_paid_95: 2_654_990 }),
    );
    expect(shown.gst_collected).toBe(2_660_500);
    expect(shown.gst_left).toBe(5_500);
    expect(shown.gst_paid_95).toBe(2_655_000);
    expect(shown.gst_paid_95 + shown.gst_left).toBe(shown.gst_collected);
  });
  it("Swiggy: 9(5) is read, left with you is the worked-out part", () => {
    const shown = tieAppRows(
      "swiggy",
      exact({ gst_collected: 100_049, gst_paid_95: 99_949, gst_left: 100 }),
    );
    expect(shown.gst_paid_95 + shown.gst_left).toBe(shown.gst_collected);
    expect(shown.gst_paid_95).toBe(99_900);
  });
  it("GST on ads takes the ₹1 so fees + ads = charged; TDS + TCS = held by largest remainder", () => {
    const ads = 8_736_200;
    const gstAds = gstInsideAds(ads);
    const shown = tieAppRows(
      "zomato",
      exact({
        gst_fees: 2_292_049,
        gst_ads: gstAds,
        gst_charged: 2_292_049 + gstAds,
        tds: 53_249,
        tcs: 449,
        tax_held: 53_698,
      }),
    );
    expect(shown.gst_fees + shown.gst_ads).toBe(shown.gst_charged);
    expect(shown.tds + shown.tcs).toBe(shown.tax_held);
    expect(shown.tax_held).toBe(53_700);
  });
});

describe("GSTIN", () => {
  it("checks the 15-character shape after removing spaces and case", () => {
    expect(isGstinShape("22AAAAA0000A1Z5")).toBe(true);
    expect(normaliseGstin(" 22aaaaa0000a1z5 ")).toBe("22AAAAA0000A1Z5");
    expect(isGstinShape("22AAAAA0000A1X5")).toBe(false);
    expect(isGstinShape("22AAAAA0000A1Z")).toBe(false);
    expect(normaliseGstin("   ")).toBeNull();
  });
  it("uses the outlet's own, else the restaurant's", () => {
    expect(effectiveGstin("22AAAAA0001A1Z5", "22AAAAA0000A1Z5")).toEqual({
      gstin: "22AAAAA0001A1Z5",
      source: "outlet",
    });
    expect(effectiveGstin(null, "22AAAAA0000A1Z5")).toEqual({
      gstin: "22AAAAA0000A1Z5",
      source: "restaurant",
    });
    expect(effectiveGstin("", null)).toEqual({ gstin: null, source: null });
  });
});

describe("bank payments", () => {
  const base = {
    app: "zomato" as const,
    outletId: "o1",
    outletName: "Outlet 1",
    paidOn: "2026-12-02",
    from: "2026-11-23",
    toInclusive: "2026-11-29",
    ordersNetPaise: 7_000_000,
    adsPaise: 1_000_000,
  };
  it("matches within ₹1 of orders minus ads", () => {
    expect(bankPayment({ ...base, paidPaise: 6_000_050 }).check).toBe("matches");
  });
  it("names a gap, and keeps the paid amount", () => {
    const payment = bankPayment({ ...base, paidPaise: 6_000_000 + 1_035_538 });
    expect(payment).toMatchObject({ check: "gap", gapPaise: 1_035_538, shownPaise: 7_035_538 });
  });
  it("works the amount out from the orders when the file has none", () => {
    expect(bankPayment({ ...base, paidPaise: null })).toMatchObject({
      check: "no-amount",
      shownPaise: 6_000_000,
      gapPaise: null,
    });
  });
});

describe("months", () => {
  it("knows a whole calendar month", () => {
    expect(rangeMonth("2026-11-01", "2026-11-30")).toBe("2026-11");
    expect(rangeMonth("2026-11-01", "2026-11-29")).toBeNull();
    expect(rangeMonth("2026-11-02", "2026-11-30")).toBeNull();
  });
  it("suggests the last full month", () => {
    expect(lastFullMonth("2026-12-12")).toEqual({
      from: "2026-11-01",
      toInclusive: "2026-11-30",
      label: "Nov 2026",
    });
  });
});

function split(confirmed: number, estimated = 0) {
  return { confirmed, estimated };
}
function parts(scale: number, estimatedShare = 0): PayoutParts {
  const s = (paise: number) =>
    split(paise * scale * (1 - estimatedShare), paise * scale * estimatedShare);
  return {
    net_payout: s(500_000),
    platform_charges: s(150_000),
    refunds: s(0),
    cancelled_payout: s(0),
    order_value: s(1_000_000),
    ads: s(118_000),
    discounts: s(100_000),
    commission: s(100_000),
    fees: s(20_000),
    taxes: s(21_600),
    tds_tcs: s(800),
    cv: s(800_000),
    gst_collected: s(40_000),
    gst_paid_95: s(39_900),
    gst_left: s(100),
    tds: s(800),
    tcs: s(0),
  };
}
function estimate(app: "zomato" | "swiggy", estimatedDays: number): PayoutEstimateBlock {
  return {
    lastActual: "2026-11-30",
    weeks: estimatedDays > 0 ? 4 : 0,
    days: 30,
    estimatedDays,
    confirmedFrom: "2026-11-01",
    confirmedTo: estimatedDays > 0 ? "2026-11-21" : "2026-11-30",
    estimatedFrom: estimatedDays > 0 ? "2026-11-22" : null,
    estimatedTo: estimatedDays > 0 ? "2026-11-30" : null,
    passes: { ...STARTING_PASS_TABLE[app] },
    current: parts(30, estimatedDays / 30),
    previous: null,
    previousEstimatedDays: 0,
    leftOutOutlets: [],
  } as PayoutEstimateBlock;
}
function input(extra: Partial<AccountingBuildInput> = {}): AccountingBuildInput {
  return {
    from: "2026-11-01",
    toInclusive: "2026-11-30",
    asOf: "2026-12-12",
    today: "2026-12-14",
    filter: "all",
    platforms: [
      { platform: "zomato", name: "Zomato", payoutEstimate: estimate("zomato", 0) },
      { platform: "swiggy", name: "Swiggy", payoutEstimate: estimate("swiggy", 9) },
    ],
    payments: [],
    gstins: [{ outletId: "o1", name: "Outlet 1", gstin: null, source: null }],
    ...extra,
  };
}

describe("buildAccounting", () => {
  it("Zomato exact; Swiggy's 9(5), TDS, TCS and ads rows read Not in yet while estimated", () => {
    const block = buildAccounting(input());
    const [zomato, swiggy, both] = block.columns;
    expect(zomato?.rows.gst_left?.state).toBe("exact");
    expect(swiggy?.rows.gst_collected?.state).toBe("estimated");
    expect(swiggy?.rows.gst_paid_95?.state).toBe("not-in-yet");
    expect(swiggy?.rows.tds?.state).toBe("not-in-yet");
    expect(swiggy?.rows.gst_ads?.state).toBe("not-in-yet");
    expect(swiggy?.rows.gst_paid_95?.confirmedPaise).not.toBeNull();
    expect(both?.rows.gst_paid_95).toMatchObject({ state: "not-in-yet", blockedBy: ["swiggy"] });
    expect(both?.rows.gst_collected?.paise).toBe(
      (zomato?.rows.gst_collected?.paise ?? 0) + (swiggy?.rows.gst_collected?.paise ?? 0),
    );
    expect(block.paidDays).toEqual({ from: "2026-11-01", toInclusive: "2026-11-21" });
    expect(block.monthSuggestion).toBeNull();
    expect(block.cards.map((card) => card.key)).toEqual([
      "gst_collected",
      "gst_left",
      "gst_charged",
      "tax_held",
    ]);
  });
  it("every shown app column adds up: collected = 9(5) + left; fees + ads = charged", () => {
    const block = buildAccounting(
      input({
        platforms: [{ platform: "zomato", name: "Zomato", payoutEstimate: estimate("zomato", 0) }],
      }),
    );
    const zomato = block.columns[0];
    const rows = zomato?.rows ?? {};
    expect((rows.gst_paid_95?.paise ?? 0) + (rows.gst_left?.paise ?? 0)).toBe(
      rows.gst_collected?.paise,
    );
    expect((rows.gst_fees?.paise ?? 0) + (rows.gst_ads?.paise ?? 0)).toBe(rows.gst_charged?.paise);
    expect(zomato?.isTotal).toBe(true);
  });
  it("blank Zomato GST cells: the split reads Not available, never a guess", () => {
    const block = buildAccounting(input({ gstUnknown: { zomato: true } }));
    expect(block.columns[0]?.rows.gst_left).toMatchObject({ state: "na", paise: null });
    expect(block.columns[2]?.rows.gst_left?.state).toBe("na");
    expect(block.columns[0]?.rows.gst_collected?.state).toBe("exact");
  });
  it("no GST in the ad charge: GST on ads is ₹0, labelled", () => {
    const block = buildAccounting(input({ adsIncludeGst: { zomato: false } }));
    expect(block.columns[0]?.rows.gst_ads).toMatchObject({
      state: "exact",
      paise: 0,
      reason: "No GST in ad charge",
    });
  });
  it("a payout file that starts inside the range reads Not complete, never a partial month", () => {
    const late = { ...estimate("zomato", 0), days: 18, confirmedFrom: "2026-11-13" };
    const block = buildAccounting(
      input({ platforms: [{ platform: "zomato", name: "Zomato", payoutEstimate: late }] }),
    );
    expect(block.columns[0]?.notComplete).toBe(true);
    expect(block.columns[0]?.rows.gst_collected?.state).toBe("not-complete");
  });
  it("lists bank payments by pay date inside the range, with totals", () => {
    const pay = (paidOn: string, paidPaise: number | null) => ({
      app: "zomato" as const,
      outletId: "o1",
      outletName: "Outlet 1",
      paidOn,
      from: "2026-10-26",
      toInclusive: "2026-11-01",
      paidPaise,
      ordersNetPaise: 100_000,
      adsPaise: 10_000,
    });
    const block = buildAccounting(
      input({
        payments: [pay("2026-11-11", 90_000), pay("2026-11-04", null), pay("2026-12-02", 1)],
      }),
    );
    expect(block.payments.map((item) => item.paidOn)).toEqual(["2026-11-04", "2026-11-11"]);
    expect(block.paymentTotals).toEqual([
      { app: "zomato", paise: 180_000, count: 2, workedOut: 1 },
    ]);
  });
  it("suggests the last full month for a range that is not one", () => {
    const block = buildAccounting(input({ from: "2026-11-03", toInclusive: "2026-11-30" }));
    expect(block.monthSuggestion?.label).toBe("Nov 2026");
  });
  it("carries each shown app's last payout order day, and only for shown apps", () => {
    const stops = [
      { app: "zomato" as const, ordersTo: "2026-11-29" },
      { app: "swiggy" as const, ordersTo: "2026-11-21" },
    ];
    expect(buildAccounting(input({ payoutStops: stops })).payoutStops).toEqual(stops);
    expect(
      buildAccounting(
        input({
          payoutStops: stops,
          filter: "swiggy",
          platforms: [
            { platform: "swiggy", name: "Swiggy", payoutEstimate: estimate("swiggy", 9) },
          ],
        }),
      ).payoutStops,
    ).toEqual([stops[1]]);
    expect(buildAccounting(input()).payoutStops).toEqual([]);
  });
});
