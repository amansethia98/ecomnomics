import { describe, expect, it } from "vitest";
import { metricDefinition } from "./metric-dictionary.js";
import {
  canSumAcrossDays,
  comparisonRange,
  lastCompleteDay,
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
    expect(comparisonRange("2026-10-05", "2026-10-20", "mom")).toEqual({
      from: "2026-09-20",
      to: "2026-10-05",
    });
    expect(comparisonRange("2026-11-03", "2026-11-04", "same_weekday")).toEqual({
      from: "2026-10-27",
      to: "2026-10-28",
    });
  });

  it("names the last complete day and skips a late day without a figure", () => {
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
    expect(lastCompleteDay([], "2026-11-01", "2026-11-03")).toBeNull();
  });

  it("rejects offer orders that are not a whole number or that exceed delivered orders", () => {
    expect(saneOfferOrders(10, 12)).toEqual({ value: 10 });
    expect(saneOfferOrders(null, 12)).toEqual({ value: null });
    expect(saneOfferOrders(10.5, 12).value).toBeNull();
    expect(saneOfferOrders(20, 12).value).toBeNull();
    expect(saneOfferOrders(20, 12).reason).toMatch(/delivered orders/i);
  });
});
