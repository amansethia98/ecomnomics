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
] as const;
export type PayoutEstimatePart = (typeof PAYOUT_ESTIMATE_PARTS)[number];

/** Metrics with a backtest verdict: every additive part plus Payout %. */
export const PAYOUT_PASS_METRICS = [...PAYOUT_ESTIMATE_PARTS, "payout_pct"] as const;
export type PayoutPassMetric = (typeof PAYOUT_PASS_METRICS)[number];

/**
 * Starting verdicts from the 9 Dec backtest (METRIC-MAP §3). Zomato passes everything;
 * Swiggy passes order value and platform charges only (its ad charge steps with the
 * owner's budget, so Net Payout and Payout % miss; Refund and Cancelled Payout are near misses).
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
  },
  swiggy: {
    net_payout: false,
    platform_charges: true,
    refunds: false,
    cancelled_payout: false,
    order_value: true,
    ads: false,
    payout_pct: false,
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
});
export type PayoutParts = z.infer<typeof PartsSchema>;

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
  /** Verdict per metric: false when an included outlet with estimated days fails it. */
  passes: z.object({
    net_payout: z.boolean(),
    platform_charges: z.boolean(),
    refunds: z.boolean(),
    cancelled_payout: z.boolean(),
    order_value: z.boolean(),
    ads: z.boolean(),
    payout_pct: z.boolean(),
  }),
  current: PartsSchema,
  /** Comparison days (same count, paired like-for-like). Null when comparison is off or empty. */
  previous: PartsSchema.nullable(),
  previousEstimatedDays: z.number(),
  /** Outlets left out because no estimate can be made for them (no files, or under 2 weeks). */
  leftOutOutlets: z.array(z.string()),
});
export type PayoutEstimateBlock = z.infer<typeof PayoutEstimateBlockSchema>;

export type PayoutCardMetric =
  | "net_payout"
  | "platform_charges"
  | "refunds"
  | "cancelled_payout"
  | "payout_pct"
  | "ads";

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
  confirmedFrom: IsoDate.nullable(),
  lastActual: z.array(z.object({ app: z.enum(["zomato", "swiggy"]), date: IsoDate.nullable() })),
  /** Apps whose part fails the backtest (named in the tooltip). */
  failing: z.array(z.enum(["zomato", "swiggy"])),
  /** The comparison side has estimated days too. */
  previousEstimated: z.boolean(),
  leftOutOutlets: z.array(z.string()),
});
export type PayoutCardEstimate = z.infer<typeof PayoutCardEstimateSchema>;

const PART_OF: Record<Exclude<PayoutCardMetric, "payout_pct">, PayoutEstimatePart> = {
  net_payout: "net_payout",
  platform_charges: "platform_charges",
  refunds: "refunds",
  cancelled_payout: "cancelled_payout",
  ads: "ads",
};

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
): { value: number | null; previous: number | null; estimate: PayoutCardEstimate } {
  const withParts = blocks.filter(
    (block): block is { platform: PayoutEstimateApp; payoutEstimate: PayoutEstimateBlock } =>
      Boolean(block.payoutEstimate),
  );
  const shown = withParts.filter((block) => block.payoutEstimate.days > 0);
  const part: PayoutEstimatePart = metric === "payout_pct" ? "net_payout" : PART_OF[metric];
  const confirmed = shown.reduce((sum, b) => sum + b.payoutEstimate.current[part].confirmed, 0);
  const estimated = shown.reduce((sum, b) => sum + b.payoutEstimate.current[part].estimated, 0);
  const prevBlocks = shown.filter((block) => block.payoutEstimate.previous);
  const prevTotal = (key: PayoutEstimatePart) =>
    prevBlocks.reduce((sum, b) => sum + total(b.payoutEstimate.previous?.[key] ?? zeroSplit()), 0);
  const failing = shown
    .filter((b) => b.payoutEstimate.estimatedDays > 0 && !b.payoutEstimate.passes[metric])
    .map((b) => b.platform);
  const anyEstimated = shown.some((b) => b.payoutEstimate.estimatedDays > 0);
  const state: PayoutCardEstimate["state"] =
    shown.length === 0
      ? "none"
      : failing.length > 0
        ? "not-in-yet"
        : anyEstimated
          ? "estimated"
          : "exact";
  let value: number | null = null;
  let previous: number | null = null;
  if (shown.length > 0) {
    if (metric === "payout_pct") {
      const orderValue = shown.reduce(
        (sum, b) => sum + total(b.payoutEstimate.current.order_value),
        0,
      );
      value = pct(confirmed + estimated, orderValue);
      previous =
        prevBlocks.length > 0 ? pct(prevTotal("net_payout"), prevTotal("order_value")) : null;
    } else {
      value = confirmed + estimated;
      previous = prevBlocks.length > 0 ? prevTotal(part) : null;
    }
  }
  return {
    value,
    previous,
    estimate: {
      state,
      confirmed,
      estimated,
      weeks: fewestWeeks(shown),
      estimatedFrom: minIso(shown.map((b) => b.payoutEstimate.estimatedFrom)),
      estimatedTo: maxIso(shown.map((b) => b.payoutEstimate.estimatedTo)),
      confirmedFrom: minIso(shown.map((b) => b.payoutEstimate.confirmedFrom)),
      lastActual: withParts.map((b) => ({ app: b.platform, date: b.payoutEstimate.lastActual })),
      failing,
      previousEstimated: prevBlocks.some((b) => b.payoutEstimate.previousEstimatedDays > 0),
      leftOutOutlets: [...new Set(withParts.flatMap((b) => b.payoutEstimate.leftOutOutlets))],
    },
  };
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
  };
}
