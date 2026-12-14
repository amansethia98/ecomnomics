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
