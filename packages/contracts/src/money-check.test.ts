import { describe, expect, it } from "vitest";
import {
  adsPaiseFrom,
  checkMoney,
  ESTIMATE_LOOKBACK_CYCLES,
  MIN_SETTLED_CYCLES_FOR_ESTIMATE,
  MONEY_CHECK_STATUSES,
  MONEY_CHECK_WEEKS,
  moneyCheckSummary,
  moneyCheckWeeks,
  moneyCheckWindow,
  nextPayoutEstimate,
  otherAdjustmentPaise,
  payoutUtrLast4,
  swiggyCategoriesFromOrders,
  whereMoneyWent,
} from "./money-check.js";
import type { PaymentAdjustment, PaymentCycle, PaymentOrder } from "./owner-desk.js";
import { composeOwnerPayments } from "./owner-desk.js";

const GOLDEN_MONEY_TODAY = "2026-11-16";

const north = "outlet-north";
const south = "outlet-south";

function zomatoWeek(from: string, extra: Partial<PaymentCycle> & { to: string }): PaymentCycle {
  return {
    id: `north-zomato-${from}`,
    outletId: north,
    platform: "zomato",
    orderCount: 40,
    netPayoutPaise: 80_000,
    paidAmountPaise: 80_000,
    grossSalesPaise: 100_000,
    outletName: "North Hall",
    commissionPaise: 10_000,
    feesPaise: 2_000,
    taxesPaise: 1_000,
    tdsPaise: 500,
    tcsPaise: 200,
    adsPaise: 3_000,
    discountsPaise: 1_500,
    gstPaise: 1_800,
    gstKind: "collected",
    complaintsPaise: 400,
    settlementStatus: "settled",
    utrLast4: "0201",
    ...extra,
    from,
  };
}

const GOLDEN_MONEY_CYCLES: PaymentCycle[] = [
  zomatoWeek("2026-08-24", { to: "2026-08-31" }),
  zomatoWeek("2026-08-31", { to: "2026-09-07", utrLast4: "78C9" }),
  zomatoWeek("2026-09-07", {
    to: "2026-09-14",
    paidAmountPaise: 70_000,
    utrLast4: "3310",
  }),
  zomatoWeek("2026-09-14", { to: "2026-09-21", utrLast4: "4411" }),
  zomatoWeek("2026-09-21", {
    to: "2026-09-28",
    paidAmountPaise: 90_000,
    utrLast4: "5522",
  }),
  zomatoWeek("2026-09-28", { to: "2026-10-05", utrLast4: "6633" }),
  zomatoWeek("2026-10-05", {
    to: "2026-10-12",
    paidAmountPaise: null,
    settlementStatus: "settled",
    utrLast4: null,
  }),
  zomatoWeek("2026-10-12", { to: "2026-10-19", paidAmountPaise: 78_800, utrLast4: "7744" }),
  // Gap: 2026-10-19 .. 2026-10-26 has no file.
  zomatoWeek("2026-10-26", { to: "2026-11-02", utrLast4: "8855" }),
  zomatoWeek("2026-11-02", { to: "2026-11-09", utrLast4: "9966" }),
  zomatoWeek("2026-11-09", {
    to: "2026-11-16",
    paidAmountPaise: null,
    settlementStatus: "pending",
    utrLast4: null,
  }),
  {
    id: "south-swiggy-2026-11-02",
    outletId: south,
    platform: "swiggy",
    from: "2026-11-02",
    to: "2026-11-09",
    orderCount: 12,
    netPayoutPaise: 50_000,
    paidAmountPaise: 50_000,
    grossSalesPaise: 70_000,
    outletName: "South Hall",
    commissionPaise: 8_000,
    feesPaise: 1_000,
    taxesPaise: 800,
    tdsPaise: 200,
    tcsPaise: 100,
    adsPaise: 0,
    discountsPaise: 500,
    gstPaise: 900,
    gstKind: "deduction",
    complaintsPaise: 0,
    settlementStatus: "settled",
    utrLast4: "1207",
  },
];

