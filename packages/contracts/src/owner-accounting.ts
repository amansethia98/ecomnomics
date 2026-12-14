/**
 * The Accounting Summary: what an accountant needs from Zomato and Swiggy for one period. The GST
 * customers paid on the food, how that GST splits between the app (section 9(5)) and the restaurant,
 * the GST the apps charged on their fees and ads, the tax they held back, and the payments that
 * reached the bank. Everything comes from the same kind H parts as P&L and Payouts (paid days exact,
 * later days estimated). This module is pure: the db package loads the rows, this builds the page's
 * answer. Money is whole paise; dates are IST civil days (YYYY-MM-DD).
 *
 * Rules (stage6-accounting PLAN.md §4–§7, BUILD-PLAN.md §3–§6):
 * - gst_deduction_paise means opposite things on the two apps. gstSplit() is the only reader.
 * - Rounding is done once, here (tieAppRows): every total is its shown parts added up; the
 *   worked-out part takes the ₹1; figures read straight from the file are never moved. Both apps =
 *   the sum of the shown app figures. The screen and the export only format these numbers.
 * - A row is "Not in yet" when an app with estimated days fails the backtest for it. Both apps has a
 *   figure only when every app has one.
 */
import * as z from "zod";
import { addIsoDays } from "./metric-dates.js";
import { largestRemainderRupees } from "./owner-desk.js";
import { OverviewDataSchema } from "./owner-overview.js";
import { PnlCellSchema, PnlColumnSchema } from "./owner-pnl.js";
import type { PayoutEstimateBlock, PayoutParts } from "./payout-estimate.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);
export type AccountingApp = z.infer<typeof App>;

/** The 409 code while the live page is switched off for a restaurant (same switch as P&L). */
export const ACCOUNTING_LIVE_OFF_CODE = "accounting_live_off";

// ---------------------------------------------------------------------------------------------
// (a) What gst_deduction_paise means, per app. The one shared rule.

/**
 * One payout order row's customer GST, or the sums of many rows of one app. For sums, pass the GST
 * collected on rows whose deduction cell has a value and on rows where it is blank separately.
 */
export type GstRow = {
  /** Σ gst_collected_paise on rows whose gst_deduction_paise has a value (0 counts as a value). */
  collectedPaise: number;
  /** Σ gst_deduction_paise on those rows. Null for a single row with a blank cell. */
  deductionPaise: number | null;
  /** Σ gst_collected_paise on rows whose deduction cell is blank (sums only). */
  collectedBlankPaise?: number;
  /** How many rows have a blank deduction cell (sums only). */
  blankRows?: number;
};

export type GstSplit = {
  /** The GST the app paid to the government for the restaurant (section 9(5)). */
  paidByAppPaise: number;
  /** The GST that came to the restaurant in its payout ("GST still owes" on Zomato's file). */
  leftWithYouPaise: number;
};

/**
 * Splits the customers' GST between the app and the restaurant. Paid by the app + left with you =
 * collected, always.
 * - Zomato: the stored cell is the file's "GST to be paid by the restaurant" column (AJ). The printed
 *   payout keeps it. So left with you = the cell, and 9(5) = collected − the cell. A blank cell is
 *   unknown: the answer is null (the page reads "Not available", never a guess).
 * - Swiggy: the stored cell is "GST Deduction", the GST Swiggy deducted and paid under 9(5). So 9(5)
 *   = the cell, and left with you = collected − the cell. A blank cell means Swiggy deducted all it
 *   collected (as payout-parse.ts reads it): 9(5) = collected, left with you = 0.
 * Negative values stay negative.
 */
