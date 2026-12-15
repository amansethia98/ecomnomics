/**
 * The Compare page: Zomato vs Swiggy side by side, outlets side by side, and Swiggy menu health.
 * Shares Overview's date picker, outlet picker and live switch. Money is whole paise; dates are
 * IST civil days (YYYY-MM-DD). Rates and averages are rebuilt from summed parts, never averaged
 * across apps or outlets. One-app-only metrics show the other app as absent, never 0.
 */
import * as z from "zod";
import { OverviewDataSchema } from "./owner-overview.js";
import { OWNER_DATE_PRESETS } from "./owner-shown-metrics.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);

/** Fixed day rows always shown on the Apps view, in page order. */
export const COMPARE_APPS_FIXED_KEYS = [
  "sales",
  "orders",
  "aov",
  "discount_per_order",
  "new_customer_orders",
  "prep_time",
  "complaints",
] as const;
export type CompareAppsFixedKey = (typeof COMPARE_APPS_FIXED_KEYS)[number];

/** Optional Apps-view extras the "+ Add metric" panel can turn on. */
export const COMPARE_APPS_EXTRA_KEYS = [
  "repeat_customer_orders",
  "lapsed_dormant_orders",
  "impressions",
  "menu_opens",
  "cart_builds",
  "rated_orders",
  "poor_rated_orders",
  "late_10_min",
  "ads_orders",
  "ads_sales",
  "rating",
  "lunch_orders",
  "dinner_orders",
  "cancelled_by_you",
] as const;
export type CompareAppsExtraKey = (typeof COMPARE_APPS_EXTRA_KEYS)[number];

export const COMPARE_APPS_METRIC_KEYS = [
  ...COMPARE_APPS_FIXED_KEYS,
  ...COMPARE_APPS_EXTRA_KEYS,
] as const;
export type CompareAppsMetricKey = (typeof COMPARE_APPS_METRIC_KEYS)[number];

/** Fixed outlet columns always shown. */
export const COMPARE_OUTLETS_FIXED_KEYS = [
  "sales",
  "orders",
  "aov",
  "prep_time",
  "rating",
  "apps",
] as const;
export type CompareOutletsFixedKey = (typeof COMPARE_OUTLETS_FIXED_KEYS)[number];

/** Optional Outlets-view extras (Rating is not offered again). */
export const COMPARE_OUTLETS_EXTRA_KEYS = [
  "discount_per_order",
  "new_customer_orders",
  "complaints",
  "repeat_customer_orders",
  "lapsed_dormant_orders",
  "impressions",
  "menu_opens",
  "cart_builds",
  "rated_orders",
  "poor_rated_orders",
  "late_10_min",
  "ads_orders",
  "ads_sales",
  "lunch_orders",
  "dinner_orders",
  "cancelled_by_you",
] as const;
export type CompareOutletsExtraKey = (typeof COMPARE_OUTLETS_EXTRA_KEYS)[number];

export const COMPARE_OUTLETS_METRIC_KEYS = [
  ...COMPARE_OUTLETS_FIXED_KEYS.filter((key) => key !== "apps"),
  ...COMPARE_OUTLETS_EXTRA_KEYS,
] as const;
export type CompareOutletsMetricKey = (typeof COMPARE_OUTLETS_METRIC_KEYS)[number];

/** How a Compare figure is shown. */
export const COMPARE_UNITS = ["paise", "count", "minutes", "rating", "per100", "pct"] as const;
export type CompareUnit = (typeof COMPARE_UNITS)[number];

/**
 * Which apps give this metric. `both` = each app's own key; `zomato` / `swiggy` = one-app-only
 * (the other shows "Not given"); `rebuild` = derived from parts (aov, discount/order, prep time).
 */
export type CompareMetricAvailability = "both" | "zomato" | "swiggy" | "rebuild";

export type CompareMetricDef = {
  key: string;
  label: string;
  /** Laptop/tablet label under the name; phone hides these (in the (i)). */
  hint?: string;
  info: string;
  unit: CompareUnit;
  availability: CompareMetricAvailability;
  /** Higher is good for the change pill (green up). False = lower is good. Null = no % pill. */
  higherIsBetter: boolean | null;
  /** May be summed across outlets / apps. Averages and ratings never are. */
  summable: boolean;
};

