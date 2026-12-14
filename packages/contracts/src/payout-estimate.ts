/**
 * Payout estimate (METRIC-MAP kind H), the parts every page shares.
 *
 * A payout figure for a date range is "confirmed" money from days already settled in a
 * payout file plus an "estimated" part for days not settled yet. The server works out
 * both parts per app; this file holds the shapes, the pass list (which metrics are
 * accurate enough to estimate), and the one rule that turns per-app parts into what a
 * card shows. Money is whole paise; dates are IST civil days (YYYY-MM-DD).
 */
import * as z from "zod";
import { OWNER_FIGURES, shownPaise } from "./owner-figures.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });

export type PayoutEstimateApp = "zomato" | "swiggy";

/** Additive parts the server sums per day. Net payout here is after ads. */
export const PAYOUT_ESTIMATE_PARTS = [
  "net_payout",
  "platform_charges",
  "refunds",
  "cancelled_payout",
  "order_value",
  "ads",
  "discounts",
] as const;
export type PayoutEstimatePart = (typeof PAYOUT_ESTIMATE_PARTS)[number];

/**
 * The four parts Platform Charges is made of. They add up to platform_charges to the paisa on
 * every day. Only the Charges answer carries them, so the Overview and Payouts answers keep their size.
 */
export const PAYOUT_CHARGE_PARTS = ["commission", "fees", "taxes", "tds_tcs"] as const;
export type PayoutChargePart = (typeof PAYOUT_CHARGE_PARTS)[number];

/**
 * The Accounting Summary's parts: food sales after discounts (cv), the customers' GST, how that
 * GST splits between the app (section 9(5)) and the restaurant (gstSplit in owner-accounting.ts),
 * and TDS and TCS on their own. Only the Accounting answer carries them.
 */
export const PAYOUT_ACCOUNTING_PARTS = [
  "cv",
  "gst_collected",
  "gst_paid_95",
  "gst_left",
  "tds",
  "tcs",
] as const;
export type PayoutAccountingPart = (typeof PAYOUT_ACCOUNTING_PARTS)[number];
export type PayoutAnyPart = PayoutEstimatePart | PayoutChargePart | PayoutAccountingPart;

/** Metrics with a backtest verdict: every additive part plus Payout %. */
export const PAYOUT_PASS_METRICS = [...PAYOUT_ESTIMATE_PARTS, "payout_pct"] as const;
/** The charge parts' verdicts (sent on the Charges answer only). */
export const PAYOUT_CHARGE_PASS_METRICS = PAYOUT_CHARGE_PARTS;
export type PayoutPassMetric =
  | (typeof PAYOUT_PASS_METRICS)[number]
  | PayoutChargePart
  | PayoutAccountingPart;

/**
 * Starting verdicts from the 9 Dec backtest (METRIC-MAP §3). Zomato passes everything;
 * Swiggy passes order value and platform charges only (its ad charge steps with the
 * owner's budget, so Net Payout and Payout % miss; Refund and Cancelled Payout are near misses).
 * Discounts are estimated on the daily report's discount (the "daily-discount base" row of
 * backtest-final.json): Zomato passes, Swiggy fails.
 * Charge parts (9 Dec backtest): Zomato passes all four; Swiggy passes Tax on Fees only.
 * Accounting parts (14 Dec design): food sales and GST collected follow GST collected (both pass);
 * the 9(5) split follows "Swiggy GST u/s 9(5)" (Swiggy fails); TDS and TCS follow TDS + TCS.
 */
export const STARTING_PASS_TABLE: Readonly<
  Record<PayoutEstimateApp, Readonly<Record<PayoutPassMetric, boolean>>>
> = {
  zomato: {
    net_payout: true,
    platform_charges: true,
    refunds: true,
    cancelled_payout: true,
    order_value: true,
    ads: true,
    payout_pct: true,
    discounts: true,
    commission: true,
    fees: true,
    taxes: true,
    tds_tcs: true,
    cv: true,
    gst_collected: true,
    gst_paid_95: true,
    gst_left: true,
    tds: true,
    tcs: true,
  },
  swiggy: {
    net_payout: false,
    platform_charges: true,
    refunds: false,
    cancelled_payout: false,
    order_value: true,
    ads: false,
    payout_pct: false,
    discounts: false,
    commission: false,
    fees: false,
    taxes: true,
    tds_tcs: false,
    cv: true,
    gst_collected: true,
    gst_paid_95: false,
    gst_left: false,
    tds: false,
    tcs: false,
  },
};

