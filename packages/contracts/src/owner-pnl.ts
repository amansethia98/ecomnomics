/**
 * The P&L page: one statement from what customers ordered, to what reached the bank, to profit.
 * Everything comes from the same per-app kind H parts as Overview, Payouts and Charges (settled
 * days exact, later days estimated), plus the owner's own costs from owner_inputs. This module is
 * pure: the db package loads the rows, this builds the statement. Money is whole paise; dates are
 * IST civil days (YYYY-MM-DD).
 *
 * Rules (PLAN.md §4–§7):
 * - Total sales = net payout + platform charges + ads. Cancelled orders and other is the balancing
 *   line. App costs = charges + ads. Money to your bank = net payout (the Payouts Net Payout).
 * - A row is "Not in yet" when an app with estimated days fails the backtest for it. The Both
 *   column has a figure only when every app has one; it never adds a partial sum.
 * - Dine-in and takeaway sales and every owner cost live in the restaurant-wide column only (Both,
 *   or the single app of a one-app restaurant). They are never mixed into an app column.
 * - An owner input shows a figure only when it covers every day of the range. Never a guess.
 */
import * as z from "zod";
import { addIsoDays } from "./metric-dates.js";
import type { OwnerInputRow } from "./owner-inputs.js";
import { ownerInputDayValue } from "./owner-inputs.js";
import { OverviewDataSchema } from "./owner-overview.js";
import { formatOwnerDateRange } from "./owner-shown-metrics.js";
import type { PayoutEstimateBlock } from "./payout-estimate.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);
export type PnlApp = z.infer<typeof App>;

/** The 409 code while live P&L is switched off for a restaurant (same switch as Payouts). */
export const PNL_LIVE_OFF_CODE = "pnl_live_off";

export const PNL_ROW_KEYS = [
  "order_value",
  "discounts",
  "refunds",
  "other",
  "total_sales",
  "dine_in_sales",
  "platform_charges",
  "commission",
  "fees",
  "taxes",
  "tds_tcs",
  "ads",
  "app_costs",
  "money_to_bank",
  "food_packing",
  "salaries",
  "rent",
  "utilities",
  "other_bills",
  "interest_tax",
  "gross_profit",
  "profit",
  "net_profit",
] as const;
export type PnlRowKey = (typeof PNL_ROW_KEYS)[number];

/**
 * The owner inputs the statement reads: the five costs, dine-in and takeaway sales, and interest and
 * income tax (needed for Net profit only). No migration: they are rows of the existing owner_inputs
 * table under these keys.
 */
export const PNL_INPUT_KEYS = [
  "dine_in_sales",
  "food_packing",
  "salaries",
  "rent",
  "utilities",
  "other_bills",
  "interest_tax",
] as const;
export type PnlInputKey = (typeof PNL_INPUT_KEYS)[number];

/** Which stored owner_inputs keys fill each P&L input. Dine-in and takeaway sales add up. */
export const PNL_INPUT_STORED_KEYS: Record<PnlInputKey, readonly string[]> = {
  dine_in_sales: ["dinein_sales_month", "takeaway_sales_month"],
  food_packing: ["food_cost_pct", "food_cost_month"],
  salaries: ["salaries_month"],
  rent: ["rent_month"],
  utilities: ["electricity_month"],
  other_bills: ["other_month"],
  interest_tax: ["interest_tax_month"],
};
/**
 * How the stored keys are read for each input. Keys in one group are ONE input (the newest row
 * across them wins on a day: food & packing entered as % or as ₹). Separate groups add up
 * (dine-in sales + takeaway sales).
 */
export const PNL_INPUT_READ_GROUPS: Record<PnlInputKey, readonly (readonly string[])[]> = {
  dine_in_sales: [["dinein_sales_month"], ["takeaway_sales_month"]],
  food_packing: [["food_cost_pct", "food_cost_month"]],
  salaries: [["salaries_month"]],
  rent: [["rent_month"]],
  utilities: [["electricity_month"]],
  other_bills: [["other_month"]],
  interest_tax: [["interest_tax_month"]],
};
/** Every stored key the P&L reads from owner_inputs. */
export const PNL_STORED_KEYS: readonly string[] = [
  ...new Set(Object.values(PNL_INPUT_STORED_KEYS).flat()),
];

/**
 * The inputs each profit row needs (PLAN §4). Gross profit: dine-in and takeaway sales and food &
 * packing. Profit before interest and tax (the "profit" row and the Profit card): those and the
 * other four costs. Net profit: all of that plus interest and income tax.
 */
export const PNL_PROFIT_ROW_NEEDS: Record<
  "gross_profit" | "profit" | "net_profit",
  readonly PnlInputKey[]
> = {
  gross_profit: ["dine_in_sales", "food_packing"],
  profit: ["dine_in_sales", "food_packing", "salaries", "rent", "utilities", "other_bills"],
  net_profit: [
    "dine_in_sales",
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "interest_tax",
  ],
};
/** The inputs the Profit card (profit before interest and tax) needs. */
export const PNL_PROFIT_NEEDS: readonly PnlInputKey[] = PNL_PROFIT_ROW_NEEDS.profit;

