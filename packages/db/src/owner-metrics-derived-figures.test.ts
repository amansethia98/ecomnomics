import { describe, expect, it } from "vitest";
import type { OwnerMetricFact, OwnerMetricsInput } from "./owner-metrics-assemble.js";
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

// Mon 5 Jan to Sun 11 Jan 2026 (made-up figures).
const WEEK = [
  "2026-01-05",
  "2026-01-06",
  "2026-01-07",
  "2026-01-08",
  "2026-01-09",
  "2026-01-10",
  "2026-01-11",
];

function day(
  outletId: string,
  date: string,
  values: Record<string, number>,
  platform: "zomato" | "swiggy" = "zomato",
): OwnerMetricFact[] {
  return Object.entries(values).map(([key, value]) => fact(outletId, key, date, value, platform));
}

function fullWeek(outletId = north.id, platform: "zomato" | "swiggy" = "zomato") {
  return WEEK.flatMap((date, index) =>
    day(
      outletId,
      date,
      {
        gross_sales_paise: 10_000,
        commission_paise: 2_000,
        platform_fees_paise: 300,
        taxes_paise: 200,
        discount_paise: 1_000,
        delivered_orders: 10,
        ad_spend_paise: index < 3 ? 500 : 0,
      },
      platform,
    ),
  );
}

const ALL = [
  "charges_pct",
  "commission_pct",
  "avg_discount_per_order_paise",
  "ad_days",
  "avg_ad_spend_per_ad_day_paise",
  "ad_day_sales_paise",
  "non_ad_day_sales_paise",
  "weekday_sales_paise",
  "weekend_sales_paise",
];

