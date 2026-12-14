/**
 * The Payouts page: how much of what customers ordered reached the bank, and where the rest went.
 * It reads the same answer as Overview (one date picker, one shared timeline; an app filter only
 * slices it) plus the bank payments that landed in the chosen dates. Every figure here is built
 * from the same per-app kind H parts as Overview's payout cards, so Both = Zomato + Swiggy.
 * Money is whole paise; dates are IST civil days (YYYY-MM-DD).
 */
import * as z from "zod";
import type { OwnerFigureKey } from "./owner-figures.js";
import { figureInfo, figureLabel } from "./owner-figures.js";
import { OverviewDataSchema } from "./owner-overview.js";
import type {
  PayoutCardEstimate,
  PayoutCardMetric,
  PayoutEstimateApp,
  PayoutEstimateBlock,
} from "./payout-estimate.js";
import { payoutCard } from "./payout-estimate.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);

/** One payment that landed in the bank in the chosen dates (kind E, exact). */
export const PayoutBankRowSchema = z.object({
  /** The day the money landed. */
  date: IsoDate,
  app: App,
  cycleFrom: IsoDate,
  cycleTo: IsoDate,
  outletName: z.string(),
  paise: z.number(),
  /** True when the file has no paid amount, so it is worked out: order net payout minus ad charge. */
  workedOut: z.boolean(),
  /** Last 4 characters of the bank reference, when the file has one. */
  refLast4: z.string().nullable(),
  /**
   * Worked out, and the file has no ad line for the cycle yet: `paise` is before the ad charge,
   * so the row shows "Not in file yet" and stays out of the total. A real ₹0 line is not missing.
   */
  adLineMissing: z.boolean().optional(),
});
export type PayoutBankRow = z.infer<typeof PayoutBankRowSchema>;

/** A stored cycle with no pay date yet: the payment still due (net payout minus ad charge). */
export const PayoutDueRowSchema = z.object({
  app: App,
  cycleFrom: IsoDate,
  cycleTo: IsoDate,
  outletName: z.string(),
  paise: z.number(),
  /** The file has no ad line for the cycle yet: `paise` is before the ad charge ("Not in file yet"). */
  adLineMissing: z.boolean().optional(),
});
export type PayoutDueRow = z.infer<typeof PayoutDueRowSchema>;

export const PayoutBankSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  rows: z.array(PayoutBankRowSchema),
  due: z.array(PayoutDueRowSchema),
});
export type PayoutBank = z.infer<typeof PayoutBankSchema>;

/** GET /api/v1/restaurants/:restaurantId/payouts: Overview's answer plus the bank payments. */
export const PayoutsDataSchema = OverviewDataSchema.extend({ bank: PayoutBankSchema });
export type PayoutsData = z.infer<typeof PayoutsDataSchema>;

/** Error code the API returns while the live Payouts page is switched off (same switch as Overview). */
export const PAYOUTS_LIVE_OFF_CODE = "payouts_live_off";

export const PAYOUTS_CARD_KEYS = [
  "order_value",
  "total_deductions",
  "net_payout",
  "payout_pct",
] as const;
export type PayoutsCardKey = (typeof PAYOUTS_CARD_KEYS)[number];

export const PAYOUTS_STEP_KEYS = [
  "order_value",
  "discounts",
  "platform_charges",
  "ads",
  "refunds",
  "other",
  "net_payout",
] as const;
export type PayoutsStepKey = (typeof PAYOUTS_STEP_KEYS)[number];

const PAYOUTS_FIGURE = {
  order_value: "order_value",
  total_deductions: "total_deductions",
  net_payout: "net_payout",
  payout_pct: "payout_pct",
  discounts: "discounts_payout",
  platform_charges: "platform_charges",
  ads: "ads_payout",
  refunds: "refunds",
  other: "other",
} as const satisfies Record<PayoutsCardKey | PayoutsStepKey, OwnerFigureKey>;