/** Approved Apps fixed rows. */
export const COMPARE_APPS_FIXED_DEFS: readonly CompareMetricDef[] = [
  {
    key: "sales",
    label: "Sales",
    hint: "after app discounts",
    info: "Sales on delivered orders after the apps' discounts. Zomato and Swiggy count sales a little differently, so compare the direction more than the exact ₹.",
    unit: "paise",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "orders",
    label: "Orders",
    hint: "delivered",
    info: "Delivered orders only, from each app's daily report.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "aov",
    label: "Avg order value",
    hint: "sales ÷ orders",
    info: "Sales divided by delivered orders for that app. Never added across apps.",
    unit: "paise",
    availability: "rebuild",
    higherIsBetter: true,
    summable: false,
  },
  {
    key: "discount_per_order",
    label: "Discount per order",
    hint: "your discounts ÷ all orders",
    info: "Your discounts divided by delivered orders for that app. Never added across apps.",
    unit: "paise",
    availability: "rebuild",
    higherIsBetter: false,
    summable: false,
  },
  {
    key: "new_customer_orders",
    label: "New-customer orders",
    hint: "first order from you",
    info: "Orders that each app counts as a first order from you. The two apps' definitions differ.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "prep_time",
    label: "Prep time",
    hint: "avg minutes to get food ready",
    info: "Weighted prep minutes ÷ delivered orders for that app. Never added across apps.",
    unit: "minutes",
    availability: "rebuild",
    higherIsBetter: false,
    summable: false,
  },
  {
    key: "complaints",
    label: "Complaints",
    hint: "orders with a complaint",
    info: "Orders with a complaint in each app's daily report. No change % (small counts).",
    unit: "count",
    availability: "both",
    higherIsBetter: null,
    summable: true,
  },
];

/** Approved Apps extras (dropdown names). */
export const COMPARE_APPS_EXTRA_DEFS: readonly CompareMetricDef[] = [
  {
    key: "repeat_customer_orders",
    label: "Repeat customer orders",
    hint: "orders from returning customers",
    info: "Orders from returning customers. Each app's own definition.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "lapsed_dormant_orders",
    label: "Lapsed / dormant customer orders",
    info: "Zomato lapsed user orders and Swiggy dormant customer orders. Definitions differ.",
    unit: "count",
    availability: "both",
    higherIsBetter: null,
    summable: true,
  },
  {
    key: "impressions",
    label: "Impressions",
    info: "Times people saw you. Swiggy may keep decimals; shown rounded.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "menu_opens",
    label: "Menu opens",
    hint: "times your menu was opened",
    info: "Times your menu was opened on each app.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "cart_builds",
    label: "Cart builds",
    info: "Times someone built a cart on each app.",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "rated_orders",
    label: "Rated orders",
    info: "Orders with a rating. The two apps' labels are not confirmed to mean the same.",
    unit: "count",
    availability: "both",
    higherIsBetter: null,
    summable: true,
  },
  {
    key: "poor_rated_orders",
    label: "Poor-rated orders",
    hint: "orders with a poor rating",
    info: "Orders with a poor rating on each app.",
    unit: "count",
    availability: "both",
    higherIsBetter: false,
    summable: true,
  },
  {
    key: "late_10_min",
    label: "Late by 10+ min",
    info: "Orders late by 10+ minutes (Zomato KPT+10, Swiggy >10 min).",
    unit: "count",
    availability: "both",
    higherIsBetter: false,
    summable: true,
  },
  {
    key: "ads_orders",
    label: "Orders from Ads",
    info: "Orders attributed to ads (Zomato ad orders, Swiggy CPC orders).",
    unit: "count",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "ads_sales",
    label: "Sales from Ads",
    info: "Sales attributed to ads (Zomato ads sales, Swiggy CPC sales).",
    unit: "paise",
    availability: "both",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "rating",
    label: "Rating",
    info: "Average of Zomato's daily rating snapshots. Swiggy does not give a daily rating.",
    unit: "rating",
    availability: "zomato",
    higherIsBetter: true,
    summable: false,
  },
  {
    key: "lunch_orders",
    label: "Lunch orders",
    info: "Lunch orders from Zomato's mealtime report. Swiggy is not offered here.",
    unit: "count",
    availability: "zomato",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "dinner_orders",
    label: "Dinner orders",
    info: "Dinner orders from Zomato's mealtime report. Swiggy is not offered here.",
    unit: "count",
    availability: "zomato",
    higherIsBetter: true,
    summable: true,
  },
  {
    key: "cancelled_by_you",
    label: "Cancelled by you",
    info: "Restaurant-cancelled orders on Swiggy. Zomato is not offered here.",
    unit: "count",
    availability: "swiggy",
    higherIsBetter: false,
    summable: true,
  },
];

