/**
 * 28-day anonymised golden fixture for the Stage 2 numbers service.
 * Demo Kitchen only — no real restaurant names, IDs, or sales.
 *
 * Window: 2026-10-01 .. 2026-10-29 (exclusive end). Today is 2026-11-15,
 * so October is closed. Hand-checked totals are in GOLDEN_28_EXPECTED.
 */

import type { DataHealthStatus } from "./data-health.js";
import { addIsoDays, daysBetween } from "./metric-dates.js";

export const GOLDEN_OUTLET = { id: "outlet-demo-north", name: "North Hall" };

export const GOLDEN_FROM = "2026-10-01";
export const GOLDEN_TO = "2026-10-29";
export const GOLDEN_TODAY = "2026-11-15";

const ZERO = "2026-10-05";
const MISSING_ZOMATO = "2026-10-12";
const MISSING_SWIGGY = "2026-10-18";
const RESTATED_SWIGGY = "2026-10-20";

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

function zomatoOrders(day: string): number {
  if (day === ZERO) return 0;
  const n = Number(day.slice(-2));
  return 10 + (n % 7);
}

function swiggyOrders(day: string): number {
  if (day === ZERO) return 0;
  const n = Number(day.slice(-2));
  return 8 + (n % 5);
}

export function goldenFacts(): GoldenFact[] {
  const facts: GoldenFact[] = [];
  for (const day of daysBetween(GOLDEN_FROM, GOLDEN_TO)) {
    const next = addIsoDays(day, 1);
    if (day !== MISSING_ZOMATO) {
      const orders = zomatoOrders(day);
      facts.push(
        fact("zomato", "delivered_orders", day, next, orders),
        fact("zomato", "ops_sales_paise", day, next, orders * 45_000),
        fact("zomato", "impressions", day, next, orders * 20),
        fact("zomato", "menu_opens", day, next, orders * 8),
        fact("zomato", "cart_builds", day, next, orders === 0 ? 0 : orders + 5),
        fact("zomato", "placed_orders", day, next, orders === 0 ? 0 : orders + 1),
        fact("zomato", "lunch_orders", day, next, Math.floor(orders / 2)),
        fact("zomato", "dinner_orders", day, next, orders - Math.floor(orders / 2)),
        fact("zomato", "offer_orders", day, next, orders === 0 ? 0 : Math.min(3, orders)),
        fact(
          "zomato",
          "offer_gross_sales_paise",
          day,
          next,
          orders === 0 ? 0 : Math.min(3, orders) * 45_000,
        ),
      );
    }
    if (day !== MISSING_SWIGGY) {
      const orders = swiggyOrders(day);
      facts.push(
        fact("swiggy", "delivered_orders", day, next, orders),
        fact("swiggy", "swiggy_net_sales_paise", day, next, orders * 42_000),
        fact("swiggy", "impressions", day, next, orders * 18),
        fact("swiggy", "menu_opens", day, next, orders * 7),
        fact("swiggy", "cart_builds", day, next, orders === 0 ? 0 : orders + 4),
        fact("swiggy", "swiggy_funnel_orders", day, next, orders),
        fact("swiggy", "lunch_orders", day, next, Math.floor(orders / 2)),
        fact("swiggy", "dinner_orders", day, next, orders - Math.floor(orders / 2)),
      );
    }
  }
  facts.push(
    fact("swiggy", "swiggy_new_customers", GOLDEN_FROM, "2026-11-01", 40, "month"),
    fact("swiggy", "swiggy_repeat_customers", GOLDEN_FROM, "2026-11-01", 30, "month"),
    fact("swiggy", "swiggy_dormant_customers", GOLDEN_FROM, "2026-11-01", 2, "month"),
  );
  return facts;
}

function fact(
  platform: "zomato" | "swiggy",
  key: string,
  date: string,
  periodEnd: string,
  value: number,
  granularity: "day" | "month" = "day",
): GoldenFact {
  return {
    outletId: GOLDEN_OUTLET.id,
    platform,
    key,
    date,
    value,
    valueBoolean: null,
    granularity,
    periodEnd,
  };
}

export function goldenHealth(): GoldenHealth[] {
  const rows: GoldenHealth[] = [];
  for (const day of daysBetween(GOLDEN_FROM, GOLDEN_TO)) {
    rows.push({
      outletId: GOLDEN_OUTLET.id,
      platform: "zomato",
      date: day,
      status: day === MISSING_ZOMATO ? "missing" : "fresh",
      lagBanner: false,
    });
    rows.push({
      outletId: GOLDEN_OUTLET.id,
      platform: "swiggy",
      date: day,
      status: day === MISSING_SWIGGY ? "missing" : day === RESTATED_SWIGGY ? "restated" : "fresh",
      lagBanner: false,
    });
  }
  return rows;
}

export function goldenFetches() {
  return [
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "zomato" as const,
      from: GOLDEN_FROM,
      to: MISSING_ZOMATO,
      status: "stored",
    },
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "zomato" as const,
      from: addIsoDays(MISSING_ZOMATO, 1),
      to: GOLDEN_TO,
      status: "stored",
    },
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "swiggy" as const,
      from: GOLDEN_FROM,
      to: MISSING_SWIGGY,
      status: "stored",
    },
    {
      outletId: GOLDEN_OUTLET.id,
      platform: "swiggy" as const,
      from: addIsoDays(MISSING_SWIGGY, 1),
      to: GOLDEN_TO,
      status: "stored",
    },
  ];
}

/** Hand-checked totals for the 28-day window (missing days omitted, the zero day kept). */
export const GOLDEN_28_EXPECTED = {
  zomatoDelivered: 334,
  swiggyDelivered: 261,
  allDelivered: 595,
  zomatoSalesPaise: 15_030_000,
  swiggySalesPaise: 10_962_000,
  zomatoAovPaise: 45_000,
  swiggyAovPaise: 42_000,
  zomatoMissing: [MISSING_ZOMATO],
  swiggyMissing: [MISSING_SWIGGY],
  zeroDay: ZERO,
  monthCustomers: { new: 40, repeat: 30, dormant: 2 },
} as const;
