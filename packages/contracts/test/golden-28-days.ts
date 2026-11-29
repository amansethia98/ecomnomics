/**
 * 28-day anonymised golden fixture for the Stage 2 numbers service.
 * Demo Kitchen only — no real restaurant names, IDs, or sales.
 *
 * Window: 2026-10-01 .. 2026-10-29 (exclusive end). Today is 2026-11-15,
 * so October is closed. Hand-checked totals are in GOLDEN_28_EXPECTED.
 * Late Swiggy days 2026-11-13 (unstored) and 2026-11-14 (stored) sit
 * outside that window so the 28-day totals stay stable.
 */

import type { DataHealthStatus } from "../src/data-health.js";
import { addIsoDays, daysBetween } from "../src/metric-dates.js";

export const GOLDEN_OUTLET = { id: "outlet-demo-north", name: "North Hall" };
export const GOLDEN_OUTLET_SOUTH = { id: "outlet-demo-south", name: "South Hall" };
export const GOLDEN_OUTLETS = [GOLDEN_OUTLET, GOLDEN_OUTLET_SOUTH] as const;

export const GOLDEN_FROM = "2026-10-01";
export const GOLDEN_TO = "2026-10-29";
export const GOLDEN_TODAY = "2026-11-15";

export const GOLDEN_ZERO = "2026-10-05";
export const GOLDEN_MISSING_ZOMATO = "2026-10-12";
export const GOLDEN_MISSING_SWIGGY = "2026-10-18";
export const GOLDEN_RESTATED_SWIGGY = "2026-10-20";
export const GOLDEN_LATE_UNSTORED = "2026-11-13";
export const GOLDEN_LATE_STORED = "2026-11-14";

export interface GoldenFact {
  outletId: string;
  platform: "zomato" | "swiggy";
  key: string;
  date: string;
  value: number;
  valueBoolean: null;
  granularity: "day" | "month";
  periodEnd: string;
}

export interface GoldenHealth {
  outletId: string;
  platform: "zomato" | "swiggy";
  date: string;
  status: DataHealthStatus;
  lagBanner: boolean;
}

function zomatoOrders(outletId: string, day: string): number {
  if (day === GOLDEN_ZERO) return 0;
  const n = Number(day.slice(-2));
  return outletId === GOLDEN_OUTLET_SOUTH.id ? 6 + (n % 5) : 10 + (n % 7);
}

function swiggyOrders(outletId: string, day: string): number {
  if (day === GOLDEN_ZERO) return 0;
  const n = Number(day.slice(-2));
  return outletId === GOLDEN_OUTLET_SOUTH.id ? 5 + (n % 4) : 8 + (n % 5);
}

function zomatoAov(outletId: string): number {
  return outletId === GOLDEN_OUTLET_SOUTH.id ? 50_000 : 45_000;
}

function swiggyAov(outletId: string): number {
  return outletId === GOLDEN_OUTLET_SOUTH.id ? 40_000 : 42_000;
}

