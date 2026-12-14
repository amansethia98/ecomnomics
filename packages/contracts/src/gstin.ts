/** GSTIN helpers shared by Settings › Profile and the Accounting Summary. */
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

export function normaliseGstin(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/\s+/g, "").toUpperCase();
  return text === "" ? null : text;
}

/** 15 characters: 2 digits, 5 letters, 4 digits, a letter, a letter or digit, Z, a letter or digit. */
export function isGstinShape(value: string): boolean {
  return GSTIN_SHAPE.test(value);
}

export const GSTIN_SHAPE_MESSAGE =
  "A GSTIN has 15 letters and numbers, like 22AAAAA0000A1Z5. Check it.";

/** The GSTIN an outlet files under: its own, else the restaurant's. */
export function effectiveGstin(
  outletGstin: string | null | undefined,
  restaurantGstin: string | null | undefined,
): { gstin: string | null; source: "outlet" | "restaurant" | null } {
  const own = normaliseGstin(outletGstin);
  if (own) return { gstin: own, source: "outlet" };
  const fallback = normaliseGstin(restaurantGstin);
  if (fallback) return { gstin: fallback, source: "restaurant" };
  return { gstin: null, source: null };
}