/** Does this (outlet, app, metric) pass the backtest? Later a nightly job feeds it. */
export type PayoutPassList = (
  outletId: string,
  app: PayoutEstimateApp,
  metric: PayoutPassMetric,
) => boolean;

/**
 * A pass list from a fixed table. Verdicts are looked up per (outlet, app): an outlet with
 * its own entry uses it, every other outlet uses the starting table for that app.
 */
export function staticPassList(
  perOutlet: ReadonlyMap<string, Partial<Record<PayoutPassMetric, boolean>>> = new Map(),
  fallback: Readonly<
    Record<PayoutEstimateApp, Readonly<Record<PayoutPassMetric, boolean>>>
  > = STARTING_PASS_TABLE,
): PayoutPassList {
  return (outletId, app, metric) => {
    const own = perOutlet.get(payoutPassKey(outletId, app))?.[metric];
    return own ?? fallback[app][metric];
  };
}

export function payoutPassKey(outletId: string, app: PayoutEstimateApp): string {
  return `${outletId}|${app}`;
}

const SplitSchema = z.object({ confirmed: z.number(), estimated: z.number() });
export type PayoutSplit = z.infer<typeof SplitSchema>;

const PartsSchema = z.object({
  net_payout: SplitSchema,
  platform_charges: SplitSchema,
  refunds: SplitSchema,
  cancelled_payout: SplitSchema,
  order_value: SplitSchema,
  ads: SplitSchema,
  discounts: SplitSchema,
  commission: SplitSchema.optional(),
  fees: SplitSchema.optional(),
  taxes: SplitSchema.optional(),
  tds_tcs: SplitSchema.optional(),
  cv: SplitSchema.optional(),
  gst_collected: SplitSchema.optional(),
  gst_paid_95: SplitSchema.optional(),
  gst_left: SplitSchema.optional(),
  tds: SplitSchema.optional(),
  tcs: SplitSchema.optional(),
});
export type PayoutParts = z.infer<typeof PartsSchema>;

/**
 * A settled payout cycle whose bank payment differs from its order rows minus its ad invoices.
 * Positive: the app paid more (it took less ad charge than billed for these days, so the rest is
 * still to come off a later payout). Negative: it also took ad charge billed for other days.
 */
export const PayoutCarryoverSchema = z.object({
  from: IsoDate,
  to: IsoDate,
  paise: z.number(),
});
export type PayoutCarryover = z.infer<typeof PayoutCarryoverSchema>;

/** A gap smaller than this (₹5) is rounding, not a cross-cycle deduction. */
export const PAYOUT_CARRYOVER_MIN_PAISE = 500;

const SpanSchema = z.object({ from: IsoDate, to: IsoDate });

/**
 * A payout cycle with orders but no ad line in its file yet, while the daily report shows ad spend
 * on its days. Its ad charge is worked out as daily ad spend × `ratio` (Σ ad charge ÷ Σ daily ad
 * spend of the earlier cycles of the same outlet and app that have an ad line). The real line
 * replaces it as soon as it is in the file.
 */
export const PayoutAdEstimateSchema = SpanSchema.extend({ ratio: z.number() });
export type PayoutAdEstimate = z.infer<typeof PayoutAdEstimateSchema>;

/** Net Payout, Payout % and Ads: the cards an ad charge moves. */
export const PAYOUT_AD_METRICS = ["net_payout", "payout_pct", "ads"] as const;

