import {
  METRIC_KEYS,
  OwnerMetricsQuerySchema,
  ownerMetricsErrorMessage,
  utcMidnight,
} from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OwnerAdjustmentFact,
  OwnerMetricsInput,
  OwnerOrderFact,
} from "./owner-metrics-assemble.js";
import {
  assembleOwnerMetrics,
  fetchCoverageSpans,
  spreadShares,
  storedHealthDays,
} from "./owner-metrics-assemble.js";

const north = { id: "outlet-north", name: "North" };
const south = { id: "outlet-south", name: "South" };

function query(
  overrides: Partial<OwnerMetricsInput["query"]> & Pick<OwnerMetricsInput["query"], "keys">,
): OwnerMetricsInput["query"] {
  return {
    platform: "zomato",
    from: "2026-01-01",
    to: "2026-01-04",
    basis: "order_date",
    likeForLike: false,
    ...overrides,
    outletIds: overrides.outletIds,
  };
}

function order(overrides: Partial<OwnerOrderFact> = {}): OwnerOrderFact {
  return {
    outletId: north.id,
    platform: "zomato",
    orderDate: "2026-01-01",
    settlementStatus: "settled",
    settlementDate: "2026-01-10",
    utrLast4: "0201",
    category: null,
    customerHash: "hash-a",
    grossSalesPaise: 1000,
    discountPaise: 0,
    commissionPaise: 100,
    platformFeesPaise: 20,
    taxesPaise: 18,
    tdsPaise: 0,
    tcsPaise: 0,
    cvPaise: 1000,
    gstCollectedPaise: 0,
    complaintsCancellationChargesPaise: 0,
    netPayoutPaise: 800,
    paidAmountPaise: null,
    pendingFields: [],
    ...overrides,
  };
}

function adjustment(overrides: Partial<OwnerAdjustmentFact> = {}): OwnerAdjustmentFact {
  return {
    outletId: north.id,
    platform: "zomato",
    type: "Ads",
    bookedCycle: "cycle-north",
    periodFrom: "2026-01-01",
    periodTo: "2026-01-04",
    amountPaise: 100,
    settlementDate: "2026-01-10",
    settlementStatus: "settled",
    ...overrides,
  };
}

function read(overrides: Partial<OwnerMetricsInput> & Pick<OwnerMetricsInput, "query">) {
  return assembleOwnerMetrics({
    today: "2026-02-01",
    outlets: [north],
    facts: [],
    fetches: [],
    history: [],
    orders: [],
    adjustments: [],
    cycles: [],
    ...overrides,
  });
}

