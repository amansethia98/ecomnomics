/**
 * Settings > Your costs: the 7 owner inputs the P&L needs, how they are typed, checked and counted.
 *
 * Shared by the API (validation), the Settings screen (counts, messages) and kept in step with the
 * P&L: the inputs, their stored keys and what each profit line needs all come from owner-pnl.ts,
 * and "is this input added" uses the same ownerInputDayValue the P&L uses.
 */
import * as z from "zod";
import type { OwnerInputRow } from "./owner-inputs.js";
import { ownerInputDayValue } from "./owner-inputs.js";
import type { PnlInputKey } from "./owner-pnl.js";
import { PNL_INPUT_READ_GROUPS, PNL_PROFIT_ROW_NEEDS, PNL_STORED_KEYS } from "./owner-pnl.js";

/** 409 while the live owner pages are switched off for a restaurant (same switch as P&L). */
export const COSTS_LIVE_OFF_CODE = "costs_live_off";
/** 409 when the rows changed since the page loaded them (another tab, another person). */
export const COSTS_CHANGED_CODE = "costs_changed";

/** The most a monthly amount may be: ₹10,00,00,000 a month, in paise. */
export const COST_MONEY_MAX_PAISE = 10_000_000_000;
/** Food & packing as a share of sales: allowed 0 to 100; over 60 asks "Is that right?". */
export const COST_PCT_MAX = 100;
export const COST_PCT_WARN = 60;
/** A new number 5 times bigger, or a fifth of the last one, asks "Is that right?". */
export const COST_JUMP_FACTOR = 5;
/** How far ahead a "from" month may be. */
export const COST_MONTHS_AHEAD = 12;
/** Most changes in one save. */
export const COST_MAX_CHANGES = 16;

export type CostGroup = "running" | "outside" | "optional";

export type CostInputDef = {
  key: PnlInputKey;
  /** The on-screen name (also used in the P&L's "Needs" list). */
  label: string;
  group: CostGroup;
  /** Stored key written for a ₹-a-month entry. */
  moneyKey: string;
  /** Stored key written for a %-of-sales entry (food & packing only). */
  pctKey?: string;
};

/** Screen order: the five running costs, then dine-in & takeaway sales, then the optional one. */
export const COST_INPUTS: readonly CostInputDef[] = [
  {
    key: "food_packing",
    label: "Food & packing cost",
    group: "running",
    moneyKey: "food_cost_month",
    pctKey: "food_cost_pct",
  },
  { key: "salaries", label: "Staff salaries", group: "running", moneyKey: "salaries_month" },
  { key: "rent", label: "Rent", group: "running", moneyKey: "rent_month" },
  {
    key: "utilities",
    label: "Electricity, gas & water",
    group: "running",
    moneyKey: "electricity_month",
  },
  { key: "other_bills", label: "Other bills", group: "running", moneyKey: "other_month" },
  {
    key: "dine_in_sales",
    label: "Dine-in & takeaway sales",
    group: "outside",
    moneyKey: "dinein_sales_month",
  },
  {
    key: "interest_tax",
    label: "Loan interest & income tax",
    group: "optional",
    moneyKey: "interest_tax_month",
  },
];

/** The order the "Next" sentence names missing inputs in. */
export const COST_NEXT_ORDER: readonly PnlInputKey[] = [
  "food_packing",
  "dine_in_sales",
  "salaries",
  "rent",
  "utilities",
  "other_bills",
  "interest_tax",
];

export function costInputDef(key: PnlInputKey): CostInputDef {
  const def = COST_INPUTS.find((item) => item.key === key);
  if (!def) throw new Error(`unknown cost ${key}`);
  return def;
}

/** Every stored key this screen may write. takeaway_sales_month is read by the P&L, never written. */
export const COST_WRITE_KEYS = [
  "food_cost_pct",
  "food_cost_month",
  "salaries_month",
  "rent_month",
  "electricity_month",
  "other_month",
  "dinein_sales_month",
  "interest_tax_month",
] as const;
export type CostWriteKey = (typeof COST_WRITE_KEYS)[number];

/** Every stored key this screen reads (the same keys the P&L reads). */
export const COST_READ_KEYS: readonly string[] = PNL_STORED_KEYS;

export function costUnitForKey(key: string): "paise" | "pct" | null {
  if (key === "food_cost_pct") return "pct";
  return (COST_WRITE_KEYS as readonly string[]).includes(key) ? "paise" : null;
}