/** One app's payout figures for the shown range (and the like-for-like comparison days). */
export const PayoutEstimateBlockSchema = z.object({
  /** Newest day settled for every included outlet. Null when no payout file is in. */
  lastActual: IsoDate.nullable(),
  /** Settled payout weeks the estimate is worked out from (2 to 4; 0 when none is needed or possible). */
  weeks: z.number(),
  /** Days of the shown range with figures, and how many of them are estimated. */
  days: z.number(),
  estimatedDays: z.number(),
  confirmedFrom: IsoDate.nullable(),
  confirmedTo: IsoDate.nullable(),
  estimatedFrom: IsoDate.nullable(),
  estimatedTo: IsoDate.nullable(),
  /** Settled cycles in the range whose payment does not match orders minus ad invoices. */
  carryovers: z.array(PayoutCarryoverSchema).optional(),
  /** Verdict per metric: false when an included outlet with estimated days fails it. */
  passes: z.object({
    net_payout: z.boolean(),
    platform_charges: z.boolean(),
    refunds: z.boolean(),
    cancelled_payout: z.boolean(),
    order_value: z.boolean(),
    ads: z.boolean(),
    payout_pct: z.boolean(),
    discounts: z.boolean(),
    commission: z.boolean().optional(),
    fees: z.boolean().optional(),
    taxes: z.boolean().optional(),
    tds_tcs: z.boolean().optional(),
    cv: z.boolean().optional(),
    gst_collected: z.boolean().optional(),
    gst_paid_95: z.boolean().optional(),
    gst_left: z.boolean().optional(),
    tds: z.boolean().optional(),
    tcs: z.boolean().optional(),
  }),
  current: PartsSchema,
  /** Comparison days (same count, paired like-for-like). Null when comparison is off or empty. */
  previous: PartsSchema.nullable(),
  /** Current figures over only the days paired with `previous` (the change % base). */
  matched: PartsSchema.nullable().optional(),
  previousEstimatedDays: z.number(),
  /** Shown days this app should have figures for but has none yet (no actual, no estimate). */
  pendingDays: z.array(IsoDate).optional(),
  /** Shown days before this app's first payout file: there will never be a payout figure. */
  noFileDays: z.array(IsoDate).optional(),
  /** Outlets left out because no estimate can be made for them (no files, or under 2 weeks). */
  leftOutOutlets: z.array(z.string()),
  /** Shown cycles whose ad charge is worked out from daily ad spend (no ad line in the file yet). */
  adsEstimatedCycles: z.array(PayoutAdEstimateSchema).optional(),
  /**
   * Shown cycles with no ad line and daily ad spend, where too few earlier cycles have an ad line
   * to work it out. Net Payout, Payout % and Ads are then "Not in yet", never an unmarked ₹0.
   */
  adsMissingCycles: z.array(SpanSchema).optional(),
  /** The comparison days hold a cycle whose ad charge is worked out (or can't be). */
  previousAdsEstimated: z.boolean().optional(),
  previousAdsMissing: z.boolean().optional(),
});
export type PayoutEstimateBlock = z.infer<typeof PayoutEstimateBlockSchema>;

export type PayoutCardMetric =
  | "net_payout"
  | "platform_charges"
  | "refunds"
  | "cancelled_payout"
  | "payout_pct"
  | "ads"
  | "order_value"
  | "discounts"
  | PayoutChargePart
  | "charges_pct"
  | "commission_pct";

/** Percent cards: the part over Order Value, rebuilt from summed parts (never averaged). */
const PCT_PART: Record<string, PayoutAnyPart> = {
  payout_pct: "net_payout",
  charges_pct: "platform_charges",
  commission_pct: "commission",
};
/** Which verdict a card follows: a percent card follows its part (Payout % has its own). */
function passKey(metric: PayoutCardMetric): PayoutPassMetric {
  if (metric === "charges_pct") return "platform_charges";
  if (metric === "commission_pct") return "commission";
  return metric;
}
/** A part's split, zero when the answer does not carry it. */
export function partSplit(parts: PayoutParts, part: PayoutAnyPart): PayoutSplit {
  return parts[part] ?? zeroSplit();
}

