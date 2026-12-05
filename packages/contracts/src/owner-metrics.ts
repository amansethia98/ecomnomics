import * as z from "zod";
import type { DataHealthStatus } from "./data-health.js";
import { daysBetween } from "./metric-dates.js";
import type {
  AggregationKind,
  MetricAccuracy,
  MetricPlatform,
  MetricUnit,
} from "./metric-dictionary.js";
import { METRIC_KEYS } from "./metric-dictionary.js";
import type { OfferCampaignRow } from "./offer-campaigns.js";
import type { OwnerCompare } from "./owner-shown-metrics.js";
import { OWNER_COMPARES } from "./owner-shown-metrics.js";
import type { AdsPortalRollup } from "./staging-import.js";

const METRIC_BASES = ["order_date", "settlement_date"] as const;

/** Computed on read. Kept here so this module does not import the agent schema. */
const DERIVED_KEYS = [
  "effective_discount_pct",
  "ads_pct",
  "payout_pct",
  "burn_pct",
  "fees_incl_gst_paise",
  "ops_aov_paise",
  "gross_aov_paise",
  "charges_pct",
  "commission_pct",
  "avg_discount_per_order_paise",
  "ad_days",
  "avg_ad_spend_per_ad_day_paise",
  "ad_day_sales_paise",
  "non_ad_day_sales_paise",
  "weekday_sales_paise",
  "weekend_sales_paise",
] as const;

export const OWNER_PLATFORMS = ["zomato", "swiggy", "all"] as const;
export type OwnerPlatform = (typeof OWNER_PLATFORMS)[number];

export const OWNER_GRAINS = ["day", "week_mon_sun", "week_sun_sat", "month"] as const;
export type OwnerGrain = (typeof OWNER_GRAINS)[number];

export const OWNER_BREAKDOWNS = ["outlet", "platform"] as const;
export type OwnerBreakdown = (typeof OWNER_BREAKDOWNS)[number];

export { OWNER_COMPARES, type OwnerCompare } from "./owner-shown-metrics.js";

export const MAX_OWNER_RANGE_DAYS = 400;
export const MAX_OWNER_KEYS = 100;

const KNOWN_KEYS = new Set<string>([...METRIC_KEYS, ...DERIVED_KEYS]);

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });

