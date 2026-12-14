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
  /** When the row was saved (ISO). Breaks a tie between two rows that start the same day. */
  createdAt?: string | null;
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

/** The newer of two rows in force: later start, then later save, then an amount over a percent. */
function newerRow(a: OwnerInputRow, b: OwnerInputRow): boolean {
  if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom > b.effectiveFrom;
  const createdA = a.createdAt ?? "";
  const createdB = b.createdAt ?? "";
  if (createdA !== createdB) return createdA > createdB;
  return a.unit !== "pct" && b.unit === "pct";
}

/**
 * Like resolveOwnerInput, but several stored keys are read as ONE input (food & packing is
 * entered either as a percent or as an amount): on day D the newest row across the keys wins.
 * An outlet's own rows (on any of the keys) beat the restaurant-wide rows.
 */
export function resolveOwnerInputAcross(
  rows: readonly OwnerInputRow[],
  keys: readonly string[],
  day: string,
  outletId?: string | null,
): OwnerInputRow | null {
  const current = rows.filter(
    (row) => keys.includes(row.key) && row.supersededAt == null && row.effectiveFrom <= day,
  );
  if (current.length === 0) return null;
  const scoped =
    outletId != null
      ? current.filter((row) => row.outletId === outletId)
      : current.filter((row) => row.outletId == null);
  const pool = scoped.length > 0 ? scoped : current.filter((row) => row.outletId == null);
  if (pool.length === 0) return null;
  return pool.reduce((best, row) => (newerRow(row, best) ? row : best));
}

/**
 * One input (one or more stored keys read as one) on one day over the picked outlets, or null
 * when it isn't covered. Shared by the P&L and Settings > Your costs so both count the same.
 * - An outlet's own row beats the restaurant-wide row for that outlet.
 * - The restaurant-wide row stands for the outlets that have none of their own, so it counts only
 *   when every one of those outlets is picked (a share of it can't be split by outlet).
 * - Different units, or different percentages, across the parts can't be added: "mixed".
 */
export function ownerInputDayValue(
  rows: readonly OwnerInputRow[],
  keys: readonly string[],
  day: string,
  selected: readonly string[],
  all: readonly string[],
): { value: number; unit: string } | { mixed: true } | null {
  const mine = rows.filter((row) => keys.includes(row.key));
  if (mine.length === 0) return null;
  const wide = resolveOwnerInputAcross(
    mine.filter((row) => row.outletId == null),
    keys,
    day,
    null,
  );
  const specific = new Map<string, OwnerInputRow>();
  for (const outletId of all) {
    const row = resolveOwnerInputAcross(
      mine.filter((item) => item.outletId === outletId),
      keys,
      day,
      outletId,
    );
    if (row) specific.set(outletId, row);
  }
  const selectedSpecific = selected.filter((id) => specific.has(id));
  const selectedBare = selected.filter((id) => !specific.has(id));
  const allBare = all.filter((id) => !specific.has(id));
  const wideCounts = wide != null && allBare.every((id) => selected.includes(id));
  if (selectedBare.length > 0 && !wideCounts) return null;
  const parts: OwnerInputRow[] = selectedSpecific
    .map((id) => specific.get(id))
    .filter((row): row is OwnerInputRow => row != null);
  if (wide && wideCounts && allBare.length > 0) parts.push(wide);
  if (parts.length === 0) return null;
  const unit = parts[0]?.unit ?? "paise";
  if (parts.some((row) => row.unit !== unit)) return { mixed: true };
  if (unit === "pct") {
    const values = parts.map((row) => row.valueNumeric ?? 0);
    if (values.some((value) => value !== values[0])) return { mixed: true };
    return { value: values[0] ?? 0, unit };
  }
  return { value: parts.reduce((sum, row) => sum + (row.valueNumeric ?? 0), 0), unit };
}