/** What a payout card shows. */
export const PayoutCardEstimateSchema = z.object({
  /** exact: all settled · estimated: passes, tag · not-in-yet: fails, small "Estimated ≈" line · none: nothing to show. */
  state: z.enum(["exact", "estimated", "not-in-yet", "none"]),
  /** Money split. For Payout % it is the Net Payout split. */
  confirmed: z.number(),
  estimated: z.number(),
  weeks: z.number(),
  estimatedFrom: IsoDate.nullable(),
  estimatedTo: IsoDate.nullable(),
  /** The estimated days of each app on its own (apps estimate from different dates). */
  estimatedSpans: z.array(SpanSchema.extend({ app: z.enum(["zomato", "swiggy"]) })).optional(),
  /** Cross-cycle payment differences (Net Payout and Payout % only). */
  carryovers: z
    .array(PayoutCarryoverSchema.extend({ app: z.enum(["zomato", "swiggy"]) }))
    .optional(),
  confirmedFrom: IsoDate.nullable(),
  /** The confirmed days of each app that has any in the range (an app with none is left out). */
  confirmedSpans: z.array(SpanSchema.extend({ app: z.enum(["zomato", "swiggy"]) })).optional(),
  lastActual: z.array(z.object({ app: z.enum(["zomato", "swiggy"]), date: IsoDate.nullable() })),
  /** Apps whose part fails the backtest (named in the tooltip). */
  failing: z.array(z.enum(["zomato", "swiggy"])),
  /** The comparison side has estimated days too. */
  previousEstimated: z.boolean(),
  leftOutOutlets: z.array(z.string()),
  /** Net Payout, Payout % and Ads: cycles whose ad charge is worked out from daily ad spend. */
  adsEstimatedCycles: z
    .array(PayoutAdEstimateSchema.extend({ app: z.enum(["zomato", "swiggy"]) }))
    .optional(),
  /** Net Payout, Payout % and Ads: cycles whose ad charge is not in the file and can't be worked out yet. */
  adsMissingCycles: z.array(SpanSchema.extend({ app: z.enum(["zomato", "swiggy"]) })).optional(),
  /**
   * Apps with shown days they can't work out yet (no actual, no estimate): the card is
   * "Not in yet" and its figure covers only the other days ("so far").
   */
  pending: z.array(SpanSchema.extend({ app: z.enum(["zomato", "swiggy"]) })).optional(),
  /** Every shown day is before the apps' first payout file: there are no payout files for these days. */
  noFiles: z.boolean().optional(),
});
export type PayoutCardEstimate = z.infer<typeof PayoutCardEstimateSchema>;

function partOf(metric: PayoutCardMetric): PayoutAnyPart {
  return PCT_PART[metric] ?? (metric as PayoutAnyPart);
}

function total(split: PayoutSplit): number {
  return split.confirmed + split.estimated;
}

function minIso(values: readonly (string | null)[]): string | null {
  const list = values.filter((value): value is string => Boolean(value)).sort();
  return list[0] ?? null;
}
function maxIso(values: readonly (string | null)[]): string | null {
  const list = values.filter((value): value is string => Boolean(value)).sort();
  return list.at(-1) ?? null;
}

function pct(net: number, orderValue: number): number | null {
  if (orderValue === 0) return null;
  return (net / orderValue) * 100;
}

/**
 * Turns the per-app parts into one card: value, previous value and what the face shows.
 * Parts are summed first; Payout % is rebuilt from the summed parts, never averaged.
 * A combined card fails when any app that has estimated days fails the metric.
 */