export const PNL_CELL_STATES = [
  "exact",
  "estimated",
  "not-in-yet",
  "not-added",
  "not-complete",
  "na",
] as const;
export type PnlCellState = (typeof PNL_CELL_STATES)[number];

/**
 * One value in the statement.
 * - exact / estimated: paise is the figure (estimated: some of it is worked out).
 * - not-in-yet: the app can't be estimated reliably for this row. paise is the estimate for the
 *   small "Estimated" line (null when there is none), confirmedPaise what the files already show.
 * - not-added / not-complete: an owner input is missing, or covers only part of the range.
 * - na: this row has no figure in this column (an owner row in an app column).
 */
export const PnlCellSchema = z.object({
  state: z.enum(PNL_CELL_STATES),
  paise: z.number().nullable(),
  confirmedPaise: z.number().nullable(),
  /** Per ₹100 of the column's order value, rebuilt from sums. Null unless a figure. */
  per100: z.number().nullable(),
  /** The same row over the comparison days. Null when compare is off, hidden, or unknown. */
  previousPaise: z.number().nullable(),
  /** Compare on: this row over only the paired days (the change % base). */
  matchedPaise: z.number().nullable().optional(),
  /** Both column: the apps that block the row. */
  blockedBy: z.array(App).optional(),
  /** Profit rows: the inputs still missing. */
  needs: z.array(z.enum(PNL_INPUT_KEYS)).optional(),
  /** Owner input rows that cover only part of the range: the first covered day. */
  coveredFrom: IsoDate.nullable().optional(),
  /** Plain reason when there is no figure (inputs that change inside the range, and so on). */
  reason: z.string().optional(),
  /** Profit rows: the missing inputs that start inside the range (Settings counts them as added). */
  startsInside: z.array(z.enum(PNL_INPUT_KEYS)).optional(),
});
export type PnlCell = z.infer<typeof PnlCellSchema>;

export const PnlColumnSchema = z.object({
  /** zomato, swiggy or both (the Both-apps column), or "outlet:<id>" in the By-outlet view. */
  key: z.string(),
  /** The outlet this column is for (By-outlet view), else null. */
  outletId: z.string().nullable(),
  app: App.nullable(),
  /** The restaurant-wide column: Both, or the only app of a one-app restaurant. */
  isTotal: z.boolean(),
  name: z.string(),
  estimatedDays: z.number(),
  confirmedFrom: IsoDate.nullable(),
  confirmedTo: IsoDate.nullable(),
  estimatedFrom: IsoDate.nullable(),
  estimatedTo: IsoDate.nullable(),
  /** The app's newest daily-report day (Both: null). */
  lastDaily: IsoDate.nullable(),
  /** The app's data stops before the range's last day. */
  lagging: z.boolean(),
  /** Plain lines built from the data (By-outlet view: days covered, a lagging app). */
  notes: z.array(z.string()),
  /** Cycles whose ad charge isn't in the payout file yet, worked out as ad spend × ratio. */
  adsEstimated: z
    .array(z.object({ app: App, from: IsoDate, to: IsoDate, ratio: z.number() }))
    .optional(),
  rows: z.record(z.string(), PnlCellSchema),
});
export type PnlColumn = z.infer<typeof PnlColumnSchema>;

export const PNL_CARD_KEYS = ["total_sales", "app_costs", "money_to_bank", "profit"] as const;
export type PnlCardKey = (typeof PNL_CARD_KEYS)[number];

export const PnlInputStatusSchema = z.object({
  key: z.enum(PNL_INPUT_KEYS),
  state: z.enum(["added", "not-added", "not-complete"]),
  /** First day the input covers, when it covers only part of the range. */
  coveredFrom: IsoDate.nullable(),
});
export type PnlInputStatus = z.infer<typeof PnlInputStatusSchema>;

export const PnlBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  compareOn: z.boolean(),
  filter: z.enum(["all", "zomato", "swiggy"]),
  columns: z.array(PnlColumnSchema),
  /** The restaurant-wide column the cards and profit read, or null (one app of a two-app filter). */
  totalColumn: z.string().nullable(),
  cards: z.array(z.object({ key: z.enum(PNL_CARD_KEYS), cell: PnlCellSchema })),
  inputs: z.array(PnlInputStatusSchema),
  /** Apps whose data stops before the range's end: change lines and "before" figures are hidden. */
  lagging: z.array(z.object({ app: App, name: z.string(), lastDay: IsoDate, line: z.string() })),
  /**
   * The latest days every shown app has a payout file for, when some of the range is not. When the
   * range has no such day, the lagging app's newest paid days instead, with that app named.
   */
  paidDays: z
    .object({
      from: IsoDate,
      toInclusive: IsoDate,
      app: App.optional(),
      name: z.string().optional(),
    })
    .nullable(),
  /**
   * The By-outlet view: one column per picked outlet (its own inputs only) and an "All outlets"
   * column. Null when the restaurant has one outlet.
   */
  byOutlet: z.object({ columns: z.array(PnlColumnSchema) }).nullable(),
});
export type PnlBlock = z.infer<typeof PnlBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/pnl: Overview's answer plus the P&L block. */
export const PnlDataSchema = OverviewDataSchema.extend({ pnl: PnlBlockSchema });
export type PnlData = z.infer<typeof PnlDataSchema>;