export const COMPARE_APPS_METRIC_DEFS: readonly CompareMetricDef[] = [
  ...COMPARE_APPS_FIXED_DEFS,
  ...COMPARE_APPS_EXTRA_DEFS,
];

/** Per ₹100 of sales rows (payout weeks), in page order. */
export const COMPARE_PER100_KEYS = [
  "app_charges",
  "discounts_paid",
  "ads",
  "refunds_other",
  "paid_to_you",
] as const;
export type ComparePer100Key = (typeof COMPARE_PER100_KEYS)[number];

export const COMPARE_PER100_DEFS: ReadonlyArray<{
  key: ComparePer100Key;
  label: string;
  hint?: string;
  info: string;
  /** Higher is good for the ₹ change pill. Null = no pill. */
  higherIsBetter: boolean | null;
  bold?: boolean;
}> = [
  {
    key: "app_charges",
    label: "App charges",
    hint: "commission, fees, tax, TDS, TCS",
    info: "Commission, platform fees, tax, TDS and TCS per ₹100 of that week's gross sales.",
    higherIsBetter: false,
  },
  {
    key: "discounts_paid",
    label: "Discounts you paid",
    info: "Your discounts per ₹100 of that week's gross sales.",
    higherIsBetter: false,
  },
  {
    key: "ads",
    label: "Ads",
    info: "Ad spend charged in the payout week, per ₹100 of gross sales.",
    higherIsBetter: false,
  },
  {
    key: "refunds_other",
    label: "Refunds and other",
    hint: "complaint refunds, small lines",
    info: "What is left so the five rows add to ₹100. A negative value means the app added money back.",
    higherIsBetter: null,
  },
  {
    key: "paid_to_you",
    label: "Paid to you",
    hint: "reached your bank",
    info: "What reached your bank per ₹100 of that week's gross sales.",
    higherIsBetter: true,
    bold: true,
  },
];

/** Swiggy menu health score rows. */
export const COMPARE_MENU_KEYS = [
  "menu_score",
  "menu_category_score",
  "menu_item_score",
  "menu_addon_score",
  "menu_combo_score",
  "menu_photo_pct",
  "menu_desc_pct",
] as const;
export type CompareMenuKey = (typeof COMPARE_MENU_KEYS)[number];

export const COMPARE_MENU_DEFS: ReadonlyArray<{
  key: CompareMenuKey;
  label: string;
  unit: "score" | "pct";
}> = [
  { key: "menu_score", label: "Menu score", unit: "score" },
  { key: "menu_category_score", label: "Categories", unit: "score" },
  { key: "menu_item_score", label: "Items", unit: "score" },
  { key: "menu_addon_score", label: "Add-ons", unit: "score" },
  { key: "menu_combo_score", label: "Combos", unit: "score" },
  { key: "menu_photo_pct", label: "Photos", unit: "pct" },
  { key: "menu_desc_pct", label: "Descriptions", unit: "pct" },
];

/** One app's (or outlet's) figure for a metric. */
export const CompareCellSchema = z.object({
  /** Raw stored / rebuilt value. Null = missing or not given (never show as 0 unless real zero). */
  value: z.number().nullable(),
  /** Earlier period / earlier week value for the "was" line. */
  previous: z.number().nullable(),
  /**
   * Current figure over only the paired days used for the change % (when shorter than the whole
   * range). Absent when the whole-range value is already the compare base.
   */
  matched: z.number().nullable().optional(),
  /** True when this cell's window includes a restated day for its source keys. */
  restated: z.boolean().optional(),
  /** Plain-language tooltip for the updated dot (which figure / day changed). */
  restatedHint: z.string().optional(),
  /**
   * Why the value is absent: not_in_yet (no days in range), not_given (app does not supply),
   * no_orders (zero orders so rate/average is blank), awaiting_payout.
   */
  absent: z.enum(["not_in_yet", "not_given", "no_orders", "awaiting_payout"]).optional(),
});
export type CompareCell = z.infer<typeof CompareCellSchema>;