describe("owner metrics read", () => {
  it("spreads an adjustment across its own days and leaves the order net alone", () => {
    expect(spreadShares("2026-01-01", "2026-01-04", 100)).toEqual([
      ["2026-01-01", 34],
      ["2026-01-02", 33],
      ["2026-01-03", 33],
    ]);
    const result = read({
      query: query({ keys: ["net_payout_paise"], from: "2026-01-01", to: "2026-01-03" }),
      orders: [order({ netPayoutPaise: 800 })],
      adjustments: [adjustment()],
    });
    expect(result.values.find((value) => value.key === "net_payout_paise")?.value).toBe(800);
    expect(result.adjustments.amountPaise).toBe(67);
    expect(result.adjustments.byDate).toEqual([
      { date: "2026-01-01", amountPaise: 34 },
      { date: "2026-01-02", amountPaise: 33 },
    ]);
    expect(result.gap.adjustmentsPaise).toBe(67);
  });

  it("returns the gap between the order-date and settlement-date views", () => {
    const orders = [
      order({ orderDate: "2025-12-20", settlementDate: "2026-01-10", netPayoutPaise: 400 }),
      order({
        orderDate: "2026-01-10",
        settlementStatus: "pending",
        settlementDate: null,
        netPayoutPaise: 150,
      }),
    ];
    const result = read({
      query: query({
        keys: ["net_payout_paise"],
        basis: "settlement_date",
        from: "2026-01-10",
        to: "2026-01-11",
      }),
      orders,
      adjustments: [
        adjustment({ amountPaise: 90, periodFrom: "2025-12-01", periodTo: "2025-12-02" }),
      ],
    });
    expect(result.values.find((value) => value.key === "net_payout_paise")?.value).toBe(400);
    expect(result.adjustments.amountPaise).toBe(90);
    expect(result.gap).toEqual({
      settledFromEarlierPaise: 400,
      notYetSettledPaise: 150,
      adjustmentsPaise: 90,
    });
    expect(result.settlements).toEqual([
      {
        outletId: north.id,
        platform: "zomato",
        settlementDate: "2026-01-10",
        utrLast4: "0201",
      },
    ]);
  });

  it("marks a month restated when a later fetch replaced a stored day", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-03-01",
        grain: "month",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-15",
          value: 4,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-16",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-02-02",
          value: 1,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-02-03",
        },
      ],
      history: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          from: "2026-01-15",
          to: "2026-01-16",
        },
      ],
    });
    const january = result.series?.find((point) => point.from === "2026-01-01");
    const february = result.series?.find((point) => point.from === "2026-02-01");
    expect(january?.restated).toBe(true);
    expect(january?.values[0]?.restated).toBe(true);
    expect(february?.restated).toBe(false);
    expect(result.values[0]?.restated).toBe(true);
  });

  it("marks provisional days inside the re-fetch window, a pending settlement, and the lag banner", () => {
    const recent = read({
      today: "2026-01-10",
      query: query({ keys: ["delivered_orders"], from: "2026-01-08", to: "2026-01-09" }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-08",
          value: 2,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-09",
        },
      ],
    });
    expect(recent.values[0]?.provisional).toBe(true);
    expect(recent.lagBanner).toBeNull();

    const pending = read({
      query: query({ keys: ["net_payout_paise"], from: "2026-01-01", to: "2026-01-02" }),
      orders: [order({ settlementStatus: "pending", settlementDate: null, netPayoutPaise: 50 })],
    });
    expect(pending.values[0]?.provisional).toBe(true);
    expect(pending.gap.notYetSettledPaise).toBe(50);

    const lagged = read({
      today: "2026-01-03",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-03",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "swiggy",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 3,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "swiggy",
          key: "lag_banner",
          date: "2026-01-02",
          value: null,
          valueBoolean: true,
          granularity: "day",
          periodEnd: "2026-01-03",
        },
      ],
    });
    expect(lagged.lagBanner).toBe(true);
    expect(lagged.values[0]?.provisional).toBe(true);
  });

  it("reports a missing business-report period as uncovered", () => {
    const spans = fetchCoverageSpans("2026-10-01", "2026-10-04", [
      { start: "2026-10-02", end: "2026-10-03" },
    ]);
    expect(spans).toEqual([
      { from: "2026-10-01", to: "2026-10-02" },
      { from: "2026-10-03", to: "2026-10-04" },
    ]);
    const result = read({
      query: query({ keys: ["delivered_orders"], from: "2026-10-01", to: "2026-10-04" }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-10-01",
          value: 16,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-10-02",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-10-03",
          value: 24,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-10-04",
        },
      ],
      fetches: spans.map((span) => ({
        outletId: north.id,
        platform: "zomato" as const,
        status: "stored",
        from: span.from,
        to: span.to,
      })),
    });
    expect(result.values[0]).toMatchObject({
      value: 40,
      coverageDays: 2,
      expectedDays: 3,
      missingDates: ["2026-10-02"],
    });
    expect(result.outlets[0]?.partialDates).toEqual(["2026-10-02"]);
    expect(result.note).toContain("North has no data on 2026-10-02");
  });

  it("counts a fetch gap as missing and does not turn it into zero", () => {
    const result = read({
      query: query({ keys: ["delivered_orders"], from: "2026-01-01", to: "2026-01-04" }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 5,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-02",
          value: 0,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-03",
        },
      ],
      fetches: [
        {
          outletId: north.id,
          platform: "zomato",
          from: "2026-01-01",
          to: "2026-01-03",
          status: "stored",
        },
      ],
    });
    const value = result.values[0];
    expect(value?.value).toBe(5);
    expect(value?.coverageDays).toBe(2);
    expect(value?.expectedDays).toBe(3);
    expect(value?.missingDates).toEqual(["2026-01-03"]);
    expect(result.note).toContain("North has no data on 2026-01-03");
  });

  it("refuses a cross-platform total for a figure that is not combined", () => {
    const result = read({
      query: query({
        platform: "all",
        keys: ["delivered_orders", "discount_paise"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 2,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "swiggy",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 3,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "discount_paise",
          date: "2026-01-01",
          value: 10,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "swiggy",
          key: "discount_paise",
          date: "2026-01-01",
          value: 40,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
    });
    expect(result.values.find((value) => value.key === "delivered_orders")).toMatchObject({
      platform: "all",
      value: 5,
      status: "ok",
    });
    const discounts = result.values.filter((value) => value.key === "discount_paise");
    expect(discounts.map((value) => value.platform).sort()).toEqual(["swiggy", "zomato"]);
    expect(discounts.find((value) => value.platform === "all")).toBeUndefined();
    expect(
      result.values.some(
        (value) => value.reason === "This figure is not combined across platforms.",
      ),
    ).toBe(false);
  });

  it("limits a like-for-like total to outlets that cover every day", () => {
    const facts = [
      {
        outletId: north.id,
        platform: "zomato" as const,
        key: "delivered_orders",
        date: "2026-01-01",
        value: 2,
        valueBoolean: null,
        granularity: "day",
        periodEnd: "2026-01-02",
      },
      {
        outletId: north.id,
        platform: "zomato" as const,
        key: "delivered_orders",
        date: "2026-01-02",
        value: 3,
        valueBoolean: null,
        granularity: "day",
        periodEnd: "2026-01-03",
      },
      {
        outletId: south.id,
        platform: "zomato" as const,
        key: "delivered_orders",
        date: "2026-01-02",
        value: 9,
        valueBoolean: null,
        granularity: "day",
        periodEnd: "2026-01-03",
      },
    ];
    const open = read({
      outlets: [north, south],
      query: query({ keys: ["delivered_orders"], from: "2026-01-01", to: "2026-01-03" }),
      facts,
    });
    expect(open.values[0]?.value).toBe(14);
    expect(open.note).toContain("South has no data on 2026-01-01");
    expect(open.outlets.find((outlet) => outlet.id === south.id)?.included).toBe(true);

    const matched = read({
      outlets: [north, south],
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-03",
        likeForLike: true,
      }),
      facts,
    });
    expect(matched.values[0]?.value).toBe(5);
    expect(matched.outlets.find((outlet) => outlet.id === south.id)?.included).toBe(false);
    expect(matched.note).toContain("The total uses only outlets with data on every day.");
  });

  it("keeps train and Toing inside the Swiggy total and lists them apart", () => {
    const result = read({
      query: query({
        platform: "swiggy",
        keys: ["payout_orders", "net_payout_paise"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      orders: [
        order({
          platform: "swiggy",
          category: "TRAIN_ORDER",
          netPayoutPaise: 10,
          grossSalesPaise: 30,
        }),
        order({ platform: "swiggy", category: "Toing", netPayoutPaise: 15, grossSalesPaise: 40 }),
        order({ platform: "swiggy", category: null, netPayoutPaise: 20, grossSalesPaise: 50 }),
      ],
    });
    expect(result.values.find((value) => value.key === "payout_orders")?.value).toBe(3);
    expect(result.values.find((value) => value.key === "net_payout_paise")?.value).toBe(45);
    expect(result.categories).toEqual([
      { platform: "swiggy", category: "other", orders: 1, grossSalesPaise: 50, netPayoutPaise: 20 },
      { platform: "swiggy", category: "toing", orders: 1, grossSalesPaise: 40, netPayoutPaise: 15 },
      { platform: "swiggy", category: "train", orders: 1, grossSalesPaise: 30, netPayoutPaise: 10 },
    ]);
  });

  it("rejects a range over 400 days, more than 100 keys, and a bad date in a sentence", () => {
    const longRange = OwnerMetricsQuerySchema.safeParse({
      platform: "all",
      from: "2025-01-01",
      to: "2026-02-06",
      keys: ["delivered_orders"],
      basis: "order_date",
      likeForLike: false,
    });
    expect(longRange.success).toBe(false);
    if (!longRange.success) {
      expect(ownerMetricsErrorMessage(longRange.error)).toBe(
        "A date range can be at most 400 days.",
      );
    }

    const tooMany = OwnerMetricsQuerySchema.safeParse({
      platform: "zomato",
      from: "2026-01-01",
      to: "2026-01-02",
      keys: [...METRIC_KEYS, ...METRIC_KEYS.slice(0, 40)],
      basis: "order_date",
      likeForLike: false,
    });
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) {
      expect(ownerMetricsErrorMessage(tooMany.error)).toBe("Send at most 100 metric keys.");
    }

    const backwards = OwnerMetricsQuerySchema.safeParse({
      platform: "zomato",
      from: "2026-01-05",
      to: "2026-01-05",
      keys: ["delivered_orders"],
      basis: "order_date",
      likeForLike: false,
    });
    expect(backwards.success).toBe(false);
    if (!backwards.success) {
      expect(ownerMetricsErrorMessage(backwards.error)).toBe("to must be after from.");
    }

    const unknown = OwnerMetricsQuerySchema.safeParse({
      platform: "zomato",
      from: "2026-01-01",
      to: "2026-01-02",
      keys: ["orders"],
      basis: "order_date",
      likeForLike: false,
    });
    expect(unknown.success).toBe(false);
    if (!unknown.success) {
      expect(ownerMetricsErrorMessage(unknown.error)).toBe('Unknown metric key "orders".');
    }
  });

  it("keeps another outlet's sales when only one outlet has a payout file", () => {
    const result = read({
      outlets: [north, south],
      query: query({
        keys: ["gross_sales_paise"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "gross_sales_paise",
          date: "2026-01-01",
          value: 5000,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: south.id,
          platform: "zomato",
          key: "gross_sales_paise",
          date: "2026-01-01",
          value: 2000,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
      orders: [order({ outletId: north.id, grossSalesPaise: 1000, orderDate: "2026-01-01" })],
    });
    expect(result.values.find((value) => value.key === "gross_sales_paise")?.value).toBe(3000);
  });

  it("marks a ratio restated when one of its parts was replaced", () => {
    const result = read({
      query: query({
        keys: ["effective_discount_pct"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "discount_paise",
          date: "2026-01-01",
          value: 10,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "gross_sales_paise",
          date: "2026-01-01",
          value: 100,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
      history: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "discount_paise",
          from: "2026-01-01",
          to: "2026-01-02",
        },
      ],
    });
    expect(result.values[0]?.restated).toBe(true);
  });

  it("averages online percentage across outlets instead of adding the percentages", () => {
    const day = (outletId: string, value: number) => ({
      outletId,
      platform: "zomato" as const,
      key: "online_pct",
      date: "2026-01-01",
      value,
      valueBoolean: null,
      granularity: "day",
      periodEnd: "2026-01-02",
    });
    const result = read({
      outlets: [north, south],
      query: query({ keys: ["online_pct"], from: "2026-01-01", to: "2026-01-02" }),
      facts: [day(north.id, 80), day(south.id, 90)],
    });
    expect(result.values.find((value) => value.key === "online_pct")?.value).toBe(85);
  });

  it("leaves a pending payout amount out of the total and marks the day updating", () => {
    const result = read({
      query: query({
        keys: ["commission_paise"],
        platform: "swiggy",
        from: "2026-01-01",
        to: "2026-01-03",
      }),
      orders: [
        order({
          platform: "swiggy",
          orderDate: "2026-01-01",
          commissionPaise: 0,
          pendingFields: ["commissionPaise"],
        }),
        order({ platform: "swiggy", orderDate: "2026-01-02", commissionPaise: 50 }),
      ],
    });
    expect(result.values.find((value) => value.key === "commission_paise")).toMatchObject({
      status: "updating",
      value: 50,
      updatingDates: ["2026-01-01"],
    });
  });

  it("marks a derived total updating when one of its inputs is still pending", () => {
    const day = (date: string, key: string, value: number | null, state?: "pending_label") => ({
      outletId: north.id,
      platform: "swiggy" as const,
      key,
      date,
      value,
      valueBoolean: null,
      state,
      granularity: "day",
      periodEnd: date === "2026-01-01" ? "2026-01-02" : "2026-01-03",
    });
    const result = read({
      query: query({
        keys: ["gross_aov_paise"],
        platform: "swiggy",
        from: "2026-01-01",
        to: "2026-01-03",
      }),
      facts: [
        day("2026-01-01", "gross_sales_paise", 1000),
        day("2026-01-01", "delivered_orders", 2),
        day("2026-01-02", "gross_sales_paise", 1000),
        day("2026-01-02", "delivered_orders", null, "pending_label"),
      ],
    });
    expect(result.values.find((value) => value.key === "gross_aov_paise")).toMatchObject({
      status: "updating",
      value: 500,
      updatingDates: ["2026-01-02"],
    });
  });
  it("uses stored data-health rows so a missing or late day is never shown as zero", () => {
    const result = read({
      today: "2026-11-29",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-11-27",
        to: "2026-11-29",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "swiggy",
          key: "delivered_orders",
          date: "2026-11-27",
          value: 4,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-11-28",
        },
      ],
      fetches: [
        {
          outletId: north.id,
          platform: "swiggy",
          from: "2026-11-27",
          to: "2026-11-28",
          status: "stored",
        },
      ],
      healthDays: [
        {
          outletId: north.id,
          platform: "swiggy",
          date: "2026-11-27",
          status: "restated",
          lagBanner: false,
        },
        {
          outletId: north.id,
          platform: "swiggy",
          date: "2026-11-28",
          status: "late",
          lagBanner: true,
        },
      ],
    });
    expect(result.lagBanner).toBe(true);
    expect(result.values[0]?.restated).toBe(true);
    expect(result.values[0]?.value).toBe(4);
    expect(result.values[0]?.missingDates).toContain("2026-11-28");
    expect(result.values[0]?.value).not.toBe(0);
  });

  it("reads stored data_health_days rows into assemble through the owner-metrics mapper", () => {
    const healthDays = storedHealthDays([
      {
        outletId: north.id,
        platform: "swiggy",
        date: utcMidnight("2026-11-27"),
        status: "restated",
        lagBanner: false,
      },
      {
        outletId: north.id,
        platform: "swiggy",
        date: utcMidnight("2026-11-28"),
        status: "late",
        lagBanner: true,
      },
    ]);
    const result = read({
      today: "2026-11-29",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-11-27",
        to: "2026-11-29",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "swiggy",
          key: "delivered_orders",
          date: "2026-11-27",
          value: 4,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-11-28",
        },
      ],
      fetches: [
        {
          outletId: north.id,
          platform: "swiggy",
          from: "2026-11-27",
          to: "2026-11-28",
          status: "stored",
        },
      ],
      healthDays,
    });
    expect(healthDays.map((row) => [row.date, row.status])).toEqual([
      ["2026-11-27", "restated"],
      ["2026-11-28", "late"],
    ]);
    expect(result.lagBanner).toBe(true);
    expect(result.values[0]?.restated).toBe(true);
    expect(result.values[0]?.missingDates).toContain("2026-11-28");
    expect(result.values[0]?.value).toBe(4);
    expect(result.values[0]?.value).not.toBe(0);
  });

  it("welcomes a restaurant that has no history yet with nulls, not zeros", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders", "ops_sales_paise"],
        from: "2026-11-01",
        to: "2026-11-08",
      }),
    });
    expect(result.values.length).toBeGreaterThan(0);
    for (const value of result.values) {
      expect(value.value).toBeNull();
      expect(value.health).toBe("empty");
      expect(value.value).not.toBe(0);
    }
  });

  it("leaves an inactive outlet out of the default total", () => {
    const result = assembleOwnerMetrics({
      today: "2026-02-01",
      outlets: [
        { id: "outlet-north", name: "North" },
        { id: "outlet-closed", name: "Closed", active: false },
      ],
      facts: [
        {
          outletId: "outlet-north",
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 3,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: "outlet-closed",
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 9,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
      fetches: [],
      history: [],
      orders: [],
      adjustments: [],
      cycles: [],
      query: query({ keys: ["delivered_orders"], from: "2026-01-01", to: "2026-01-02" }),
    });
    expect(result.outlets.map((outlet) => outlet.id)).toEqual(["outlet-north"]);
    expect(result.values[0]?.value).toBe(3);
  });

  it("returns a week-over-week block for the previous equal-length period", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-08",
        to: "2026-01-15",
        compare: "wow",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-08",
          value: 4,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-09",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 2,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
    });
    expect(result.compare).toMatchObject({ kind: "wow", from: "2026-01-01", to: "2026-01-08" });
    expect(result.compare?.values[0]?.value).toBe(2);
    expect(result.values[0]?.value).toBe(4);
  });

  it("does not invent offer orders when they exceed delivered orders", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders", "offer_orders"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      facts: [
        {
          outletId: north.id,
          platform: "zomato",
          key: "delivered_orders",
          date: "2026-01-01",
          value: 4,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
        {
          outletId: north.id,
          platform: "zomato",
          key: "offer_orders",
          date: "2026-01-01",
          value: 9,
          valueBoolean: null,
          granularity: "day",
          periodEnd: "2026-01-02",
        },
      ],
    });
    const offers = result.values.find((value) => value.key === "offer_orders");
    expect(offers?.value).toBeNull();
    expect(offers?.status).toBe("not_available");
    expect(result.values.find((value) => value.key === "delivered_orders")?.value).toBe(4);
  });

  it("passes through offer rows without turning a missing cell into zero", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-02",
        includeOffers: true,
      }),
      offers: [
        {
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "Demo lunch deal",
          offerCode: "DEMO10",
          orders: null,
          discountPaise: 100,
          salesPaise: null,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(result.offers).toHaveLength(1);
    expect(result.offers?.[0]?.orders).toBeNull();
    expect(result.offers?.[0]?.salesPaise).toBeNull();
    expect(result.offers?.[0]?.discountPaise).toBe(100);
  });
});