export function gstSplit(app: AccountingApp, row: GstRow): GstSplit | null {
  const blank = row.blankRows ?? 0;
  const collectedBlank = row.collectedBlankPaise ?? 0;
  if (app === "zomato") {
    if (row.deductionPaise == null || blank > 0) return null;
    return {
      paidByAppPaise: row.collectedPaise - row.deductionPaise,
      leftWithYouPaise: row.deductionPaise,
    };
  }
  const deduction = row.deductionPaise ?? row.collectedPaise;
  return {
    paidByAppPaise: deduction + collectedBlank,
    leftWithYouPaise: row.collectedPaise - deduction,
  };
}

/**
 * gstSplit for one day's sums. A Zomato day with blank cells still splits the rows that have a
 * value; the page then reads "Not available" for the whole range (the reader counts blank rows).
 */
export function gstSplitSums(
  app: AccountingApp,
  row: { collectedPaise: number; deductionPaise: number; collectedBlankPaise: number },
): GstSplit {
  if (app === "zomato") {
    return {
      paidByAppPaise: row.collectedPaise - row.deductionPaise,
      leftWithYouPaise: row.deductionPaise,
    };
  }
  return gstSplit("swiggy", row) ?? { paidByAppPaise: 0, leftWithYouPaise: 0 };
}

// ---------------------------------------------------------------------------------------------
// (c) GSTIN: shape only, per outlet with the restaurant's as the fallback.

const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

/** Capitals, no spaces. Blank is null (cleared). */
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

// ---------------------------------------------------------------------------------------------
// The statement rows

export const ACCOUNTING_ROW_KEYS = [
  "food_sales",
  "gst_collected",
  "gst_paid_95",
  "gst_left",
  "gst_fees",
  "gst_ads",
  "gst_charged",
  "tds",
  "tcs",
  "tax_held",
  "money_to_bank",
] as const;
export type AccountingRowKey = (typeof ACCOUNTING_ROW_KEYS)[number];

/** The kind H verdicts each row needs. */
const ROW_PASSES: Record<AccountingRowKey, readonly string[]> = {
  food_sales: ["cv"],
  gst_collected: ["gst_collected"],
  gst_paid_95: ["gst_paid_95"],
  gst_left: ["gst_left"],
  gst_fees: ["taxes"],
  gst_ads: ["ads"],
  gst_charged: ["taxes", "ads"],
  tds: ["tds"],
  tcs: ["tcs"],
  tax_held: ["tds", "tcs"],
  money_to_bank: ["net_payout", "ads"],
};
const AD_ROWS = new Set<AccountingRowKey>(["gst_ads", "gst_charged", "money_to_bank"]);
const SPLIT_ROWS = new Set<AccountingRowKey>(["gst_paid_95", "gst_left"]);

/** GST inside an ad charge that includes 18% GST: charge × 18 ÷ 118. */
export function gstInsideAds(adsPaise: number): number {
  return (adsPaise * 18) / 118;
}

/** Exact paise per row (not rounded), plus the bases the small rate lines need. */
export type AccountingExact = Record<AccountingRowKey, number> & {
  /** Commission + fees: what the 18% GST on fees is charged on. */
  feeBase: number;
  ads: number;
  orderValue: number;
};

export function exactRows(
  parts: PayoutParts,
  side: "all" | "confirmed",
  options: { adsIncludeGst: boolean },
): AccountingExact {
  const read = (part: keyof PayoutParts) => {
    const split = parts[part];
    if (!split) return 0;
    return side === "all" ? split.confirmed + split.estimated : split.confirmed;
  };
  const ads = read("ads");
  const gstAds = options.adsIncludeGst ? gstInsideAds(ads) : 0;
  const gstFees = read("taxes");
  const tds = read("tds");
  const tcs = read("tcs");
  return {
    food_sales: read("cv"),
    gst_collected: read("gst_collected"),
    gst_paid_95: read("gst_paid_95"),
    gst_left: read("gst_left"),
    gst_fees: gstFees,
    gst_ads: gstAds,
    gst_charged: gstFees + gstAds,
    tds,
    tcs,
    tax_held: tds + tcs,
    money_to_bank: read("net_payout"),
    feeBase: read("commission") + read("fees"),
    ads,
    orderValue: read("order_value"),
  };
}