export function payoutCard(
  metric: PayoutCardMetric,
  blocks: ReadonlyArray<{
    platform: PayoutEstimateApp;
    payoutEstimate?: PayoutEstimateBlock | null;
  }>,
  options?: { shown?: boolean },
): {
  value: number | null;
  previous: number | null;
  /** The current figure over only the paired days (null when there is no comparison). */
  matched: number | null;
  estimate: PayoutCardEstimate;
} {
  const withParts = blocks.filter(
    (block): block is { platform: PayoutEstimateApp; payoutEstimate: PayoutEstimateBlock } =>
      Boolean(block.payoutEstimate),
  );
  const shown = withParts.filter((block) => block.payoutEstimate.days > 0);
  const part = partOf(metric);
  const isPct = metric in PCT_PART;
  // Shown figures (pages): each app's figure is rounded to the rupee first, then added, so Both is
  // exactly the sum of the Zomato and Swiggy figures as read. The confirmed part takes the rounding,
  // the estimate the rest. Server answers keep the exact paise.
  const round = options?.shown ? shownPaise : (paise: number) => paise;
  const shownSplit = shown.map((b) => {
    const split = partSplit(b.payoutEstimate.current, part);
    const whole = round(total(split));
    const confirmedShown = round(split.confirmed);
    return { whole, confirmed: confirmedShown, estimated: whole - confirmedShown };
  });
  const confirmed = shownSplit.reduce((sum, item) => sum + item.confirmed, 0);
  const estimated = shownSplit.reduce((sum, item) => sum + item.estimated, 0);
  const prevBlocks = shown.filter((block) => block.payoutEstimate.previous);
  const prevTotal = (key: PayoutAnyPart) =>
    prevBlocks.reduce(
      (sum, b) => sum + round(total(b.payoutEstimate.previous?.[key] ?? zeroSplit())),
      0,
    );
  // The change compares like with like: the current side over the same paired days. An older
  // answer without `matched` falls back to the whole current figure.
  const matchedTotal = (key: PayoutAnyPart) =>
    prevBlocks.reduce(
      (sum, b) =>
        sum +
        round(total((b.payoutEstimate.matched ?? b.payoutEstimate.current)[key] ?? zeroSplit())),
      0,
    );
  // Net Payout, Payout % and Ads also follow a cycle whose ad charge is worked out (or missing).
  const adMetric = (PAYOUT_AD_METRICS as readonly string[]).includes(metric);
  const adsEstimated = adMetric
    ? shown.flatMap((b) =>
        (b.payoutEstimate.adsEstimatedCycles ?? []).map((item) => ({ app: b.platform, ...item })),
      )
    : [];
  const adsMissing = adMetric
    ? shown.flatMap((b) =>
        (b.payoutEstimate.adsMissingCycles ?? []).map((item) => ({ app: b.platform, ...item })),
      )
    : [];
  const hasAdEstimate = (b: (typeof shown)[number]) =>
    adsEstimated.some((item) => item.app === b.platform);
  const failing = shown
    .filter(
      (b) =>
        (b.payoutEstimate.estimatedDays > 0 || hasAdEstimate(b)) &&
        !(b.payoutEstimate.passes[passKey(metric)] ?? false),
    )
    .map((b) => b.platform);
  const anyEstimated =
    shown.some((b) => b.payoutEstimate.estimatedDays > 0) || adsEstimated.length > 0;
  // An app with shown days it can't work out keeps that app and the total at "Not in yet"; the
  // figure is only what is known so far (never a total that quietly misses days).
  const pending = withParts.flatMap((b) => {
    const days = b.payoutEstimate.pendingDays ?? [];
    const from = days[0];
    const to = days.at(-1);
    return from && to ? [{ app: b.platform, from, to }] : [];
  });
  const noFiles =
    shown.length === 0 &&
    pending.length === 0 &&
    withParts.some((b) => (b.payoutEstimate.noFileDays ?? []).length > 0);
  const state: PayoutCardEstimate["state"] =
    shown.length === 0
      ? "none"
      : failing.length > 0 || adsMissing.length > 0 || pending.length > 0
        ? "not-in-yet"
        : anyEstimated
          ? "estimated"
          : "exact";
  const previousAdsMissing =
    adMetric && prevBlocks.some((b) => b.payoutEstimate.previousAdsMissing);
  let value: number | null = null;
  let previous: number | null = null;
  let matched: number | null = null;
  if (shown.length > 0) {
    if (isPct) {
      const orderValue = shown.reduce(
        (sum, b) => sum + round(total(b.payoutEstimate.current.order_value)),
        0,
      );
      value = pct(confirmed + estimated, orderValue);
      previous =
        prevBlocks.length > 0 && !previousAdsMissing
          ? pct(prevTotal(part), prevTotal("order_value"))
          : null;
      matched = previous != null ? pct(matchedTotal(part), matchedTotal("order_value")) : null;
    } else {
      value = shownSplit.reduce((sum, item) => sum + item.whole, 0);
      previous = prevBlocks.length > 0 && !previousAdsMissing ? prevTotal(part) : null;
      matched = previous != null ? matchedTotal(part) : null;
    }
  }
  return {
    value,
    previous,
    matched,
    estimate: {
      state,
      confirmed,
      estimated,
      weeks: fewestWeeks(shown),
      estimatedFrom: minIso(shown.map((b) => b.payoutEstimate.estimatedFrom)),
      estimatedTo: maxIso(shown.map((b) => b.payoutEstimate.estimatedTo)),
      estimatedSpans: shown.flatMap((b) =>
        b.payoutEstimate.estimatedFrom && b.payoutEstimate.estimatedTo
          ? [
              {
                app: b.platform,
                from: b.payoutEstimate.estimatedFrom,
                to: b.payoutEstimate.estimatedTo,
              },
            ]
          : [],
      ),
      carryovers:
        metric === "net_payout" || metric === "payout_pct"
          ? shown.flatMap((b) =>
              (b.payoutEstimate.carryovers ?? []).map((item) => ({ app: b.platform, ...item })),
            )
          : [],
      confirmedFrom: minIso(shown.map((b) => b.payoutEstimate.confirmedFrom)),
      confirmedSpans: shown.flatMap((b) =>
        b.payoutEstimate.confirmedFrom && b.payoutEstimate.confirmedTo
          ? [
              {
                app: b.platform,
                from: b.payoutEstimate.confirmedFrom,
                to: b.payoutEstimate.confirmedTo,
              },
            ]
          : [],
      ),
      lastActual: withParts.map((b) => ({ app: b.platform, date: b.payoutEstimate.lastActual })),
      ...(pending.length > 0 ? { pending } : {}),
      ...(noFiles ? { noFiles } : {}),
      failing,
      previousEstimated: prevBlocks.some(
        (b) =>
          b.payoutEstimate.previousEstimatedDays > 0 ||
          (adMetric && Boolean(b.payoutEstimate.previousAdsEstimated)),
      ),
      leftOutOutlets: [...new Set(withParts.flatMap((b) => b.payoutEstimate.leftOutOutlets))],
      ...(adsEstimated.length > 0 ? { adsEstimatedCycles: adsEstimated } : {}),
      ...(adsMissing.length > 0 ? { adsMissingCycles: adsMissing } : {}),
    },
  };
}

