import type { CompareAppsExtraKey, CompareOutletsExtraKey } from "@rakazo/contracts";
import {
  COMPARE_APPS_EXTRA_KEYS,
  COMPARE_OUTLETS_EXTRA_KEYS,
  compareMetricsStorageKey,
} from "@rakazo/contracts";

export type CompareView = "apps" | "outlets";

const APPS_SET = new Set<string>(COMPARE_APPS_EXTRA_KEYS);
const OUTLETS_SET = new Set<string>(COMPARE_OUTLETS_EXTRA_KEYS);

function allowedFor(view: CompareView): Set<string> {
  return view === "apps" ? APPS_SET : OUTLETS_SET;
}

/** Drop unknown / retired keys so a renamed metric never sticks around. */
export function sanitizeExtraKeys(view: CompareView, keys: readonly string[]): string[] {
  const allowed = allowedFor(view);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of keys) {
    if (!allowed.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function loadCompareExtras(restaurantId: string, view: CompareView): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(compareMetricsStorageKey(restaurantId, view));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return sanitizeExtraKeys(
      view,
      parsed.filter((item): item is string => typeof item === "string"),
    );
  } catch {
    return [];
  }
}

export function saveCompareExtras(
  restaurantId: string,
  view: CompareView,
  keys: readonly string[],
): void {
  if (typeof window === "undefined") return;
  const cleaned = sanitizeExtraKeys(view, keys);
  const storageKey = compareMetricsStorageKey(restaurantId, view);
  try {
    if (cleaned.length === 0) {
      window.localStorage.removeItem(storageKey);
      return;
    }
    window.localStorage.setItem(storageKey, JSON.stringify(cleaned));
  } catch {
    // Quota / private mode: keep the in-memory choice; ignore persistence failure.
  }
}

/** Clears remembered extras for this restaurant + view. */
export function resetCompareExtras(restaurantId: string, view: CompareView): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(compareMetricsStorageKey(restaurantId, view));
  } catch {
    // ignore
  }
}

export function isAppsExtraKey(key: string): key is CompareAppsExtraKey {
  return APPS_SET.has(key);
}

export function isOutletsExtraKey(key: string): key is CompareOutletsExtraKey {
  return OUTLETS_SET.has(key);
}

/** Dropdown groups for the Apps "+ Add metric" panel (exact approved names). */
export const COMPARE_APPS_EXTRA_GROUPS: ReadonlyArray<{
  title: string;
  keys: readonly CompareAppsExtraKey[];
}> = [
  {
    title: "CUSTOMERS",
    keys: ["repeat_customer_orders", "lapsed_dormant_orders"],
  },
  {
    title: "PEOPLE SEEING YOU",
    keys: ["impressions", "menu_opens", "cart_builds"],
  },
  {
    title: "RATINGS AND DELAYS",
    keys: ["rated_orders", "poor_rated_orders", "late_10_min"],
  },
  {
    title: "ADS",
    keys: ["ads_orders", "ads_sales"],
  },
  {
    title: "ONLY ONE APP GIVES THESE",
    keys: ["rating", "lunch_orders", "dinner_orders", "cancelled_by_you"],
  },
];

/** Dropdown groups for the Outlets "+ Add metric" panel. */
export const COMPARE_OUTLETS_EXTRA_GROUPS: ReadonlyArray<{
  title: string;
  keys: readonly CompareOutletsExtraKey[];
}> = [
  {
    title: "ALSO ON THE APPS TAB",
    keys: ["discount_per_order", "new_customer_orders", "complaints"],
  },
  {
    title: "CUSTOMERS",
    keys: ["repeat_customer_orders", "lapsed_dormant_orders"],
  },
  {
    title: "PEOPLE SEEING YOU",
    keys: ["impressions", "menu_opens", "cart_builds"],
  },
  {
    title: "RATINGS AND DELAYS",
    keys: ["rated_orders", "poor_rated_orders", "late_10_min"],
  },
  {
    title: "ADS",
    keys: ["ads_orders", "ads_sales"],
  },
  {
    title: "ONLY ONE APP GIVES THESE",
    keys: ["lunch_orders", "dinner_orders", "cancelled_by_you"],
  },
];
