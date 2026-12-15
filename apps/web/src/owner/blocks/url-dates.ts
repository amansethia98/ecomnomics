import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import type { OverviewLiveQuery } from "../overview/overview-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The address keys the live pages read their dates from. */
export const URL_DATE_KEYS = [
  "preset",
  "from",
  "to",
  "toInclusive",
  "platform",
  "platforms",
  "compare",
] as const;

/**
 * Filters a live page opens on, read from the address: ?preset=…&from=…&to=…&platform=…&compare=off.
 * A from/to pair alone means custom dates. A backwards pair (to before from) is kept, so the page
 * can say so instead of silently showing other dates; use isBackwardsRange to check.
 */
export function liveInitialFromUrl(params: URLSearchParams): Partial<OverviewLiveQuery> {
  const initial: Partial<OverviewLiveQuery> = {};
  const from = params.get("from");
  const to = params.get("to") ?? params.get("toInclusive");
  const preset = params.get("preset") ?? (from && to ? "custom" : null);
  if (preset && PRESETS.includes(preset)) initial.preset = preset as OwnerDatePreset;
  if (initial.preset === "custom") {
    if (from && to && ISO_DAY.test(from) && ISO_DAY.test(to)) {
      initial.custom = { from, toInclusive: to };
    } else {
      delete initial.preset;
    }
  }
  const platform = params.get("platform") ?? params.get("platforms");
  if (platform === "zomato" || platform === "swiggy") initial.platform = platform;
  const compare = params.get("compare");
  if (compare === "off" || compare === "on") initial.compare = compare;
  return initial;
}

/** Custom dates whose end is before their start. */
export function isBackwardsRange(initial: Partial<OverviewLiveQuery>): boolean {
  return (
    initial.preset === "custom" &&
    initial.custom != null &&
    initial.custom.from > initial.custom.toInclusive
  );
}

/** A key that changes when the address's dates change, so the page reopens on them. */
export function urlDatesKey(params: URLSearchParams): string {
  return URL_DATE_KEYS.map((key) => `${key}=${params.get(key) ?? ""}`).join("&");
}

/** The address with the dates swapped for last month (the friendly fix for backwards dates). */
export function lastMonthParams(current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  next.delete("from");
  next.delete("to");
  next.delete("toInclusive");
  next.set("preset", "last_month");
  return next;
}

/** What a page tells the frame about its filters, so the address and every nav link can carry them. */
export type CarriedFilters = {
  preset: OwnerDatePreset;
  custom?: { from: string; toInclusive: string } | undefined;
  platform?: string | undefined;
  compare?: "on" | "off" | undefined;
};

/**
 * The address with a page's filters written into it: preset always, from and to for Custom,
 * platform when it is one app, compare when it is off. Other keys (readonly, outlet…) stay.
 */
export function withFilters(current: URLSearchParams, filters: CarriedFilters): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const key of URL_DATE_KEYS) next.delete(key);
  next.set("preset", filters.preset);
  if (filters.preset === "custom" && filters.custom) {
    next.set("from", filters.custom.from);
    next.set("to", filters.custom.toInclusive);
  }
  if (filters.platform === "zomato" || filters.platform === "swiggy") {
    next.set("platform", filters.platform);
  }
  if (filters.compare === "off") next.set("compare", "off");
  return next;
}

/** Just the date and app keys of an address (what every nav link carries along). */
export function carriedParams(params: URLSearchParams): URLSearchParams {
  const carried = new URLSearchParams();
  for (const key of URL_DATE_KEYS) {
    const value = params.get(key);
    if (value !== null) carried.set(key, value);
  }
  return carried;
}

/** "?readonly=1&preset=…&from=…" for a nav link: the read-only flag plus the carried dates and app. */
export function carriedSearch(params: URLSearchParams, readOnly: boolean): string {
  const next = new URLSearchParams();
  if (readOnly) next.set("readonly", "1");
  for (const [key, value] of carriedParams(params)) next.set(key, value);
  const text = next.toString();
  return text ? "?" + text : "";
}