describe("Stage 5 derived figures", () => {
  it("rebuilds every figure from stored day facts", () => {
    const result = read({ query: query({ keys: ALL }), facts: fullWeek() });
    expect(metricValue(result, "charges_pct")?.value).toBe(25);
    expect(metricValue(result, "commission_pct")?.value).toBe(20);
    expect(metricValue(result, "avg_discount_per_order_paise")?.value).toBe(100);
    expect(metricValue(result, "ad_days")?.value).toBe(3);
    expect(metricValue(result, "avg_ad_spend_per_ad_day_paise")?.value).toBe(500);
    expect(metricValue(result, "ad_day_sales_paise")?.value).toBe(30_000);
    expect(metricValue(result, "non_ad_day_sales_paise")?.value).toBe(40_000);
    expect(metricValue(result, "weekday_sales_paise")?.value).toBe(50_000);
    expect(metricValue(result, "weekend_sales_paise")?.value).toBe(20_000);
    for (const key of ALL) expect(metricValue(result, key)?.status).toBe("ok");
  });

  it("loads the parts each figure needs", () => {
    const keys = ownerMetricLoadKeys(ALL);
    for (const part of [
      "gross_sales_paise",
      "commission_pct",
      "ad_spend_paise",
      "delivered_orders",
    ]) {
      if (part === "commission_pct") continue;
      expect(keys).toContain(part);
    }
  });

  it("leaves a missing day out instead of counting it as zero", () => {
    const facts = fullWeek().filter((row) => row.date !== "2026-01-06");
    const result = read({ query: query({ keys: ALL }), facts });
    expect(metricValue(result, "ad_days")?.value).toBe(2);
    expect(metricValue(result, "ad_day_sales_paise")?.value).toBe(20_000);
    expect(metricValue(result, "weekday_sales_paise")?.value).toBe(40_000);
    expect(metricValue(result, "ad_days")?.missingDates).toContain("2026-01-06");
    expect(metricValue(result, "charges_pct")?.value).toBe(25);
  });

  it("does not classify a day whose ad spend is missing", () => {
    const facts = fullWeek().filter(
      (row) => !(row.date === "2026-01-05" && row.key === "ad_spend_paise"),
    );
    const result = read({ query: query({ keys: ALL }), facts });
    expect(metricValue(result, "ad_days")?.value).toBe(2);
    expect(metricValue(result, "non_ad_day_sales_paise")?.value).toBe(40_000);
    expect(metricValue(result, "weekday_sales_paise")?.value).toBe(50_000);
  });

  it("keeps a stored zero-order day, and shows no ratio when nothing sold", () => {
    const zero = WEEK.flatMap((date) =>
      day(north.id, date, {
        gross_sales_paise: 0,
        commission_paise: 0,
        platform_fees_paise: 0,
        taxes_paise: 0,
        discount_paise: 0,
        delivered_orders: 0,
        ad_spend_paise: 0,
      }),
    );
    const result = read({ query: query({ keys: ALL }), facts: zero });
    expect(metricValue(result, "charges_pct")?.value).toBeNull();
    expect(metricValue(result, "commission_pct")?.value).toBeNull();
    expect(metricValue(result, "avg_discount_per_order_paise")?.value).toBeNull();
    expect(metricValue(result, "avg_ad_spend_per_ad_day_paise")?.value).toBeNull();
    expect(metricValue(result, "ad_days")?.value).toBe(0);
    expect(metricValue(result, "non_ad_day_sales_paise")?.value).toBe(0);
    expect(metricValue(result, "weekday_sales_paise")?.value).toBe(0);
  });

  it("returns no value when nothing is stored", () => {
    const result = read({ query: query({ keys: ALL }), facts: [] });
    for (const key of ALL) expect(metricValue(result, key)?.value ?? null).toBeNull();
  });

  it("keeps the figures per platform on an All read", () => {
    const facts = [...fullWeek(north.id, "zomato"), ...fullWeek(north.id, "swiggy")];
    const result = read({ query: query({ keys: ALL, platform: "all" }), facts });
    for (const key of ALL) {
      expect(metricValue(result, key, "all")).toBeUndefined();
      expect(metricValue(result, key, "zomato")).toBeDefined();
      expect(metricValue(result, key, "swiggy")).toBeDefined();
    }
  });

  it("rebuilds ratios across outlets instead of adding them", () => {
    const southWeek = WEEK.flatMap((date) =>
      day(south.id, date, {
        gross_sales_paise: 30_000,
        commission_paise: 3_000,
        platform_fees_paise: 0,
        taxes_paise: 0,
        discount_paise: 0,
        delivered_orders: 10,
        ad_spend_paise: 0,
      }),
    );
    const result = read({
      query: query({ keys: ALL, breakdown: ["outlet"] }),
      outlets: [north, south],
      facts: [...fullWeek(), ...southWeek],
    });
    // (14,000 + 21,000) commission over (70,000 + 210,000) sales.
    expect(metricValue(result, "commission_pct")?.value).toBe(12.5);
    expect(metricValue(result, "ad_days")?.value).toBe(3);
    expect(metricValue(result, "avg_discount_per_order_paise")?.value).toBe(50);
  });

  it("gives ratio figures no contribution in a comparison", () => {
    const lastWeek = fullWeek().map((row) => {
      const shifted = new Date(`${row.date}T00:00:00Z`);
      shifted.setUTCDate(shifted.getUTCDate() - 7);
      const end = new Date(shifted);
      end.setUTCDate(end.getUTCDate() + 1);
      return {
        ...row,
        date: shifted.toISOString().slice(0, 10),
        periodEnd: end.toISOString().slice(0, 10),
        value: row.key === "gross_sales_paise" ? 8_000 : row.value,
      };
    });
    const result = read({
      query: query({ keys: ALL, compare: "wow" }),
      facts: [...fullWeek(), ...lastWeek],
    });
    const deltas = result.compare?.deltas ?? [];
    const weekday = deltas.find((delta) => delta.key === "weekday_sales_paise");
    expect(weekday?.comparison).toBe(40_000);
    expect(weekday?.delta).toBe(10_000);
    for (const key of ALL.filter((name) => !name.startsWith("week"))) {
      const delta = deltas.find((item) => item.key === key);
      expect(delta).toBeDefined();
      expect(delta?.contribution).toBeNull();
    }
    expect(deltas.find((item) => item.key === "commission_pct")?.comparison).toBe(25);
  });

  it("marks a late or missing health day without inventing a zero", () => {
    const facts = fullWeek().filter((row) => row.date !== "2026-01-11");
    const result = read({
      query: query({ keys: ALL }),
      facts,
      healthDays: [
        {
          outletId: north.id,
          platform: "zomato",
          date: "2026-01-11",
          status: "late",
          lagBanner: false,
        },
      ],
    });
    const weekend = metricValue(result, "weekend_sales_paise");
    expect(weekend?.value).toBe(10_000);
    expect(weekend?.missingDates).toContain("2026-01-11");
    expect(weekend?.health).not.toBe("fresh");
  });
});
