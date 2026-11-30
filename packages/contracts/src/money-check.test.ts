import { describe, expect, it } from "vitest";
import {
  adsPaiseFrom,
  checkMoney,
  ESTIMATE_LOOKBACK_CYCLES,
  isInsideSettlementGrace,
  MATCH_TOLERANCE_PAISE,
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

  it("marks pending_settlement, not short_paid, when a pending cycle stored a zero paid figure", () => {
    const result = checkMoney({
      ...base,
      expectedPaise: 80_000,
      paidAmountPaise: 0,
      settlementStatus: "pending",
    });
    expect(result.status).toBe("pending_settlement");
    expect(result.reason).toBe("This payout has not settled yet.");
    expect(result.deltaPaise).toBeNull();
  });

  it("marks pending_settlement when unsettled amounts are still outstanding", () => {
    const result = checkMoney({
      ...base,
      expectedPaise: 80_000,
      paidAmountPaise: 10_000,
      unsettledPaise: 5_000,
    });
    expect(result.status).toBe("pending_settlement");
    expect(result.reason).toBe("This payout has not settled yet.");
    expect(result.deltaPaise).toBeNull();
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

  it("marks pending_settlement for a recently closed cycle still inside the settlement grace window", () => {
    const result = checkMoney({
      from: "2026-11-22",
      to: "2026-11-29",
      today: "2026-11-30",
      orderCount: 40,
      expectedPaise: null,
      paidAmountPaise: null,
    });
    expect(result.status).toBe("pending_settlement");
    expect(result.reason).toBe(
      "This payout usually settles in a few days. The file is not in yet.",
    );
  });

  it("uses max(to + 4 days, settlementDate) for the settlement grace window", () => {
    expect(
      isInsideSettlementGrace({
        to: "2026-11-20",
        settlementDate: "2026-11-22",
        today: "2026-11-23",
      }),
    ).toBe(true);
    expect(
      isInsideSettlementGrace({
        to: "2026-11-20",
        settlementDate: "2026-11-22",
        today: "2026-11-24",
      }),
    ).toBe(false);
    expect(
      isInsideSettlementGrace({
        to: "2026-11-20",
        settlementDate: "2026-11-28",
        today: "2026-11-27",
      }),
    ).toBe(true);
  });

  it("marks cannot_tell when the payout file is overdue past the settlement grace window", () => {
    const result = checkMoney({
      from: "2026-11-09",
      to: "2026-11-16",
      today: "2026-11-30",
      orderCount: 40,
      expectedPaise: null,
      paidAmountPaise: null,
    });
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
      "unallocated",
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
  it("returns a labelled per-stream estimate from closed bank-settled history", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-12",
          to: "2026-10-19",
          paidAmountPaise: 10_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-19",
          to: "2026-10-26",
          paidAmountPaise: 84_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 78_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 82_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-09",
          to: "2026-11-16",
          paidAmountPaise: 80_000,
        },
      ],
    });
    expect(estimate?.isEstimate).toBe(true);
    expect(estimate?.paise).toBe(81_000);
    expect(estimate?.settledCyclesUsed).toBe(ESTIMATE_LOOKBACK_CYCLES);
    expect(estimate?.streams).toHaveLength(1);
    expect(estimate?.streams[0]?.cadenceDays).toBe(7);
    expect(estimate?.nextDate).toBe("2026-11-18");
  });

  it("is omitted when there is not enough settled history", () => {
    expect(
      nextPayoutEstimate({
        today: "2026-11-16",
        cycles: [
          {
            outletId: "outlet-north",
            platform: "zomato",
            from: "2026-11-02",
            to: "2026-11-09",
            paidAmountPaise: 80_000,
          },
        ],
      }),
    ).toBeNull();
    expect(nextPayoutEstimate({ today: "2026-11-16", cycles: [] })).toBeNull();
    expect(MIN_SETTLED_CYCLES_FOR_ESTIMATE).toBe(2);
  });

  it("sums qualifying platform streams and ignores a ₹0 cycle, without mixing averages", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-19",
          to: "2026-10-26",
          paidAmountPaise: 0,
        },
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 20_000,
        },
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 20_000,
        },
      ],
    });
    expect(estimate?.paise).toBe(120_000);
    expect(estimate?.streams.map((stream) => [stream.platform, stream.paise])).toEqual([
      ["zomato", 100_000],
      ["swiggy", 20_000],
    ]);
  });

  it("does not let a stream with fewer than two positive settled cycles change the other stream", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 20_000,
        },
      ],
    });
    expect(estimate?.paise).toBe(100_000);
    expect(estimate?.streams).toHaveLength(1);
    expect(estimate?.streams[0]?.platform).toBe("zomato");
  });

  it("excludes an open cycle even when it already has a paid figure", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-16",
          to: "2026-11-23",
          paidAmountPaise: 999_999,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 100_000,
        },
      ],
    });
    expect(estimate?.paise).toBe(100_000);
    expect(estimate?.streams[0]?.settledCyclesUsed).toBe(2);
    expect(estimate?.paise).not.toBe(Math.round((999_999 + 100_000) / 2));
  });

  it("measures cadence from all closed cycles so a ₹0 week does not stretch a 7-day cadence to 14", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-16",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-09",
          to: "2026-11-16",
          paidAmountPaise: 100_000,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          paidAmountPaise: 0,
        },
        {
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          paidAmountPaise: 100_000,
        },
      ],
    });
    expect(estimate?.paise).toBe(100_000);
    expect(estimate?.streams[0]?.cadenceDays).toBe(7);
    expect(estimate?.streams[0]?.cadenceDays).not.toBe(14);
    expect(estimate?.nextDate).toBe("2026-11-18");
  });

  it("uses settlement lag from cycle end, not a full cadence past an already-closed cycle", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-11-30",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-15",
          to: "2026-11-22",
          paidAmountPaise: 90_000,
          settlementDate: "2026-11-24",
        },
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-22",
          to: "2026-11-29",
          paidAmountPaise: 88_000,
        },
      ],
    });
    expect(estimate?.streams[0]?.cadenceDays).toBe(7);
    expect(estimate?.nextDate).toBe("2026-12-01");
    expect(estimate?.nextDate).not.toBe("2026-12-06");
  });

  it("keeps nextDate on the due day instead of stepping a full cadence ahead", () => {
    const estimate = nextPayoutEstimate({
      today: "2026-12-01",
      cycles: [
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-15",
          to: "2026-11-22",
          paidAmountPaise: 90_000,
          settlementDate: "2026-11-24",
        },
        {
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-11-22",
          to: "2026-11-29",
          paidAmountPaise: 88_000,
        },
      ],
    });
    expect(estimate?.nextDate).toBe("2026-12-01");
    expect(estimate?.nextDate).not.toBe("2026-12-08");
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
      if (row.status === "matched" && row.deltaPaise === 0) expect(row.reason).toBeNull();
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
    expect(screen.nextPayout?.nextDate && screen.nextPayout.nextDate > GOLDEN_MONEY_TODAY).toBe(
      true,
    );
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

describe("rounding tolerance", () => {
  const base = {
    from: "2026-11-02",
    to: "2026-11-09",
    orderCount: 10,
    today: "2026-11-16",
    expectedPaise: 80_000,
  };

  it("matches a 1-paisa delta with a rounding note, never a ₹0 short or over reason", () => {
    const short = checkMoney({ ...base, paidAmountPaise: 79_999 });
    expect(short.status).toBe("matched");
    expect(short.deltaPaise).toBe(-1);
    expect(short.reason).toBe("Matched within ₹1 rounding difference.");
    expect(short.reason).not.toContain("₹0");
    const over = checkMoney({ ...base, paidAmountPaise: 80_001 });
    expect(over.status).toBe("matched");
    expect(over.deltaPaise).toBe(1);
    expect(over.reason).toBe("Matched within ₹1 rounding difference.");
    expect(over.reason).not.toContain("₹0");
  });

  it("treats 100 paise as matched and 101 paise as short_paid or overpaid", () => {
    expect(MATCH_TOLERANCE_PAISE).toBe(100);
    expect(checkMoney({ ...base, paidAmountPaise: 79_900 }).status).toBe("matched");
    expect(checkMoney({ ...base, paidAmountPaise: 80_100 }).status).toBe("matched");
    const short = checkMoney({ ...base, paidAmountPaise: 79_899 });
    expect(short.status).toBe("short_paid");
    expect(short.reason).toBe("Paid is ₹1 less than expected.");
    const over = checkMoney({ ...base, paidAmountPaise: 80_101 });
    expect(over.status).toBe("overpaid");
    expect(over.reason).toBe("Paid is ₹1 more than expected.");
  });
});

describe("negative expected net", () => {
  it("cannot tell when expected is a charge and paid is ₹0, rather than calling it overpaid", () => {
    const result = checkMoney({
      from: "2026-11-02",
      to: "2026-11-09",
      orderCount: 0,
      today: "2026-11-16",
      expectedPaise: -5_000,
      paidAmountPaise: 0,
    });
    expect(result.status).toBe("cannot_tell");
    expect(result.reason).toBe(
      "The expected net is a charge (negative), so a ₹0 payment cannot be checked as overpaid.",
    );
  });
});

describe("12-week leading gaps and anchors", () => {
  it("fills leading missing weeks after the later of 12 weeks ago and the earliest stored cycle", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-16",
      payouts: [
        {
          id: "z-late",
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-09-21",
          to: "2026-09-28",
          expectedPaise: 80_000,
          paidPaise: 80_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
      ],
      earliestStored: [
        { outletId: "outlet-north", platform: "zomato", from: "2026-08-10", to: "2026-08-17" },
      ],
    });
    const leading = weeks.rows.filter(
      (row) => row.kind === "missing" && row.from < "2026-09-21" && row.from >= "2026-08-24",
    );
    expect(leading.length).toBeGreaterThan(0);
    expect(leading.every((row) => row.reason === "The payout file is not in yet.")).toBe(true);
    expect(weeks.rows.some((row) => row.from < "2026-08-10")).toBe(false);
  });

  it("uses an older-than-12-weeks cycle as the anchor even when it is not a window row", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-16",
      payouts: [
        {
          id: "z-old",
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-08-10",
          to: "2026-08-17",
          expectedPaise: 80_000,
          paidPaise: 80_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
        {
          id: "z-late",
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-10-26",
          to: "2026-11-02",
          expectedPaise: 80_000,
          paidPaise: 80_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
      ],
    });
    expect(weeks.rows.some((row) => row.id === "z-old")).toBe(false);
    const leading = weeks.rows.filter(
      (row) => row.kind === "missing" && row.from >= "2026-08-24" && row.from < "2026-10-26",
    );
    expect(leading.length).toBeGreaterThan(0);
  });

  it("writes reasons for a platform with stored history but no cycles in the 12-week window", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-16",
      payouts: [],
      earliestStored: [
        { outletId: "outlet-north", platform: "swiggy", from: "2026-08-10", to: "2026-08-17" },
      ],
    });
    const swiggy = weeks.rows.filter((row) => row.platform === "swiggy");
    expect(swiggy.length).toBeGreaterThan(0);
    expect(swiggy.every((row) => row.kind === "missing")).toBe(true);
    expect(swiggy.every((row) => row.reason)).toBeTruthy();
    expect(weeks.emptyReason).toBeNull();
  });
});