/** The (i) text of every Payouts figure: the shared figure text, so it matches every other page. */
export const PAYOUTS_HELP = {
  order_value: figureInfo(PAYOUTS_FIGURE.order_value),
  total_deductions: figureInfo(PAYOUTS_FIGURE.total_deductions),
  net_payout: figureInfo(PAYOUTS_FIGURE.net_payout),
  payout_pct: figureInfo(PAYOUTS_FIGURE.payout_pct),
  discounts: figureInfo(PAYOUTS_FIGURE.discounts),
  platform_charges: figureInfo(PAYOUTS_FIGURE.platform_charges),
  ads: figureInfo(PAYOUTS_FIGURE.ads),
  refunds: figureInfo(PAYOUTS_FIGURE.refunds),
  other: figureInfo(PAYOUTS_FIGURE.other),
  carryover:
    "A bank payment can take more or less ad charge than the ad invoices say for its days. The difference is shown here for information: it is not part of the figures above.",
} as const;

export const PAYOUTS_LABELS: Record<PayoutsCardKey | PayoutsStepKey, string> = {
  order_value: figureLabel(PAYOUTS_FIGURE.order_value),
  total_deductions: figureLabel(PAYOUTS_FIGURE.total_deductions),
  net_payout: figureLabel(PAYOUTS_FIGURE.net_payout),
  payout_pct: figureLabel(PAYOUTS_FIGURE.payout_pct),
  discounts: figureLabel(PAYOUTS_FIGURE.discounts),
  platform_charges: figureLabel(PAYOUTS_FIGURE.platform_charges),
  ads: figureLabel(PAYOUTS_FIGURE.ads),
  refunds: figureLabel(PAYOUTS_FIGURE.refunds),
  other: figureLabel(PAYOUTS_FIGURE.other),
};

export type PayoutsCard = {
  key: PayoutsCardKey;
  label: string;
  tooltip: string;
  unit: "paise" | "pct";
  value: number | null;
  previous: number | null;
  /** Compare on: the current figure over only the paired days (the change % base). */
  matched?: number | null;
  estimate: PayoutCardEstimate;
};

export type PayoutsStep = {
  key: PayoutsStepKey;
  label: string;
  tooltip: string;
  /** +1 adds to the running total, -1 takes away, 0 is the total itself. */
  sign: 1 | -1 | 0;
  /** The amount (always as stored: deductions positive; "other" may be either sign). */
  value: number | null;
  estimate: PayoutCardEstimate;
};

export type PayoutsView = {
  cards: PayoutsCard[];
  steps: PayoutsStep[];
  /** Cross-cycle payment gaps of ₹5 or more on the shown settled cycles (empty when none). */
  carryovers: ReadonlyArray<{ app: PayoutEstimateApp; from: string; to: string; paise: number }>;
};

type Blocks = ReadonlyArray<{
  platform: PayoutEstimateApp;
  payoutEstimate?: PayoutEstimateBlock | null;
}>;

function union(
  a: readonly PayoutEstimateApp[],
  b: readonly PayoutEstimateApp[],
): PayoutEstimateApp[] {
  return (["zomato", "swiggy"] as const).filter((app) => a.includes(app) || b.includes(app));
}

/** A figure built from other figures: its split is the parts' split, its verdict follows Net Payout. */
function derived(
  net: PayoutCardEstimate,
  confirmed: number,
  estimated: number,
  failing: readonly PayoutEstimateApp[],
): PayoutCardEstimate {
  const state =
    net.state === "none"
      ? "none"
      : failing.length > 0 || (net.pending ?? []).length > 0
        ? "not-in-yet"
        : net.state === "not-in-yet"
          ? "estimated"
          : net.state;
  // An app with days it can't work out keeps the derived figure at "Not in yet" too.
  return { ...net, state, confirmed, estimated, failing: [...failing], carryovers: [] };
}

