import type { CompareCell, CompareUnit } from "@rakazo/contracts";
import {
  changeArrow,
  changePct,
  formatChangePct,
  formatCount,
  formatRupeeCard,
  roundedChangePct,
} from "../overview/overview-model";

/** Indian-grouped rupees from paise. Real zeros stay ₹0; null is never shown as ₹0. */
export function formatComparePaise(paise: number | null | undefined): string {
  if (paise == null) return "—";
  return formatRupeeCard(paise);
}

export function formatCompareCount(value: number | null | undefined): string {
  if (value == null) return "—";
  return formatCount(value);
}

/** Prep time: one decimal + " min". */
export function formatCompareMinutes(value: number | null | undefined): string {
  if (value == null) return "—";
  return `${value.toFixed(1)} min`;
}

/** Rating: two decimals. */
export function formatCompareRating(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toFixed(2);
}

/** Per ₹100 rows: two decimal rupees (value is already rupees, not paise). */
export function formatComparePer100(value: number | null | undefined): string {
  if (value == null) return "—";
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  const text = abs.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}₹${text}`;
}

export function formatCompareValue(value: number | null | undefined, unit: CompareUnit): string {
  if (unit === "paise") return formatComparePaise(value);
  if (unit === "count") return formatCompareCount(value);
  if (unit === "minutes") return formatCompareMinutes(value);
  if (unit === "rating") return formatCompareRating(value);
  if (unit === "per100") return formatComparePer100(value);
  if (unit === "pct") {
    if (value == null) return "—";
    return `${Math.round(value)}%`;
  }
  return "—";
}

export function formatWasLine(
  previous: number | null | undefined,
  unit: CompareUnit,
): string | null {
  if (previous == null) return null;
  return `was ${formatCompareValue(previous, unit)}`;
}

/**
 * Change % for a day cell. Uses matched when present (partial compare); no % when previous or
 * the compare base is missing or previous is 0.
 */
export function compareChangePct(cell: CompareCell): number | null {
  const base = cell.matched !== undefined ? cell.matched : cell.value;
  return changePct(base ?? null, cell.previous);
}

export type CompareChangeTone = "good" | "bad" | "flat" | "na";

export function compareChangeTone(
  pct: number | null,
  higherIsBetter: boolean | null,
): CompareChangeTone {
  if (pct == null || higherIsBetter == null) return "na";
  const rounded = roundedChangePct(pct);
  if (rounded === 0) return "flat";
  const up = rounded > 0;
  return (higherIsBetter && up) || (!higherIsBetter && !up) ? "good" : "bad";
}

/** Percent pill text with arrow, e.g. "↗ +25.9%". Null when there is no %. */
export function formatCompareChangePill(
  cell: CompareCell,
  higherIsBetter: boolean | null,
): { text: string; tone: CompareChangeTone } | null {
  if (higherIsBetter == null) return null;
  const pct = compareChangePct(cell);
  if (pct == null) return null;
  const shown = formatChangePct(pct);
  if (shown == null) return null;
  const arrow = changeArrow(pct);
  return { text: `${arrow} ${shown}`, tone: compareChangeTone(pct, higherIsBetter) };
}

/**
 * Per ₹100 change pill in rupees (e.g. "↘ −₹1.44"), not %. Null when previous missing or no pill.
 */
export function formatPer100ChangePill(
  cell: CompareCell,
  higherIsBetter: boolean | null,
): { text: string; tone: CompareChangeTone } | null {
  if (higherIsBetter == null) return null;
  if (cell.value == null || cell.previous == null) return null;
  const delta = cell.value - cell.previous;
  const rounded = Math.round(delta * 100) / 100;
  if (rounded === 0) {
    return { text: `→ ₹0.00`, tone: "flat" };
  }
  const sign = rounded > 0 ? "+" : "−";
  const arrow = rounded > 0 ? "↗" : "↘";
  const abs = Math.abs(rounded).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const up = rounded > 0;
  const tone: CompareChangeTone =
    (higherIsBetter && up) || (!higherIsBetter && !up) ? "good" : "bad";
  return { text: `${arrow} ${sign}₹${abs}`, tone };
}

/**
 * Absent cell copy for the Apps table. Never ₹0.
 * `app` is the column whose cell is absent (e.g. Swiggy column → "Not given by Swiggy").
 */
export function formatAbsentLabel(absent: CompareCell["absent"], app: "zomato" | "swiggy"): string {
  if (absent === "not_given") return notGivenByLabel(app);
  if (absent === "no_orders") return "—";
  if (absent === "awaiting_payout" || absent === "not_in_yet") return "Not in yet";
  return "—";
}

/** "Not given by X" where X is the app that does not supply the metric. */
export function notGivenByLabel(missingApp: "zomato" | "swiggy"): string {
  return missingApp === "zomato" ? "Not given by Zomato" : "Not given by Swiggy";
}