export function goldenFacts(): GoldenFact[] {
  const facts: GoldenFact[] = [];
  for (const outlet of GOLDEN_OUTLETS) {
    for (const day of daysBetween(GOLDEN_FROM, GOLDEN_TO)) {
      const next = addIsoDays(day, 1);
      if (day !== GOLDEN_MISSING_ZOMATO) {
        const orders = zomatoOrders(outlet.id, day);
        const offer = orders === 0 ? 0 : Math.min(3, orders);
        facts.push(
          fact(outlet.id, "zomato", "delivered_orders", day, next, orders),
          fact(outlet.id, "zomato", "ops_sales_paise", day, next, orders * zomatoAov(outlet.id)),
          fact(outlet.id, "zomato", "cancelled_orders", day, next, orders === 0 ? 0 : 1),
          fact(outlet.id, "zomato", "impressions", day, next, orders * 20),
          fact(outlet.id, "zomato", "menu_opens", day, next, orders * 8),
          fact(outlet.id, "zomato", "cart_builds", day, next, orders === 0 ? 0 : orders + 5),
          fact(outlet.id, "zomato", "placed_orders", day, next, orders === 0 ? 0 : orders + 1),
          fact(outlet.id, "zomato", "new_user_orders", day, next, Math.floor(orders / 3)),
          fact(
            outlet.id,
            "zomato",
            "repeat_user_orders",
            day,
            next,
            orders - Math.floor(orders / 3),
          ),
          fact(outlet.id, "zomato", "ad_spend_paise", day, next, orders * 1_000),
          fact(outlet.id, "zomato", "ads_sales_paise", day, next, orders * 2_000),
          fact(outlet.id, "zomato", "offer_orders", day, next, offer),
          fact(
            outlet.id,
            "zomato",
            "offer_gross_sales_paise",
            day,
            next,
            offer * zomatoAov(outlet.id),
          ),
          fact(outlet.id, "zomato", "kpt_weighted_sum", day, next, orders * 15),
          fact(outlet.id, "zomato", "online_hours", day, next, 10),
          fact(outlet.id, "zomato", "scheduled_hours", day, next, 12),
          fact(outlet.id, "zomato", "complaints", day, next, orders === 0 ? 0 : 1),
          fact(outlet.id, "zomato", "lunch_orders", day, next, Math.floor(orders / 2)),
          fact(outlet.id, "zomato", "dinner_orders", day, next, orders - Math.floor(orders / 2)),
          fact(
            outlet.id,
            "zomato",
            "rating_snapshot_sum",
            day,
            next,
            outlet.id === GOLDEN_OUTLET_SOUTH.id ? 4.8 : 4.2,
          ),
          fact(outlet.id, "zomato", "rating_snapshot_days", day, next, 1),
          fact(
            outlet.id,
            "zomato",
            "net_payout_paise",
            day,
            next,
            orders * zomatoAov(outlet.id) * 0.7,
          ),
        );
      }
      if (day !== GOLDEN_MISSING_SWIGGY) {
        const orders = swiggyOrders(outlet.id, day);
        facts.push(
          fact(outlet.id, "swiggy", "delivered_orders", day, next, orders),
          fact(
            outlet.id,
            "swiggy",
            "swiggy_net_sales_paise",
            day,
            next,
            orders * swiggyAov(outlet.id),
          ),
          fact(outlet.id, "swiggy", "cancelled_orders", day, next, orders === 0 ? 0 : 1),
          fact(outlet.id, "swiggy", "impressions", day, next, orders * 18),
          fact(outlet.id, "swiggy", "menu_opens", day, next, orders * 7),
          fact(outlet.id, "swiggy", "cart_builds", day, next, orders === 0 ? 0 : orders + 4),
          fact(outlet.id, "swiggy", "swiggy_funnel_orders", day, next, orders),
          fact(outlet.id, "swiggy", "ad_spend_paise", day, next, orders * 800),
          fact(outlet.id, "swiggy", "kpt_weighted_sum", day, next, orders * 14),
          fact(outlet.id, "swiggy", "online_hours", day, next, 11),
          fact(outlet.id, "swiggy", "scheduled_hours", day, next, 12),
          fact(
            outlet.id,
            "swiggy",
            "mfr_accurate_orders",
            day,
            next,
            orders === 0 ? 0 : Math.max(0, orders - 1),
          ),
          fact(outlet.id, "swiggy", "complaints", day, next, orders === 0 ? 0 : 1),
          fact(outlet.id, "swiggy", "lunch_orders", day, next, Math.floor(orders / 2)),
          fact(outlet.id, "swiggy", "dinner_orders", day, next, orders - Math.floor(orders / 2)),
          fact(
            outlet.id,
            "swiggy",
            "net_payout_paise",
            day,
            next,
            orders * swiggyAov(outlet.id) * 0.7,
          ),
        );
      }
    }
    facts.push(
      fact(
        outlet.id,
        "swiggy",
        "swiggy_new_customers",
        GOLDEN_FROM,
        "2026-11-01",
        outlet.id === GOLDEN_OUTLET_SOUTH.id ? 18 : 40,
        "month",
      ),
      fact(
        outlet.id,
        "swiggy",
        "swiggy_repeat_customers",
        GOLDEN_FROM,
        "2026-11-01",
        outlet.id === GOLDEN_OUTLET_SOUTH.id ? 12 : 30,
        "month",
      ),
      fact(
        outlet.id,
        "swiggy",
        "swiggy_dormant_customers",
        GOLDEN_FROM,
        "2026-11-01",
        outlet.id === GOLDEN_OUTLET_SOUTH.id ? 1 : 2,
        "month",
      ),
    );
  }
  // Late Swiggy day with a stored figure (outside the 28-day window).
  facts.push(
    fact(GOLDEN_OUTLET.id, "swiggy", "delivered_orders", GOLDEN_LATE_STORED, "2026-11-15", 9),
    fact(
      GOLDEN_OUTLET.id,
      "swiggy",
      "swiggy_net_sales_paise",
      GOLDEN_LATE_STORED,
      "2026-11-15",
      9 * 42_000,
    ),
  );
  return facts;
}

function fact(
  outletId: string,
  platform: "zomato" | "swiggy",
  key: string,
  date: string,
  periodEnd: string,
  value: number,
  granularity: "day" | "month" = "day",
): GoldenFact {
  return { outletId, platform, key, date, value, valueBoolean: null, granularity, periodEnd };
}