/**
 * Cards and the Order Value to Net Payout list for the shown apps, from their kind H parts.
 * Each step has its own verdict; "other" balances the list so it sums to Net Payout exactly, and
 * follows Net Payout and Cancelled payout. Total Deductions follows Net Payout.
 */
export function payoutsView(blocks: Blocks): PayoutsView {
  const card = (metric: PayoutCardMetric) => payoutCard(metric, blocks, { shown: true });
  const ov = card("order_value");
  const net = card("net_payout");
  const pct = card("payout_pct");
  const disc = card("discounts");
  const charges = card("platform_charges");
  const ads = card("ads");
  const refunds = card("refunds");
  const cancelled = card("cancelled_payout");
  const split = (r: { estimate: PayoutCardEstimate }) => r.estimate;
  const minus = (key: "confirmed" | "estimated") => split(ov)[key] - split(net)[key];
  const dedValue = ov.value != null && net.value != null ? ov.value - net.value : null;
  const dedPrev = ov.previous != null && net.previous != null ? ov.previous - net.previous : null;
  const deductions = derived(
    net.estimate,
    minus("confirmed"),
    minus("estimated"),
    net.estimate.failing,
  );
  const otherOf = (key: "confirmed" | "estimated") =>
    split(net)[key] -
    split(ov)[key] +
    split(disc)[key] +
    split(charges)[key] +
    split(ads)[key] +
    split(refunds)[key];
  const otherValue =
    net.value != null && ov.value != null
      ? net.value -
        ov.value +
        (disc.value ?? 0) +
        (charges.value ?? 0) +
        (ads.value ?? 0) +
        (refunds.value ?? 0)
      : null;
  const other = derived(
    net.estimate,
    otherOf("confirmed"),
    otherOf("estimated"),
    union(net.estimate.failing, cancelled.estimate.failing),
  );
  const cards: PayoutsCard[] = [
    { key: "order_value", unit: "paise", ...ov },
    {
      key: "total_deductions",
      unit: "paise",
      value: dedValue,
      previous: dedPrev,
      matched: ov.matched != null && net.matched != null ? ov.matched - net.matched : null,
      estimate: deductions,
    },
    { key: "net_payout", unit: "paise", ...net },
    { key: "payout_pct", unit: "pct", ...pct },
  ].map((item) => ({
    ...(item as Omit<PayoutsCard, "label" | "tooltip">),
    label: PAYOUTS_LABELS[item.key as PayoutsCardKey],
    tooltip: PAYOUTS_HELP[item.key as PayoutsCardKey],
  }));
  const step = (
    key: PayoutsStepKey,
    sign: PayoutsStep["sign"],
    value: number | null,
    estimate: PayoutCardEstimate,
  ): PayoutsStep => ({
    key,
    label: PAYOUTS_LABELS[key],
    tooltip: PAYOUTS_HELP[key],
    sign,
    value,
    estimate,
  });
  return {
    cards,
    steps: [
      step("order_value", 1, ov.value, ov.estimate),
      step("discounts", -1, disc.value, disc.estimate),
      step("platform_charges", -1, charges.value, charges.estimate),
      step("ads", -1, ads.value, ads.estimate),
      step("refunds", -1, refunds.value, refunds.estimate),
      step("other", 1, otherValue, other),
      step("net_payout", 0, net.value, net.estimate),
    ],
    carryovers: net.estimate.carryovers ?? [],
  };
}

/** Bank rows for the shown apps, newest first, and their total. */
export function bankRowsFor(
  bank: PayoutBank,
  apps: readonly PayoutEstimateApp[],
): { rows: PayoutBankRow[]; due: PayoutDueRow[]; totalPaise: number } {
  const rows = bank.rows
    .filter((row) => apps.includes(row.app))
    .sort((a, b) => b.date.localeCompare(a.date) || a.app.localeCompare(b.app));
  const due = bank.due.filter((row) => apps.includes(row.app));
  return {
    rows,
    due,
    totalPaise: rows.reduce((sum, row) => sum + (row.adLineMissing ? 0 : row.paise), 0),
  };
}
