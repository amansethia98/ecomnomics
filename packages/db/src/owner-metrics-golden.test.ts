import {
  GOLDEN_28_EXPECTED,
  GOLDEN_FROM,
  GOLDEN_OUTLET,
  GOLDEN_TO,
  GOLDEN_TODAY,
  goldenFacts,
  goldenFetches,
  goldenHealth,
  OWNER_SHOWN_METRIC_KEYS,
} from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { assembleOwnerMetrics } from "./owner-metrics-assemble.js";

const shown = [...OWNER_SHOWN_METRIC_KEYS];

function assemble(overrides: Partial<Parameters<typeof assembleOwnerMetrics>[0]["query"]> = {}) {
  return assembleOwnerMetrics({
    today: GOLDEN_TODAY,
    outlets: [GOLDEN_OUTLET],
    facts: goldenFacts(),
    fetches: goldenFetches(),
    history: [],
    orders: [],
    adjustments: [],
    cycles: [],
    healthDays: goldenHealth(),
    query: {
      platform: "all",
      from: GOLDEN_FROM,
      to: GOLDEN_TO,
      keys: shown,
      basis: "order_date",
      likeForLike: false,
      ...overrides,
    },
  });
}

describe("golden 28-day owner metrics", () => {
  it("matches hand-checked delivered orders, sales, and rebuilt AOV at the month window", () => {
    const result = assemble();
    const deliveredAll = result.values.find(
      (value) => value.key === "delivered_orders" && value.platform === "all",
    );
    const zomatoSales = result.values.find(
      (value) => value.key === "ops_sales_paise" && value.platform === "zomato",
    );
    const swiggySales = result.values.find(
      (value) => value.key === "swiggy_net_sales_paise" && value.platform === "swiggy",
    );
    const zomatoAov = result.values.find(
      (value) => value.key === "aov_paise" && value.platform === "zomato",
    );
    const swiggyAov = result.values.find(
      (value) => value.key === "aov_paise" && value.platform === "swiggy",
    );
    expect(deliveredAll?.value).toBe(GOLDEN_28_EXPECTED.allDelivered);
    expect(zomatoSales?.value).toBe(GOLDEN_28_EXPECTED.zomatoSalesPaise);
    expect(swiggySales?.value).toBe(GOLDEN_28_EXPECTED.swiggySalesPaise);
    expect(zomatoAov?.value).toBe(GOLDEN_28_EXPECTED.zomatoAovPaise);
    expect(swiggyAov?.value).toBe(GOLDEN_28_EXPECTED.swiggyAovPaise);
    expect(deliveredAll?.missingDates).toEqual(
      expect.arrayContaining([
        ...GOLDEN_28_EXPECTED.zomatoMissing,
        ...GOLDEN_28_EXPECTED.swiggyMissing,
      ]),
    );
    expect(deliveredAll?.health).toBe("mixed");
  });

  it("keeps a genuine zero-order day as zero coverage, not as a missing day", () => {
    const result = assemble({
      platform: "zomato",
      from: GOLDEN_28_EXPECTED.zeroDay,
      to: "2026-10-06",
      keys: ["delivered_orders", "ops_sales_paise"],
    });
    expect(result.values[0]?.value).toBe(0);
    expect(result.values[0]?.health).toBe("fresh");
    expect(result.values[0]?.missingDates).toEqual([]);
  });

  it("returns null, not zero, for a missing day asked on its own", () => {
    const result = assemble({
      platform: "zomato",
      from: GOLDEN_28_EXPECTED.zomatoMissing[0],
      to: "2026-10-13",
      keys: ["delivered_orders"],
    });
    expect(result.values[0]?.value).toBeNull();
    expect(result.values[0]?.health).toBe("missing");
    expect(result.values[0]?.value).not.toBe(0);
  });

  it("rebuilds funnel rates from parts and does not add percentages", () => {
    const result = assemble({
      platform: "zomato",
      keys: ["impressions", "menu_opens", "impressions_to_menu_pct"],
    });
    const impressions = result.values.find((value) => value.key === "impressions")?.value;
    const opens = result.values.find((value) => value.key === "menu_opens")?.value;
    const rate = result.values.find((value) => value.key === "impressions_to_menu_pct")?.value;
    expect(impressions).toBeGreaterThan(0);
    expect(opens).toBeGreaterThan(0);
    expect(rate).toBeCloseTo(((opens ?? 0) / (impressions ?? 1)) * 100, 5);
  });

  it("returns Swiggy New/Repeat/Dormant only on the matching month window", () => {
    const month = assemble({
      platform: "swiggy",
      from: "2026-10-01",
      to: "2026-11-01",
      keys: ["swiggy_new_customers", "swiggy_repeat_customers", "swiggy_dormant_customers"],
    });
    expect(month.values.find((value) => value.key === "swiggy_new_customers")?.value).toBe(40);
    expect(month.values.find((value) => value.key === "swiggy_repeat_customers")?.value).toBe(30);
    expect(month.values.find((value) => value.key === "swiggy_dormant_customers")?.value).toBe(2);

    const custom = assemble({
      platform: "swiggy",
      from: "2026-10-01",
      to: "2026-10-15",
      keys: ["swiggy_new_customers"],
    });
    expect(custom.values[0]?.status).toBe("not_available");
    expect(custom.values[0]?.value).toBeNull();
  });

  it("returns a series for day, Monday–Sunday week, and month grains", () => {
    const day = assemble({ platform: "zomato", grain: "day", keys: ["delivered_orders"] });
    expect(day.series).toHaveLength(28);
    const zero = day.series?.find((point) => point.from === GOLDEN_28_EXPECTED.zeroDay);
    expect(zero?.values.find((value) => value.key === "delivered_orders")?.value).toBe(0);
    const missing = day.series?.find((point) => point.from === GOLDEN_28_EXPECTED.zomatoMissing[0]);
    expect(
      missing?.values.find((value) => value.key === "delivered_orders")?.value ?? null,
    ).toBeNull();

    const week = assemble({ grain: "week_mon_sun", keys: ["delivered_orders"] });
    expect((week.series?.length ?? 0) >= 4).toBe(true);
    const month = assemble({
      grain: "month",
      from: "2026-10-01",
      to: "2026-11-01",
      keys: ["delivered_orders"],
    });
    expect(month.series).toHaveLength(1);
    expect(month.series?.[0]?.values.find((value) => value.platform === "all")?.value).toBe(
      GOLDEN_28_EXPECTED.allDelivered,
    );
  });

  it("returns week-over-week, month-over-month, and same-weekday comparison blocks", () => {
    const wow = assemble({
      from: "2026-10-15",
      to: "2026-10-22",
      compare: "wow",
      keys: ["delivered_orders"],
    });
    expect(wow.compare).toMatchObject({ kind: "wow", from: "2026-10-08", to: "2026-10-15" });
    expect(wow.compare?.values.some((value) => value.key === "delivered_orders")).toBe(true);

    const mom = assemble({
      from: "2026-10-01",
      to: "2026-11-01",
      compare: "mom",
      keys: ["delivered_orders"],
    });
    expect(mom.compare).toMatchObject({ kind: "mom", from: "2026-09-01", to: "2026-10-01" });

    const weekday = assemble({
      from: "2026-10-22",
      to: "2026-10-23",
      compare: "same_weekday",
      keys: ["delivered_orders"],
    });
    expect(weekday.compare).toMatchObject({
      kind: "same_weekday",
      from: "2026-10-15",
      to: "2026-10-16",
    });
  });

  it("marks the restated Swiggy day on a one-day read", () => {
    const result = assemble({
      platform: "swiggy",
      from: "2026-10-20",
      to: "2026-10-21",
      keys: ["delivered_orders"],
    });
    expect(result.values[0]?.restated).toBe(true);
    expect(result.values[0]?.health).toBe("restated");
    expect(result.values[0]?.value).toBeGreaterThan(0);
  });
});