/** Whole rupees, half up (away from zero), in paise: ₹26,604.50 → ₹26,605. */
export function roundRupee(paise: number): number {
  const rupees = Math.round(Math.abs(paise) / 100) * 100;
  return paise < 0 ? -rupees : rupees;
}

/**
 * (d) D6 rounding, done once. Every total is rounded half up from its exact paise. Its parts are
 * rounded half up too, except the worked-out part, which takes the ₹1 so the parts add up:
 * - GST on your food: Zomato's 9(5) (worked out: collected − AJ); Swiggy's "left with you"
 *   (worked out: collected − deduction).
 * - GST charged: GST on ads (worked out × 18/118).
 * - Tax held back: no worked-out part, so the largest remainder decides.
 * Figures read straight from the file (GST collected, AJ, the Swiggy deduction, GST on fees) are
 * never moved. Values are whole-rupee paise.
 */
export function tieAppRows(
  app: AccountingApp,
  exact: AccountingExact,
): Record<AccountingRowKey, number> {
  const collected = roundRupee(exact.gst_collected);
  let paid95: number;
  let left: number;
  if (app === "zomato") {
    left = roundRupee(exact.gst_left);
    paid95 = collected - left;
  } else {
    paid95 = roundRupee(exact.gst_paid_95);
    left = collected - paid95;
  }
  const charged = roundRupee(exact.gst_charged);
  const fees = roundRupee(exact.gst_fees);
  const held = roundRupee(exact.tax_held);
  const split = largestRemainderRupees(
    [
      { id: "tds", paise: exact.tds },
      { id: "tcs", paise: exact.tcs },
    ],
    exact.tax_held,
  );
  return {
    food_sales: roundRupee(exact.food_sales),
    gst_collected: collected,
    gst_paid_95: paid95,
    gst_left: left,
    gst_fees: fees,
    gst_ads: charged - fees,
    gst_charged: charged,
    tds: split.tds ?? 0,
    tcs: held - (split.tds ?? 0),
    tax_held: held,
    money_to_bank: roundRupee(exact.money_to_bank),
  };
}

function pct(part: number, whole: number): number | null {
  if (!(Math.abs(whole) > 0)) return null;
  return Math.round((part / whole) * 10000) / 100;
}

