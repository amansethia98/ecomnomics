import { describe, expect, it } from "vitest";
import { isSettledPayoutKey, metricDefinition } from "./metric-dictionary.js";
import {
  canSumAcrossDays,
  comparisonRange,
  lastCompleteDay,
  lastDaysWithSales,
  metricAddability,
  OWNER_SHOWN_METRIC_KEYS,
  saneOfferOrders,
} from "./owner-shown-metrics.js";

describe("owner shown metrics", () => {
  it("locks thirty shown keys that all exist in the dictionary", () => {
    expect(OWNER_SHOWN_METRIC_KEYS).toHaveLength(30);
    for (const key of OWNER_SHOWN_METRIC_KEYS) {
      expect(metricDefinition(key), key).toBeTruthy();
    }
  });

  it("never treats rates, averages, ratings, or window-only customers as addable", () => {
    expect(canSumAcrossDays("delivered_orders")).toBe(true);
    expect(canSumAcrossDays("ops_sales_paise")).toBe(true);
    expect(metricAddability("aov_paise")).toBe("rebuild");
    expect(metricAddability("impressions_to_menu_pct")).toBe("rebuild");
    expect(metricAddability("rating")).not.toBe("sum");
    expect(metricAddability("swiggy_new_customers")).toBe("window_only");
    expect(metricAddability("swiggy_repeat_customers")).toBe("window_only");
    expect(metricAddability("offline_time_hours")).toBe("hidden");
    expect(metricAddability("rating")).toBe("rebuild");
    expect(metricAddability("lag_banner")).toBe("snapshot");
    expect(metricAddability("not_a_real_metric_key")).toBe("unknown");
  });

  it("builds wow, mom, and same-weekday comparison windows with an exclusive end", () => {
    expect(comparisonRange("2026-10-08", "2026-10-15", "wow")).toEqual({
      from: "2026-10-01",
      to: "2026-10-08",
    });
    expect(comparisonRange("2026-10-01", "2026-11-01", "mom")).toEqual({
      from: "2026-09-01",
      to: "2026-10-01",
    });
    expect(comparisonRange("2026-11-03", "2026-11-04", "same_weekday")).toEqual({
      from: "2026-10-27",
      to: "2026-10-28",
    });
  });

  it("week before is the same dates a week earlier, not the previous period", () => {
    // 7–21 Nov is the equally long period before; 14–28 Nov is the same dates a week back.
    expect(comparisonRange("2026-11-21", "2026-12-05", "previous_period")).toEqual({
      from: "2026-11-07",
      to: "2026-11-21",
    });
    expect(comparisonRange("2026-11-21", "2026-12-05", "wow")).toEqual({
      from: "2026-11-14",
      to: "2026-11-28",
    });
  });

  it("month before is the same dates a calendar month earlier, not the previous period", () => {
    expect(comparisonRange("2026-11-21", "2026-12-05", "mom")).toEqual({
      from: "2026-10-21",
      to: "2026-11-05",
    });
    expect(comparisonRange("2026-10-05", "2026-10-20", "mom")).toEqual({
      from: "2026-09-05",
      to: "2026-09-20",
    });
    // A day the earlier month does not have clamps to its last day.
    expect(comparisonRange("2026-03-31", "2026-04-30", "mom")).toEqual({
      from: "2026-02-28",
      to: "2026-03-30",
    });
  });

  it("tells settled-payout figures from order-based ones", () => {
    for (const key of [
      "payout_pct",
      "effective_discount_pct",
      "commission_pct",
      "net_payout_paise",
    ]) {
      expect(isSettledPayoutKey(key), key).toBe(true);
    }
    for (const key of ["delivered_orders", "ops_sales_paise", "swiggy_net_sales_paise"]) {
      expect(isSettledPayoutKey(key), key).toBe(false);
    }
  });

  it("names the last complete day and treats a late day with a stored figure as complete", () => {
    expect(
      lastCompleteDay(
        [
          { date: "2026-11-01", status: "fresh", hasValue: true },
          { date: "2026-11-02", status: "late", hasValue: false },
        ],
        "2026-11-01",
        "2026-11-03",
      ),
    ).toBe("2026-11-01");
    expect(
      lastCompleteDay(
        [
          { date: "2026-11-01", status: "fresh", hasValue: true },
          { date: "2026-11-02", status: "late", hasValue: true },
        ],
        "2026-11-01",
        "2026-11-03",
      ),
    ).toBe("2026-11-02");
    expect(lastCompleteDay([], "2026-11-01", "2026-11-03")).toBeNull();
  });

  it("picks the last seven complete days with sales and drops a trailing unstored day", () => {
    const days = [
      { date: "2026-11-01", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-02", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-03", status: "fresh" as const, hasValue: true, hasSales: false },
      { date: "2026-11-04", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-05", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-06", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-07", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-08", status: "fresh" as const, hasValue: true, hasSales: true },
      { date: "2026-11-09", status: "late" as const, hasValue: false, hasSales: false },
    ];
    expect(lastDaysWithSales(days, "2026-11-01", "2026-11-10", 7)).toEqual({
      from: "2026-11-01",
      to: "2026-11-09",
      lastCompleteDay: "2026-11-08",
      days: [
        "2026-11-01",
        "2026-11-02",
        "2026-11-04",
        "2026-11-05",
        "2026-11-06",
        "2026-11-07",
        "2026-11-08",
      ],
    });
  });

  it("rejects offer orders that are not a whole number or that exceed delivered orders", () => {
    expect(saneOfferOrders(10, 12)).toEqual({ value: 10 });
    expect(saneOfferOrders(null, 12)).toEqual({ value: null });
    expect(saneOfferOrders(10.5, 12).value).toBeNull();
    expect(saneOfferOrders(20, 12).value).toBeNull();
    expect(saneOfferOrders(20, 12).reason).toMatch(/delivered orders/i);
  });

  it("aliases previous_period to wow and same_weekday_last_week to a seven-day shift", () => {
    expect(comparisonRange("2026-10-08", "2026-10-15", "previous_period")).toEqual({
      from: "2026-10-01",
      to: "2026-10-08",
    });
    expect(comparisonRange("2026-11-03", "2026-11-04", "same_weekday_last_week")).toEqual({
      from: "2026-10-27",
      to: "2026-10-28",
    });
    expect(
      comparisonRange("2026-10-08", "2026-10-15", "custom", {
        from: "2026-09-01",
        to: "2026-09-08",
      }),
    ).toEqual({ from: "2026-09-01", to: "2026-09-08" });
  });
});
