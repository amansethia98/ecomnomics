import { describe, expect, it } from "vitest";
import type {
  OwnerAdjustmentFact,
  OwnerCycleFact,
  OwnerEstimateFact,
  OwnerMetricFact,
  OwnerMetricsInput,
} from "./owner-metrics-assemble.js";
import { assembleOwnerMetrics, ownerMetricLoadKeys } from "./owner-metrics-assemble.js";

const north = { id: "outlet-north", name: "North" };
const south = { id: "outlet-south", name: "South" };

function query(
  overrides: Partial<OwnerMetricsInput["query"]> & Pick<OwnerMetricsInput["query"], "keys">,
): OwnerMetricsInput["query"] {
  return {
    platform: "zomato",
    from: "2026-01-05",
    to: "2026-01-12",
    basis: "order_date",
    likeForLike: false,
    ...overrides,
    keys: overrides.keys,
  };
}

function fact(
  outletId: string,
  key: string,
  date: string,
  value: number,
  platform: "zomato" | "swiggy" = "zomato",
  extra: Partial<OwnerMetricFact> = {},
): OwnerMetricFact {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return {
    outletId,
    platform,
    key,
    date,
    value,
    valueBoolean: null,
    granularity: "day",
    periodEnd: next.toISOString().slice(0, 10),
    ...extra,
  };
}

function cycle(overrides: Partial<OwnerCycleFact> = {}): OwnerCycleFact {
  return {
    outletId: north.id,
    platform: "zomato",
    cycleId: "cycle-north",
    from: "2026-01-05",
    to: "2026-01-12",
    settlementStatus: "settled",
    settlementDate: "2026-01-14",
    utrLast4: "0201",
    netPayoutPaise: 80_000,
    orderCount: 10,
    pendingFields: [],
    platformNetPayoutPaise: 80_000,
    paidAmountPaise: 80_000,
    ...overrides,
  };
}

function adjustment(overrides: Partial<OwnerAdjustmentFact> = {}): OwnerAdjustmentFact {
  return {
    outletId: north.id,
    platform: "zomato",
    type: "Ads",
    bookedCycle: "cycle-north",
    periodFrom: "2026-01-05",
    periodTo: "2026-01-12",
    amountPaise: 1_000,
    settlementDate: "2026-01-14",
    settlementStatus: "settled",
    ...overrides,
  };
}

function estimate(overrides: Partial<OwnerEstimateFact> = {}): OwnerEstimateFact {
  return {
    outletId: north.id,
    platform: "swiggy",
    asOf: "2026-12-02",
    channel: "all",
    weekStart: "2026-12-01",
    weekEnd: "2026-12-05",
    netPayoutPaise: 50_000,
    expectedPayoutDate: "2026-12-09",
    status: "Pending",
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
    estimates: [],
    healthDays: [],
    ...overrides,
  });
}

function metricValue(
  result: ReturnType<typeof assembleOwnerMetrics>,
  key: string,
  platform?: string,
) {
  return result.values.find(
    (value) => value.key === key && (platform == null || value.platform === platform),
  );
}

const moneyKeys = ["expected_payout_paise", "payout_delta_paise", "payout_status"] as const;