export const CompareAppMetricRowSchema = z.object({
  key: z.string(),
  unit: z.enum(COMPARE_UNITS),
  higherIsBetter: z.boolean().nullable(),
  zomato: CompareCellSchema,
  swiggy: CompareCellSchema,
});
export type CompareAppMetricRow = z.infer<typeof CompareAppMetricRowSchema>;

export const ComparePer100AppSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  paidOn: IsoDate.nullable(),
  /** Gross sales of the week in paise; null when the week is not in yet. */
  grossSalesPaise: z.number().nullable(),
  cells: z.record(z.enum(COMPARE_PER100_KEYS), CompareCellSchema),
  absent: z.enum(["awaiting_payout"]).optional(),
});
export type ComparePer100App = z.infer<typeof ComparePer100AppSchema>;

export const CompareAppsBlockSchema = z.object({
  /** "same" = both apps have enough shared days; "one_app" = grey block; "empty" = no orders. */
  kind: z.enum(["same", "one_app", "empty", "partial"]),
  /** Apps with columns (after the platform filter). */
  apps: z.array(App),
  /** Shared (like-for-like) days used for the day rows when both apps report. */
  sharedDays: z.array(IsoDate),
  /** Days in the chosen range that were left out (missing from one app). */
  missingDays: z.array(IsoDate),
  /** Which app lacked the missing days (for the yellow line). Null when mixed/unknown. */
  missingApp: App.nullable().optional(),
  rangeFrom: IsoDate,
  rangeToInclusive: IsoDate,
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  /** When one app has fewer than 3 shared days / no days: which app and its last day. */
  notInYet: z
    .object({
      app: App,
      lastDay: IsoDate.nullable(),
      /** Last 7 days both apps sent, for the shortcut link. */
      bothAppsFrom: IsoDate.nullable(),
      bothAppsToInclusive: IsoDate.nullable(),
    })
    .nullable(),
  /** Fixed + every extra metric (UI picks which extras to show). */
  dayRows: z.array(CompareAppMetricRowSchema),
  /** Per ₹100 of sales for the latest week both apps paid. */
  per100: z.object({
    zomato: ComparePer100AppSchema.nullable(),
    swiggy: ComparePer100AppSchema.nullable(),
    previousZomato: ComparePer100AppSchema.nullable(),
    previousSwiggy: ComparePer100AppSchema.nullable(),
  }),
  /** True when change % uses fewer paired days than the full range. */
  partialCompare: z.boolean(),
  /** Matched day count when partialCompare is true. */
  matchedDayCount: z.number().optional(),
});
export type CompareAppsBlock = z.infer<typeof CompareAppsBlockSchema>;

/** Prep time / rating shown per app under an outlet. */
export const CompareOutletAppPairSchema = z.object({
  zomato: CompareCellSchema,
  swiggy: CompareCellSchema,
});
export type CompareOutletAppPair = z.infer<typeof CompareOutletAppPairSchema>;

export const CompareOutletRowSchema = z.object({
  id: stringId(),
  name: z.string(),
  /** City under the outlet name; prefer this over area when both exist. */
  city: z.string().nullable().optional(),
  area: z.string().nullable(),
  color: z.string().optional(),
  linked: z.array(App),
  /** Yellow tag under the name when one app is missing days. */
  tag: z.string().nullable(),
  sales: CompareCellSchema,
  orders: CompareCellSchema,
  aov: CompareCellSchema,
  prepTime: CompareOutletAppPairSchema,
  rating: CompareCellSchema,
  /** Extra metrics keyed by CompareOutletsExtraKey (and discount/new/complaints). */
  extras: z.record(z.string(), CompareOutletAppPairSchema),
  /** App chips: which apps have days in the range (greyed when lagging). */
  appChips: z.array(
    z.object({
      app: App,
      /** Null = present for the whole range; otherwise "to <day>" or missing note. */
      until: IsoDate.nullable(),
      muted: z.boolean(),
    }),
  ),
});
export type CompareOutletRow = z.infer<typeof CompareOutletRowSchema>;