/** The small rate under each figure, rebuilt from summed paise (never averaged). */
function rateOf(row: AccountingRowKey, exact: AccountingExact): number | null {
  switch (row) {
    case "gst_collected":
    case "tds":
      return pct(exact[row], exact.food_sales);
    case "gst_paid_95":
    case "gst_left":
      return pct(exact[row], exact.gst_collected);
    case "gst_fees":
      return pct(exact.gst_fees, exact.feeBase);
    case "money_to_bank":
      return pct(exact.money_to_bank, exact.orderValue);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The answer

/**
 * One value. paise is the figure as shown (whole rupees, tied). For not-in-yet, paise is the
 * estimate for the small "Estimated ≈" line and confirmedPaise the exact amount in the files so far.
 * For not-complete, paise is the figure for the covered days only (coveredFrom … the column's
 * coveredTo). na: no figure (a blank Zomato GST cell, "Not available"); reason says why.
 */
export const AccountingCellSchema = PnlCellSchema.extend({
  /** Percent for the small line (GST ÷ food sales, 9(5) ÷ GST, …). */
  ratePct: z.number().nullable().optional(),
  /** What the rate is of, in shown paise: fee base for GST on fees, the ad charge for GST on ads. */
  basePaise: z.number().nullable().optional(),
});
export type AccountingCell = z.infer<typeof AccountingCellSchema>;

export const AccountingColumnSchema = PnlColumnSchema.extend({
  rows: z.record(z.string(), AccountingCellSchema),
  /** Days of the range this column has figures for. */
  coveredDays: z.number(),
  coveredFrom: IsoDate.nullable(),
  coveredTo: IsoDate.nullable(),
  /** The column's figures cover only part of the range (no payout file, or the feed stops). */
  notComplete: z.boolean(),
  /** The ad charge is read as excluding GST (owner input ads_include_gst = false). */
  adsNoGst: z.boolean(),
  /** Zomato rows with a blank GST cell in the range: 9(5) and left with you read Not available. */
  gstUnknown: z.boolean(),
  /** By outlet: the outlet's GSTIN (its own, else the restaurant's), shown under the column head. */
  gstin: z.string().nullable().optional(),
});
export type AccountingColumn = z.infer<typeof AccountingColumnSchema>;

export const ACCOUNTING_CARD_KEYS = [
  "gst_collected",
  "gst_left",
  "gst_charged",
  "tax_held",
] as const;
export type AccountingCardKey = (typeof ACCOUNTING_CARD_KEYS)[number];

export const ACCOUNTING_BANK_CHECKS = ["matches", "gap", "no-amount"] as const;

export const AccountingPaymentSchema = z.object({
  app: App,
  outletId: z.string(),
  outletName: z.string(),
  paidOn: IsoDate,
  from: IsoDate,
  toInclusive: IsoDate,
  /** The bank amount in the file. Null when the file has none. */
  paidPaise: z.number().nullable(),
  /** The cycle's orders minus its ad charge. */
  workedPaise: z.number(),
  /** paid − worked (null without a paid amount). */
  gapPaise: z.number().nullable(),
  /** The amount shown: paid, else worked out from the orders. */
  shownPaise: z.number(),
  check: z.enum(ACCOUNTING_BANK_CHECKS),
});
export type AccountingPayment = z.infer<typeof AccountingPaymentSchema>;

export const AccountingGstinSchema = z.object({
  outletId: z.string(),
  name: z.string(),
  gstin: z.string().nullable(),
  source: z.enum(["outlet", "restaurant"]).nullable(),
});
export type AccountingGstin = z.infer<typeof AccountingGstinSchema>;

export const AccountingBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  filter: z.enum(["all", "zomato", "swiggy"]),
  columns: z.array(AccountingColumnSchema),
  totalColumn: z.string().nullable(),
  cards: z.array(z.object({ key: z.enum(ACCOUNTING_CARD_KEYS), cell: AccountingCellSchema })),
  /** The latest days paid on every shown app, when part of the range is not. */
  paidDays: z.object({ from: IsoDate, toInclusive: IsoDate }).nullable(),
  /** Payments that reached the bank inside the range (by pay date), oldest first. */
  payments: z.array(AccountingPaymentSchema),
  paymentTotals: z.array(
    z.object({ app: App, paise: z.number(), count: z.number(), workedOut: z.number() }),
  ),
  /** The orders behind those payments (first and last order day), for the panel caption. */
  paymentOrderSpan: z.object({ from: IsoDate, toInclusive: IsoDate }).nullable(),
  gstins: z.array(AccountingGstinSchema),
  /** The last full calendar month, offered when the range is not one month. */
  monthSuggestion: z.object({ from: IsoDate, toInclusive: IsoDate, label: z.string() }).nullable(),
  /** The day the answer was made (IST). */
  madeOn: IsoDate,
  byOutlet: z.object({ columns: z.array(AccountingColumnSchema) }).nullable(),
});
export type AccountingBlock = z.infer<typeof AccountingBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/accounting: Overview's answer plus the accounting block. */
export const AccountingDataSchema = OverviewDataSchema.extend({
  accounting: AccountingBlockSchema,
});
export type AccountingData = z.infer<typeof AccountingDataSchema>;

// ---------------------------------------------------------------------------------------------
// Building it

type AppBlock = {
  platform: AccountingApp;
  name: string;
  lastDaily?: string | null;
  latestDaily?: string | null;
  payoutEstimate?: PayoutEstimateBlock | null;
};