const GOLDEN_MONEY_ORDERS: PaymentOrder[] = [
  {
    cycleId: "south-swiggy-2026-11-02",
    orderId: "sw-demo-1",
    date: "2026-11-03",
    netPayoutPaise: 40_000,
    grossSalesPaise: 55_000,
    category: "regular",
  },
  {
    cycleId: "south-swiggy-2026-11-02",
    orderId: "sw-demo-toing",
    date: "2026-11-04",
    netPayoutPaise: 6_000,
    grossSalesPaise: 9_000,
    category: "Toing",
  },
  {
    cycleId: "south-swiggy-2026-11-02",
    orderId: "sw-demo-train",
    date: "2026-11-05",
    netPayoutPaise: 4_000,
    grossSalesPaise: 6_000,
    category: "TRAIN_ORDER",
  },
];

const GOLDEN_MONEY_ADJUSTMENTS: PaymentAdjustment[] = [
  {
    cycleId: "north-zomato-2026-10-12",
    label: "Other order level deductions",
    amountPaise: 1_200,
  },
];

describe("checkMoney statuses", () => {
  it("names every money-check status", () => {
    expect(MONEY_CHECK_STATUSES).toEqual([
      "matched",
      "short_paid",
      "overpaid",
      "pending_settlement",
      "cannot_tell",
    ]);
  });

  const base = {
    from: "2026-11-02",
    to: "2026-11-09",
    orderCount: 10,
    today: "2026-11-16",
  };

  it("marks a cycle matched when paid equals expected", () => {
    const result = checkMoney({ ...base, expectedPaise: 80_000, paidAmountPaise: 80_000 });
    expect(result).toEqual({
      expectedPaise: 80_000,
      paidPaise: 80_000,
      deltaPaise: 0,
      status: "matched",
      reason: null,
    });
  });

  it("marks a cycle short_paid when paid is below expected", () => {
    const result = checkMoney({ ...base, expectedPaise: 80_000, paidAmountPaise: 70_000 });
    expect(result.status).toBe("short_paid");
    expect(result.deltaPaise).toBe(-10_000);
    expect(result.reason).toBe("Paid is ₹100 less than expected.");
  });

  it("marks a cycle overpaid when paid is above expected", () => {
    const result = checkMoney({ ...base, expectedPaise: 80_000, paidAmountPaise: 90_000 });
    expect(result.status).toBe("overpaid");
    expect(result.deltaPaise).toBe(10_000);
    expect(result.reason).toBe("Paid is ₹100 more than expected.");
  });

  it("marks pending_settlement when the payout window is still open", () => {
    const result = checkMoney({
      ...base,
      to: "2026-11-23",
      today: "2026-11-16",
      expectedPaise: 80_000,
      paidAmountPaise: null,
    });
    expect(result.status).toBe("pending_settlement");
    expect(result.reason).toBe("This payout window is still open.");
    expect(result.deltaPaise).toBeNull();
  });

  it("marks pending_settlement when the cycle has not settled yet", () => {
    const result = checkMoney({
      ...base,
      expectedPaise: 80_000,
      paidAmountPaise: null,
      settlementStatus: "pending",
    });
    expect(result.status).toBe("pending_settlement");
    expect(result.reason).toBe("This payout has not settled yet.");
  });

  it("marks cannot_tell when the bank figure is missing", () => {
    const result = checkMoney({ ...base, expectedPaise: 80_000, paidAmountPaise: null });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe("The bank or settled figure is not in yet.");
  });

  it("marks cannot_tell when the expected net is missing", () => {
    const result = checkMoney({ ...base, expectedPaise: null, paidAmountPaise: 80_000 });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe("The file's expected net is missing, so paid cannot be checked.");
  });

  it("marks cannot_tell when the payout file is not in yet", () => {
    const result = checkMoney({ ...base, expectedPaise: null, paidAmountPaise: null });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe("The payout file is not in yet.");
  });

  it("marks cannot_tell when a payout column is still waiting to be stored", () => {
    const result = checkMoney({
      ...base,
      expectedPaise: 80_000,
      paidAmountPaise: 80_000,
      pendingFields: ["paid_amount_paise"],
    });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe("A payout column is still waiting to be stored.");
  });

  it("marks cannot_tell on a zero-order cycle with no figures", () => {
    const result = checkMoney({
      ...base,
      orderCount: 0,
      expectedPaise: null,
      paidAmountPaise: null,
    });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe("This cycle has no orders and no payout figures yet.");
  });

  it("matches a zero-order cycle when expected and paid are both zero", () => {
    const result = checkMoney({
      ...base,
      orderCount: 0,
      expectedPaise: 0,
      paidAmountPaise: 0,
    });
    expect(result.status).toBe("matched");
    expect(result.reason).toBeNull();
  });
});

