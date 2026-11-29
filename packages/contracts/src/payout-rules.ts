/**
 * Locked Stage 1 payout rules (item I), 29 Nov 2026.
 *
 * Q29 (Aman, verified on real Zomato and Swiggy settlement files): a number
 * sits on the placed day. Both platforms' Order Level sheets only carry
 * `Order Date`. There is no delivery timestamp column. Daily business reports
 * group by that same date.
 *
 * Zomato complaint deduction is the complaints and cancellation line, not the
 * wider "Other order level deductions" bucket.
 *
 * Swiggy Toing (and train) rows in the same annexure stay inside that
 * restaurant's Swiggy totals. They are not another outlet. They are also
 * listed separately on categories.
 */
/** Locked answer to Q29: attribute an order to its Order Date (the placed day). */
export const ORDER_ATTRIBUTION = "order_date" as const;

function normLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

export type OrderAttribution = typeof ORDER_ATTRIBUTION;

export function isZomatoOtherOrderLevelDeductionsLine(label: string): boolean {
  return normLabel(label).includes("other order level deduction");
}

/**
 * Zomato breakup C / order-level compensation or recoupment.
 * Explicitly excludes the wider "Other order level deductions" line (D).
 */
export function isZomatoComplaintCancellationLine(label: string): boolean {
  const text = normLabel(label);
  if (!text || isZomatoOtherOrderLevelDeductionsLine(text)) return false;
  if (text.includes("compensation") || text.includes("recoupment")) return true;
  if (text.includes("complaint") && text.includes("cancellation")) return true;
  if (text.includes("customer complaint")) return true;
  return false;
}

export function swiggyChannelCategory(value: string): "TRAIN_ORDER" | "Toing" | string | null {
  const text = value.trim();
  if (!text) return null;
  if (normLabel(text).includes("train")) return "TRAIN_ORDER";
  if (normLabel(text).includes("toing")) return "Toing";
  return text;
}

/** Toing and train orders in the same annexure belong in the restaurant Swiggy total. */
export const SWIGGY_CHANNELS_IN_RESTAURANT_TOTAL = ["Toing", "TRAIN_ORDER"] as const;