function stringId() {
  return z.string().trim().min(1).max(200);
}

export const CompareOutletsBlockSchema = z.object({
  rows: z.array(CompareOutletRowSchema),
  /** Total of summable columns when 2+ outlets; null for a single outlet. */
  total: z
    .object({
      sales: CompareCellSchema,
      orders: CompareCellSchema,
      aov: CompareCellSchema,
      /**
       * Per-app totals for added outlet metrics. Count/money sum each app across
       * outlets (skipping blank cells); discount_per_order is discounts ÷ orders.
       */
      extras: z.record(z.string(), CompareOutletAppPairSchema),
    })
    .nullable(),
  rangeFrom: IsoDate,
  rangeToInclusive: IsoDate,
});
export type CompareOutletsBlock = z.infer<typeof CompareOutletsBlockSchema>;

export const CompareMenuScoreSchema = z.object({
  key: z.enum(COMPARE_MENU_KEYS),
  value: z.number().nullable(),
  /** Last different value (or last known when value is blank). */
  was: z.number().nullable(),
  wasDay: IsoDate.nullable(),
  /** True when Swiggy left this score blank on the latest day. */
  notGiven: z.boolean(),
  same: z.boolean(),
});
export type CompareMenuScore = z.infer<typeof CompareMenuScoreSchema>;

export const CompareMenuOutletSchema = z.object({
  outletId: stringId(),
  outletName: z.string(),
  day: IsoDate,
  scores: z.array(CompareMenuScoreSchema),
  footnote: z.string().nullable(),
});
export type CompareMenuOutlet = z.infer<typeof CompareMenuOutletSchema>;

export const CompareMenuBlockSchema = z.object({
  /** Hidden when Swiggy is not connected. */
  kind: z.enum(["scores", "empty", "connect"]),
  day: IsoDate.nullable(),
  outlets: z.array(CompareMenuOutletSchema),
  footnote: z.string().nullable(),
});
export type CompareMenuBlock = z.infer<typeof CompareMenuBlockSchema>;

/**
 * GET /api/v1/restaurants/:restaurantId/compare. Overview's header fields plus the Compare blocks.
 * The "+ Add metric" choice is client-only; the payload always includes every extra.
 */
export const CompareDataSchema = OverviewDataSchema.pick({
  asOf: true,
  lastUpdatedLabel: true,
  outletLabel: true,
  outlets: true,
  note: true,
  lagNote: true,
  compareLabel: true,
  platforms: true,
  payoutWeekLabel: true,
}).extend({
  rangeFrom: IsoDate,
  rangeToInclusive: IsoDate,
  compareFrom: IsoDate.nullable(),
  compareToInclusive: IsoDate.nullable(),
  /** Connected apps after the platform filter. */
  apps: z.array(App),
  /** Default view when the URL has no ?view=. */
  defaultView: z.enum(["apps", "outlets"]),
  appsBlock: CompareAppsBlockSchema,
  outletsBlock: CompareOutletsBlockSchema,
  menu: CompareMenuBlockSchema.nullable(),
});
export type CompareData = z.infer<typeof CompareDataSchema>;

/** Query for Compare: same as Overview. */
export const OwnerCompareQuerySchema = z
  .object({
    outletIds: z.array(z.string().trim().min(1).max(200)).min(1).max(200).optional(),
    platform: z.enum(["all", "zomato", "swiggy"]).default("all"),
    preset: z.enum(OWNER_DATE_PRESETS).default("last_7"),
    from: IsoDate.optional(),
    toInclusive: IsoDate.optional(),
    compare: z.enum(["on", "off"]).default("on"),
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
export type OwnerCompareQuery = z.infer<typeof OwnerCompareQuerySchema>;

/** 409 while live Compare is switched off (same switch as Overview). */
export const COMPARE_LIVE_OFF_CODE = "compare_live_off";

/** localStorage key for remembered "+ Add metric" picks. */
export function compareMetricsStorageKey(restaurantId: string, view: "apps" | "outlets"): string {
  return `ecomnomics.compare.metrics.${restaurantId}.${view}`;
}