export type AccountingPaymentInput = {
  app: AccountingApp;
  outletId: string;
  outletName: string;
  paidOn: string;
  from: string;
  toInclusive: string;
  paidPaise: number | null;
  ordersNetPaise: number;
  adsPaise: number;
};

export type AccountingBuildInput = {
  from: string;
  toInclusive: string;
  /** The newest daily-report day (Overview's asOf), for the month suggestion. */
  asOf: string;
  today: string;
  filter: "all" | AccountingApp;
  platforms: readonly AppBlock[];
  /** False when the owner says the ad charge has no GST in it (ads_include_gst = false). */
  adsIncludeGst?: Partial<Record<AccountingApp, boolean>>;
  /** Apps with blank GST cells inside the range (only Zomato's blank cells are unknown). */
  gstUnknown?: Partial<Record<AccountingApp, boolean>>;
  payments: readonly AccountingPaymentInput[];
  gstins: readonly AccountingGstin[];
  /** The picked outlets with their own payout blocks, for the By-outlet view (2 or more). */
  outlets?: readonly {
    id: string;
    name: string;
    platforms: readonly AppBlock[];
    gstUnknown?: Partial<Record<AccountingApp, boolean>>;
  }[];
};

const NA: AccountingCell = {
  state: "na",
  paise: null,
  confirmedPaise: null,
  per100: null,
  previousPaise: null,
};
function cell(
  partial: Partial<AccountingCell> & { state: AccountingCell["state"] },
): AccountingCell {
  return { ...NA, ...partial };
}

function daysBetween(from: string, toInclusive: string): number {
  return Math.round((Date.parse(toInclusive) - Date.parse(from)) / 86_400_000) + 1;
}
function minOf(values: readonly (string | null | undefined)[]): string | null {
  return values.filter((v): v is string => Boolean(v)).sort()[0] ?? null;
}
function maxOf(values: readonly (string | null | undefined)[]): string | null {
  return (
    values
      .filter((v): v is string => Boolean(v))
      .sort()
      .at(-1) ?? null
  );
}

type Built = { column: AccountingColumn; exact: AccountingExact | null };

