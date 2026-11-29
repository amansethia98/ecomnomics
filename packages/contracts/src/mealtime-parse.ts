/**
 * Swiggy Trends > Mealtime Distribution, one outlet, one civil day (Stage 1 item H).
 *
 * Zomato meal-time counts already come from the daily business report
 * (Customer segmentation). Swiggy's daily business report has none; this parser
 * reads a generic mealtime table. Live column and slot names are confirmed in a
 * later read-only mapping session. Unknown slots are reported, never invented.
 */
export const MEALTIME_KEYS = [
  "breakfast_orders",
  "lunch_orders",
  "snacks_orders",
  "dinner_orders",
  "late_night_orders",
] as const;

export type MealtimeKey = (typeof MEALTIME_KEYS)[number];

export interface MealtimeRow {
  periodStart: string;
  periodEnd: string;
  key: MealtimeKey;
  orders: number | null;
}

export interface MealtimeParse {
  rows: MealtimeRow[];
  warnings: string[];
}

const SLOT_ALIASES: Record<string, MealtimeKey> = {
  breakfast: "breakfast_orders",
  "breakfast orders": "breakfast_orders",
  lunch: "lunch_orders",
  "lunch orders": "lunch_orders",
  snacks: "snacks_orders",
  snack: "snacks_orders",
  "snacks orders": "snacks_orders",
  dinner: "dinner_orders",
  "dinner orders": "dinner_orders",
  "late night": "late_night_orders",
  "late-night": "late_night_orders",
  "late night orders": "late_night_orders",
};

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ");
}

function splitCsv(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));
}

export function parseSwiggyMealtimeCsv(
  text: string,
  opts: { periodStart: string; periodEnd: string },
): MealtimeParse {
  const table = splitCsv(text);
  const warnings: string[] = [];
  const headerRow = table[0];
  if (!headerRow || table.length < 2) return { rows: [], warnings: ["empty_file"] };
  const header = headerRow.map(norm);
  const slotI = header.findIndex((h) =>
    ["meal", "mealtime", "slot", "day part", "daypart"].includes(h),
  );
  const orderI = header.findIndex((h) => ["orders", "order count", "delivered orders"].includes(h));
  if (slotI < 0 || orderI < 0) return { rows: [], warnings: ["mealtime_columns_missing"] };
  const seen = new Set<MealtimeKey>();
  const rows: MealtimeRow[] = [];
  for (const cells of table.slice(1)) {
    const slot = norm(cells[slotI] ?? "");
    const key = SLOT_ALIASES[slot];
    if (!key) {
      if (slot) warnings.push(`unknown_slot:${slot}`);
      continue;
    }
    if (seen.has(key)) {
      warnings.push(`duplicate_slot:${key}`);
      continue;
    }
    seen.add(key);
    const raw = (cells[orderI] ?? "").trim();
    let orders: number | null = null;
    if (raw) {
      const n = Number(raw.replace(/,/g, ""));
      orders = Number.isFinite(n) ? n : null;
      if (orders == null) warnings.push(`bad_orders:${key}`);
    }
    rows.push({ periodStart: opts.periodStart, periodEnd: opts.periodEnd, key, orders });
  }
  return { rows, warnings };
}