export const OwnerMetricsQuerySchema = z
  .object({
    outletIds: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
    brandIds: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
    platform: z.enum(OWNER_PLATFORMS, { error: "platform must be zomato, swiggy, or all." }),
    from: IsoDate,
    to: IsoDate,
    keys: z.array(z.string().trim().min(1).max(80)),
    basis: z.enum(METRIC_BASES, { error: "basis must be order_date or settlement_date." }),
    grain: z
      .enum(OWNER_GRAINS, {
        error: "grain must be day, week_mon_sun, week_sun_sat, or month.",
      })
      .optional(),
    likeForLike: z.boolean(),
    compare: z
      .enum(OWNER_COMPARES, {
        error:
          "compare must be wow, mom, same_weekday, previous_period, same_weekday_last_week, or custom.",
      })
      .optional(),
    compareFrom: IsoDate.optional(),
    compareTo: IsoDate.optional(),
    breakdown: z
      .array(z.enum(OWNER_BREAKDOWNS, { error: "breakdown must be outlet or platform." }))
      .max(2)
      .optional(),
    includeOffers: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!realDate(value.from)) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "Use a date as YYYY-MM-DD." });
    }
    if (!realDate(value.to)) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "Use a date as YYYY-MM-DD." });
    }
    if (realDate(value.from) && realDate(value.to) && value.to <= value.from) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "to must be after from." });
    }
    if (
      realDate(value.from) &&
      realDate(value.to) &&
      value.to > value.from &&
      daysBetween(value.from, value.to).length > MAX_OWNER_RANGE_DAYS
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "A date range can be at most 400 days.",
      });
    }
    if (value.keys.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["keys"],
        message: "Send at least one metric key.",
      });
    }
    if (value.keys.length > MAX_OWNER_KEYS) {
      ctx.addIssue({
        code: "custom",
        path: ["keys"],
        message: "Send at most 100 metric keys.",
      });
    }
    const unknown = [...new Set(value.keys.filter((key) => !KNOWN_KEYS.has(key)))];
    if (unknown.length > 0) {
      const quoted = unknown.map((key) => `"${key}"`).join(", ");
      ctx.addIssue({
        code: "custom",
        path: ["keys"],
        message: `Unknown metric key ${quoted}.`,
      });
    }
    if (value.outletIds?.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["outletIds"],
        message: "Name at least one outlet, or omit outletIds to read every outlet.",
      });
    }
    if (value.brandIds?.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["brandIds"],
        message: "Name at least one brand, or omit brandIds to read every outlet.",
      });
    }
    if (value.breakdown?.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["breakdown"],
        message: "Name outlet, platform, or both, or omit breakdown.",
      });
    }
    if (value.compare === "custom") {
      if (!value.compareFrom) {
        ctx.addIssue({
          code: "custom",
          path: ["compareFrom"],
          message: "custom compare needs compareFrom and compareTo.",
        });
      }
      if (!value.compareTo) {
        ctx.addIssue({
          code: "custom",
          path: ["compareTo"],
          message: "custom compare needs compareFrom and compareTo.",
        });
      }
      if (
        value.compareFrom &&
        value.compareTo &&
        realDate(value.compareFrom) &&
        realDate(value.compareTo) &&
        value.compareTo <= value.compareFrom
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["compareTo"],
          message: "compareTo must be after compareFrom.",
        });
      }
    } else if (value.compareFrom != null || value.compareTo != null) {
      ctx.addIssue({
        code: "custom",
        path: ["compareFrom"],
        message: "compareFrom and compareTo are only used with compare=custom.",
      });
    }
  })
  .transform((value) => {
    const { outletIds, brandIds, breakdown, ...rest } = value;
    return {
      ...rest,
      keys: [...new Set(value.keys)],
      ...(outletIds ? { outletIds: [...new Set(outletIds)] } : {}),
      ...(brandIds ? { brandIds: [...new Set(brandIds)] } : {}),
      ...(breakdown ? { breakdown: [...new Set(breakdown)] } : {}),
    };
  });

export type OwnerMetricsQuery = z.infer<typeof OwnerMetricsQuerySchema>;

export function ownerMetricsErrorMessage(error: unknown): string | null {
  if (!(error instanceof Error) || error.name !== "ZodError") return null;
  const issues = (error as { issues?: Array<{ message?: string }> }).issues;
  const message = issues?.[0]?.message;
  return message && message.length > 0 ? message : "The metrics request is not valid.";
}

export interface OwnerMetricValue {
  key: string;
  platform: OwnerPlatform;
  unit: MetricUnit | "pct" | "paise" | "count";
  kind: AggregationKind;
  accuracy: MetricAccuracy;
  value: number | null;
  status: "ok" | "not_available" | "updating";
  reason?: string;
  /** Money-check status (`matched`, `short_paid`, …) when key is payout_status. */
  code?: string;
  coverageDays: number;
  expectedDays: number;
  missingDates: string[];
  /** Days whose column was renamed and is being re-read. Owners see these as Updating. */
  updatingDates: string[];
  partialDates: string[];
  provisional: boolean;
  restated: boolean;
  /** From data_health_days for this value's window. empty = no stored rows in this window. */
  health: DataHealthStatus | "mixed" | "empty";
}

export interface OwnerAdjustmentLine {
  amountPaise: number;
  byDate: Array<{ date: string; amountPaise: number }>;
}

export interface OwnerMetricsGap {
  settledFromEarlierPaise: number;
  notYetSettledPaise: number;
  adjustmentsPaise: number;
}