function appColumn(
  block: AppBlock,
  input: AccountingBuildInput,
  isTotal: boolean,
  gstUnknown: boolean,
): Built {
  const estimate = block.payoutEstimate ?? null;
  const adsIncludeGst = input.adsIncludeGst?.[block.platform] ?? true;
  const coveredFrom = minOf([estimate?.confirmedFrom, estimate?.estimatedFrom]);
  const coveredTo = maxOf([estimate?.confirmedTo, estimate?.estimatedTo]);
  const coveredDays = estimate?.days ?? 0;
  const rangeDays = daysBetween(input.from, input.toInclusive);
  const covered =
    coveredFrom != null &&
    coveredTo != null &&
    coveredFrom <= input.from &&
    coveredTo >= input.toInclusive;
  const notComplete = coveredDays > 0 && (coveredDays < rangeDays || !covered);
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
    lastDaily: block.lastDaily ?? block.latestDaily ?? null,
    lagging: false,
    adsEstimated: (estimate?.adsEstimatedCycles ?? []).map((item) => ({
      app: block.platform,
      from: item.from,
      to: item.to,
      ratio: item.ratio,
    })),
    coveredDays,
    coveredFrom,
    coveredTo,
    notComplete,
    adsNoGst: !adsIncludeGst,
    gstUnknown,
  };
  const rows: Record<string, AccountingCell> = {};
  if (!estimate || estimate.days === 0) {
    for (const row of ACCOUNTING_ROW_KEYS) rows[row] = cell({ state: "not-in-yet" });
    return { column: { ...base, rows }, exact: null };
  }
  const all = exactRows(estimate.current, "all", { adsIncludeGst });
  const confirmed = exactRows(estimate.current, "confirmed", { adsIncludeGst });
  const shown = tieAppRows(block.platform, all);
  const shownConfirmed = tieAppRows(block.platform, confirmed);
  const adsEstimated = (estimate.adsEstimatedCycles ?? []).length > 0;
  const adsMissing = (estimate.adsMissingCycles ?? []).length > 0;
  const passes = estimate.passes as Record<string, boolean | undefined>;
  for (const row of ACCOUNTING_ROW_KEYS) {
    // GST on ads with ads_include_gst = false is a fixed ₹0: it never follows the ad charge.
    const noAdsGst = row === "gst_ads" && !adsIncludeGst;
    const adRow = AD_ROWS.has(row) && !noAdsGst;
    const extra = {
      ratePct: rateOf(row, all),
      basePaise:
        row === "gst_fees"
          ? roundRupee(all.feeBase)
          : row === "gst_ads"
            ? roundRupee(all.ads)
            : null,
    };
    if (gstUnknown && SPLIT_ROWS.has(row)) {
      rows[row] = cell({ state: "na", reason: "Not available" });
      continue;
    }
    if (notComplete) {
      rows[row] = cell({
        state: "not-complete",
        paise: shown[row],
        confirmedPaise: shownConfirmed[row],
        coveredFrom,
        ...extra,
      });
      continue;
    }
    if (adRow && adsMissing) {
      rows[row] = cell({ state: "not-in-yet" });
      continue;
    }
    const estimated = estimate.estimatedDays > 0 || (adRow && adsEstimated);
    const passKeys = noAdsGst ? [] : ROW_PASSES[row];
    const ok = passKeys.every((key) => passes[key] ?? false);
    if (estimated && !ok) {
      rows[row] = cell({
        state: "not-in-yet",
        paise: shown[row],
        confirmedPaise: shownConfirmed[row],
        ...extra,
      });
      continue;
    }
    rows[row] = cell({
      state: estimated ? "estimated" : "exact",
      paise: shown[row],
      confirmedPaise: shownConfirmed[row],
      ...extra,
      ...(noAdsGst ? { reason: "No GST in ad charge" } : {}),
    });
  }
  return { column: { ...base, rows }, exact: all };
}

function sumExact(built: readonly Built[]): AccountingExact | null {
  if (built.length === 0 || !built.every((item) => item.exact)) return null;
  const out: Record<string, number> = {};
  for (const item of built) {
    for (const [key, value] of Object.entries(item.exact ?? {})) out[key] = (out[key] ?? 0) + value;
  }
  return out as AccountingExact;
}