describe("where the money went", () => {
  it("lists commission, fees, taxes, TDS, TCS, ads, discounts, GST, line-C complaints, and other adjustments", () => {
    const lines = whereMoneyWent({
      commissionPaise: 10_000,
      feesPaise: 2_000,
      taxesPaise: 1_000,
      tdsPaise: 500,
      tcsPaise: 200,
      adsPaise: 3_000,
      discountsPaise: 1_500,
      gstPaise: 1_800,
      gstKind: "collected",
      complaintsPaise: 400,
      adjustmentPaise: 1_200,
    });
    expect(lines.map((line) => line.id)).toEqual([
      "commission",
      "fees",
      "taxes",
      "tds",
      "tcs",
      "ads",
      "discounts",
      "gst",
      "complaints",
      "adjustments",
    ]);
    expect(lines.find((line) => line.id === "complaints")).toMatchObject({
      label: "Complaints and cancellations",
      paise: 400,
    });
    expect(lines.find((line) => line.id === "gst")?.label).toBe("GST collected");
    expect(lines.find((line) => line.id === "adjustments")?.paise).toBe(1_200);
  });

  it("keeps line-C complaints off the other-deductions adjustment line", () => {
    const adjustments = [
      { label: "Other order level deductions", amountPaise: 1_200 },
      { label: "Credit", amountPaise: -300 },
    ];
    const lines = whereMoneyWent({
      commissionPaise: null,
      feesPaise: null,
      taxesPaise: null,
      tdsPaise: null,
      tcsPaise: null,
      adsPaise: adsPaiseFrom(null, adjustments),
      discountsPaise: null,
      gstPaise: null,
      complaintsPaise: 400,
      adjustmentPaise: otherAdjustmentPaise(adjustments),
    });
    expect(lines.find((line) => line.id === "complaints")?.paise).toBe(400);
    expect(lines.find((line) => line.id === "adjustments")?.paise).toBe(900);
    expect(lines.find((line) => line.id === "ads")?.paise).toBeNull();
  });
});

describe("Swiggy Toing and train categories", () => {
  it("lists Toing and train separately and keeps them in the order totals", () => {
    const orders = [
      { category: "regular", netPayoutPaise: 40_000, grossSalesPaise: 55_000 },
      { category: "Toing", netPayoutPaise: 6_000, grossSalesPaise: 9_000 },
      { category: "TRAIN_ORDER", netPayoutPaise: 4_000, grossSalesPaise: 6_000 },
    ];
    const categories = swiggyCategoriesFromOrders(orders);
    expect(categories).toEqual(
      expect.arrayContaining([
        { category: "TRAIN_ORDER", orders: 1, grossSalesPaise: 6_000, netPayoutPaise: 4_000 },
        { category: "Toing", orders: 1, grossSalesPaise: 9_000, netPayoutPaise: 6_000 },
        { category: "regular", orders: 1, grossSalesPaise: 55_000, netPayoutPaise: 40_000 },
      ]),
    );
    expect(categories).toHaveLength(3);
    expect(orders.reduce((total, order) => total + (order.netPayoutPaise ?? 0), 0)).toBe(50_000);
  });
});

