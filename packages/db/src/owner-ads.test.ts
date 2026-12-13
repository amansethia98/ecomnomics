import { describe, expect, it } from "vitest";
import type { AdsKeySum } from "./owner-ads.js";
import { assembleAdsDays, assembleAdsWeeks } from "./owner-ads.js";
import { OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";

const row = (
  platform: string,
  key: string,
  total: number,
  outlets = 1,
  date = "2026-03-02",
): AdsKeySum => ({
  platform,
  key,
  date,
  total,
  outlets,
});

describe("assembleAdsDays", () => {
  it("maps each app's stored keys and never reads Swiggy's stored spend or return", () => {
    const days = assembleAdsDays([
      row("zomato", OVERVIEW_ORDERS_KEY, 10),
      row("zomato", "ops_sales_paise", 50_000),
      row("zomato", "ad_spend_paise", 6_000),
      row("zomato", "ads_sales_paise", 36_000),
      row("zomato", "ad_orders", 7),
      row("zomato", "ads_impressions", 900),
      row("zomato", "ads_menu_opens", 80),
      row("swiggy", OVERVIEW_ORDERS_KEY, 5),
      row("swiggy", "swiggy_net_sales_paise", 30_000),
      row("swiggy", "cpc_spend_paise", 99_999),
      row("swiggy", "cpc_sales_paise", 12_000),
      row("swiggy", "cpc_orders", 2),
      row("swiggy", "cpc_menu_opens", 20),
    ]);
    expect(days.map((item) => [item.app, item.spend, item.adSales, item.adOrders])).toEqual([
      ["swiggy", null, 12_000, 2],
      ["zomato", 6_000, 36_000, 7],
    ]);
    expect(days[1]?.views).toBe(900);
    expect(days[0]?.menuOpens).toBe(20);
  });

  it("leaves a figure null when fewer outlets have it than reported orders", () => {
    const days = assembleAdsDays([
      row("zomato", OVERVIEW_ORDERS_KEY, 20, 2),
      row("zomato", "ad_spend_paise", 6_000, 1),
      row("zomato", "ops_sales_paise", 60_000, 2),
    ]);
    expect(days[0]?.spend).toBeNull();
    expect(days[0]?.sales).toBe(60_000);
  });

  it("adds rows stored on two midnights of one day and skips days with no orders figure", () => {
    const days = assembleAdsDays([
      row("zomato", OVERVIEW_ORDERS_KEY, 4),
      row("zomato", OVERVIEW_ORDERS_KEY, 6),
      row("zomato", "ad_spend_paise", 100),
      row("zomato", "ad_spend_paise", 200),
      row("zomato", "ad_spend_paise", 50, 1, "2026-03-03"),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0]?.orders).toBe(10);
    expect(days[0]?.spend).toBe(300);
  });
});

describe("assembleAdsWeeks", () => {
  it("keeps ad lines only, sums them by type, and drops weeks with no ad line", () => {
    const cs = new Date("2026-03-01T18:30:00Z");
    const ce = new Date("2026-03-08T18:30:00Z");
    const cs2 = new Date("2026-03-08T18:30:00Z");
    const ce2 = new Date("2026-03-15T18:30:00Z");
    const weeks = assembleAdsWeeks(
      [
        { platform: "swiggy", cs, ce, paid: true },
        { platform: "swiggy", cs: cs2, ce: ce2, paid: false },
      ],
      [
        { platform: "swiggy", cs, ce, type: "CPC ads", amount: 300 },
        { platform: "swiggy", cs, ce, type: "CPC ads", amount: 200 },
        { platform: "swiggy", cs, ce, type: "Commission", amount: 999 },
        { platform: "swiggy", cs: cs2, ce: ce2, type: "Commission", amount: 5 },
      ],
    );
    expect(weeks).toEqual([
      {
        app: "swiggy",
        from: "2026-03-02",
        toInclusive: "2026-03-08",
        paid: true,
        lines: [{ type: "CPC ads", amountPaise: 500 }],
      },
    ]);
  });
});