/** Both apps: each row is the sum of the shown app figures, and needs every app to have one. */
function bothColumn(built: readonly Built[]): AccountingColumn {
  const columns = built.map((item) => item.column);
  const rows: Record<string, AccountingCell> = {};
  const exact = sumExact(built);
  for (const row of ACCOUNTING_ROW_KEYS) {
    const cells = columns.map((column) => column.rows[row] ?? NA);
    const paise = cells.every((item) => item.paise != null)
      ? cells.reduce((sum, item) => sum + (item.paise ?? 0), 0)
      : null;
    const confirmedPaise = cells.every((item) => item.confirmedPaise != null)
      ? cells.reduce((sum, item) => sum + (item.confirmedPaise ?? 0), 0)
      : null;
    const appsIn = (state: AccountingCell["state"]) =>
      columns
        .filter((column) => column.rows[row]?.state === state)
        .flatMap((column) => (column.app ? [column.app] : []));
    const na = appsIn("na");
    if (na.length > 0) {
      rows[row] = cell({ state: "na", blockedBy: na, reason: "Not available" });
      continue;
    }
    const blocked = appsIn("not-in-yet");
    if (blocked.length > 0) {
      rows[row] = cell({ state: "not-in-yet", paise, confirmedPaise, blockedBy: blocked });
      continue;
    }
    const partial = appsIn("not-complete");
    if (partial.length > 0) {
      rows[row] = cell({
        state: "not-complete",
        paise,
        confirmedPaise,
        blockedBy: partial,
        coveredFrom: maxOf(columns.map((column) => column.coveredFrom)),
      });
      continue;
    }
    const bases = cells.map((item) => item.basePaise);
    rows[row] = cell({
      state: cells.some((item) => item.state === "estimated") ? "estimated" : "exact",
      paise,
      confirmedPaise,
      ratePct: exact ? rateOf(row, exact) : null,
      basePaise: bases.every((value) => value != null)
        ? bases.reduce<number>((sum, value) => sum + (value ?? 0), 0)
        : null,
      ...(row === "gst_ads" && cells.every((item) => item.reason)
        ? { reason: "No GST in ad charge" }
        : {}),
    });
  }
  return {
    key: "both",
    outletId: null,
    notes: [],
    app: null,
    isTotal: true,
    name: "Both apps",
    estimatedDays: Math.max(0, ...columns.map((item) => item.estimatedDays)),
    confirmedFrom: minOf(columns.map((item) => item.confirmedFrom)),
    confirmedTo: maxOf(columns.map((item) => item.confirmedTo)),
    estimatedFrom: minOf(columns.map((item) => item.estimatedFrom)),
    estimatedTo: maxOf(columns.map((item) => item.estimatedTo)),
    lastDaily: null,
    lagging: false,
    adsEstimated: columns.flatMap((item) => item.adsEstimated ?? []),
    coveredDays: Math.max(0, ...columns.map((item) => item.coveredDays)),
    coveredFrom: minOf(columns.map((item) => item.coveredFrom)),
    coveredTo: maxOf(columns.map((item) => item.coveredTo)),
    notComplete: columns.some((item) => item.notComplete),
    adsNoGst: columns.some((item) => item.adsNoGst),
    gstUnknown: columns.some((item) => item.gstUnknown),
    rows,
  };
}

