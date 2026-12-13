import { describe, expect, it } from "vitest";
import type { DiscountsKeySum } from "./owner-discounts.js";
import { assembleDiscountsDays } from "./owner-discounts.js";
import { OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";

const row = (platform: string, key: string, total: number, outlets = 1): DiscountsKeySum => ({
  platform,
  key,
  date: "2026-03-02",
  total,
  outlets,
});

describe("assembleDiscountsDays", () => {
  it("builds Zomato's order value as sales plus discount, and takes Swiggy's own", () => {
    const days = assembleDiscountsDays([
      row("zomato", OVERVIEW_ORDERS_KEY, 10),
      row("zomato", "discount_paise", 2_000),
      row("zomato", "ops_sales_paise", 8_000),
      row("zomato", "offer_orders", 7),
      row("zomato", "offer_gross_sales_paise", 6_000),
      row("swiggy", OVERVIEW_ORDERS_KEY, 5),
      row("swiggy", "discount_paise", 1_500),
      row("swiggy", "swiggy_net_sales_paise", 3_000),
      row("swiggy", "swiggy_gmv_paise", 5_000),
      row("swiggy", "discounted_orders", 4),
    ]);
    expect(days).toEqual([
      {
        app: "swiggy",
        date: "2026-03-02",
        orders: 5,
        discount: 1_500,
        sales: 3_000,
        orderValue: 5_000,
        discountedOrders: 4,
        offerSales: null,
      },
      {
        app: "zomato",
        date: "2026-03-02",
        orders: 10,
        discount: 2_000,
        sales: 8_000,
        orderValue: 10_000,
        discountedOrders: 7,
        offerSales: 6_000,
      },
    ]);
  });

  it("leaves a figure out when fewer outlets sent it than sent orders, and skips days with no orders", () => {
    const days = assembleDiscountsDays([
      row("zomato", OVERVIEW_ORDERS_KEY, 20, 2),
      row("zomato", "discount_paise", 2_000, 1),
      row("zomato", "ops_sales_paise", 8_000, 2),
      row("swiggy", "discount_paise", 1_500),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      app: "zomato",
      discount: null,
      sales: 8_000,
      orderValue: null,
    });
  });

  it("adds rows of one civil day stored on India midnight and on UTC midnight", () => {
    const days = assembleDiscountsDays([
      row("swiggy", OVERVIEW_ORDERS_KEY, 3, 1),
      row("swiggy", OVERVIEW_ORDERS_KEY, 4, 1),
      row("swiggy", "discount_paise", 100, 1),
      row("swiggy", "discount_paise", 200, 1),
    ]);
    expect(days[0]).toMatchObject({ orders: 7, discount: 300 });
  });
});
