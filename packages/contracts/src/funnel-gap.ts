import type { OpsPlatform } from "./ops/types.js";

export type DashState = "ok" | "pending" | "missing" | "updating";

/** One stored day or week reading for a metric. */
export interface DashReading {
  from: string;
  grain: "day" | "week";
  platform: OpsPlatform;
  key: string;
  value: number | null;
  state: DashState;
}

/** Funnel counts that must not be stored as 0 when the same day has deliveries. */
export const FUNNEL_COUNT_KEYS = [
  "impressions",
  "menu_opens",
  "cart_builds",
  "swiggy_funnel_orders",
  "placed_orders",
] as const;

export type FunnelCountKey = (typeof FUNNEL_COUNT_KEYS)[number];

function isFunnelCountKey(key: string): key is FunnelCountKey {
  return (FUNNEL_COUNT_KEYS as readonly string[]).includes(key);
}

/**
 * Days where the funnel is impossible: carts are zero, funnel orders are
 * zero while deliveries exist, or orders exceed carts. Those days are not
 * a rate — for any of the three funnel rates.
 */
export function incomparableFunnelDays(readings: readonly DashReading[]): string[] {
  const dates = new Set<string>();
  const days = new Set<string>();
  for (const reading of readings) {
    if (reading.grain === "day") days.add(`${reading.platform}\t${reading.from}`);
  }
  for (const slot of days) {
    const tab = slot.indexOf("\t");
    const platform = slot.slice(0, tab) as OpsPlatform;
    const from = slot.slice(tab + 1);
    const readingValue = (key: string): number | null => {
      const row = readings.find(
        (reading) =>
          reading.grain === "day" &&
          reading.platform === platform &&
          reading.from === from &&
          reading.key === key &&
          reading.state === "ok",
      );
      return row?.value ?? null;
    };
    const carts = readingValue("cart_builds");
    const orders = readingValue(platform === "swiggy" ? "swiggy_funnel_orders" : "placed_orders");
    const delivered = readingValue("delivered_orders");
    // Only drop carts === 0 when the day had deliveries. A genuine quiet day
    // (delivered, carts, and orders all 0) stays in impressions/menu rates.
    if (orders != null && delivered != null && delivered > 0 && orders === 0) dates.add(from);
    if (delivered != null && delivered > 0 && carts === 0) dates.add(from);
    if (carts != null && orders != null && orders > carts) dates.add(from);
  }
  return [...dates].sort();
}

/** Clear lagged/missing funnel zeros on a day that still has deliveries. */
export function nullZeroedFunnelWhenDelivered<
  T extends { key: string; periodStart: string; value: number | null },
>(rows: T[]): T[] {
  const deliveredByPeriod = new Map<string, number>();
  for (const row of rows) {
    if (row.key !== "delivered_orders" || row.value == null) continue;
    deliveredByPeriod.set(
      row.periodStart,
      (deliveredByPeriod.get(row.periodStart) ?? 0) + row.value,
    );
  }
  for (const row of rows) {
    if (!isFunnelCountKey(row.key) || row.value !== 0) continue;
    if ((deliveredByPeriod.get(row.periodStart) ?? 0) > 0) row.value = null;
  }
  return rows;
}
