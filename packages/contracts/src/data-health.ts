/**
 * Per restaurant, platform and civil day: fresh / late / missing / restated.
 * A missing day must never be shown as zero. Swiggy's 48-hour lag is a
 * late banner, not a gap of zeroes.
 */
import { addIsoDays } from "./metric-dates.js";

export const DATA_HEALTH_STATUSES = ["fresh", "late", "missing", "restated"] as const;
export type DataHealthStatus = (typeof DATA_HEALTH_STATUSES)[number];

export const SWIGGY_LAG_HOURS = 48;

export type DataHealthPlatform = "zomato" | "swiggy";

export interface StoredDayFile {
  fetchId: string;
  storedAt: string;
}

export interface DayHealthInput {
  date: string;
  platform: DataHealthPlatform;
  stores: readonly StoredDayFile[];
  /** True when a fetch requested this day but the effective period ended before it. */
  clampedOff?: boolean;
}

export interface DayHealth {
  date: string;
  platform: DataHealthPlatform;
  status: DataHealthStatus;
  lagBanner: boolean;
}

/**
 * First civil day that may still be unclosed for Swiggy on `asOf`
 * (48-hour lag, treated as two calendar days). On 29 Nov, that is 28 Nov.
 */
export function swiggyFirstUnclosedDay(asOf: string): string {
  return addIsoDays(asOf, -1);
}

export function isSwiggyLagDay(date: string, asOf: string): boolean {
  return date >= swiggyFirstUnclosedDay(asOf);
}

export function dayHealth(input: DayHealthInput, asOf: string): DayHealth {
  const { date, platform, stores, clampedOff } = input;
  const lagDay = platform === "swiggy" && isSwiggyLagDay(date, asOf);
  const lagBanner = lagDay || Boolean(clampedOff && platform === "swiggy");

  if (stores.length >= 2) {
    return { date, platform, status: "restated", lagBanner: false };
  }
  if (stores.length === 1) {
    return { date, platform, status: "fresh", lagBanner: false };
  }
  if (clampedOff || lagDay) {
    return { date, platform, status: "late", lagBanner };
  }
  return { date, platform, status: "missing", lagBanner: false };
}

/**
 * Days in [requestedStart, requestedEnd) that are at or after effectiveEnd
 * were requested but not on the partner page (clamped). They are late, not zero.
 */
export function clampedDays(
  requestedStart: string,
  requestedEnd: string,
  effectiveEnd: string,
): string[] {
  const start = requestedStart > effectiveEnd ? requestedStart : effectiveEnd;
  const out: string[] = [];
  for (let day = start; day < requestedEnd; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

export function healthForWindow(days: readonly DayHealthInput[], asOf: string): DayHealth[] {
  return days.map((day) => dayHealth(day, asOf));
}

/**
 * A missing (or late, unstored) day must not become a numeric zero.
 * Return null when there is no figure to show.
 */
export function valueForHealth(
  status: DataHealthStatus,
  storedValue: number | null | undefined,
): number | null {
  if (status === "missing" || status === "late") {
    return storedValue == null ? null : storedValue;
  }
  return storedValue ?? null;
}

export function lagBannerForRead(
  platform: "zomato" | "swiggy" | "all",
  days: readonly DayHealth[],
): boolean | null {
  if (platform === "zomato") return null;
  return days.some((day) => day.lagBanner);
}

/**
 * Stage 2 lag banner for a metrics read. Computed from the requested window
 * and `today`, even when `data_health_days` is empty or stored lag flags
 * are all false.
 *
 * - `null` only on a Zomato-only read.
 * - `true` on Swiggy and All when the window includes `today`, `today - 1d`,
 *   or `today - 2d` if Swiggy's latest stored day is behind `today - 2d`.
 * - `false` otherwise, when the window is outside that lag and (for the
 *   today-2 case) Swiggy data is complete through that day.
 */
export function swiggyWindowLagBanner(
  platform: "zomato" | "swiggy" | "all",
  from: string,
  to: string,
  today: string,
  latestStoredSwiggyDay: string | null = null,
): boolean | null {
  if (platform === "zomato") return null;
  if (to <= from) return false;
  const todayPlus1 = addIsoDays(today, 1);
  const firstUnclosed = swiggyFirstUnclosedDay(today);
  if (from < todayPlus1 && to > firstUnclosed) return true;
  const todayMinus2 = addIsoDays(today, -2);
  if (from <= todayMinus2 && to > todayMinus2) {
    if (latestStoredSwiggyDay == null || latestStoredSwiggyDay < todayMinus2) return true;
  }
  return false;
}