export interface OwnerMetricsSeriesPoint {
  from: string;
  to: string;
  restated: boolean;
  provisional: boolean;
  values: OwnerMetricValue[];
  adjustments: OwnerAdjustmentLine;
  /** Civil days in this bucket, on week grains only. */
  daysInWeek?: number;
  /** True when a week bucket has fewer than 7 civil days (a clipped edge week). */
  isPartialWeek?: boolean;
}

/** Headline tiles use the last seven complete days that have sales. */
export interface OwnerMetricsHeadline {
  kind: "last_7_days_with_sales";
  from: string;
  to: string;
  lastCompleteDay: string;
  values: OwnerMetricValue[];
}

export interface OwnerMetricsCompare {
  kind: OwnerCompare;
  from: string;
  to: string;
  values: OwnerMetricValue[];
  deltas: OwnerMetricDelta[];
}

export interface OwnerMetricDelta {
  key: string;
  platform: OwnerPlatform;
  current: number | null;
  comparison: number | null;
  delta: number | null;
  deltaPct: number | null;
  /** Same units as the metric for summable keys; omitted (null) for non-summables. */
  contribution: number | null;
}

export interface OwnerBreakdownDrivers {
  salesPaise: {
    current: number | null;
    comparison: number | null;
    delta: number | null;
    ordersEffectPaise: number | null;
    aovEffectPaise: number | null;
  } | null;
  onlinePct: { current: number | null; comparison: number | null; delta: number | null } | null;
  offlineMins: { current: number | null; comparison: number | null; delta: number | null } | null;
  rating: { current: number | null; comparison: number | null; delta: number | null } | null;
  adSpendPaise: { current: number | null; comparison: number | null; delta: number | null } | null;
  discountPaise: { current: number | null; comparison: number | null; delta: number | null } | null;
}

export interface OwnerBreakdownRow {
  outletId?: string;
  name?: string;
  platform?: OwnerPlatform;
  values: OwnerMetricValue[];
  compare: OwnerMetricDelta[] | null;
  drivers: OwnerBreakdownDrivers | null;
  children?: OwnerBreakdownRow[];
}

export interface OwnerMetricsResponse {
  basis: "order_date" | "settlement_date";
  platform: OwnerPlatform;
  from: string;
  to: string;
  grain: OwnerGrain | null;
  likeForLike: boolean;
  compare: OwnerMetricsCompare | null;
  includeOffers: boolean;
  /** Last complete civil day in the requested window. Null when none is complete. */
  lastCompleteDay: string | null;
  /** Last seven complete days with sales, ending at lastCompleteDay. Trailing pending days stay out. */
  headline: OwnerMetricsHeadline | null;
  provisional: boolean;
  lagBanner: boolean | null;
  outlets: Array<{
    id: string;
    name: string;
    partial: boolean;
    partialDates: string[];
    included: boolean;
  }>;
  note: string | null;
  values: OwnerMetricValue[];
  series: OwnerMetricsSeriesPoint[] | null;
  adjustments: OwnerAdjustmentLine;
  gap: OwnerMetricsGap;
  settlements: Array<{
    outletId: string;
    platform: MetricPlatform;
    settlementDate: string;
    utrLast4: string | null;
  }>;
  categories: Array<{
    platform: "swiggy";
    category: string;
    orders: number;
    grossSalesPaise: number;
    netPayoutPaise: number;
  }>;
  /** Present when includeOffers is true. Missing cells stay null, never 0. */
  offers: OfferCampaignRow[] | null;
  /**
   * Ads-portal attributed totals for the same window and outlets.
   * Never added to business-report ads keys in `values`.
   */
  adsPortal: AdsPortalRollup | null;
  breakdown: OwnerBreakdownRow[] | null;
}

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === (month ?? 1) - 1 &&
    date.getUTCDate() === day
  );
}
