import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSwiggyMealtimeCsv } from "./mealtime-parse.js";
import { isHiddenOnOwnerScreen, metricDefinition } from "./metric-dictionary.js";
import { offerOrdersSane, parseOfferCampaignCsv } from "./offer-campaigns.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

describe("owner screen surface", () => {
  it("hides offline time and keeps meal and offer totals visible", () => {
    expect(isHiddenOnOwnerScreen("offline_time_hours")).toBe(true);
    expect(metricDefinition("offline_time_hours")?.ownerScreen).toBe(false);
    expect(isHiddenOnOwnerScreen("lunch_orders")).toBe(false);
    expect(isHiddenOnOwnerScreen("offer_orders")).toBe(false);
    expect(isHiddenOnOwnerScreen("unknown_key")).toBe(false);
  });

  it("allows Swiggy mealtime keys as well as Zomato", () => {
    expect(metricDefinition("lunch_orders")?.platforms).toEqual(["zomato", "swiggy"]);
    expect(metricDefinition("lunch_orders")?.sourceLabel.swiggy?.section).toBe(
      "Mealtime Distribution",
    );
  });
});

describe("offer campaign list", () => {
  it("parses a Zomato Track offers fixture without inventing zeros", () => {
    const text = readFileSync(join(root, "offers/zomato_track_offers_sample.csv"), "utf8");
    const parsed = parseOfferCampaignCsv(text, {
      platform: "zomato",
      source: "zomato_track_offers",
    });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.rows).toEqual([
      {
        platform: "zomato",
        periodStart: "2026-10-01",
        periodEnd: "2026-10-01",
        offerName: "Test Festival Pack",
        offerCode: "FEST10",
        orders: 4,
        discountPaise: 12000,
        salesPaise: 80000,
        source: "zomato_track_offers",
      },
      {
        platform: "zomato",
        periodStart: "2026-10-01",
        periodEnd: "2026-10-01",
        offerName: "Test Lunch Special",
        offerCode: null,
        orders: 2,
        discountPaise: 4050,
        salesPaise: 21000,
        source: "zomato_track_offers",
      },
    ]);
  });

  it("parses a Swiggy coupon performance fixture with rupee marks", () => {
    const text = readFileSync(join(root, "offers/swiggy_coupon_performance_sample.csv"), "utf8");
    const parsed = parseOfferCampaignCsv(text, {
      platform: "swiggy",
      source: "swiggy_coupon_performance",
    });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      offerName: "Test Welcome",
      offerCode: "WELCOME50",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-02",
      orders: 3,
      discountPaise: 9000,
      salesPaise: 60000,
    });
  });

  it("rejects offer orders that are not whole or that exceed delivered orders", () => {
    expect(offerOrdersSane(4, 10)).toBe(true);
    expect(offerOrdersSane(null, 10)).toBe(true);
    expect(offerOrdersSane(4.5, 10)).toBe(false);
    expect(offerOrdersSane(11, 10)).toBe(false);
  });
});

describe("swiggy mealtime", () => {
  it("maps the five slots for one outlet-day", () => {
    const text = readFileSync(join(root, "metrics/swiggy_mealtime_sample.csv"), "utf8");
    const parsed = parseSwiggyMealtimeCsv(text, {
      periodStart: "2026-11-01",
      periodEnd: "2026-11-02",
    });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.rows.map((r) => [r.key, r.orders])).toEqual([
      ["breakfast_orders", 5],
      ["lunch_orders", 12],
      ["snacks_orders", 3],
      ["dinner_orders", 8],
      ["late_night_orders", 1],
    ]);
  });

  it("warns on an unknown slot and does not invent a row", () => {
    const parsed = parseSwiggyMealtimeCsv("Mealtime,Orders\nBrunch,4\nLunch,2\n", {
      periodStart: "2026-11-01",
      periodEnd: "2026-11-02",
    });
    expect(parsed.warnings).toEqual(["unknown_slot:brunch"]);
    expect(parsed.rows).toEqual([
      { periodStart: "2026-11-01", periodEnd: "2026-11-02", key: "lunch_orders", orders: 2 },
    ]);
  });
});
