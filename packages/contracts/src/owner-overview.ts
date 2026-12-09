/**
 * The Overview page's data, shared by the owner app (screen and fixture) and the API
 * (`GET /api/v1/restaurants/:restaurantId/overview`). Money is whole paise; dates are
 * IST civil days (YYYY-MM-DD). Rates are rebuilt from summed parts, never averaged.
 */
import * as z from "zod";
import { OWNER_DATE_PRESETS } from "./owner-shown-metrics.js";
import { PayoutCardEstimateSchema, PayoutEstimateBlockSchema } from "./payout-estimate.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });

export const OVERVIEW_CARD_KEYS = [
  "sales",
  "orders",
  "aov",
  "net_payout",
  "ad_spend",
  "platform_charges",
  "discounts",
  "refunds",
  "cancelled_payout",
  "payout_pct",
] as const;
export type OverviewCardKey = (typeof OVERVIEW_CARD_KEYS)[number];
export type OverviewBasis = "daily" | "week";

/** Label, tooltip, basis, unit and metric key of every Overview card, in page order. */
export const OVERVIEW_CARD_DEFS: ReadonlyArray<{
  key: OverviewCardKey;
  label: string;
  tooltip: string;
  basis: OverviewBasis;
  metricKey: string;
  unit: "paise" | "count" | "pct";
}> = [
  {
    key: "sales",
    label: "Sales",
    tooltip:
      "Sales on delivered orders in this period, Zomato and Swiggy added together. Before the apps' charges.",
    basis: "daily",
    metricKey: "ops_sales_paise",
    unit: "paise",
  },
  {
    key: "orders",
    label: "Total Orders",
    tooltip: "Delivered orders only.",
    basis: "daily",
    metricKey: "delivered_orders",
    unit: "count",
  },
  {
    key: "aov",
    label: "Average Order Value",
    tooltip: "Sales divided by orders in this period.",
    basis: "daily",
    metricKey: "aov_paise",
    unit: "paise",
  },
  {
    key: "net_payout",
    label: "Net Payout",
    tooltip:
      "What the apps pay you for orders in this period, after their charges and ads. Not profit.",
    basis: "daily",
    metricKey: "net_payout_paise",
    unit: "paise",
  },
  {
    key: "ad_spend",
    label: "Ad Spend (Zomato)",
    tooltip:
      "Zomato ad spend. Swiggy doesn't report daily ad spend; its weekly ad charge is in the platform cards.",
    basis: "daily",
    metricKey: "ad_spend_paise",
    unit: "paise",
  },
  {
    key: "platform_charges",
    label: "Platform Charges",
    tooltip: "Commission, fees, tax on fees, TDS and TCS taken by the apps.",
    basis: "daily",
    metricKey: "platform_charges_paise",
    unit: "paise",
  },
  {
    key: "discounts",
    label: "Discounts",
    tooltip: "Discounts you funded in this period.",
    basis: "daily",
    metricKey: "discount_paise",
    unit: "paise",
  },
  {
    key: "refunds",
    label: "Refund for Complaint",
    tooltip: "Money taken back for complaints on delivered orders.",
    basis: "daily",
    metricKey: "complaints_cancellation_charges_paise",
    unit: "paise",
  },
  {
    key: "cancelled_payout",
    label: "Cancelled Order Payout",
    tooltip: "What the apps still paid you for orders that were cancelled.",
    basis: "daily",
    metricKey: "cancelled_payout_paise",
    unit: "paise",
  },
  {
    key: "payout_pct",
    label: "Payout %",
    tooltip: "Net Payout as a share of order value. Not profit.",
    basis: "daily",
    metricKey: "payout_pct",
    unit: "pct",
  },
];

const OverviewApp = z.enum(["zomato", "swiggy"]);
const CivilWeek = z.object({ from: IsoDate, toInclusive: IsoDate });

export const OverviewCardSchema = z.object({
  key: z.enum(OVERVIEW_CARD_KEYS),
  label: z.string(),
  tooltip: z.string(),
  basis: z.enum(["daily", "week"]),
  metricKey: z.string(),
  value: z.number().nullable(),
  previous: z.number().nullable(),
  unit: z.enum(["paise", "count", "pct"]),
  waiting: z.boolean().optional(),
  empty: z.enum(["no-payout", "add-in-settings"]).optional(),
  /** Payout cards: confirmed + estimated split and what the face shows (kind H). */
  estimate: PayoutCardEstimateSchema.optional(),
});

const PlatformSeriesSchema = z.object({ salesPaise: z.number(), orders: z.number() });

const PlatformHistorySchema = z.object({
  salesPaise: z.number(),
  orders: z.number(),
  adsPaise: z.number(),
  chargesPaise: z.number(),
  discountsPaise: z.number(),
  refundsPaise: z.number(),
  netPayoutPaise: z.number(),
  cancelledPayoutPaise: z.number(),
  grossSalesPaise: z.number(),
});

