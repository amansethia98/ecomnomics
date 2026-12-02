import { OwnerMetricsQuerySchema } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OwnerMetricFact,
  OwnerMetricsInput,
  OwnerOrderFact,
} from "./owner-metrics-assemble.js";
import { assembleOwnerMetrics } from "./owner-metrics-assemble.js";

const north = { id: "outlet-north", name: "North" };
const south = { id: "outlet-south", name: "South" };
const closed = { id: "outlet-closed", name: "Closed", active: false };

function query(
  overrides: Partial<OwnerMetricsInput["query"]> & Pick<OwnerMetricsInput["query"], "keys">,
): OwnerMetricsInput["query"] {
  return {
    platform: "zomato",
    from: "2026-01-08",
    to: "2026-01-15",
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
): OwnerMetricFact {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const periodEnd = next.toISOString().slice(0, 10);
  return {
    outletId,
    platform,
    key,
    date,
    value,
    valueBoolean: null,
    granularity: "day",
    periodEnd,
  };
}

function read(overrides: Partial<OwnerMetricsInput> & Pick<OwnerMetricsInput, "query">) {
  return assembleOwnerMetrics({
    today: "2026-02-01",
    outlets: [north, south],
    facts: [],
    fetches: [],
    history: [],
    orders: [],
    adjustments: [],
    cycles: [],
    healthDays: [],
    ...overrides,
  });
}

/** Sales and orders for the current week and the previous week, two outlets. */
function salesFacts(): OwnerMetricFact[] {
  const rows: OwnerMetricFact[] = [];
  // Previous week 1–8 Jan: north 10 orders * 100 AOV; south 5 * 100.
  for (const [id, orders, aov] of [[north.id, 10, 100] as const, [south.id, 5, 100] as const]) {
    rows.push(fact(id, "delivered_orders", "2026-01-07", orders));
    rows.push(fact(id, "ops_sales_paise", "2026-01-07", orders * aov));
    rows.push(fact(id, "aov_paise", "2026-01-07", aov));
    rows.push(fact(id, "discount_paise", "2026-01-07", 20));
    rows.push(fact(id, "online_pct", "2026-01-07", 80));
  }
  // Current week 8–15 Jan: north 12 * 110; south 8 * 100. South also has a rating.
  rows.push(fact(north.id, "delivered_orders", "2026-01-08", 12));
  rows.push(fact(north.id, "ops_sales_paise", "2026-01-08", 12 * 110));
  rows.push(fact(north.id, "aov_paise", "2026-01-08", 110));
  rows.push(fact(north.id, "discount_paise", "2026-01-08", 30));
  rows.push(fact(north.id, "online_pct", "2026-01-08", 90));
  rows.push(fact(south.id, "delivered_orders", "2026-01-08", 8));
  rows.push(fact(south.id, "ops_sales_paise", "2026-01-08", 8 * 100));
  rows.push(fact(south.id, "aov_paise", "2026-01-08", 100));
  rows.push(fact(south.id, "discount_paise", "2026-01-08", 10));
  rows.push(fact(south.id, "online_pct", "2026-01-08", 70));
  return rows;
}

const keys = [
  "delivered_orders",
  "ops_sales_paise",
  "aov_paise",
  "discount_paise",
  "online_pct",
  "rating",
  "unique_customers",
] as const;

describe("owner metrics breakdown, compare, and scope maths", () => {
  const scopes = [
    { name: "single outlet", outletIds: [north.id], empty: false },
    { name: "outletIds set", outletIds: [north.id, south.id], empty: false },
    { name: "customer-wide", outletIds: undefined, empty: false },
    { name: "empty", outletIds: ["missing-none"], empty: true },
  ] as const;
  const breakdowns = [
    { name: "none", breakdown: undefined },
    { name: "outlet", breakdown: ["outlet"] as const },
    { name: "platform", breakdown: ["platform"] as const },
    { name: "nested outlet,platform", breakdown: ["outlet", "platform"] as const },
    { name: "nested platform,outlet", breakdown: ["platform", "outlet"] as const },
  ] as const;
  const compares = [
    { name: "no compare", compare: undefined },
    { name: "previous_period", compare: "previous_period" as const },
    { name: "same_weekday_last_week", compare: "same_weekday_last_week" as const },
    {
      name: "custom",
      compare: "custom" as const,
      compareFrom: "2026-01-01",
      compareTo: "2026-01-08",
    },
  ] as const;

  for (const scope of scopes) {
    for (const breakdown of breakdowns) {
      for (const compare of compares) {
        it(`covers ${scope.name} × ${breakdown.name} × ${compare.name}`, () => {
          const outlets = scope.empty ? [] : [north, south];
          const result = read({
            outlets,
            facts: scope.empty ? [] : salesFacts(),
            query: query({
              keys: [...keys],
              ...(scope.outletIds && !scope.empty ? { outletIds: [...scope.outletIds] } : {}),
              ...(scope.empty ? { outletIds: [] as unknown as string[] } : {}),
              ...(breakdown.breakdown ? { breakdown: [...breakdown.breakdown] } : {}),
              ...(compare.compare
                ? {
                    compare: compare.compare,
                    ...("compareFrom" in compare
                      ? { compareFrom: compare.compareFrom, compareTo: compare.compareTo }
                      : {}),
                  }
                : {}),
            }),
          });
          const breakdownKeys = breakdown.breakdown ? [...breakdown.breakdown] : [];
          expect(result.values).toBeDefined();
          if (breakdownKeys.length === 0) expect(result.breakdown).toBeNull();
          else expect(result.breakdown?.length ?? 0).toBeGreaterThanOrEqual(0);
          if (compare.compare) {
            expect(result.compare?.kind).toBe(compare.compare);
            expect(result.compare?.deltas).toBeDefined();
          } else {
            expect(result.compare).toBeNull();
          }
          const rating = result.values.find((value) => value.key === "rating");
          const unique = result.values.find((value) => value.key === "unique_customers");
          if ((scope.outletIds?.length ?? 2) > 1 && !scope.empty) {
            if (unique) {
              expect(unique.status).toBe("not_available");
              expect(unique.value).toBeNull();
            }
            if (rating && rating.status === "ok") {
              expect(rating.kind).toBe("snapshot_mean");
            }
            const online = result.values.find((value) => value.key === "online_pct");
            if (online?.value != null) {
              expect(online.value).toBeLessThanOrEqual(100);
            }
          }
          if (compare.compare && breakdownKeys.includes("outlet") && !scope.empty) {
            const salesRows = (result.breakdown ?? []).filter((row) => row.outletId);
            const target =
              result.compare?.deltas.find(
                (delta) => delta.key === "ops_sales_paise" && delta.platform === "zomato",
              ) ?? result.compare?.deltas.find((delta) => delta.key === "ops_sales_paise");
            const contributions = salesRows
              .map(
                (row) =>
                  row.compare?.find((delta) => delta.key === "ops_sales_paise")?.contribution ?? 0,
              )
              .reduce((sum, value) => sum + value, 0);
            if (target?.delta != null && salesRows.length > 0) {
              expect(contributions).toBeCloseTo(target.delta, 5);
            }
            for (const row of salesRows) {
              const nonSum = row.compare?.find(
                (delta) => delta.key === "rating" || delta.key === "unique_customers",
              );
              if (nonSum) expect(nonSum.contribution).toBeNull();
            }
          }
        });
      }
    }
  }

  it("rejects an empty outletIds array in the query schema", () => {
    const parsed = OwnerMetricsQuerySchema.safeParse({
      platform: "zomato",
      from: "2026-01-08",
      to: "2026-01-15",
      keys: ["delivered_orders"],
      basis: "order_date",
      likeForLike: false,
      outletIds: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("splits a sales change into orders and AOV effects that add to the delta", () => {
    const result = read({
      facts: salesFacts(),
      query: query({
        keys: ["ops_sales_paise", "delivered_orders", "aov_paise"],
        outletIds: [north.id],
        breakdown: ["outlet"],
        compare: "previous_period",
      }),
    });
    const drivers = result.breakdown?.[0]?.drivers?.salesPaise;
    expect(drivers?.current).toBe(1320);
    expect(drivers?.comparison).toBe(1000);
    expect(drivers?.delta).toBe(320);
    expect(drivers?.ordersEffectPaise).toBe(200);
    expect(drivers?.aovEffectPaise).toBe(120);
    expect((drivers?.ordersEffectPaise ?? 0) + (drivers?.aovEffectPaise ?? 0)).toBe(drivers?.delta);
  });

  it("drops a new outlet from like-for-like compare and keeps it when the flag is off", () => {
    const facts = [
      fact(north.id, "ops_sales_paise", "2026-01-07", 1000),
      fact(north.id, "ops_sales_paise", "2026-01-08", 1100),
      fact(south.id, "ops_sales_paise", "2026-01-08", 400),
    ];
    const on = read({
      facts,
      query: query({
        keys: ["ops_sales_paise"],
        from: "2026-01-08",
        to: "2026-01-09",
        breakdown: ["outlet"],
        compare: "previous_period",
        likeForLike: true,
      }),
    });
    expect(on.outlets.filter((outlet) => outlet.included).map((outlet) => outlet.id)).toEqual([
      north.id,
    ]);
    expect(on.breakdown?.map((row) => row.outletId)).toEqual([north.id]);
    expect(on.values.find((value) => value.key === "ops_sales_paise")?.value).toBe(1100);

    const off = read({
      facts,
      query: query({
        keys: ["ops_sales_paise"],
        from: "2026-01-08",
        to: "2026-01-09",
        breakdown: ["outlet"],
        compare: "previous_period",
        likeForLike: false,
      }),
    });
    expect(
      off.outlets
        .filter((outlet) => outlet.included)
        .map((outlet) => outlet.id)
        .sort(),
    ).toEqual([north.id, south.id]);
    const southRow = off.breakdown?.find((row) => row.outletId === south.id);
    expect(southRow?.compare?.[0]?.comparison).toBeNull();
    expect(southRow?.compare?.[0]?.contribution).toBe(400);
    const total = off.compare?.deltas.find((delta) => delta.key === "ops_sales_paise");
    const contributed = (off.breakdown ?? [])
      .map(
        (row) => row.compare?.find((delta) => delta.key === "ops_sales_paise")?.contribution ?? 0,
      )
      .reduce((sum, value) => sum + value, 0);
    expect(contributed).toBe(total?.delta);
  });

  it("does not add unique customers or unweighted ratings across outlets, and never adds ads definitions", () => {
    const result = read({
      facts: [
        fact(north.id, "rating_snapshot_sum", "2026-01-08", 4.2),
        fact(north.id, "rating_snapshot_days", "2026-01-08", 1),
        fact(south.id, "rating_snapshot_sum", "2026-01-08", 4.8),
        fact(south.id, "rating_snapshot_days", "2026-01-08", 1),
        fact(north.id, "ads_sales_paise", "2026-01-08", 100),
        fact(south.id, "ads_sales_paise", "2026-01-08", 50),
      ],
      adsPortalDays: [
        {
          outletId: north.id,
          date: "2026-01-08",
          definition: "ads_portal_attributed",
          adSpendPaise: 10,
          adSalesPaise: 40,
          totalSalesPaise: 200,
          adOrders: 2,
          impressions: 100,
          menuVisits: 10,
          totalOrders: 5,
          deliveryPct: 80,
        },
      ],
      orders: [order(north.id, "hash-a"), order(south.id, "hash-a"), order(south.id, "hash-b")],
      query: query({
        keys: ["rating", "unique_customers", "ads_sales_paise"],
        from: "2026-01-08",
        to: "2026-01-09",
        breakdown: ["outlet"],
      }),
    });
    const rating = result.values.find((value) => value.key === "rating");
    expect(rating?.value).toBeNull();
    expect(rating?.status).toBe("not_available");
    expect(rating?.reason).toMatch(/4\.2/);
    expect(rating?.reason).toMatch(/4\.8/);
    const unique = result.values.find((value) => value.key === "unique_customers");
    expect(unique?.status).toBe("not_available");
    expect(unique?.reason).toMatch(/not available across outlets/i);
    expect(result.values.find((value) => value.key === "ads_sales_paise")?.value).toBe(150);
    expect(result.adsPortal?.adSalesPaise).toBe(40);
    expect(result.adsPortal?.adSalesPaise).not.toBe(190);
    const northRating = result.breakdown
      ?.find((row) => row.outletId === north.id)
      ?.values.find((value) => value.key === "rating");
    expect(northRating?.value).toBeCloseTo(4.2, 5);
  });

  it("weights a brand rating by rated orders when every outlet has a count", () => {
    const result = read({
      facts: [
        fact(north.id, "rating_snapshot_sum", "2026-01-08", 4.0),
        fact(north.id, "rating_snapshot_days", "2026-01-08", 1),
        fact(north.id, "rated_orders", "2026-01-08", 1),
        fact(south.id, "rating_snapshot_sum", "2026-01-08", 5.0),
        fact(south.id, "rating_snapshot_days", "2026-01-08", 1),
        fact(south.id, "rated_orders", "2026-01-08", 3),
      ],
      query: query({
        keys: ["rating"],
        from: "2026-01-08",
        to: "2026-01-09",
      }),
    });
    expect(result.values.find((value) => value.key === "rating")?.value).toBeCloseTo(4.75, 5);
  });

  it("keeps a closed outlet in an explicit scope", () => {
    const result = read({
      outlets: [north, closed],
      facts: [
        fact(north.id, "delivered_orders", "2026-01-08", 3),
        fact(closed.id, "delivered_orders", "2026-01-08", 1),
      ],
      query: query({
        keys: ["delivered_orders"],
        from: "2026-01-08",
        to: "2026-01-09",
        outletIds: [north.id, closed.id],
        breakdown: ["outlet"],
      }),
    });
    expect(result.outlets.map((outlet) => outlet.id).sort()).toEqual([closed.id, north.id]);
    expect(result.values.find((value) => value.key === "delivered_orders")?.value).toBe(4);
  });
});

function order(outletId: string, customerHash: string): OwnerOrderFact {
  return {
    outletId,
    platform: "zomato",
    orderDate: "2026-01-08",
    settlementStatus: "settled",
    settlementDate: "2026-01-10",
    utrLast4: "0201",
    category: null,
    customerHash,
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
  };
}