/** What the Ad Spend card is called for the apps it covers: Zomato's is a daily report, Swiggy's a payout file. */
export function adSpendLabel(apps: readonly PayoutEstimateApp[]): string {
  const zomato = apps.includes("zomato");
  const swiggy = apps.includes("swiggy");
  if (zomato && swiggy) return OWNER_FIGURES.ad_spend_mixed.label;
  if (swiggy) return OWNER_FIGURES.ads_payout.label;
  return OWNER_FIGURES.ad_spend_daily.label;
}

const AD_SPEND_HELP = {
  zomato: OWNER_FIGURES.ad_spend_daily.info,
  swiggy: OWNER_FIGURES.ads_payout.info,
  both: OWNER_FIGURES.ad_spend_mixed.info,
};

/**
 * The Ad Spend card for the apps shown: its label, help line and value always cover the same
 * apps. Zomato counts its daily ad spend, Swiggy its weekly ad charge, so Both is their sum.
 * Swiggy's part can be estimated, so Swiggy and Both follow the payout estimate rule.
 */
export function adSpendCard(
  blocks: ReadonlyArray<{
    platform: PayoutEstimateApp;
    adsPaise: number;
    previous: { adsPaise: number };
    matched?: { adsPaise: number };
    payoutEstimate?: PayoutEstimateBlock | null;
  }>,
  options?: { shown?: boolean },
): {
  label: string;
  tooltip: string;
  value: number | null;
  previous: number | null;
  matched?: number | null;
  estimate: PayoutCardEstimate | undefined;
} {
  const apps = blocks.map((block) => block.platform);
  const label = adSpendLabel(apps);
  const tooltip = apps.includes("zomato")
    ? apps.includes("swiggy")
      ? AD_SPEND_HELP.both
      : AD_SPEND_HELP.zomato
    : AD_SPEND_HELP.swiggy;
  if (blocks.length === 0) {
    return { label, tooltip, value: null, previous: null, estimate: undefined };
  }
  const round = options?.shown ? shownPaise : (paise: number) => paise;
  const value = blocks.reduce((sum, block) => sum + round(block.adsPaise), 0);
  const previous = blocks.reduce((sum, block) => sum + round(block.previous.adsPaise), 0);
  const matched = blocks.reduce(
    (sum, block) => sum + round((block.matched ?? { adsPaise: block.adsPaise }).adsPaise),
    0,
  );
  const swiggy = blocks.find((block) => block.platform === "swiggy" && block.payoutEstimate);
  let estimate: PayoutCardEstimate | undefined;
  if (swiggy) {
    const part = payoutCard("ads", [swiggy], options).estimate;
    if (part.state !== "none") {
      estimate = { ...part, confirmed: value - part.estimated };
    }
  }
  return { label, tooltip, value, previous, matched, estimate };
}

function fewestWeeks(blocks: ReadonlyArray<{ payoutEstimate: PayoutEstimateBlock }>): number {
  const used = blocks
    .filter((block) => block.payoutEstimate.estimatedDays > 0)
    .map((block) => block.payoutEstimate.weeks);
  return used.length > 0 ? Math.min(...used) : 0;
}

export function zeroSplit(): PayoutSplit {
  return { confirmed: 0, estimated: 0 };
}

export function zeroParts(): PayoutParts {
  return {
    net_payout: zeroSplit(),
    platform_charges: zeroSplit(),
    refunds: zeroSplit(),
    cancelled_payout: zeroSplit(),
    order_value: zeroSplit(),
    ads: zeroSplit(),
    discounts: zeroSplit(),
  };
}