describe("1-day cycle seams", () => {
  it("does not emit a missing week when one cycle ends on 11 Oct and the next starts on 12 Oct", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-16",
      payouts: [
        {
          id: "s1",
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-10-05",
          to: "2026-10-11",
          expectedPaise: 20_000,
          paidPaise: 20_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
        {
          id: "s2",
          outletId: "outlet-north",
          platform: "swiggy",
          from: "2026-10-12",
          to: "2026-10-18",
          expectedPaise: 20_000,
          paidPaise: 20_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
      ],
    });
    const overlaps = weeks.rows.filter(
      (row) => row.kind === "missing" && row.from < "2026-10-18" && row.to > "2026-10-05",
    );
    expect(overlaps).toEqual([]);
    expect(weeks.rows.filter((row) => row.kind === "cycle")).toHaveLength(2);
  });
});

describe("open trailing missing week", () => {
  it("marks the current still-open trailing week as pending_settlement, not a missing file", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-18",
      payouts: [
        {
          id: "z",
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-02",
          to: "2026-11-09",
          expectedPaise: 80_000,
          paidPaise: 80_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
      ],
      earliestStored: [
        { outletId: "outlet-north", platform: "zomato", from: "2026-11-02", to: "2026-11-09" },
      ],
    });
    const open = weeks.rows.find((row) => row.kind === "missing" && row.to > "2026-11-18");
    expect(open?.status).toBe("pending_settlement");
    expect(open?.reason).toBe("This payout window is still open.");
    expect(open?.reason).not.toBe("The payout file is not in yet.");
  });

  it("marks a recently closed trailing week as pending_settlement, and an overdue hole as cannot_tell", () => {
    const weeks = moneyCheckWeeks({
      today: "2026-11-30",
      payouts: [
        {
          id: "z",
          outletId: "outlet-north",
          platform: "zomato",
          from: "2026-11-16",
          to: "2026-11-23",
          expectedPaise: 80_000,
          paidPaise: 80_000,
          deltaPaise: 0,
          status: "matched",
          reason: null,
        },
      ],
      earliestStored: [
        { outletId: "outlet-north", platform: "zomato", from: "2026-10-12", to: "2026-10-19" },
      ],
    });
    const recent = weeks.rows.find((row) => row.kind === "missing" && row.from === "2026-11-23");
    expect(recent?.status).toBe("pending_settlement");
    expect(recent?.reason).toBe(
      "This payout usually settles in a few days. The file is not in yet.",
    );
    const overdue = weeks.rows.find((row) => row.kind === "missing" && row.from === "2026-10-19");
    expect(overdue?.status).toBe("cannot_tell");
    expect(overdue?.reason).toBe("The payout file is not in yet.");
  });
});