export const PlatformBlockSchema = z.object({
  platform: OverviewApp,
  name: z.string(),
  salesPaise: z.number(),
  orders: z.number(),
  adsPaise: z.number(),
  adsWeekly: z.boolean().optional(),
  chargesPaise: z.number(),
  discountsPaise: z.number(),
  refundsPaise: z.number(),
  netPayoutPaise: z.number(),
  cancelledPayoutPaise: z.number(),
  grossSalesPaise: z.number(),
  payoutPct: z.number(),
  previous: PlatformHistorySchema,
  latestDaily: IsoDate.nullable(),
  latestPaidWeek: CivilWeek.nullable(),
  /** The newest payout week that is out but not paid yet. Named in the callout, never summed. */
  pendingWeek: CivilWeek.nullable().optional(),
  /** Payout figures for the shown range: settled days exact, later days estimated (kind H). */
  payoutEstimate: PayoutEstimateBlockSchema.nullable().optional(),
});

const OutletSeriesSchema = z.object({
  salesPaise: z.number(),
  orders: z.number(),
  zomato: PlatformSeriesSchema,
  swiggy: PlatformSeriesSchema,
});

export const OverviewPointSchema = z.object({
  date: IsoDate,
  salesPaise: z.number(),
  orders: z.number(),
  zomato: PlatformSeriesSchema,
  swiggy: PlatformSeriesSchema,
  outlets: z.record(z.string(), OutletSeriesSchema).optional(),
});

const OverviewOutletSchema = z.object({
  id: z.string(),
  name: z.string(),
  area: z.string().optional(),
  platforms: z.array(OverviewApp).readonly().optional(),
});

export const OverviewDataSchema = z.object({
  asOf: IsoDate,
  lastUpdatedLabel: z.string(),
  outletLabel: z.string(),
  outlets: z.array(OverviewOutletSchema),
  note: z.string(),
  lagNote: z.string().optional(),
  cards: z.array(OverviewCardSchema),
  platforms: z.array(PlatformBlockSchema),
  daily: z.array(OverviewPointSchema),
  compareDaily: z.array(OverviewPointSchema),
  historyDaily: z.array(OverviewPointSchema).optional(),
  payoutWeekLabel: z.string(),
});

export type OverviewCard = z.infer<typeof OverviewCardSchema>;
export type PlatformSeries = z.infer<typeof PlatformSeriesSchema>;
export type PlatformHistory = z.infer<typeof PlatformHistorySchema>;
export type PlatformBlock = z.infer<typeof PlatformBlockSchema>;
export type OutletSeries = z.infer<typeof OutletSeriesSchema>;
export type OverviewPoint = z.infer<typeof OverviewPointSchema>;
export type OverviewOutlet = z.infer<typeof OverviewOutletSchema>;
export type OverviewData = z.infer<typeof OverviewDataSchema>;

export const OVERVIEW_TREND_GRAINS = ["day", "week", "month"] as const;
export type OverviewTrendGrain = (typeof OVERVIEW_TREND_GRAINS)[number];

/** Query for GET /api/v1/restaurants/:restaurantId/overview. The server picks asOf. */
export const OwnerOverviewQuerySchema = z
  .object({
    outletIds: z.array(z.string().trim().min(1).max(200)).min(1).max(200).optional(),
    platform: z.enum(["all", "zomato", "swiggy"]).default("all"),
    preset: z.enum(OWNER_DATE_PRESETS).default("last_7"),
    from: IsoDate.optional(),
    toInclusive: IsoDate.optional(),
    compare: z.enum(["on", "off"]).default("on"),
    grain: z.enum(OVERVIEW_TREND_GRAINS).default("day"),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.preset === "custom") {
      if (!value.from || !value.toInclusive) {
        ctx.addIssue({
          code: "custom",
          path: ["from"],
          message: "A custom range needs from and toInclusive.",
        });
      } else if (value.toInclusive < value.from) {
        ctx.addIssue({
          code: "custom",
          path: ["toInclusive"],
          message: "toInclusive must be on or after from.",
        });
      }
    } else if (value.from != null || value.toInclusive != null) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "from and toInclusive are only used with preset=custom.",
      });
    }
  });
export type OwnerOverviewQuery = z.infer<typeof OwnerOverviewQuerySchema>;

/** Error code the API returns while the live Overview is switched off for a restaurant. */
export const OVERVIEW_LIVE_OFF_CODE = "overview_live_off";

/**
 * True when the live Overview is on for this restaurant. `setting` is the
 * ECOM_OVERVIEW_LIVE_RESTAURANTS value: unset or empty = off for everyone,
 * "*" = on for everyone, otherwise a comma-separated list of restaurant ids.
 */
export function overviewLiveEnabled(setting: string | undefined, restaurantId: string): boolean {
  const raw = setting?.trim();
  if (!raw) return false;
  const ids = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return ids.includes("*") || ids.includes(restaurantId);
}
