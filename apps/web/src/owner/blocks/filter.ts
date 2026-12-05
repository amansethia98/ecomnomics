import type { OwnerCompare, OwnerGrain } from "@rakazo/contracts";
import { addIsoDays } from "@rakazo/contracts";
import type { BlockPlatform } from "./format";

export type FilterPeriod = "daily" | "weekly" | "monthly" | "custom";
export type FilterCompare =
  | "none"
  | Extract<OwnerCompare, "previous_period" | "same_weekday_last_week" | "wow" | "mom">;

export interface MetricsFilter {
  /** Empty means every outlet. */
  outletIds: string[];
  platform: BlockPlatform;
  period: FilterPeriod;
  /** Inclusive first day. */
  from: string;
  /** Exclusive end, as the numbers service expects. */
  to: string;
  compare: FilterCompare;
}

const PERIOD_DAYS: Record<Exclude<FilterPeriod, "custom">, number> = {
  daily: 14,
  weekly: 28,
  monthly: 90,
};

/** Defaults end yesterday: today's numbers are never complete. */
export function defaultFilter(today: string): MetricsFilter {
  return periodFilter("weekly", today, {
    outletIds: [],
    platform: "all",
    compare: "previous_period",
  });
}

export function periodFilter(
  period: Exclude<FilterPeriod, "custom">,
  today: string,
  rest: Pick<MetricsFilter, "outletIds" | "platform" | "compare">,
): MetricsFilter {
  return { ...rest, period, from: addIsoDays(today, -PERIOD_DAYS[period]), to: today };
}

export function grainFor(period: FilterPeriod): OwnerGrain {
  if (period === "weekly") return "week_mon_sun";
  if (period === "monthly") return "month";
  return "day";
}

/** Query string for GET /api/v1/restaurants/:id/metrics. */
export function metricsSearch(filter: MetricsFilter, keys: readonly string[]): URLSearchParams {
  const params = new URLSearchParams();
  params.set("platform", filter.platform);
  params.set("from", filter.from);
  params.set("to", filter.to);
  params.set("grain", grainFor(filter.period));
  params.set("keys", keys.join(","));
  if (filter.outletIds.length > 0) params.set("outletIds", filter.outletIds.join(","));
  if (filter.compare !== "none") params.set("compare", filter.compare);
  return params;
}

export function sameFilter(a: MetricsFilter, b: MetricsFilter): boolean {
  return (
    a.platform === b.platform &&
    a.period === b.period &&
    a.from === b.from &&
    a.to === b.to &&
    a.compare === b.compare &&
    a.outletIds.length === b.outletIds.length &&
    a.outletIds.every((id) => b.outletIds.includes(id))
  );
}