describe("next payout estimate", () => {
  it("returns a labelled estimate from settled paid history", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      settledPaidPaise: [80_000, 82_000, 78_000, 84_000, 10_000],
    });
    expect(estimate).toEqual({
      isEstimate: true,
      paise: 81_000,
      nextDate: "2026-11-19",
      settledCyclesUsed: ESTIMATE_LOOKBACK_CYCLES,
    });
  });

  it("is omitted when there is not enough settled history", () => {
    expect(nextPayoutEstimate({ today: "2026-11-16", settledPaidPaise: [80_000] })).toBeNull();
    expect(nextPayoutEstimate({ today: "2026-11-16", settledPaidPaise: [] })).toBeNull();
    expect(MIN_SETTLED_CYCLES_FOR_ESTIMATE).toBe(2);
  });
});

describe("last 12 weeks reconcile or reason", () => {
  it("covers every golden cycle or writes a reason, including a mid-range missing file", () => {
    const screen = composeOwnerPayments({
      cycles: GOLDEN_MONEY_CYCLES,
      orders: GOLDEN_MONEY_ORDERS,
      adjustments: GOLDEN_MONEY_ADJUSTMENTS,
      selectedId: null,
      today: GOLDEN_MONEY_TODAY,
    });
    const window = moneyCheckWindow(GOLDEN_MONEY_TODAY);
    expect(window.from).toBe("2026-08-24");
    expect(window.to).toBe("2026-11-17");
    expect(MONEY_CHECK_WEEKS).toBe(12);
    expect(screen.weeks.from).toBe(window.from);
    expect(screen.weeks.to).toBe(window.to);
    expect(screen.weeks.emptyReason).toBeNull();
    expect(screen.weeks.allReconciled).toBe(false);

    const rows = screen.weeks.rows;
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const row of rows) {
      expect(row.status).toBeTruthy();
      if (row.status === "matched") expect(row.reason).toBeNull();
      else expect(row.reason).toEqual(expect.any(String));
    }

    expect(rows.find((row) => row.from === "2026-09-07")?.status).toBe("short_paid");
    expect(rows.find((row) => row.from === "2026-09-21")?.status).toBe("overpaid");
    expect(rows.find((row) => row.from === "2026-10-05")?.status).toBe("cannot_tell");
    expect(
      rows.find(
        (row) => row.kind === "cycle" && row.platform === "zomato" && row.from === "2026-11-09",
      )?.status,
    ).toBe("pending_settlement");
    const gap = rows.find((row) => row.kind === "missing" && row.from === "2026-10-19");
    expect(gap).toMatchObject({
      to: "2026-10-26",
      status: "cannot_tell",
      reason: "The payout file is not in yet.",
    });

    expect(screen.summary.shortPaidCount).toBe(1);
    expect(screen.summary.overpaidCount).toBe(1);
    expect(screen.nextPayout?.isEstimate).toBe(true);
    expect(screen.nextPayout?.nextDate).toBe("2026-11-19");
    expect(screen.summary.nextPayout).toEqual(screen.nextPayout);
  });

  it("explains a blank restaurant and omits the next-payout estimate", () => {
    const screen = composeOwnerPayments({
      cycles: [],
      orders: [],
      adjustments: [],
      selectedId: null,
      today: GOLDEN_MONEY_TODAY,
    });
    expect(screen.payouts).toEqual([]);
    expect(screen.nextPayout).toBeNull();
    expect(screen.weeks.rows).toEqual([]);
    expect(screen.weeks.allReconciled).toBe(true);
    expect(screen.weeks.emptyReason).toBe("No stored payouts in this range yet.");
    expect(screen.summary).toEqual({
      nextPayout: null,
      matchedCount: 0,
      shortPaidCount: 0,
      overpaidCount: 0,
      pendingSettlementCount: 0,
      cannotTellCount: 0,
    });
  });

  it("scopes multi-outlet weeks to the cycles that were loaded", () => {
    const weeks = moneyCheckWeeks({
      today: GOLDEN_MONEY_TODAY,
      payouts: GOLDEN_MONEY_CYCLES.filter((cycle) => cycle.outletId === "outlet-south").map(
        (cycle) => ({
          id: cycle.id,
          outletId: cycle.outletId,
          platform: cycle.platform,
          from: cycle.from,
          to: cycle.to,
          expectedPaise: cycle.netPayoutPaise,
          paidPaise: cycle.paidAmountPaise,
          deltaPaise: 0,
          status: "matched" as const,
          reason: null,
        }),
      ),
    });
    expect(weeks.rows.every((row) => row.outletId === "outlet-south")).toBe(true);
    expect(weeks.rows.some((row) => row.platform === "swiggy")).toBe(true);
    expect(weeks.rows.some((row) => row.outletId === "outlet-north")).toBe(false);
  });
});