/** paid − (orders − ads): under ₹1 matches; a missing paid amount is worked out from the orders. */
export function bankPayment(input: AccountingPaymentInput): AccountingPayment {
  const workedPaise = Math.round(input.ordersNetPaise - input.adsPaise);
  const gapPaise = input.paidPaise == null ? null : Math.round(input.paidPaise - workedPaise);
  return {
    app: input.app,
    outletId: input.outletId,
    outletName: input.outletName,
    paidOn: input.paidOn,
    from: input.from,
    toInclusive: input.toInclusive,
    paidPaise: input.paidPaise,
    workedPaise,
    gapPaise,
    shownPaise: input.paidPaise ?? workedPaise,
    check: gapPaise == null ? "no-amount" : Math.abs(gapPaise) < 100 ? "matches" : "gap",
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The calendar month ("YYYY-MM") a range is exactly, or null. */
export function rangeMonth(from: string, toInclusive: string): string | null {
  if (!from.endsWith("-01")) return null;
  if (toInclusive.slice(0, 7) !== from.slice(0, 7)) return null;
  if (!addIsoDays(toInclusive, 1).endsWith("-01")) return null;
  return from.slice(0, 7);
}

/** The last full calendar month before asOf. */
export function lastFullMonth(asOf: string): { from: string; toInclusive: string; label: string } {
  const toInclusive = addIsoDays(`${asOf.slice(0, 8)}01`, -1);
  const from = `${toInclusive.slice(0, 8)}01`;
  const label = `${MONTHS[Number(from.slice(5, 7)) - 1] ?? ""} ${from.slice(0, 4)}`;
  return { from, toInclusive, label };
}

function buildColumns(
  input: AccountingBuildInput,
  platforms: readonly AppBlock[],
  gstUnknown: Partial<Record<AccountingApp, boolean>>,
): { columns: AccountingColumn[]; total: AccountingColumn | null } {
  const two = platforms.length >= 2 && input.filter === "all";
  const built = platforms.map((block) =>
    appColumn(block, input, !two, Boolean(gstUnknown[block.platform])),
  );
  const columns = built.map((item) => item.column);
  if (two) {
    const both = bothColumn(built);
    return { columns: [...columns, both], total: both };
  }
  return { columns, total: columns[0] ?? null };
}

/** The page's answer for the shown range. */
export function buildAccounting(input: AccountingBuildInput): AccountingBlock {
  const { columns, total } = buildColumns(input, input.platforms, input.gstUnknown ?? {});
  const cards = ACCOUNTING_CARD_KEYS.map((key) => ({ key, cell: total?.rows[key] ?? NA }));

  // The latest days every shown app has a payout file for, when part of the range is not that.
  let paidDays: AccountingBlock["paidDays"] = null;
  const appCols = columns.filter((column) => column.app != null);
  const someOpen = appCols.some(
    (column) =>
      column.estimatedDays > 0 ||
      Object.values(column.rows).some(
        (item) => item.state === "not-in-yet" || item.state === "not-complete",
      ),
  );
  if (appCols.length >= 1 && someOpen) {
    const lo = appCols.map((column) => column.confirmedFrom);
    const hi = appCols.map((column) => column.confirmedTo);
    if (lo.every((item) => item != null) && hi.every((item) => item != null)) {
      const from = maxOf(lo) ?? "";
      const to = minOf(hi) ?? "";
      if (from !== "" && to !== "" && from <= to) paidDays = { from, toInclusive: to };
    }
  }

  const shownApps = new Set(input.platforms.map((block) => block.platform));
  const payments = input.payments
    .filter((item) => shownApps.has(item.app))
    .filter((item) => item.paidOn >= input.from && item.paidOn <= input.toInclusive)
    .map(bankPayment)
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.app.localeCompare(b.app));
  const paymentTotals = [...shownApps].flatMap((app) => {
    const list = payments.filter((item) => item.app === app);
    if (list.length === 0) return [];
    return [
      {
        app,
        paise: list.reduce((sum, item) => sum + roundRupee(item.shownPaise), 0),
        count: list.length,
        workedOut: list.filter((item) => item.paidPaise == null).length,
      },
    ];
  });
  const paymentOrderSpan =
    payments.length > 0
      ? {
          from: minOf(payments.map((item) => item.from)) ?? input.from,
          toInclusive: maxOf(payments.map((item) => item.toInclusive)) ?? input.toInclusive,
        }
      : null;
  const monthSuggestion = rangeMonth(input.from, input.toInclusive)
    ? null
    : lastFullMonth(input.asOf);

  let byOutlet: AccountingBlock["byOutlet"] = null;
  if (input.outlets && input.outlets.length >= 2) {
    const outletColumns: AccountingColumn[] = input.outlets.map((outlet) => {
      const sub = buildColumns(input, outlet.platforms, outlet.gstUnknown ?? {});
      const source = sub.total ?? bothColumn([]);
      const gstin = input.gstins.find((item) => item.outletId === outlet.id)?.gstin ?? null;
      const hasData = outlet.platforms.some((block) => (block.payoutEstimate?.days ?? 0) > 0);
      return {
        ...source,
        key: `outlet:${outlet.id}`,
        outletId: outlet.id,
        app: null,
        isTotal: false,
        name: outlet.name,
        notes: hasData ? [] : ["No orders or payouts for this outlet in this range."],
        gstin,
      };
    });
    if (total) {
      outletColumns.push({
        ...total,
        key: "outlets",
        outletId: null,
        name: "All outlets",
        notes: [],
      });
    }
    byOutlet = { columns: outletColumns };
  }

  return {
    from: input.from,
    toInclusive: input.toInclusive,
    filter: input.filter,
    columns,
    totalColumn: total?.key ?? null,
    cards,
    paidDays,
    payments,
    paymentTotals,
    paymentOrderSpan,
    gstins: [...input.gstins],
    monthSuggestion,
    madeOn: input.today,
    byOutlet,
  };
}
