export const OWNER_INPUT_UNITS = ["paise", "paise_per_order", "pct", "bool", "text"] as const;
export type OwnerInputUnit = (typeof OWNER_INPUT_UNITS)[number];

export const OWNER_INPUT_KEYS = [
  "packaging_per_order",
  "packaging_pct",
  "zomato_gst_9_5",
  "ads_include_gst",
  "ads_gst_rate",
  "food_cost_pct",
  "food_cost_month",
  "rent_month",
  "salaries_month",
  "electricity_month",
  "other_month",
  "dinein_sales_month",
  "takeaway_sales_month",
  "interest_tax_month",
] as const;
export type OwnerInputKey = (typeof OWNER_INPUT_KEYS)[number];

export type OwnerInputRow = {
  outletId: string | null;
  key: string;
  unit: OwnerInputUnit;
  valueNumeric: number | null;
  valueText: string | null;
  effectiveFrom: string;
  supersededAt: string | null;
};

/**
 * Latest row for key on civil day D: outlet-specific beats restaurant-wide
 * (`outletId` null). Never zero-fills an unset day.
 */
export function resolveOwnerInput(
  rows: readonly OwnerInputRow[],
  key: string,
  day: string,
  outletId?: string | null,
): OwnerInputRow | null {
  const current = rows.filter(
    (row) => row.key === key && row.supersededAt == null && row.effectiveFrom <= day,
  );
  if (current.length === 0) return null;
  const scoped =
    outletId != null
      ? current.filter((row) => row.outletId === outletId)
      : current.filter((row) => row.outletId == null);
  const pool = scoped.length > 0 ? scoped : current.filter((row) => row.outletId == null);
  if (pool.length === 0) return null;
  return pool.reduce((best, row) => (row.effectiveFrom > best.effectiveFrom ? row : best));
}