export function goldenHealth(): GoldenHealth[] {
  const rows: GoldenHealth[] = [];
  for (const outlet of GOLDEN_OUTLETS) {
    for (const day of daysBetween(GOLDEN_FROM, GOLDEN_TO)) {
      rows.push({
        outletId: outlet.id,
        platform: "zomato",
        date: day,
        status: day === GOLDEN_MISSING_ZOMATO ? "missing" : "fresh",
        lagBanner: false,
      });
      rows.push({
        outletId: outlet.id,
        platform: "swiggy",
        date: day,
        status:
          day === GOLDEN_MISSING_SWIGGY
            ? "missing"
            : day === GOLDEN_RESTATED_SWIGGY
              ? "restated"
              : "fresh",
        lagBanner: false,
      });
    }
  }
  rows.push(
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "swiggy",
      date: GOLDEN_LATE_UNSTORED,
      status: "late",
      lagBanner: true,
    },
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "swiggy",
      date: GOLDEN_LATE_STORED,
      status: "late",
      lagBanner: true,
    },
  );
  return rows;
}

export function goldenFetches() {
  const rows = [];
  for (const outlet of GOLDEN_OUTLETS) {
    rows.push(
      {
        outletId: outlet.id,
        platform: "zomato" as const,
        from: GOLDEN_FROM,
        to: GOLDEN_MISSING_ZOMATO,
        status: "stored",
      },
      {
        outletId: outlet.id,
        platform: "zomato" as const,
        from: addIsoDays(GOLDEN_MISSING_ZOMATO, 1),
        to: GOLDEN_TO,
        status: "stored",
      },
      {
        outletId: outlet.id,
        platform: "swiggy" as const,
        from: GOLDEN_FROM,
        to: GOLDEN_MISSING_SWIGGY,
        status: "stored",
      },
      {
        outletId: outlet.id,
        platform: "swiggy" as const,
        from: addIsoDays(GOLDEN_MISSING_SWIGGY, 1),
        to: GOLDEN_TO,
        status: "stored",
      },
    );
  }
  return rows;
}

export function sumGolden(
  key: string,
  platform: "zomato" | "swiggy",
  outletId?: string,
  from = GOLDEN_FROM,
  to = GOLDEN_TO,
): number {
  let total = 0;
  for (const row of goldenFacts()) {
    if (row.key !== key || row.platform !== platform || row.granularity !== "day") continue;
    if (outletId && row.outletId !== outletId) continue;
    if (row.date < from || row.date >= to) continue;
    total += row.value;
  }
  return total;
}

/** Hand-checked totals for the 28-day window (missing days omitted, the zero day kept). */
export const GOLDEN_28_EXPECTED = {
  north: {
    zomatoDelivered: 334,
    swiggyDelivered: 261,
    zomatoSalesPaise: 15_030_000,
    swiggySalesPaise: 10_962_000,
    zomatoAovPaise: 45_000,
    swiggyAovPaise: 42_000,
    rating: 4.2,
  },
  south: {
    zomatoDelivered: 210,
    swiggyDelivered: 169,
    zomatoSalesPaise: 10_500_000,
    swiggySalesPaise: 6_760_000,
    zomatoAovPaise: 50_000,
    swiggyAovPaise: 40_000,
    rating: 4.8,
  },
  zomatoDelivered: 544,
  swiggyDelivered: 430,
  allDelivered: 974,
  zomatoSalesPaise: 25_530_000,
  swiggySalesPaise: 17_722_000,
  zomatoAovPaise: 25_530_000 / 544,
  swiggyAovPaise: 17_722_000 / 430,
  zomatoMissing: [GOLDEN_MISSING_ZOMATO],
  swiggyMissing: [GOLDEN_MISSING_SWIGGY],
  zeroDay: GOLDEN_ZERO,
  monthCustomers: {
    new: 40,
    repeat: 30,
    dormant: 2,
    southNew: 18,
    southRepeat: 12,
    southDormant: 1,
  },
  weeks: [
    { from: "2026-10-01", to: "2026-10-05", daysInWeek: 4, isPartialWeek: true, allDelivered: 152 },
    {
      from: "2026-10-05",
      to: "2026-10-12",
      daysInWeek: 7,
      isPartialWeek: false,
      allDelivered: 223,
    },
    {
      from: "2026-10-12",
      to: "2026-10-19",
      daysInWeek: 7,
      isPartialWeek: false,
      allDelivered: 222,
    },
    {
      from: "2026-10-19",
      to: "2026-10-26",
      daysInWeek: 7,
      isPartialWeek: false,
      allDelivered: 262,
    },
    { from: "2026-10-26", to: "2026-10-29", daysInWeek: 3, isPartialWeek: true, allDelivered: 115 },
  ],
} as const;
