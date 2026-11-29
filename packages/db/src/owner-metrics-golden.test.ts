import { OWNER_SHOWN_METRIC_KEYS } from "@rakazo/contracts";
import {
  GOLDEN_28_EXPECTED,
  GOLDEN_FROM,
  GOLDEN_LATE_STORED,
  GOLDEN_LATE_UNSTORED,
  GOLDEN_OUTLET,
  GOLDEN_OUTLET_SOUTH,
  GOLDEN_OUTLETS,
  GOLDEN_TO,
  GOLDEN_TODAY,
  goldenFacts,
  goldenFetches,
  goldenHealth,
} from "@rakazo/contracts/test/golden-28-days";
import { describe, expect, it } from "vitest";
import { assembleOwnerMetrics } from "./owner-metrics-assemble.js";

const shown = [...OWNER_SHOWN_METRIC_KEYS];

function assemble(
  overrides: Partial<Parameters<typeof assembleOwnerMetrics>[0]["query"]> = {},
  extra: Partial<Parameters<typeof assembleOwnerMetrics>[0]> = {},
) {
  return assembleOwnerMetrics({
    today: GOLDEN_TODAY,
    outlets: [...GOLDEN_OUTLETS],
    facts: goldenFacts(),
    fetches: goldenFetches(),
    history: [],
    orders: [],
    adjustments: [],
    cycles: [],
    healthDays: goldenHealth(),
    ...extra,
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

function metricValue(result: ReturnType<typeof assemble>, key: string, platform: string) {
  return result.values.find((value) => value.key === key && value.platform === platform);
}

describe("golden 28-day owner metrics", () => {
  it("matches hand-checked delivered orders, sales, and weighted AOV at the month window", () => {
    const result = assemble();
    expect(metricValue(result, "delivered_orders", "all")?.value).toBe(
      GOLDEN_28_EXPECTED.allDelivered,
    );
    expect(metricValue(result, "ops_sales_paise", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.zomatoSalesPaise,
    );
    expect(metricValue(result, "swiggy_net_sales_paise", "swiggy")?.value).toBe(
      GOLDEN_28_EXPECTED.swiggySalesPaise,
    );
    expect(metricValue(result, "aov_paise", "zomato")?.value).toBeCloseTo(
      GOLDEN_28_EXPECTED.zomatoAovPaise,
      3,
    );
    expect(metricValue(result, "aov_paise", "swiggy")?.value).toBeCloseTo(
      GOLDEN_28_EXPECTED.swiggyAovPaise,
      3,
    );
    expect(metricValue(result, "delivered_orders", "all")?.missingDates).toEqual(
      expect.arrayContaining([
        ...GOLDEN_28_EXPECTED.zomatoMissing,
        ...GOLDEN_28_EXPECTED.swiggyMissing,
      ]),
    );
    expect(metricValue(result, "delivered_orders", "all")?.health).toBe("mixed");
  });

  it("covers every shown metric at every grain and filter without ok+null", () => {
    const grains = [undefined, "day", "week_mon_sun", "month"] as const;
    const platforms = ["all", "zomato", "swiggy"] as const;
    const outletFilters: Array<string[] | undefined> = [
      undefined,
      [GOLDEN_OUTLET.id],
      [GOLDEN_OUTLET_SOUTH.id],
    ];
    for (const grain of grains) {
      for (const platform of platforms) {
        for (const outletIds of outletFilters) {
          const from = grain === "month" ? "2026-10-01" : GOLDEN_FROM;
          const to = grain === "month" ? "2026-11-01" : GOLDEN_TO;
          const result = assemble({
            platform,
            grain,
            from,
            to,
            ...(outletIds ? { outletIds } : {}),
          });
          for (const key of shown) {
            const rows = result.values.filter((value) => value.key === key);
            expect(rows.length, `${key} ${platform} ${grain ?? "total"}`).toBeGreaterThan(0);
            for (const row of rows) {
              if (row.value == null) expect(row.status).not.toBe("ok");
            }
          }
        }
      }
    }
  });

  it("filters to one outlet and rolls two outlets with a weighted AOV and a per-outlet rating", () => {
    const north = assemble({ platform: "zomato", outletIds: [GOLDEN_OUTLET.id] });
    expect(metricValue(north, "delivered_orders", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.north.zomatoDelivered,
    );
    expect(metricValue(north, "aov_paise", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.north.zomatoAovPaise,
    );
    expect(metricValue(north, "rating", "zomato")?.value).toBeCloseTo(
      GOLDEN_28_EXPECTED.north.rating,
      5,
    );

    const south = assemble({ platform: "zomato", outletIds: [GOLDEN_OUTLET_SOUTH.id] });
    expect(metricValue(south, "delivered_orders", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.south.zomatoDelivered,
    );
    expect(metricValue(south, "aov_paise", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.south.zomatoAovPaise,
    );
    expect(metricValue(south, "rating", "zomato")?.value).toBeCloseTo(
      GOLDEN_28_EXPECTED.south.rating,
      5,
    );

    const both = assemble({ platform: "zomato" });
    expect(metricValue(both, "delivered_orders", "zomato")?.value).toBe(
      GOLDEN_28_EXPECTED.zomatoDelivered,
    );
    expect(metricValue(both, "aov_paise", "zomato")?.value).toBeCloseTo(
      GOLDEN_28_EXPECTED.zomatoAovPaise,
      3,
    );
    const rating = metricValue(both, "rating", "zomato");
    expect(rating?.value).toBeNull();
    expect(rating?.status).toBe("not_available");
  });

  it("keeps a genuine zero-order day as zero coverage, not as a missing day", () => {
    const result = assemble({
      platform: "zomato",
      from: GOLDEN_28_EXPECTED.zeroDay,
      to: "2026-10-06",
      keys: ["delivered_orders", "ops_sales_paise"],
      outletIds: [GOLDEN_OUTLET.id],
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
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(result.values[0]?.value).toBeNull();
    expect(result.values[0]?.health).toBe("missing");
    expect(result.values[0]?.status).not.toBe("ok");
    expect(result.values[0]?.value).not.toBe(0);
  });

  it("returns null for an unstored late day and keeps a stored late figure", () => {
    const missing = assemble({
      platform: "swiggy",
      from: GOLDEN_LATE_UNSTORED,
      to: "2026-11-14",
      keys: ["delivered_orders"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(missing.values[0]?.value).toBeNull();
    expect(missing.values[0]?.health).toBe("late");
    expect(missing.values[0]?.status).not.toBe("ok");
    expect(missing.lagBanner).toBe(true);

    const stored = assemble({
      platform: "swiggy",
      from: GOLDEN_LATE_STORED,
      to: "2026-11-15",
      keys: ["delivered_orders"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(stored.values[0]?.value).toBe(9);
    expect(stored.values[0]?.health).toBe("late");
    expect(stored.lagBanner).toBe(true);
    expect(stored.lastCompleteDay).toBe(GOLDEN_LATE_STORED);
  });

  it("rebuilds funnel rates from parts and does not add percentages", () => {
    const result = assemble({
      platform: "zomato",
      keys: ["impressions", "menu_opens", "impressions_to_menu_pct"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    const impressions = result.values.find((value) => value.key === "impressions")?.value;
    const opens = result.values.find((value) => value.key === "menu_opens")?.value;
    const rate = result.values.find((value) => value.key === "impressions_to_menu_pct")?.value;
    expect(impressions).toBeGreaterThan(0);
    expect(opens).toBeGreaterThan(0);
    expect(rate).toBeCloseTo(((opens ?? 0) / (impressions ?? 1)) * 100, 5);
  });

  it("returns Swiggy New/Repeat/Dormant only on the matching month window for one outlet", () => {
    const month = assemble({
      platform: "swiggy",
      from: "2026-10-01",
      to: "2026-11-01",
      keys: ["swiggy_new_customers", "swiggy_repeat_customers", "swiggy_dormant_customers"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(month.values.find((value) => value.key === "swiggy_new_customers")?.value).toBe(40);
    expect(month.values.find((value) => value.key === "swiggy_repeat_customers")?.value).toBe(30);
    expect(month.values.find((value) => value.key === "swiggy_dormant_customers")?.value).toBe(2);

    const custom = assemble({
      platform: "swiggy",
      from: "2026-10-01",
      to: "2026-10-15",
      keys: ["swiggy_new_customers"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(custom.values[0]?.status).toBe("not_available");
    expect(custom.values[0]?.value).toBeNull();
  });

  it("returns a day series and marks actual Monday–Sunday week buckets, including partial edge weeks", () => {
    const day = assemble({
      platform: "zomato",
      grain: "day",
      keys: ["delivered_orders"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(day.series).toHaveLength(28);
    const zero = day.series?.find((point) => point.from === GOLDEN_28_EXPECTED.zeroDay);
    expect(zero?.values.find((value) => value.key === "delivered_orders")?.value).toBe(0);
    const missing = day.series?.find((point) => point.from === GOLDEN_28_EXPECTED.zomatoMissing[0]);
    expect(
      missing?.values.find((value) => value.key === "delivered_orders")?.value ?? null,
    ).toBeNull();

    const week = assemble({ grain: "week_mon_sun", keys: ["delivered_orders"] });
    expect(week.series).toHaveLength(GOLDEN_28_EXPECTED.weeks.length);
    for (const expected of GOLDEN_28_EXPECTED.weeks) {
      const point = week.series?.find(
        (row) => row.from === expected.from && row.to === expected.to,
      );
      expect(point, expected.from).toBeTruthy();
      expect(point?.daysInWeek).toBe(expected.daysInWeek);
      expect(point?.isPartialWeek).toBe(expected.isPartialWeek);
      expect(point?.values.find((value) => value.platform === "all")?.value).toBe(
        expected.allDelivered,
      );
    }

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
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(result.values[0]?.restated).toBe(true);
    expect(result.values[0]?.health).toBe("restated");
    expect(result.values[0]?.value).toBeGreaterThan(0);
  });

  it("names lastCompleteDay and builds a last-seven-days-with-sales headline", () => {
    const result = assemble({
      keys: ["delivered_orders"],
      outletIds: [GOLDEN_OUTLET.id],
    });
    expect(result.lastCompleteDay).toBe("2026-10-28");
    expect(result.headline?.kind).toBe("last_7_days_with_sales");
    expect(result.headline?.lastCompleteDay).toBe("2026-10-28");
    expect(result.headline?.to).toBe("2026-10-29");
    expect(result.headline?.from && result.headline.from < result.headline.to).toBe(true);
    const delivered = result.headline?.values.find(
      (value) => value.key === "delivered_orders" && value.platform === "all",
    );
    expect(delivered?.value).toBeGreaterThan(0);
  });
});