describe("moneyWent unallocated reconciliation", () => {
  it("leaves collected GST out of the walk and balances unallocated to expected", () => {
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
      adjustmentPaise: 0,
      grossSalesPaise: 100_000,
      expectedPaise: 80_000,
    });
    expect(lines.find((line) => line.id === "gst")?.label).toBe("GST collected");
    const unallocated = lines.find((line) => line.id === "unallocated")?.paise;
    expect(unallocated).toBe(
      80_000 - (100_000 - 10_000 - 2_000 - 1_000 - 500 - 200 - 3_000 - 1_500 - 400),
    );
    const deducted = 10_000 + 2_000 + 1_000 + 500 + 200 + 3_000 + 1_500 + 400;
    expect(100_000 - deducted - 0 + (unallocated ?? 0)).toBe(80_000);
  });

  it("subtracts deducted GST in the walk to expected", () => {
    const lines = whereMoneyWent({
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
      adjustmentPaise: 0,
      grossSalesPaise: 70_000,
      expectedPaise: 50_000,
    });
    expect(lines.find((line) => line.id === "gst")?.label).toBe("− GST");
    const unallocated = lines.find((line) => line.id === "unallocated")?.paise;
    const deducted = 8_000 + 1_000 + 800 + 200 + 100 + 0 + 500 + 900 + 0;
    expect(70_000 - deducted - 0 + (unallocated ?? 0)).toBe(50_000);
  });

  const consistentCycle = (): PaymentCycle => {
    const commissionPaise = 10_000;
    const feesPaise = 2_000;
    const taxesPaise = 1_000;
    const tdsPaise = 500;
    const tcsPaise = 200;
    const adsPaise = 0;
    const discountsPaise = 1_500;
    const complaintsPaise = 400;
    const grossSalesPaise = 100_000;
    const netPayoutPaise =
      grossSalesPaise -
      commissionPaise -
      feesPaise -
      taxesPaise -
      tdsPaise -
      tcsPaise -
      adsPaise -
      discountsPaise -
      complaintsPaise;
    return {
      id: "north-zomato-2026-11-02",
      outletId: north,
      platform: "zomato",
      from: "2026-11-02",
      to: "2026-11-09",
      orderCount: 10,
      grossSalesPaise,
      netPayoutPaise,
      paidAmountPaise: netPayoutPaise,
      outletName: "North Hall",
      commissionPaise,
      feesPaise,
      taxesPaise,
      tdsPaise,
      tcsPaise,
      adsPaise,
      discountsPaise,
      gstPaise: 1_800,
      gstKind: "collected",
      complaintsPaise,
      settlementStatus: "settled",
      utrLast4: "0201",
    };
  };

  const unallocatedOf = (adjustments: PaymentAdjustment[]) => {
    const cycle = consistentCycle();
    const screen = composeOwnerPayments({
      cycles: [cycle],
      orders: [],
      adjustments,
      selectedId: cycle.id,
      today: "2026-11-16",
    });
    return screen.moneyWent.find((line) => line.id === "unallocated")?.paise ?? null;
  };

  it("keeps unallocated at 0 for a consistent ₹7 other-order-level deduction, not −₹14", () => {
    const paise = unallocatedOf([
      {
        cycleId: "north-zomato-2026-11-02",
        label: "Other order level deductions",
        amountPaise: 700,
      },
    ]);
    expect(paise).toBe(0);
    expect(paise).not.toBe(-1_400);
  });

  it("keeps unallocated at 0 for a consistent −₹7 credit adjustment, not +₹14", () => {
    const paise = unallocatedOf([
      {
        cycleId: "north-zomato-2026-11-02",
        label: "Credit",
        amountPaise: -700,
      },
    ]);
    expect(paise).toBe(0);
    expect(paise).not.toBe(1_400);
  });

  it("counts a ₹30 ads adjustment once so unallocated stays 0, not −₹30", () => {
    const paise = unallocatedOf([
      {
        cycleId: "north-zomato-2026-11-02",
        label: "Ads",
        amountPaise: 3_000,
      },
    ]);
    expect(paise).toBe(0);
    expect(paise).not.toBe(-3_000);
  });
});