export function costInputForKey(key: string): PnlInputKey | null {
  for (const def of COST_INPUTS) {
    if (def.moneyKey === key || def.pctKey === key) return def.key;
  }
  return key === "takeaway_sales_month" ? "dine_in_sales" : null;
}

/** The profit lines on the progress panel, in order, with what each needs (from the P&L). */
export const COST_MILESTONES = [
  { key: "gross_profit", label: "Gross profit", needs: PNL_PROFIT_ROW_NEEDS.gross_profit },
  {
    key: "profit",
    label: "Profit before interest and tax",
    needs: PNL_PROFIT_ROW_NEEDS.profit,
  },
  { key: "net_profit", label: "Net profit", needs: PNL_PROFIT_ROW_NEEDS.net_profit },
] as const;

// ---------------------------------------------------------------------------------------------
// Months

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2026-08-16" → "2026-08-01". */
export function monthOf(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function addMonths(month: string, count: number): string {
  const [year = 0, mon = 1] = month.split("-").map(Number);
  const index = year * 12 + (mon - 1) + count;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
}

/** "2026-08-01" → "Aug 2026". */
export function monthLabel(month: string): string {
  const [year = 0, mon = 1] = month.split("-").map(Number);
  return `${MONTHS[mon - 1] ?? ""} ${year}`;
}

/** "2027-01-01" → "January". */
export function monthName(month: string): string {
  const mon = Number(month.slice(5, 7));
  return MONTHS_LONG[mon - 1] ?? "";
}

/** "2026-08-16" → "16 Aug 2026". */
export function dayLabel(iso: string): string {
  const [year = 0, mon = 1, day = 1] = iso.split("-").map(Number);
  return `${day} ${MONTHS[mon - 1] ?? ""} ${year}`;
}

export function daysInMonthOf(month: string): number {
  const [year = 0, mon = 1] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

/** The months a "from" month may be: the first report month to 12 months after this month. */
export function costMonthChoices(firstReportMonth: string, currentMonth: string): string[] {
  const last = addMonths(currentMonth, COST_MONTHS_AHEAD);
  const out: string[] = [];
  for (let month = firstReportMonth; month <= last; month = addMonths(month, 1)) out.push(month);
  return out;
}

/** A monthly amount spread over that month's days, in whole rupees (the editor's preview). */
export function perDayRupees(paise: number, month: string): number {
  return Math.round(paise / 100 / daysInMonthOf(month));
}

// ---------------------------------------------------------------------------------------------
// Typing

/** ₹ with Indian grouping, no decimals unless there are paise: 110000.5 → "1,10,000.50". */
export function indianNumber(rupees: number): string {
  const negative = rupees < 0;
  const abs = Math.abs(rupees);
  const whole = Math.trunc(abs);
  const fraction = Math.round((abs - whole) * 100);
  const digits = String(whole);
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3;
  const text = fraction > 0 ? `${grouped}.${String(fraction).padStart(2, "0")}` : grouped;
  return negative ? `−${text}` : text;
}

export function rupeesText(paise: number): string {
  return `₹${indianNumber(paise / 100)}`;
}

export function pctText(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0$/, "")}%`;
}

/**
 * What a box shows while typing: digits and one point, at most 2 digits after it, money with
 * Indian grouping. Anything that isn't a number (a minus, letters like "lakh") is kept as typed,
 * so the owner sees what they wrote next to the message that says why it can't be saved.
 */
export function typedCostText(raw: string, unit: "paise" | "pct"): string {
  if (/[^0-9.,\s₹%]/.test(raw)) return raw.slice(0, 40);
  const kept = raw.replace(/[^0-9.]/g, "");
  const point = kept.indexOf(".");
  const whole = (point >= 0 ? kept.slice(0, point) : kept).replace(/^0+(?=\d)/, "");
  const fraction =
    point >= 0
      ? kept
          .slice(point + 1)
          .replace(/\./g, "")
          .slice(0, 2)
      : null;
  if (!whole && fraction === null) return "";
  const shownWhole =
    unit === "paise" && whole
      ? indianNumber(Number(whole))
      : whole || (fraction !== null ? "0" : "");
  return fraction !== null ? `${shownWhole}.${fraction}` : shownWhole;
}

/** A message for text that can't be a cost as it is, or null. */
export function pastedCostProblem(raw: string): string | null {
  if (/-|−/.test(raw)) return "Use 0 or more.";
  if (/[a-z]/i.test(raw.trim().replace(/^rs\.?/i, ""))) {
    return "Type the number in full, like 150000.";
  }
  return null;
}

export type ParsedCost =
  | { kind: "blank" }
  | { kind: "ok"; value: number }
  | { kind: "error"; message: string };

/** The typed text as a stored value: paise for money, the percent for %. */
export function parseCostText(text: string, unit: "paise" | "pct"): ParsedCost {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "blank" };
  const problem = pastedCostProblem(trimmed);
  if (problem) return { kind: "error", message: problem };
  const cleaned = trimmed.replace(/^rs\.?/i, "").replace(/[₹,%\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(cleaned))
    return { kind: "error", message: "Type a number, like 55000." };
  const [whole = "0", fraction = ""] = cleaned.split(".");
  const number = Number(`${whole}.${fraction.slice(0, 2) || "0"}`);
  if (unit === "pct") {
    if (number > COST_PCT_MAX)
      return { kind: "error", message: "A share can't be more than 100%." };
    return { kind: "ok", value: number };
  }
  const paise = Math.round(number * 100);
  if (paise > COST_MONEY_MAX_PAISE) {
    return { kind: "error", message: "That is more than ₹10,00,00,000 a month. Check the zeros." };
  }
  return { kind: "ok", value: paise };
}

/** The soft questions a valid value raises (the owner confirms them before saving). */
export function costSoftQuestions(input: {
  unit: "paise" | "pct";
  value: number;
  last: { unit: string; value: number } | null;
}): Array<"pct_high" | "jump"> {
  const out: Array<"pct_high" | "jump"> = [];
  if (input.unit === "pct" && input.value > COST_PCT_WARN) out.push("pct_high");
  const last = input.last;
  if (last && last.unit === input.unit && last.value > 0) {
    if (
      input.value >= last.value * COST_JUMP_FACTOR ||
      input.value * COST_JUMP_FACTOR <= last.value
    ) {
      out.push("jump");
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The API

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const Month = z.string().regex(/^\d{4}-\d{2}-01$/, { error: "Use the 1st of a month." });

export const OwnerCostRowSchema = z.object({
  id: z.string(),
  outletId: z.string().nullable(),
  key: z.string(),
  unit: z.enum(["paise", "pct"]),
  /** Paise for money, the percent for food as a share of sales. */
  value: z.number(),
  effectiveFrom: IsoDate,
  createdAt: z.string(),
  supersededAt: z.string().nullable(),
});
export type OwnerCostRow = z.infer<typeof OwnerCostRowSchema>;

/** GET /api/v1/restaurants/:restaurantId/owner-inputs */
export const OwnerCostsDataSchema = z.object({
  restaurantName: z.string(),
  outlets: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The restaurant's first daily report, or null before any. */
  firstReportDay: IsoDate.nullable(),
  /** The earliest month a number may start (the first report's month, else this month). */
  firstReportMonth: Month,
  currentMonth: Month,
  /** India civil date the server counted "today" as. */
  today: IsoDate,
  /** Every row for the keys this screen reads, current and superseded. */
  rows: z.array(OwnerCostRowSchema),
  /** A fingerprint of the rows; the page sends it back so a stale save is refused. */
  version: z.string(),
  /** False for staff (view only) and the read-only view. */
  canEdit: z.boolean(),
});
export type OwnerCostsData = z.infer<typeof OwnerCostsDataSchema>;

export const OwnerCostChangeSchema = z.object({
  outletId: z.string().min(1).nullable(),
  key: z.enum(COST_WRITE_KEYS),
  unit: z.enum(["paise", "pct"]),
  value: z.number().finite(),
  effectiveFrom: Month,
});
export type OwnerCostChange = z.infer<typeof OwnerCostChangeSchema>;

/** PUT /api/v1/restaurants/:restaurantId/owner-inputs */
export const OwnerCostsSaveSchema = z.object({
  version: z.string(),
  changes: z.array(OwnerCostChangeSchema).min(1).max(COST_MAX_CHANGES),
});
export type OwnerCostsSave = z.infer<typeof OwnerCostsSaveSchema>;

/** Version fingerprint of a restaurant's rows: how many, and the newest save or replace. */
export function costRowsVersion(
  rows: readonly { createdAt: string; supersededAt: string | null }[],
): string {
  let newest = "";
  for (const row of rows) {
    if (row.createdAt > newest) newest = row.createdAt;
    if (row.supersededAt && row.supersededAt > newest) newest = row.supersededAt;
  }
  return `${rows.length}:${newest}`;
}

/**
 * The server's check of a save (never accepts what the screen would reject). Returns a plain
 * message for the first problem, or null.
 */
export function costChangesProblem(
  changes: readonly OwnerCostChange[],
  context: { firstReportMonth: string; currentMonth: string; outletIds: readonly string[] },
): string | null {
  const seen = new Set<string>();
  const lastMonth = addMonths(context.currentMonth, COST_MONTHS_AHEAD);
  for (const change of changes) {
    if (costUnitForKey(change.key) !== change.unit) return "That cost has the wrong unit.";
    if (change.value < 0) return "Use 0 or more.";
    if (Math.round(change.value * 100) !== change.value * 100) {
      return "Use at most 2 digits after the point.";
    }
    if (change.unit === "pct" && change.value > COST_PCT_MAX) {
      return "A share can't be more than 100%.";
    }
    if (change.unit === "paise") {
      if (!Number.isInteger(change.value)) return "Use at most 2 digits after the point.";
      if (change.value > COST_MONEY_MAX_PAISE) {
        return "That is more than ₹10,00,00,000 a month. Check the zeros.";
      }
    }
    if (change.effectiveFrom < context.firstReportMonth) {
      return "A number can't start before your first report.";
    }
    if (change.effectiveFrom > lastMonth) return "A number can start at most 12 months ahead.";
    if (change.outletId !== null && !context.outletIds.includes(change.outletId)) {
      return "Outlet is not part of this restaurant.";
    }
    const input = costInputForKey(change.key);
    const slot = `${change.outletId ?? ""}|${input}|${change.effectiveFrom}`;
    if (seen.has(slot)) return "The same cost is twice in one save.";
    seen.add(slot);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Counting (in step with the P&L)

export function costRowsAsInputs(rows: readonly OwnerCostRow[]): OwnerInputRow[] {
  return rows.map((row) => ({
    outletId: row.outletId,
    key: row.key,
    unit: row.unit,
    valueNumeric: row.value,
    valueText: null,
    effectiveFrom: row.effectiveFrom,
    supersededAt: row.supersededAt,
    createdAt: row.createdAt,
  }));
}

export type CostInputState = "added" | "not-added" | "starts" | "mixed";

export type CostInputStatus = {
  key: PnlInputKey;
  state: CostInputState;
  /** When the only rows start later: the first of them (YYYY-MM-01). */
  startsFrom: string | null;
};

/**
 * Is this input added for a scope today? The same rule as the P&L for one day: the picked outlets
 * (all of them for All outlets, or one), an outlet's own row before the All-outlets row, ₹0 counts.
 * A cost whose rows all start after today is "starts" and does not count yet.
 */
export function costInputStatus(
  rows: readonly OwnerInputRow[],
  key: PnlInputKey,
  today: string,
  selected: readonly string[],
  all: readonly string[],
): CostInputStatus {
  const groups = PNL_INPUT_READ_GROUPS[key];
  let mixed = false;
  for (const group of groups) {
    const found = ownerInputDayValue(rows, group, today, selected, all);
    if (!found) continue;
    if ("mixed" in found) {
      mixed = true;
      continue;
    }
    return { key, state: "added", startsFrom: null };
  }
  if (mixed) return { key, state: "mixed", startsFrom: null };
  const keys = groups.flat();
  const later = rows
    .filter(
      (row) =>
        keys.includes(row.key) &&
        row.supersededAt == null &&
        row.effectiveFrom > today &&
        (row.outletId == null || selected.includes(row.outletId)),
    )
    .map((row) => row.effectiveFrom)
    .sort();
  if (later[0]) return { key, state: "starts", startsFrom: later[0] };
  return { key, state: "not-added", startsFrom: null };
}

export type CostProgress = {
  added: number;
  total: number;
  milestones: Array<{
    key: (typeof COST_MILESTONES)[number]["key"];
    label: string;
    need: number;
    have: number;
    missing: PnlInputKey[];
  }>;
};

export function costProgress(statuses: Record<PnlInputKey, CostInputStatus>): CostProgress {
  const isAdded = (key: PnlInputKey) => statuses[key]?.state === "added";
  const added = COST_INPUTS.filter((def) => isAdded(def.key)).length;
  return {
    added,
    total: COST_INPUTS.length,
    milestones: COST_MILESTONES.map((milestone) => {
      const missing = COST_NEXT_ORDER.filter(
        (key) => milestone.needs.includes(key) && !isAdded(key),
      );
      return {
        key: milestone.key,
        label: milestone.label,
        need: milestone.needs.length,
        have: milestone.needs.length - missing.length,
        missing,
      };
    }),
  };
}

/** "A, B and C". */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