describe("composeOwnerPayments money check", () => {
  it("puts line-C complaints on moneyWent and lists Toing and train in categories and totals", () => {
    const south = composeOwnerPayments({
      cycles: GOLDEN_MONEY_CYCLES,
      orders: GOLDEN_MONEY_ORDERS,
      adjustments: GOLDEN_MONEY_ADJUSTMENTS,
      selectedId: "south-swiggy-2026-11-02",
      today: GOLDEN_MONEY_TODAY,
    });
    expect(south.categories.map((row) => row.category)).toEqual(
      expect.arrayContaining(["TRAIN_ORDER", "Toing", "regular"]),
    );
    expect(south.categories).toHaveLength(3);
    expect(south.orders.reduce((total, order) => total + (order.netPayoutPaise ?? 0), 0)).toBe(
      50_000,
    );
    expect(
      south.payouts.find((payout) => payout.id === "south-swiggy-2026-11-02")?.expectedPaise,
    ).toBe(50_000);

    const zomato = composeOwnerPayments({
      cycles: GOLDEN_MONEY_CYCLES,
      orders: [],
      adjustments: GOLDEN_MONEY_ADJUSTMENTS,
      selectedId: "north-zomato-2026-10-12",
      today: GOLDEN_MONEY_TODAY,
    });
    expect(zomato.moneyWent.find((line) => line.id === "complaints")?.paise).toBe(400);
    expect(zomato.moneyWent.find((line) => line.id === "adjustments")?.paise).toBe(1_200);
    expect(zomato.payouts.find((payout) => payout.id === "north-zomato-2026-10-12")).toMatchObject({
      expectedPaise: 78_800,
      paidAmountPaise: 78_800,
      status: "matched",
    });
  });
});

describe("UTR last 4", () => {
  it("never returns a full bank reference", () => {
    const full = "NEFTREF0000201";
    expect(payoutUtrLast4(full)).toBe("0201");
    expect(payoutUtrLast4("78C9")).toBe("78C9");
    expect(payoutUtrLast4(null)).toBeNull();
    const screen = composeOwnerPayments({
      cycles: [
        {
          ...GOLDEN_MONEY_CYCLES[0]!,
          id: "redact",
          utrLast4: full,
        },
      ],
      orders: [],
      adjustments: [],
      selectedId: null,
      today: GOLDEN_MONEY_TODAY,
    });
    expect(screen.payouts[0]?.utrLast4).toBe("0201");
    expect(JSON.stringify(screen)).not.toContain(full);
    expect(JSON.stringify(screen).match(/NEFTREF0000201/)).toBeNull();
  });
});

describe("moneyCheckSummary", () => {
  it("counts each status for the Home and bot contract", () => {
    expect(
      moneyCheckSummary(
        [{ status: "matched" }, { status: "short_paid" }, { status: "cannot_tell" }],
        null,
      ),
    ).toEqual({
      nextPayout: null,
      matchedCount: 1,
      shortPaidCount: 1,
      overpaidCount: 0,
      pendingSettlementCount: 0,
      cannotTellCount: 1,
    });
  });
});