// ---------------------------------------------------------------------------------------------
// Owner inputs spread over the range

function daysInMonth(iso: string): number {
  const [year = 0, month = 1] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function daysOf(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

type InputPlan = {
  state: "added" | "not-added" | "not-complete";
  coveredFrom: string | null;
  /** Money inputs: the spread over the range, whole paise. */
  paise: number | null;
  /** Food & packing as a share of Total sales (percent), when that is how it was entered. */
  pct: number | null;
  reason?: string;
  /** The input starts after the range's first day and covers every day from then on. */
  startsInside?: boolean;
};

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "Nov", "Nov and Dec", "Oct, Nov and Dec": the months of some days, in order. */
function monthsOf(days: readonly string[]): string {
  const names: string[] = [];
  for (const day of days) {
    const name = SHORT_MONTHS[Number(day.slice(5, 7)) - 1] ?? day.slice(5, 7);
    if (!names.includes(name)) names.push(name);
  }
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function planInput(
  rows: readonly OwnerInputRow[],
  key: PnlInputKey,
  days: readonly string[],
  selected: readonly string[],
  all: readonly string[],
): InputPlan {
  const groups = PNL_INPUT_READ_GROUPS[key];
  let covered = 0;
  let coveredFrom: string | null = null;
  let monthlyTotal = 0;
  let pct: number | null = null;
  let sawPaise = false;
  let reason: string | undefined;
  const pctDays: string[] = [];
  const moneyDays: string[] = [];
  for (const day of days) {
    let dayCovered = false;
    let dayMoney = 0;
    for (const group of groups) {
      const found = ownerInputDayValue(rows, group, day, selected, all);
      if (!found) continue;
      if ("mixed" in found) {
        reason = "It is entered differently for different outlets, so it can't be added up.";
        continue;
      }
      dayCovered = true;
      if (found.unit === "pct") {
        if (pct != null && pct !== found.value) {
          reason = "The percentage changes inside this range. Pick dates inside one setting.";
        }
        pct = found.value;
        pctDays.push(day);
      } else {
        sawPaise = true;
        moneyDays.push(day);
        dayMoney += found.value / daysInMonth(day);
      }
    }
    if (dayCovered) {
      covered += 1;
      coveredFrom ??= day;
      monthlyTotal += dayMoney;
    }
  }
  if (days.length === 0 || covered === 0) {
    return { state: "not-added", coveredFrom: null, paise: null, pct: null };
  }
  if (pct != null && sawPaise && !reason) {
    // Food as a share in some months and as an amount in others: name the months from the data.
    const pctMonths = new Set(pctDays.map((day) => day.slice(0, 7)));
    const sameMonth = moneyDays.some((day) => pctMonths.has(day.slice(0, 7)));
    reason = sameMonth
      ? "Food changes between % and ₹ inside this range. Pick dates on one side of the change."
      : `Food is a % in ${monthsOf(pctDays)} and ₹ in ${monthsOf(moneyDays)}. Pick dates inside one month.`;
  }
  if (covered < days.length || reason) {
    return {
      state: "not-complete",
      coveredFrom,
      paise: null,
      pct: null,
      ...(reason ? { reason } : {}),
      ...(!reason && coveredFrom && coveredFrom !== days[0] ? { startsInside: true } : {}),
    };
  }
  return { state: "added", coveredFrom, paise: sawPaise ? Math.round(monthlyTotal) : null, pct };
}

// ---------------------------------------------------------------------------------------------
// The statement

type AppBlock = {
  platform: PnlApp;
  name: string;
  lastDaily?: string | null;
  latestDaily?: string | null;
  payoutEstimate?: PayoutEstimateBlock | null;
  /** The app's newest paid payout week, even when it lies before the shown range. */
  latestPaidWeek?: { from: string; toInclusive: string } | null;
};

export type PnlBuildInput = {
  from: string;
  toInclusive: string;
  compareFrom: string | null;
  compareToInclusive: string | null;
  compareOn: boolean;
  filter: "all" | PnlApp;
  platforms: readonly AppBlock[];
  inputs: readonly OwnerInputRow[];
  /** The outlets picked, and every active outlet of the restaurant. */
  selectedOutletIds: readonly string[];
  allOutletIds: readonly string[];
  /** The picked outlets with their own payout blocks, for the By-outlet view. */
  outlets?: readonly { id: string; name: string; platforms: readonly AppBlock[] }[];
};

type RowSource = {
  /** Paise per payout part, current or previous. */
  total: (part: string) => number;
  confirmed: (part: string) => number;
};

const MONEY_PARTS: Record<string, string> = {
  order_value: "order_value",
  discounts: "discounts",
  refunds: "refunds",
  platform_charges: "platform_charges",
  commission: "commission",
  fees: "fees",
  taxes: "taxes",
  tds_tcs: "tds_tcs",
  ads: "ads",
  net_payout: "net_payout",
};

const AD_ROWS = new Set<string>(["ads", "app_costs", "money_to_bank"]);
const PAYOUT_ROWS = [
  "order_value",
  "discounts",
  "refunds",
  "other",
  "total_sales",
  "platform_charges",
  "commission",
  "fees",
  "taxes",
  "tds_tcs",
  "ads",
  "app_costs",
  "money_to_bank",
] as const;
type PayoutRow = (typeof PAYOUT_ROWS)[number];

/** The passes a row needs (every part it is built from must pass the backtest). */
const ROW_PASSES: Record<PayoutRow, readonly string[]> = {
  order_value: ["order_value"],
  discounts: ["discounts"],
  refunds: ["refunds"],
  other: [
    "order_value",
    "discounts",
    "refunds",
    "cancelled_payout",
    "net_payout",
    "platform_charges",
    "ads",
  ],
  total_sales: [
    "order_value",
    "discounts",
    "refunds",
    "cancelled_payout",
    "net_payout",
    "platform_charges",
    "ads",
  ],
  platform_charges: ["platform_charges"],
  commission: ["commission"],
  fees: ["fees"],
  taxes: ["taxes"],
  tds_tcs: ["tds_tcs"],
  ads: ["ads"],
  app_costs: ["platform_charges", "ads"],
  money_to_bank: ["net_payout", "ads"],
};

function figures(source: RowSource): Record<PayoutRow, { all: number; confirmed: number }> {
  const make = (read: (part: string) => number) => {
    const net = read("net_payout");
    const charges = read("platform_charges");
    const ads = read("ads");
    const totalSales = net + charges + ads;
    const orderValue = read("order_value");
    const discounts = read("discounts");
    const refunds = read("refunds");
    return {
      order_value: orderValue,
      discounts,
      refunds,
      other: totalSales - (orderValue - discounts - refunds),
      total_sales: totalSales,
      platform_charges: charges,
      commission: read("commission"),
      fees: read("fees"),
      taxes: read("taxes"),
      tds_tcs: read("tds_tcs"),
      ads,
      app_costs: charges + ads,
      money_to_bank: net,
    } satisfies Record<PayoutRow, number>;
  };
  const all = make(source.total);
  const confirmed = make(source.confirmed);
  return Object.fromEntries(
    PAYOUT_ROWS.map((row) => [row, { all: all[row], confirmed: confirmed[row] }]),
  ) as Record<PayoutRow, { all: number; confirmed: number }>;
}

function sourceOf(parts: PayoutEstimateBlock["current"]): RowSource {
  const split = (part: string) => parts[part as keyof typeof parts] ?? null;
  return {
    total: (part) => {
      const found = split(MONEY_PARTS[part] ?? part);
      return found ? found.confirmed + found.estimated : 0;
    },
    confirmed: (part) => split(MONEY_PARTS[part] ?? part)?.confirmed ?? 0,
  };
}

const NA_CELL: PnlCell = {
  state: "na",
  paise: null,
  confirmedPaise: null,
  per100: null,
  previousPaise: null,
};

function cell(partial: Partial<PnlCell> & { state: PnlCellState }): PnlCell {
  return { ...NA_CELL, ...partial };
}

/** Whole rupees, as the page shows them, so a total is the sum of the figures shown. */
function shown(paise: number): number {
  return Math.round(paise / 100) * 100;
}

function per100Of(paise: number | null, orderValue: number | null): number | null {
  if (paise == null || orderValue == null || !(orderValue > 0)) return null;
  return Math.round((paise / orderValue) * 10000) / 100;
}

function appColumn(
  block: AppBlock,
  input: PnlBuildInput,
  lagging: boolean,
  isTotal: boolean,
): { column: PnlColumn; orderValue: number | null } {
  const estimate = block.payoutEstimate ?? null;
  const rows: Record<string, PnlCell> = {};
  const lastDaily = block.lastDaily ?? block.latestDaily ?? null;
  const base = {
    key: block.platform,
    outletId: null,
    notes: [] as string[],
    app: block.platform,
    isTotal,
    name: block.name,
    estimatedDays: estimate?.estimatedDays ?? 0,
    confirmedFrom: estimate?.confirmedFrom ?? null,
    confirmedTo: estimate?.confirmedTo ?? null,
    estimatedFrom: estimate?.estimatedFrom ?? null,
    estimatedTo: estimate?.estimatedTo ?? null,
    lastDaily,
    lagging,
    adsEstimated: (estimate?.adsEstimatedCycles ?? []).map((item) => ({
      app: block.platform,
      from: item.from,
      to: item.to,
      ratio: item.ratio,
    })),
  } as const;
  if (!estimate || estimate.days === 0) {
    for (const row of PAYOUT_ROWS) rows[row] = cell({ state: "not-in-yet" });
    return { column: { ...base, rows }, orderValue: null };
  }
  const now = figures(sourceOf(estimate.current));
  const showPrevious = input.compareOn && !lagging && estimate.previous != null;
  const before = showPrevious && estimate.previous ? figures(sourceOf(estimate.previous)) : null;
  const matched = before && estimate.matched ? figures(sourceOf(estimate.matched)) : null;
  const adsEstimated = (estimate.adsEstimatedCycles ?? []).length > 0;
  const adsMissing = (estimate.adsMissingCycles ?? []).length > 0;
  const orderValue = now.order_value.all;
  for (const row of PAYOUT_ROWS) {
    const adRow = AD_ROWS.has(row);
    if (adRow && adsMissing) {
      // The cycle's ad charge isn't in the file and can't be worked out: no figure, not even ≈.
      rows[row] = cell({ state: "not-in-yet" });
      continue;
    }
    const estimated = estimate.estimatedDays > 0 || (adRow && adsEstimated);
    const passes = ROW_PASSES[row].every(
      (key) => (estimate.passes as Record<string, boolean | undefined>)[key] ?? false,
    );
    const figure = now[row];
    if (estimated && !passes) {
      rows[row] = cell({
        state: "not-in-yet",
        paise: shown(figure.all),
        confirmedPaise: shown(figure.confirmed),
      });
      continue;
    }
    const previousMissing = adRow && Boolean(estimate.previousAdsMissing);
    rows[row] = cell({
      state: estimated ? "estimated" : "exact",
      paise: shown(figure.all),
      confirmedPaise: shown(figure.confirmed),
      per100: per100Of(figure.all, orderValue),
      previousPaise: before && !previousMissing ? shown(before[row].all) : null,
      ...(before && !previousMissing && matched ? { matchedPaise: shown(matched[row].all) } : {}),
    });
  }
  return { column: { ...base, rows }, orderValue };
}

const FIGURE_STATES = new Set<string>(["exact", "estimated"]);

/** A cell whose figure is shown on the page (exact or estimated, with an amount). */
function isShown(item: PnlCell | undefined): item is PnlCell & { paise: number } {
  return item != null && FIGURE_STATES.has(item.state) && item.paise != null;
}

/**
 * Makes parts add up to a shown total, moving the difference to the largest part. Each part keeps
 * its own figure unless it is the largest, and a part that isn't shown is left alone (then the
 * parts can't be made to add up, so nothing moves).
 */
function fitParts(rows: Record<string, PnlCell>, parts: readonly string[], total: number): void {
  const cells = parts.map((row) => rows[row]);
  if (!cells.every(isShown)) return;
  const sum = cells.reduce((acc, item) => acc + (item?.paise ?? 0), 0);
  const diff = total - sum;
  if (diff === 0) return;
  let pick = 0;
  cells.forEach((item, index) => {
    if (Math.abs(item?.paise ?? 0) > Math.abs(cells[pick]?.paise ?? 0)) pick = index;
  });
  const row = parts[pick];
  const chosen = row ? rows[row] : undefined;
  if (!row || !chosen || chosen.paise == null) return;
  rows[row] = { ...chosen, paise: chosen.paise + diff };
}

/**
 * Rounding to whole rupees can leave shown Total sales − shown App costs one rupee off shown Money
 * to your bank. Money to your bank stays as it is (it must match Payouts), and App costs becomes
 * shown Total sales − shown Money to bank, so the Check line subtracts exactly. The parts under App
 * costs then add up to it: platform charges and ads, and under platform charges its four parts,
 * with any ₹1 on the largest part.
 */
function tieAppCosts(column: PnlColumn): void {
  const rows = column.rows;
  const sales = rows.total_sales;
  const money = rows.money_to_bank;
  const costs = rows.app_costs;
  if (!isShown(sales) || !isShown(money) || !isShown(costs)) return;
  const target = sales.paise - money.paise;
  const orderValue = rows.order_value?.paise ?? null;
  if (costs.paise !== target) {
    rows.app_costs = { ...costs, paise: target, per100: per100Of(target, orderValue) };
  }
  fitParts(rows, ["platform_charges", "ads"], target);
  const charges = rows.platform_charges;
  if (isShown(charges)) {
    fitParts(rows, ["commission", "fees", "taxes", "tds_tcs"], charges.paise);
    rows.platform_charges = {
      ...charges,
      per100: per100Of(charges.paise, orderValue),
    };
  }
  for (const row of ["commission", "fees", "taxes", "tds_tcs", "ads"]) {
    const item = rows[row];
    if (isShown(item)) rows[row] = { ...item, per100: per100Of(item.paise, orderValue) };
  }
}

function bothColumn(columns: readonly PnlColumn[], compareOn: boolean, anyLagging: boolean) {
  const rows: Record<string, PnlCell> = {};
  const orderValue = (() => {
    const cells = columns.map((column) => column.rows.order_value);
    return cells.every((item) => item?.paise != null)
      ? cells.reduce((sum, item) => sum + (item?.paise ?? 0), 0)
      : null;
  })();
  for (const row of PAYOUT_ROWS) {
    const cells = columns.map((column) => column.rows[row] ?? NA_CELL);
    const blocked = columns.filter((column) => column.rows[row]?.state === "not-in-yet");
    const hasAll = cells.every((item) => item.paise != null);
    const paise = hasAll ? cells.reduce((sum, item) => sum + (item.paise ?? 0), 0) : null;
    const confirmed = cells.every((item) => item.confirmedPaise != null)
      ? cells.reduce((sum, item) => sum + (item.confirmedPaise ?? 0), 0)
      : null;
    if (blocked.length > 0) {
      rows[row] = cell({
        state: "not-in-yet",
        paise,
        confirmedPaise: confirmed,
        blockedBy: blocked.flatMap((column) => (column.app ? [column.app] : [])),
      });
      continue;
    }
    const estimated = cells.some((item) => item.state === "estimated");
    const previous =
      compareOn && !anyLagging && cells.every((item) => item.previousPaise != null)
        ? cells.reduce((sum, item) => sum + (item.previousPaise ?? 0), 0)
        : null;
    const matched =
      previous != null && cells.every((item) => item.matchedPaise != null)
        ? cells.reduce((sum, item) => sum + (item.matchedPaise ?? 0), 0)
        : null;
    rows[row] = cell({
      state: estimated ? "estimated" : "exact",
      paise,
      confirmedPaise: confirmed,
      per100: per100Of(paise, orderValue),
      previousPaise: previous,
      ...(matched != null ? { matchedPaise: matched } : {}),
    });
  }
  const sum = (pick: (column: PnlColumn) => string | null, min: boolean) => {
    const values = columns.map(pick).filter((value): value is string => value != null);
    if (values.length === 0) return null;
    return values.sort()[min ? 0 : values.length - 1] ?? null;
  };
  const column: PnlColumn = {
    key: "both",
    outletId: null,
    notes: [],
    app: null,
    isTotal: true,
    name: "Both apps",
    estimatedDays: Math.max(0, ...columns.map((item) => item.estimatedDays)),
    confirmedFrom: sum((item) => item.confirmedFrom, true),
    confirmedTo: sum((item) => item.confirmedTo, false),
    estimatedFrom: sum((item) => item.estimatedFrom, true),
    estimatedTo: sum((item) => item.estimatedTo, false),
    lastDaily: null,
    lagging: anyLagging,
    adsEstimated: columns.flatMap((item) => item.adsEstimated ?? []),
    rows,
  };
  return column;
}

/** Owner rows and profit for the restaurant-wide column. */
function ownerRows(column: PnlColumn, plans: Record<PnlInputKey, InputPlan>): void {
  const sales = column.rows.total_sales ?? NA_CELL;
  const money = column.rows.money_to_bank ?? NA_CELL;
  const inputCell = (key: PnlInputKey, sign: 1 | -1): PnlCell => {
    const plan = plans[key];
    if (plan.state === "not-added") return cell({ state: "not-added" });
    if (plan.state === "not-complete") {
      return cell({
        state: "not-complete",
        coveredFrom: plan.coveredFrom,
        ...(plan.reason ? { reason: plan.reason } : {}),
      });
    }
    if (plan.pct != null) {
      // A share of Total sales: follows that cell's state.
      if (sales.paise == null) return cell({ state: "not-in-yet" });
      const paise = shown((sales.paise * plan.pct) / 100);
      return cell({
        state: sales.state === "not-in-yet" ? "not-in-yet" : sales.state,
        paise: sign * paise,
        per100: null,
      });
    }
    return cell({ state: "exact", paise: sign * shown(plan.paise ?? 0) });
  };
  column.rows.dine_in_sales = inputCell("dine_in_sales", 1);
  column.rows.food_packing = inputCell("food_packing", 1);
  column.rows.salaries = inputCell("salaries", 1);
  column.rows.rent = inputCell("rent", 1);
  column.rows.utilities = inputCell("utilities", 1);
  column.rows.other_bills = inputCell("other_bills", 1);

  column.rows.interest_tax = inputCell("interest_tax", 1);

  // Each profit row adds up the figures shown above it (whole rupees), so it adds up on the page.
  const profitRow = (
    key: keyof typeof PNL_PROFIT_ROW_NEEDS,
    start: PnlCell,
    plus: readonly string[],
    minus: readonly string[],
  ): PnlCell => {
    const missing = PNL_PROFIT_ROW_NEEDS[key].filter((item) => plans[item].state !== "added");
    if (missing.length > 0) {
      const starts = missing.filter((item) => plans[item].startsInside);
      return cell({
        state: "not-complete",
        needs: [...missing],
        ...(starts.length > 0 ? { startsInside: starts } : {}),
      });
    }
    const parts = [
      start,
      ...plus.map((row) => column.rows[row] ?? NA_CELL),
      ...minus.map((row) => column.rows[row] ?? NA_CELL),
    ];
    const blocked = parts.some((item) => item.state === "not-in-yet");
    const hasAll = parts.every((item) => item.paise != null);
    const estimated = parts.some((item) => item.state === "estimated");
    const paise = hasAll
      ? (start.paise ?? 0) +
        plus.reduce((sum, row) => sum + (column.rows[row]?.paise ?? 0), 0) -
        minus.reduce((sum, row) => sum + (column.rows[row]?.paise ?? 0), 0)
      : null;
    if (blocked || paise == null)
      return cell({ state: "not-in-yet", paise: blocked ? paise : null });
    return cell({ state: estimated ? "estimated" : "exact", paise });
  };
  const costs = ["food_packing", "salaries", "rent", "utilities", "other_bills"];
  // Gross profit = total sales + dine-in and takeaway sales - food and packing.
  column.rows.gross_profit = profitRow("gross_profit", sales, ["dine_in_sales"], ["food_packing"]);
  // Profit before interest and tax = money to your bank + dine-in and takeaway sales - the 5 costs.
  column.rows.profit = profitRow("profit", money, ["dine_in_sales"], costs);
  // Net profit = profit before interest and tax - interest and income tax.
  column.rows.net_profit = profitRow(
    "net_profit",
    money,
    ["dine_in_sales"],
    [...costs, "interest_tax"],
  );
}

function notApplicable(column: PnlColumn): void {
  for (const row of [
    "dine_in_sales",
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "interest_tax",
    "gross_profit",
    "profit",
    "net_profit",
  ]) {
    column.rows[row] = cell({ state: "na" });
  }
}

function lagLine(name: string, lastDay: string): string {
  return (
    name +
    " data is behind (last day " +
    formatOwnerDateRange(lastDay, lastDay, "never") +
    "), so there's no comparison"
  );
}

const NO_OUTLET_DATA = "No orders or payouts for this outlet in this range.";

/**
 * The "All outlets" column is the restaurant-wide column (Both, or the only app) itself, so it
 * always equals the Both column and the cards: same rounding, same Not in yet and ≈ rules.
 */
function allOutletsColumn(total: PnlColumn): PnlColumn {
  return { ...total, key: "outlets", outletId: null, name: "All outlets", notes: [] };
}

/** The By-outlet view: each picked outlet's own statement column, then an "All outlets" column. */
function outletView(input: PnlBuildInput, total: PnlColumn | null): PnlBlock["byOutlet"] {
  if (!input.outlets || input.allOutletIds.length < 2) return null;
  const shownDays = (platforms: readonly AppBlock[]) =>
    Math.max(0, ...platforms.map((block) => block.payoutEstimate?.days ?? 0));
  const wholeDays = shownDays(input.platforms);
  const columns: PnlColumn[] = input.outlets.map((outlet) => {
    const sub = buildPnl({
      ...input,
      platforms: outlet.platforms,
      // An outlet's column counts only that outlet's own inputs.
      inputs: input.inputs.filter((row) => row.outletId === outlet.id),
      selectedOutletIds: [outlet.id],
      allOutletIds: [outlet.id],
      outlets: undefined,
    });
    const source = sub.columns.find((column) => column.isTotal) ?? sub.columns[0];
    const base = { key: `outlet:${outlet.id}`, outletId: outlet.id, name: outlet.name };
    // No payout days for any app: nothing to show for this outlet.
    const hasData = outlet.platforms.some((block) => (block.payoutEstimate?.days ?? 0) > 0);
    if (!source || !hasData) {
      const rows: Record<string, PnlCell> = {};
      for (const row of PNL_ROW_KEYS) rows[row] = cell({ state: "na" });
      return {
        ...base,
        app: null,
        isTotal: true,
        estimatedDays: 0,
        confirmedFrom: null,
        confirmedTo: null,
        estimatedFrom: null,
        estimatedTo: null,
        lastDaily: null,
        lagging: false,
        notes: [NO_OUTLET_DATA],
        rows,
      };
    }
    const notes = sub.lagging.map((item) => item.line);
    const days = shownDays(outlet.platforms);
    const rows = { ...source.rows };
    if (days > 0 && days < wholeDays) {
      notes.unshift(`${outlet.name} has figures for ${days} of ${wholeDays} days.`);
      // Behind the other outlets: its payout rows read Not in yet, the way a lagging app's do.
      // The amount it already has stays under the cell.
      for (const row of PAYOUT_ROWS) {
        const own = rows[row];
        if (own && own.state !== "not-in-yet" && own.state !== "na") {
          rows[row] = { ...own, state: "not-in-yet" };
        }
      }
    }
    return { ...source, ...base, notes, rows };
  });
  if (columns.length >= 2 && total) {
    columns.push(allOutletsColumn(total));
  }
  return { columns };
}

/** The statement for the shown range. */
export function buildPnl(input: PnlBuildInput): PnlBlock {
  const days = daysOf(input.from, input.toInclusive);
  const apps = input.platforms;
  const laggingApps = input.compareOn
    ? apps.flatMap((block) => {
        const lastDay = block.lastDaily ?? block.latestDaily ?? null;
        return lastDay != null && lastDay < input.toInclusive
          ? [{ app: block.platform, name: block.name, lastDay, line: lagLine(block.name, lastDay) }]
          : [];
      })
    : [];
  const isLagging = (app: PnlApp) => laggingApps.some((item) => item.app === app);
  const oneApp = apps.length === 1 && input.filter === "all";
  const appColumns = apps.map((block) =>
    appColumn(block, input, isLagging(block.platform), oneApp),
  );
  const columns: PnlColumn[] = appColumns.map((item) => item.column);
  const plans = Object.fromEntries(
    PNL_INPUT_KEYS.map((key) => [
      key,
      planInput(input.inputs, key, days, input.selectedOutletIds, input.allOutletIds),
    ]),
  ) as Record<PnlInputKey, InputPlan>;

  let total: PnlColumn | null = null;
  if (apps.length >= 2 && input.filter === "all") {
    total = bothColumn(columns, input.compareOn, laggingApps.length > 0);
    for (const column of columns) notApplicable(column);
    ownerRows(total, plans);
    columns.push(total);
  } else if (oneApp) {
    total = columns[0] ?? null;
    if (total) ownerRows(total, plans);
  } else {
    for (const column of columns) notApplicable(column);
  }

  // Tie each app first, then add the apps up again, so Both stays the sum of the shown app
  // figures (and All outlets, which is Both, follows).
  for (const column of columns) if (column.app != null) tieAppCosts(column);
  const both = columns.find((column) => column.key === "both");
  const appCols = columns.filter((column) => column.app != null);
  if (both) {
    const orderValue = both.rows.order_value?.paise ?? null;
    for (const row of PAYOUT_ROWS) {
      const own = both.rows[row];
      const parts = appCols.map((column) => column.rows[row]);
      if (!own || own.paise == null || !parts.every((item) => item?.paise != null)) continue;
      const paise = parts.reduce((sum, item) => sum + (item?.paise ?? 0), 0);
      both.rows[row] = { ...own, paise, per100: per100Of(paise, orderValue) };
    }
  } else if (columns.length === 1 && columns[0]) {
    tieAppCosts(columns[0]);
  }

  const source = total ?? columns[0] ?? null;
  const cardCell = (row: string): PnlCell => source?.rows[row] ?? NA_CELL;
  const profitCell =
    total != null
      ? cardCell("profit")
      : cell({
          state: "na",
          reason: "Profit is for both apps together. Pick All apps to see it.",
        });
  const cards = [
    { key: "total_sales" as const, cell: cardCell("total_sales") },
    { key: "app_costs" as const, cell: cardCell("app_costs") },
    { key: "money_to_bank" as const, cell: cardCell("money_to_bank") },
    { key: "profit" as const, cell: profitCell },
  ];

  // The latest days every shown app has a payout file for, when part of the range is not that.
  let paidDays: PnlBlock["paidDays"] = null;
  const shown = columns.filter((column) => column.app != null);
  const someOpen = shown.some(
    (column) =>
      column.estimatedDays > 0 ||
      Object.values(column.rows).some((item) => item.state === "not-in-yet"),
  );
  if (shown.length >= 2 && someOpen) {
    const lo = shown.map((column) => column.confirmedFrom);
    const hi = shown.map((column) => column.confirmedTo);
    if (lo.every((item) => item != null) && hi.every((item) => item != null)) {
      const from = (lo as string[]).sort().at(-1) ?? "";
      const to = (hi as string[]).sort()[0] ?? "";
      if (from !== "" && to !== "" && from <= to) paidDays = { from, toInclusive: to };
    }
    if (!paidDays) {
      // No day in the range is paid on every shown app: point at the lagging app's newest paid
      // days instead (its newest paid payout week). Left out only when that app has none.
      const lastOf = (column: PnlColumn) => column.lastDaily ?? "";
      const behind = shown
        .filter((column) => {
          const block = apps.find((item) => item.platform === column.app);
          const last = block?.lastDaily ?? block?.latestDaily ?? null;
          return column.confirmedTo == null || (last != null && last < input.toInclusive);
        })
        .sort((a, b) => lastOf(a).localeCompare(lastOf(b)));
      const pick =
        behind[0] ??
        [...shown].sort((a, b) => (a.confirmedTo ?? "").localeCompare(b.confirmedTo ?? ""))[0];
      const week = apps.find((item) => item.platform === pick?.app)?.latestPaidWeek ?? null;
      if (pick?.app && week) {
        paidDays = {
          from: week.from,
          toInclusive: week.toInclusive,
          app: pick.app,
          name: pick.name,
        };
      }
    }
  }

  const inputs: PnlInputStatus[] = PNL_INPUT_KEYS.map((key) => ({
    key,
    state: plans[key].state,
    coveredFrom: plans[key].coveredFrom,
  }));
  return {
    from: input.from,
    toInclusive: input.toInclusive,
    compareFrom: input.compareFrom,
    compareToInclusive: input.compareToInclusive,
    compareOn: input.compareOn,
    filter: input.filter,
    columns,
    totalColumn: total?.key ?? null,
    cards,
    inputs,
    lagging: laggingApps,
    paidDays,
    byOutlet: outletView(input, total ?? columns[0] ?? null),
  };
}