describe("owner metrics money-check keys", () => {
  it("treats 100 paise short as matched and 101 paise short as short_paid", () => {
    const matched = read({
      cycles: [cycle({ paidAmountPaise: 79_900 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(matched, "expected_payout_paise")?.value).toBe(80_000);
    expect(metricValue(matched, "payout_delta_paise")?.value).toBe(-100);
    expect(metricValue(matched, "payout_status")?.code).toBe("matched");
    expect(metricValue(matched, "payout_status")?.status).toBe("ok");

    const short = read({
      cycles: [cycle({ paidAmountPaise: 79_899 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(short, "payout_delta_paise")?.value).toBe(-101);
    expect(metricValue(short, "payout_status")?.code).toBe("short_paid");
    expect(metricValue(short, "payout_status")?.reason).toMatch(/less than expected/);
  });

  it("flags overpaid when paid is more than 100 paise above expected", () => {
    const result = read({
      cycles: [cycle({ paidAmountPaise: 80_200 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "payout_status")?.code).toBe("overpaid");
    expect(metricValue(result, "payout_delta_paise")?.value).toBe(200);
  });

  it("does not flag a pending cycle that stored paid as 0", () => {
    const result = read({
      cycles: [cycle({ settlementStatus: "pending", paidAmountPaise: 0, settlementDate: null })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "payout_status")?.code).toBe("pending_settlement");
    expect(metricValue(result, "payout_delta_paise")?.status).toBe("not_available");
    expect(metricValue(result, "expected_payout_paise")?.value).toBe(80_000);
  });

  it("treats an unsettled status as pending, never short", () => {
    const result = read({
      cycles: [cycle({ settlementStatus: "unsettled", paidAmountPaise: 1 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "payout_status")?.code).toBe("pending_settlement");
    expect(metricValue(result, "payout_delta_paise")?.status).toBe("not_available");
  });

  it("cannot tell when paid is missing on a settled cycle", () => {
    const result = read({
      cycles: [cycle({ paidAmountPaise: null })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "payout_status")?.code).toBe("cannot_tell");
    expect(metricValue(result, "payout_delta_paise")?.status).toBe("not_available");
  });

  it("cannot tell when the file net is missing", () => {
    const result = read({
      cycles: [cycle({ netPayoutPaise: null, paidAmountPaise: 80_000 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "expected_payout_paise")?.status).toBe("not_available");
    expect(metricValue(result, "payout_status")?.code).toBe("cannot_tell");
  });

  it("keeps a still-open cycle pending and does not invent a daily slice", () => {
    const result = read({
      today: "2026-01-08",
      cycles: [cycle({ from: "2026-01-05", to: "2026-01-12", settlementStatus: "pending" })],
      query: query({ from: "2026-01-07", to: "2026-01-08", keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "payout_status")?.code).toBe("pending_settlement");
    expect(metricValue(result, "expected_payout_paise")?.value).toBe(80_000);
    expect(metricValue(result, "expected_payout_paise")?.reason).toMatch(/partly inside/);
  });

  it("subtracts adjustment rows once when computing expected", () => {
    const result = read({
      cycles: [cycle({ paidAmountPaise: 79_000 })],
      adjustments: [adjustment({ amountPaise: 1_000 })],
      query: query({ keys: [...moneyKeys] }),
    });
    expect(metricValue(result, "expected_payout_paise")?.value).toBe(79_000);
    expect(metricValue(result, "payout_status")?.code).toBe("matched");
  });

  it("sums expected and deltas across two outlets, and rolls up status", () => {
    const result = read({
      outlets: [north, south],
      cycles: [
        cycle({
          outletId: north.id,
          cycleId: "n",
          paidAmountPaise: 79_000,
        }),
        cycle({
          outletId: south.id,
          cycleId: "s",
          paidAmountPaise: 79_000,
        }),
      ],
      query: query({ keys: [...moneyKeys], breakdown: ["outlet"] }),
    });
    expect(metricValue(result, "expected_payout_paise")?.value).toBe(160_000);
    expect(metricValue(result, "payout_delta_paise")?.value).toBe(-2_000);
    expect(metricValue(result, "payout_status")?.status).toBe("not_available");
    const rows = (result.breakdown ?? []).filter((row) => row.outletId);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.values.find((value) => value.key === "payout_status")?.code).toBe("short_paid");
      expect(
        row.compare?.find((delta) => delta.key === "payout_status")?.contribution ?? null,
      ).toBeNull();
    }
  });

  it("returns empty money rows when the scope has no outlets", () => {
    const result = read({
      outlets: [],
      cycles: [cycle()],
      query: query({ keys: [...moneyKeys], outletIds: ["missing-none"] }),
    });
    // empty named scope with no matching outlets: no values or not_available
    expect(result.outlets.filter((outlet) => outlet.included)).toHaveLength(0);
  });

  it("gives money-key contributions only for summable expected and delta", () => {
    // A window with no earlier cycle is not a change from zero.
    const none = read({
      cycles: [cycle({ paidAmountPaise: 79_000 })],
      query: query({
        keys: [...moneyKeys],
        compare: "previous_period",
        breakdown: ["outlet"],
      }),
    });
    const empty = none.compare?.deltas ?? [];
    expect(empty.find((delta) => delta.key === "expected_payout_paise")?.comparison).toBeNull();
    expect(empty.find((delta) => delta.key === "expected_payout_paise")?.delta).toBeNull();
    expect(empty.find((delta) => delta.key === "expected_payout_paise")?.contribution).toBeNull();
    expect(empty.find((delta) => delta.key === "payout_delta_paise")?.contribution).toBeNull();

    const result = read({
      cycles: [
        cycle({
          cycleId: "prev",
          from: "2025-12-29",
          to: "2026-01-05",
          netPayoutPaise: 70_000,
          platformNetPayoutPaise: 70_000,
          paidAmountPaise: 70_000,
        }),
        cycle({ paidAmountPaise: 79_000 }),
      ],
      query: query({
        keys: [...moneyKeys],
        compare: "previous_period",
        breakdown: ["outlet"],
      }),
    });
    const deltas = result.compare?.deltas ?? [];
    expect(deltas.find((delta) => delta.key === "expected_payout_paise")?.contribution).toBe(
      10_000,
    );
    expect(deltas.find((delta) => delta.key === "payout_delta_paise")?.contribution).toBe(-1_000);
    expect(deltas.find((delta) => delta.key === "payout_status")?.contribution).toBeNull();
  });
});

describe("next_payout_estimate_paise", () => {
  const estimateQuery = query({
    platform: "swiggy",
    from: "2026-12-01",
    to: "2026-12-06",
    keys: ["next_payout_estimate_paise"],
  });

  it("uses channel all and never adds all + swiggy + toing", () => {
    const result = read({
      query: estimateQuery,
      estimates: [
        estimate({ channel: "all", netPayoutPaise: 50_000 }),
        estimate({ channel: "swiggy", netPayoutPaise: 30_000 }),
        estimate({ channel: "toing", netPayoutPaise: 20_000 }),
      ],
    });
    expect(metricValue(result, "next_payout_estimate_paise")?.value).toBe(50_000);
    expect(metricValue(result, "next_payout_estimate_paise")?.kind).toBe("snapshot_latest");
    expect(metricValue(result, "next_payout_estimate_paise")?.accuracy).toBe("approx");
    expect(metricValue(result, "next_payout_estimate_paise")?.reason).toMatch(/estimate/);
  });

  it("sums channels only when all is missing", () => {
    const result = read({
      query: estimateQuery,
      estimates: [
        estimate({ channel: "swiggy", netPayoutPaise: 30_000 }),
        estimate({ channel: "toing", netPayoutPaise: 20_000 }),
      ],
    });
    expect(metricValue(result, "next_payout_estimate_paise")?.value).toBe(50_000);
  });

  it("hides the estimate once a settled cycle covers the week, but not an adjacent cycle", () => {
    const hidden = read({
      query: estimateQuery,
      estimates: [estimate()],
      cycles: [
        cycle({
          platform: "swiggy",
          from: "2026-12-01",
          to: "2026-12-06",
          settlementStatus: "settled",
        }),
      ],
    });
    expect(metricValue(hidden, "next_payout_estimate_paise")?.status).toBe("not_available");
    expect(metricValue(hidden, "next_payout_estimate_paise")?.reason).toMatch(
      /replaced this estimate/,
    );

    const adjacent = read({
      query: estimateQuery,
      estimates: [estimate()],
      cycles: [
        cycle({
          platform: "swiggy",
          from: "2026-11-24",
          to: "2026-12-01",
          settlementStatus: "settled",
        }),
      ],
    });
    expect(metricValue(adjacent, "next_payout_estimate_paise")?.value).toBe(50_000);
  });

  it("uses the newest asOf for a week and ignores an older snapshot", () => {
    const result = read({
      query: estimateQuery,
      estimates: [
        estimate({ asOf: "2026-12-01", netPayoutPaise: 10_000 }),
        estimate({ asOf: "2026-12-02", netPayoutPaise: 50_000 }),
      ],
    });
    expect(metricValue(result, "next_payout_estimate_paise")?.value).toBe(50_000);
  });

  it("is not_available on Zomato", () => {
    const result = read({
      query: query({ platform: "zomato", keys: ["next_payout_estimate_paise"] }),
      estimates: [estimate()],
    });
    expect(metricValue(result, "next_payout_estimate_paise")?.status).toBe("not_available");
    expect(metricValue(result, "next_payout_estimate_paise")?.reason).toMatch(
      /not published for Zomato/,
    );
  });

  it("does not contribute to a compare total", () => {
    const result = read({
      query: {
        ...estimateQuery,
        compare: "previous_period",
        breakdown: ["outlet"],
      },
      estimates: [estimate()],
    });
    expect(
      result.compare?.deltas.find((delta) => delta.key === "next_payout_estimate_paise")
        ?.contribution,
    ).toBeNull();
  });
});

describe("offline_time_minutes", () => {
  it("converts a single Zomato day of 2 hours to 120 minutes, marked approx", () => {
    const result = read({
      facts: [fact(north.id, "offline_time_hours", "2026-01-08", 2)],
      query: query({ from: "2026-01-08", to: "2026-01-09", keys: ["offline_time_minutes"] }),
    });
    const row = metricValue(result, "offline_time_minutes");
    expect(row?.value).toBe(120);
    expect(row?.accuracy).toBe("approx");
    expect(row?.kind).toBe("platform_only");
    expect(row?.reason).toMatch(/whole hours/);
  });

  it("keeps a confirmed zero as 0 minutes, and a missing day as not_available, not 0", () => {
    const zero = read({
      facts: [fact(north.id, "offline_time_hours", "2026-01-08", 0)],
      query: query({ from: "2026-01-08", to: "2026-01-09", keys: ["offline_time_minutes"] }),
    });
    expect(metricValue(zero, "offline_time_minutes")?.value).toBe(0);

    const missing = read({
      facts: [],
      query: query({ from: "2026-01-08", to: "2026-01-09", keys: ["offline_time_minutes"] }),
    });
    expect(metricValue(missing, "offline_time_minutes")?.status).toBe("not_available");
    expect(metricValue(missing, "offline_time_minutes")?.value).toBeNull();
  });

  it("does not invent Swiggy minutes from online_pct", () => {
    const result = read({
      facts: [fact(north.id, "online_pct", "2026-01-08", 90, "swiggy")],
      query: query({
        platform: "swiggy",
        from: "2026-01-08",
        to: "2026-01-09",
        keys: ["offline_time_minutes"],
      }),
    });
    const row = metricValue(result, "offline_time_minutes");
    expect(row?.status).toBe("not_available");
    expect(row?.reason).toMatch(/not published for Swiggy|Online Availability %/);
    expect(row?.value).toBeNull();
  });

  it("does not add rounded daily hours, and does not treat a weekly file as their sum", () => {
    const manyDays = read({
      facts: [
        fact(north.id, "offline_time_hours", "2026-01-08", 2),
        fact(north.id, "offline_time_hours", "2026-01-09", 1),
      ],
      query: query({ from: "2026-01-08", to: "2026-01-10", keys: ["offline_time_minutes"] }),
    });
    expect(metricValue(manyDays, "offline_time_minutes")?.status).toBe("not_available");
    expect(metricValue(manyDays, "offline_time_minutes")?.reason).toMatch(/do not add up/);

    const weekly = read({
      facts: [
        fact(north.id, "offline_time_hours", "2026-01-05", 6, "zomato", {
          granularity: "week_mon_sun",
          periodEnd: "2026-01-12",
        }),
      ],
      query: query({ from: "2026-01-05", to: "2026-01-12", keys: ["offline_time_minutes"] }),
    });
    expect(metricValue(weekly, "offline_time_minutes")?.value).toBe(360);
    expect(metricValue(weekly, "offline_time_minutes")?.reason).toMatch(
      /not the sum of daily hours/,
    );
  });

  it("is per outlet only, and has a compare delta but no contribution", () => {
    const many = read({
      outlets: [north, south],
      facts: [
        fact(north.id, "offline_time_hours", "2026-01-08", 2),
        fact(south.id, "offline_time_hours", "2026-01-08", 1),
      ],
      query: query({
        from: "2026-01-08",
        to: "2026-01-09",
        keys: ["offline_time_minutes"],
        breakdown: ["outlet"],
        compare: "previous_period",
      }),
    });
    expect(metricValue(many, "offline_time_minutes")?.status).toBe("not_available");
    expect(metricValue(many, "offline_time_minutes")?.reason).toMatch(/per outlet/);
    const row = (many.breakdown ?? []).find((item) => item.outletId === north.id);
    expect(row?.values.find((value) => value.key === "offline_time_minutes")?.value).toBe(120);
    const delta = row?.compare?.find((item) => item.key === "offline_time_minutes");
    expect(delta?.contribution).toBeNull();
    expect(delta?.current).toBe(120);
  });
});

describe("ownerMetricLoadKeys for the new metrics", () => {
  it("keeps offline hours and minutes when the client asks, and loads hours for minutes", () => {
    const keys = ownerMetricLoadKeys([
      "offline_time_minutes",
      "offline_time_hours",
      "lunch_orders",
    ]);
    expect(keys).toContain("offline_time_minutes");
    expect(keys).toContain("offline_time_hours");
    expect(keys).toContain("lunch_orders");
  });
});