function dayFact(
  key: string,
  date: string,
  value: number,
  platform: "zomato" | "swiggy" = "zomato",
  outletId = north.id,
) {
  return {
    outletId,
    platform,
    key,
    date,
    value,
    valueBoolean: null as null,
    granularity: "day" as const,
    periodEnd: date.replace(/\d+$/, (day) => String(Number(day) + 1).padStart(2, "0")),
  };
}

describe("stage 2 audit fixes", () => {
  it("drops incomparable funnel days when rebuilding cart-to-orders, leaving 50%", () => {
    const result = read({
      query: query({
        keys: [
          "impressions",
          "menu_opens",
          "cart_builds",
          "placed_orders",
          "impressions_to_menu_pct",
          "menu_to_cart_pct",
          "cart_to_orders_pct",
        ],
        from: "2026-01-01",
        to: "2026-01-03",
      }),
      facts: [
        dayFact("impressions", "2026-01-01", 100),
        dayFact("menu_opens", "2026-01-01", 40),
        dayFact("cart_builds", "2026-01-01", 8),
        dayFact("placed_orders", "2026-01-01", 19),
        dayFact("impressions", "2026-01-02", 200),
        dayFact("menu_opens", "2026-01-02", 80),
        dayFact("cart_builds", "2026-01-02", 40),
        dayFact("placed_orders", "2026-01-02", 20),
      ],
    });
    expect(result.values.find((value) => value.key === "cart_to_orders_pct")?.value).toBe(50);
    // Incomparable 1 Jan (orders > carts) is dropped from all three rates, not only cart-to-orders.
    expect(result.values.find((value) => value.key === "menu_to_cart_pct")?.value).toBe(50);
    expect(result.values.find((value) => value.key === "impressions_to_menu_pct")?.value).toBe(40);
  });

  it("keeps a valid Swiggy funnel day when the same Zomato day is incomparable on a combined read", () => {
    const result = read({
      query: query({
        platform: "all",
        keys: ["cart_builds", "placed_orders", "swiggy_funnel_orders", "cart_to_orders_pct"],
        from: "2026-01-01",
        to: "2026-01-02",
      }),
      facts: [
        dayFact("cart_builds", "2026-01-01", 8, "zomato"),
        dayFact("placed_orders", "2026-01-01", 19, "zomato"),
        dayFact("cart_builds", "2026-01-01", 20, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-01-01", 6, "swiggy"),
      ],
    });
    const swiggy = result.values.find(
      (value) => value.key === "cart_to_orders_pct" && value.platform === "swiggy",
    );
    expect(swiggy?.status).toBe("ok");
    expect(swiggy?.value).toBe(30);
    const zomato = result.values.find(
      (value) => value.key === "cart_to_orders_pct" && value.platform === "zomato",
    );
    expect(zomato?.value).toBeNull();
    expect(zomato?.status).toBe("not_available");
  });

  it("does not rebuild funnel rates on a settlement_date read", () => {
    const result = read({
      query: query({
        keys: ["cart_builds", "placed_orders", "cart_to_orders_pct"],
        from: "2026-01-01",
        to: "2026-01-02",
        basis: "settlement_date",
      }),
      facts: [dayFact("cart_builds", "2026-01-01", 40), dayFact("placed_orders", "2026-01-01", 20)],
    });
    const rate = result.values.find((value) => value.key === "cart_to_orders_pct");
    expect(rate?.value).toBeNull();
    expect(rate?.status).toBe("not_available");
  });

  it("marks a late day with a stored figure complete and keeps trailing unstored days out of the headline", () => {
    const result = read({
      today: "2026-01-10",
      query: query({
        keys: ["delivered_orders", "ops_sales_paise"],
        from: "2026-01-01",
        to: "2026-01-05",
      }),
      facts: [
        dayFact("delivered_orders", "2026-01-01", 4),
        dayFact("ops_sales_paise", "2026-01-01", 40_000),
        dayFact("delivered_orders", "2026-01-02", 5),
        dayFact("ops_sales_paise", "2026-01-02", 50_000),
        dayFact("delivered_orders", "2026-01-03", 6),
        dayFact("ops_sales_paise", "2026-01-03", 60_000),
      ],
      healthDays: [
        {
          outletId: north.id,
          platform: "zomato",
          date: "2026-01-01",
          status: "fresh",
          lagBanner: false,
        },
        {
          outletId: north.id,
          platform: "zomato",
          date: "2026-01-02",
          status: "fresh",
          lagBanner: false,
        },
        {
          outletId: north.id,
          platform: "zomato",
          date: "2026-01-03",
          status: "late",
          lagBanner: true,
        },
        {
          outletId: north.id,
          platform: "zomato",
          date: "2026-01-04",
          status: "late",
          lagBanner: true,
        },
      ],
    });
    expect(result.lastCompleteDay).toBe("2026-01-03");
    expect(result.headline).toMatchObject({
      kind: "last_7_days_with_sales",
      from: "2026-01-01",
      to: "2026-01-04",
      lastCompleteDay: "2026-01-03",
    });
    expect(result.headline?.values.find((value) => value.key === "delivered_orders")?.value).toBe(
      15,
    );
  });

  it("marks a clipped edge week as partial and keeps the running week, cut at today", () => {
    const result = read({
      today: "2026-01-06",
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-12",
        grain: "week_mon_sun",
      }),
      facts: [
        dayFact("delivered_orders", "2026-01-01", 2),
        dayFact("delivered_orders", "2026-01-05", 3),
        dayFact("delivered_orders", "2026-01-08", 4),
      ],
    });
    // 2026-01-01 is Thursday; first bucket is Thu–Sun (4 days). The week starting
    // Monday 5 Jan is still running, so it is kept and cut at today (6 Jan).
    expect(result.series).toEqual([
      expect.objectContaining({
        from: "2026-01-01",
        to: "2026-01-05",
        daysInWeek: 4,
        isPartialWeek: true,
      }),
      expect.objectContaining({
        from: "2026-01-05",
        to: "2026-01-06",
        daysInWeek: 1,
        isPartialWeek: true,
      }),
    ]);
  });

  it("keeps the current running week, cut at the query end, so the columns cover the window", () => {
    const result = read({
      today: "2026-01-07",
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-07",
        grain: "week_mon_sun",
      }),
      facts: [
        dayFact("delivered_orders", "2026-01-01", 2),
        dayFact("delivered_orders", "2026-01-05", 3),
        dayFact("delivered_orders", "2026-01-06", 4),
      ],
    });
    expect(result.series).toEqual([
      expect.objectContaining({ from: "2026-01-01", to: "2026-01-05", isPartialWeek: true }),
      expect.objectContaining({
        from: "2026-01-05",
        to: "2026-01-07",
        daysInWeek: 2,
        isPartialWeek: true,
      }),
    ]);
    // The columns add up to the figure the cards show for the whole window.
    const columns = (result.series ?? []).reduce((sum, point) => {
      const orders = point.values.find((value) => value.key === "delivered_orders");
      return sum + (orders?.value ?? 0);
    }, 0);
    const card = result.values.find((value) => value.key === "delivered_orders");
    expect(columns).toBe(9);
    expect(card?.value).toBe(columns);
  });

  it("gives no change figure, not the whole figure, when the comparison period has no data", () => {
    const result = read({
      today: "2026-03-01",
      query: query({
        keys: ["delivered_orders"],
        from: "2026-02-01",
        to: "2026-03-01",
        compare: "mom",
      }),
      facts: [dayFact("delivered_orders", "2026-02-10", 40)],
    });
    const delta = result.compare?.deltas.find((item) => item.key === "delivered_orders");
    expect(delta).toBeDefined();
    expect(delta?.current).toBe(40);
    expect(delta?.comparison).toBeNull();
    expect(delta?.delta).toBeNull();
    expect(delta?.deltaPct).toBeNull();
    expect(delta?.contribution).toBeNull();
  });

  it("rejects impossible offer-row order counts as not_available", () => {
    const base = {
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-02",
        includeOffers: true,
      }),
      facts: [dayFact("delivered_orders", "2026-01-01", 4)],
    };
    const fractional = read({
      ...base,
      offers: [
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "Demo lunch deal",
          offerCode: "DEMO10",
          orders: 999.5,
          discountPaise: 100,
          salesPaise: 1_000,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(fractional.offers?.[0]?.orders).toBeNull();
    expect(fractional.offers?.[0]?.status).toBe("not_available");

    const overflow = read({
      ...base,
      offers: [
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "Demo lunch deal",
          offerCode: "DEMO10",
          orders: 9,
          discountPaise: 100,
          salesPaise: 1_000,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(overflow.offers?.[0]?.orders).toBeNull();
    expect(overflow.offers?.[0]?.status).toBe("not_available");

    const negative = read({
      ...base,
      offers: [
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "Demo lunch deal",
          offerCode: "DEMO10",
          orders: -2,
          discountPaise: 100,
          salesPaise: 1_000,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(negative.offers?.[0]?.orders).toBeNull();
    expect(negative.offers?.[0]?.status).toBe("not_available");
  });

  it("slices offer rows to the requested window when a comparison load is present", () => {
    const result = read({
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-08",
        to: "2026-01-15",
        compare: "wow",
        includeOffers: true,
      }),
      facts: [
        dayFact("delivered_orders", "2026-01-08", 4),
        dayFact("delivered_orders", "2026-01-01", 2),
      ],
      offers: [
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-08",
          offerName: "Prior week deal",
          offerCode: "OLD",
          orders: 1,
          discountPaise: 10,
          salesPaise: 100,
          source: "zomato_track_offers",
        },
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-08",
          periodEnd: "2026-01-15",
          offerName: "This week deal",
          offerCode: "NEW",
          orders: 2,
          discountPaise: 20,
          salesPaise: 200,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(result.offers).toHaveLength(1);
    expect(result.offers?.[0]?.offerCode).toBe("NEW");
    expect(result.offers?.[0]?.outletId).toBe(north.id);
  });

  it("includes outletId on each returned offer row for a multi-outlet read", () => {
    const result = read({
      outlets: [north, south],
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-01",
        to: "2026-01-02",
        includeOffers: true,
      }),
      facts: [
        dayFact("delivered_orders", "2026-01-01", 4, "zomato", north.id),
        dayFact("delivered_orders", "2026-01-01", 3, "zomato", south.id),
      ],
      offers: [
        {
          outletId: north.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "North deal",
          offerCode: "N1",
          orders: 1,
          discountPaise: 10,
          salesPaise: 100,
          source: "zomato_track_offers",
        },
        {
          outletId: south.id,
          platform: "zomato",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-02",
          offerName: "South deal",
          offerCode: "S1",
          orders: 1,
          discountPaise: 10,
          salesPaise: 100,
          source: "zomato_track_offers",
        },
      ],
    });
    expect(result.offers?.map((row) => row.outletId).sort()).toEqual([north.id, south.id]);
  });
});

describe("stage 2 real-data lag banner and funnel rates", () => {
  it("computes lagBanner from the window even when data_health_days is empty", () => {
    const emptyHealth = {
      facts: [
        dayFact("delivered_orders", "2026-11-27", 10, "swiggy"),
      ] as OwnerMetricsInput["facts"],
      healthDays: [],
    };

    const zomato = read({
      today: "2026-11-30",
      query: query({
        platform: "zomato",
        keys: ["delivered_orders"],
        from: "2026-11-24",
        to: "2026-12-01",
      }),
      ...emptyHealth,
    });
    expect(zomato.lagBanner).toBeNull();

    const inside = read({
      today: "2026-11-30",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-11-24",
        to: "2026-12-01",
      }),
      ...emptyHealth,
    });
    expect(inside.lagBanner).toBe(true);

    const allInside = read({
      today: "2026-11-30",
      query: query({
        platform: "all",
        keys: ["delivered_orders"],
        from: "2026-11-24",
        to: "2026-12-01",
      }),
      ...emptyHealth,
    });
    expect(allInside.lagBanner).toBe(true);

    const older = read({
      today: "2026-11-30",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-11-01",
        to: "2026-11-08",
      }),
      facts: [dayFact("delivered_orders", "2026-11-07", 8, "swiggy")],
      healthDays: [],
    });
    expect(older.lagBanner).toBe(false);
  });

  it("excludes a delivered Swiggy day with zero carts from all three funnel rates", () => {
    const result = read({
      today: "2026-11-30",
      query: query({
        platform: "swiggy",
        keys: [
          "impressions",
          "menu_opens",
          "cart_builds",
          "swiggy_funnel_orders",
          "delivered_orders",
          "impressions_to_menu_pct",
          "menu_to_cart_pct",
          "cart_to_orders_pct",
        ],
        from: "2026-11-26",
        to: "2026-11-29",
      }),
      facts: [
        dayFact("impressions", "2026-11-26", 1000, "swiggy"),
        dayFact("menu_opens", "2026-11-26", 80, "swiggy"),
        dayFact("cart_builds", "2026-11-26", 40, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-11-26", 20, "swiggy"),
        dayFact("delivered_orders", "2026-11-26", 18, "swiggy"),
        dayFact("impressions", "2026-11-27", 500, "swiggy"),
        dayFact("menu_opens", "2026-11-27", 200, "swiggy"),
        dayFact("cart_builds", "2026-11-27", 0, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-11-27", 0, "swiggy"),
        dayFact("delivered_orders", "2026-11-27", 20, "swiggy"),
        dayFact("impressions", "2026-11-28", 400, "swiggy"),
        dayFact("menu_opens", "2026-11-28", 100, "swiggy"),
        dayFact("cart_builds", "2026-11-28", 0, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-11-28", 0, "swiggy"),
        dayFact("delivered_orders", "2026-11-28", 25, "swiggy"),
      ],
    });
    expect(result.values.find((value) => value.key === "impressions_to_menu_pct")?.value).toBe(8);
    expect(result.values.find((value) => value.key === "menu_to_cart_pct")?.value).toBe(50);
    expect(result.values.find((value) => value.key === "cart_to_orders_pct")?.value).toBe(50);
  });

  it("keeps a genuine zero-order quiet day in impressions-to-menu and menu-to-cart rates", () => {
    const result = read({
      today: "2026-11-30",
      query: query({
        platform: "swiggy",
        keys: ["impressions_to_menu_pct", "menu_to_cart_pct", "cart_to_orders_pct"],
        from: "2026-11-25",
        to: "2026-11-27",
      }),
      facts: [
        dayFact("impressions", "2026-11-25", 500, "swiggy"),
        dayFact("menu_opens", "2026-11-25", 50, "swiggy"),
        dayFact("cart_builds", "2026-11-25", 0, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-11-25", 0, "swiggy"),
        dayFact("delivered_orders", "2026-11-25", 0, "swiggy"),
        dayFact("impressions", "2026-11-26", 1000, "swiggy"),
        dayFact("menu_opens", "2026-11-26", 80, "swiggy"),
        dayFact("cart_builds", "2026-11-26", 40, "swiggy"),
        dayFact("swiggy_funnel_orders", "2026-11-26", 20, "swiggy"),
        dayFact("delivered_orders", "2026-11-26", 18, "swiggy"),
      ],
    });
    expect(
      result.values.find((value) => value.key === "impressions_to_menu_pct")?.value,
    ).toBeCloseTo((130 / 1500) * 100);
    expect(result.values.find((value) => value.key === "menu_to_cart_pct")?.value).toBeCloseTo(
      (40 / 130) * 100,
    );
    expect(result.values.find((value) => value.key === "impressions_to_menu_pct")?.value).not.toBe(
      8,
    );
  });

  it("ignores data_health_days rows marked missing when finding the latest stored Swiggy day", () => {
    const result = read({
      today: "2026-11-30",
      query: query({
        platform: "swiggy",
        keys: ["delivered_orders"],
        from: "2026-11-20",
        to: "2026-11-29",
      }),
      facts: [dayFact("delivered_orders", "2026-11-20", 8, "swiggy")],
      healthDays: [
        {
          outletId: north.id,
          platform: "swiggy",
          date: "2026-11-28",
          status: "missing",
          lagBanner: false,
        },
      ],
    });
    expect(result.lagBanner).toBe(true);
  });
});
