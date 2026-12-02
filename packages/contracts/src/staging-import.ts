import * as z from "zod";

const PLATFORMS = ["zomato", "swiggy"] as const;

/**
 * Staged files from the nightly fetch job (staging envelope, schemaVersion 1).
 *
 * The fetch job writes one JSON envelope per outlet, report and period. Money is
 * integer paise, percentages are 0-100, dates are IST civil dates, and
 * `periodEnd` is exclusive. `rowsSha256` is SHA-256 of Python's
 * `json.dumps(rows, sort_keys=True, ensure_ascii=False)`; the server rebuilds
 * that text from the request body so a changed row is caught.
 *
 * Accepted: offers, offers_daily, ads_daily (Zomato ads portal),
 * items_daily (Zomato item sales) and payout_estimate (Swiggy next payout, an
 * estimate). Other reports are refused until their tables exist.
 */
export const STAGING_SCHEMA_VERSION = 1;
export const STAGING_REPORTS = [
  "offers",
  "offers_daily",
  "ads_daily",
  "items_daily",
  "payout_estimate",
] as const;
export type StagingReport = (typeof STAGING_REPORTS)[number];

/** Request body cap for one staged file. */
export const MAX_STAGING_REPORT_BYTES = 8 * 1024 * 1024;
export const MAX_STAGING_ROWS = 50_000;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD" });
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: "Use a lowercase SHA-256 hex digest" });
const Paise = z.number().int().nullable().optional();
const Count = z.number().int().min(0).nullable().optional();
const Pct = z.number().finite().nullable().optional();
const Text = z.string().max(500).nullable().optional();

export const StagingEnvelopeSchema = z.looseObject({
  schema: z.string().min(1).max(100),
  schemaVersion: z.number().int(),
  platform: z.enum(PLATFORMS),
  report: z.string().min(1).max(60),
  outletId: z.string().trim().min(1).max(200),
  platformOutletId: z.string().trim().min(1).max(200),
  granularity: z.string().min(1).max(40),
  periodStart: IsoDate,
  periodEnd: IsoDate,
  periodEndExclusive: z.literal(true),
  fetchedAt: z.string().datetime({ offset: true }),
  runId: z.string().max(200),
  source: z.string().min(1).max(200),
  rowCount: z.number().int().min(0),
  rowsSha256: Hex64,
  previousRowsSha256: Hex64.nullable().optional(),
  rawSha256: Hex64.optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(MAX_STAGING_ROWS),
});
export type StagingEnvelope = z.infer<typeof StagingEnvelopeSchema>;

/** One offer for one payout cycle (`report: "offers"`). */
export const StagedOfferRowSchema = z.looseObject({
  platform: z.enum(PLATFORMS),
  periodStart: IsoDate,
  periodEnd: IsoDate,
  channel: z.string().max(40).nullable().optional(),
  offerKey: z.string().min(1).max(500),
  offerName: z.string().min(1).max(500),
  offerCode: Text,
  campaignId: Text,
  isNoOffer: z.boolean().optional(),
  isItemLevel: z.boolean().optional(),
  validity: Text,
  /** 1, 2, ... when the file lists the same offer more than once in one block. */
  instance: z.number().int().min(1).max(1000).optional(),
  targetCustomers: z
    .union([z.string().max(500), z.number()])
    .nullable()
    .optional(),
  restaurantSharePct: Pct,
  ordersDelivered: Count,
  ordersAll: Count,
  subtotalDeliveredPaise: Paise,
  promoDiscountPaise: Paise,
  otherDiscountPaise: Paise,
  discountPaise: Paise,
  gmvPaise: Paise,
  effectiveDiscountPct: Pct,
  source: z.string().min(1).max(100).optional(),
});
export type StagedOfferRow = z.infer<typeof StagedOfferRowSchema>;

/** One offer on one order date inside one payout cycle (`report: "offers_daily"`). */
export const StagedOfferDailyRowSchema = z.looseObject({
  platform: z.enum(PLATFORMS),
  date: IsoDate,
  channel: z.string().max(40).nullable().optional(),
  offerKey: z.string().min(1).max(500),
  campaignId: Text,
  ordersDelivered: Count,
  ordersAll: Count,
  subtotalDeliveredPaise: Paise,
  /** Swiggy's name for the delivered item total. Stored as subtotalDeliveredPaise. */
  itemTotalDeliveredPaise: Paise,
  promoDiscountPaise: Paise,
  otherDiscountPaise: Paise,
  restaurantDiscountPaise: Paise,
});
export type StagedOfferDailyRow = z.infer<typeof StagedOfferDailyRowSchema>;

/** Offer cycle source written by the staging import for each platform. */
export function stagedOfferSource(platform: "zomato" | "swiggy"): string {
  return platform === "zomato" ? "zomato_payout_order_level" : "swiggy_discount_summary";
}

/**
 * Rebuilds the text the fetch job hashed: Python's
 * `json.dumps(rows, sort_keys=True, ensure_ascii=False)`. Numbers keep the
 * exact digits sent (so `12.0` stays `12.0`), which needs the raw body.
 */
export function stagingRowsCanonicalJson(bodyText: string): string {
  const numbers = new WeakSet<object>();
  const parsed = (
    JSON.parse as (
      text: string,
      reviver: (key: string, value: unknown, context?: { source?: string }) => unknown,
    ) => unknown
  )(bodyText, (_key, value, context) => {
    if (typeof value === "number") {
      const box = { source: context?.source ?? String(value) };
      numbers.add(box);
      return box;
    }
    return value;
  });
  if (!parsed || typeof parsed !== "object" || !("rows" in parsed)) {
    throw new Error("The staged file has no rows.");
  }
  const dump = (value: unknown): string => {
    if (value === null) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "string") return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(dump).join(", ")}]`;
    if (typeof value === "object") {
      if (numbers.has(value)) return (value as { source: string }).source;
      const entries = Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => `${JSON.stringify(key)}: ${dump((value as Record<string, unknown>)[key])}`);
      return `{${entries.join(", ")}}`;
    }
    throw new Error("Unsupported value in staged rows.");
  };
  return dump((parsed as { rows: unknown }).rows);
}

/**
 * Sums of stored offer rows for any range. Ratios are rebuilt from their
 * parts, never added. A null part makes its sum null: missing is never zero.
 */
export interface OfferRollupInput {
  platform: "zomato" | "swiggy";
  ordersDelivered: number | null;
  ordersAll: number | null;
  subtotalDeliveredPaise: number | null;
  promoDiscountPaise: number | null;
  otherDiscountPaise: number | null;
  discountPaise?: number | null;
}

export interface OfferRollup {
  rows: number;
  ordersDelivered: number | null;
  /**
   * Null across several Swiggy offers: Swiggy counts discount applications, so
   * one order can sit in two rows.
   */
  ordersAll: number | null;
  subtotalDeliveredPaise: number | null;
  promoDiscountPaise: number | null;
  otherDiscountPaise: number | null;
  discountPaise: number | null;
  /** Σ promo ÷ Σ delivered subtotal × 100, rounded to 2 places. Null when the subtotal is 0 or unknown. */
  effectiveDiscountPct: number | null;
}

function sumOrNull(values: Array<number | null | undefined>): number | null {
  if (values.length === 0) return null;
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return total;
}

export function rollupOfferRows(
  rows: OfferRollupInput[],
  options: { sameOffer: boolean } = { sameOffer: false },
): OfferRollup {
  const promo = sumOrNull(rows.map((row) => row.promoDiscountPaise));
  const subtotal = sumOrNull(rows.map((row) => row.subtotalDeliveredPaise));
  const swiggyAcrossOffers =
    !options.sameOffer && rows.some((row) => row.platform === "swiggy") && rows.length > 1;
  return {
    rows: rows.length,
    ordersDelivered: sumOrNull(rows.map((row) => row.ordersDelivered)),
    ordersAll: swiggyAcrossOffers ? null : sumOrNull(rows.map((row) => row.ordersAll)),
    subtotalDeliveredPaise: subtotal,
    promoDiscountPaise: promo,
    otherDiscountPaise: sumOrNull(rows.map((row) => row.otherDiscountPaise)),
    discountPaise: sumOrNull(rows.map((row) => row.discountPaise ?? null)),
    effectiveDiscountPct:
      promo != null && subtotal != null && subtotal > 0
        ? Math.round((promo * 10_000) / subtotal) / 100
        : null,
  };
}

export interface OfferDailyInput extends OfferRollupInput {
  date: string;
  channel: string;
  offerKey: string;
  /** The payout cycle the row came from ([start, end), civil dates). */
  cycleStart?: string;
  cycleEnd?: string;
}

function cyclesOverlap(a: OfferDailyInput, b: OfferDailyInput): boolean {
  if (!a.cycleStart || !a.cycleEnd || !b.cycleStart || !b.cycleEnd) return false;
  if (a.cycleStart === b.cycleStart && a.cycleEnd === b.cycleEnd) return false;
  return a.cycleStart < b.cycleEnd && b.cycleStart < a.cycleEnd;
}

/**
 * Day totals per (date, channel, offer) from stored offers_daily rows only (never
 * from the cycle files: those are period roll-ups whose order counts are not
 * unique orders). The import keeps one source per day when cycles overlap (the
 * shorter weekly annexure wins), so rows from overlapping cycles on one date
 * are a bug and are refused instead of added. Cycles that follow each other
 * are added: one order date can be split over two settlements.
 */
export function offerDailyTotals(
  rows: OfferDailyInput[],
): Array<{ date: string; channel: string; offerKey: string } & OfferRollup> {
  const byDate = new Map<string, OfferDailyInput[]>();
  const groups = new Map<string, OfferDailyInput[]>();
  for (const row of rows) {
    const onDate = byDate.get(row.date);
    if (onDate) onDate.push(row);
    else byDate.set(row.date, [row]);
    const key = `${row.date}\t${row.channel}\t${row.offerKey}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  for (const [date, onDate] of byDate) {
    if (onDate.some((a) => onDate.some((b) => cyclesOverlap(a, b)))) {
      throw new Error(`Overlapping payout cycles both have ${date}: never added together.`);
    }
  }
  return [...groups.values()]
    .map((group) => ({
      date: group[0]!.date,
      channel: group[0]!.channel,
      offerKey: group[0]!.offerKey,
      ...rollupOfferRows(group, { sameOffer: true }),
    }))
    .sort((a, b) =>
      a.date === b.date
        ? `${a.channel}\t${a.offerKey}`.localeCompare(`${b.channel}\t${b.offerKey}`)
        : a.date.localeCompare(b.date),
    );
}

export type CoverageState = "has_rows" | "empty_confirmed" | "missing";

/**
 * Coverage for each civil day in [start, end). A day with no stored coverage
 * is `missing` (no data), which is never the same as `empty_confirmed` (zero).
 */
export function coverageForRange(
  start: string,
  end: string,
  stored: Array<{ date: string; status: "has_rows" | "empty_confirmed" }>,
): Array<{ date: string; state: CoverageState }> {
  const byDate = new Map(stored.map((row) => [row.date, row.status]));
  return civilDays(start, end).map((date) => ({ date, state: byDate.get(date) ?? "missing" }));
}

/** Civil dates in [start, end). */
export function civilDays(start: string, end: string): string[] {
  const out: string[] = [];
  const cursor = new Date(`${start}T00:00:00.000Z`);
  const stop = new Date(`${end}T00:00:00.000Z`);
  while (cursor < stop) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/** One day from the Zomato ads portal (`report: "ads_daily"`). */
export const StagedAdsDailyRowSchema = z.looseObject({
  platform: z.literal("zomato"),
  date: IsoDate,
  definition: z.literal("ads_portal_attributed"),
  adSpendPaise: Paise,
  adSalesPaise: Paise,
  totalSalesPaise: Paise,
  adOrders: Count,
  impressions: Count,
  menuVisits: Count,
  totalOrders: Count,
  roi: Pct,
  adOrdersPct: Pct,
  deliveryPct: Pct,
  productIds: Text,
  source: z.string().min(1).max(100).optional(),
});
export type StagedAdsDailyRow = z.infer<typeof StagedAdsDailyRowSchema>;

/** One item on one day from the Zomato item sales report (`report: "items_daily"`). */
export const StagedItemDailyRowSchema = z.looseObject({
  platform: z.literal("zomato"),
  date: IsoDate,
  itemName: z.string().trim().min(1).max(500),
  category: z.string().max(500).nullable().optional(),
  subcategory: z.string().max(500).nullable().optional(),
  qtySold: Count,
  unitPricePaise: Paise,
  ordersWithItem: Count,
  qtyPerOrder: Pct,
  itemRating: Pct,
  source: z.string().min(1).max(100).optional(),
});
export type StagedItemDailyRow = z.infer<typeof StagedItemDailyRowSchema>;

/**
 * The two ads measures. They count different orders (the business report uses
 * a wider attribution than the ads portal), so each number is shown with its
 * label and the two are never added or compared as one figure. Ad spend is the
 * same money in both: show it once.
 */
export const ADS_DEFINITIONS = {
  ads_business_report: {
    label: "Ads (business report)",
    note: "Zomato business report: wider attribution of sales and orders to ads.",
    store: "restaurant_metric_values",
    metricKeys: [
      "ad_spend_paise",
      "ads_sales_paise",
      "ad_orders",
      "ads_impressions",
      "ads_menu_opens",
      "ads_ctr_pct",
      "ads_roi",
    ],
  },
  ads_portal_attributed: {
    label: "Ads (ads portal, ad-attributed)",
    note: "Zomato ads portal: only sales and orders the portal attributes to ads.",
    store: "ads_portal_daily",
    metricKeys: [],
  },
} as const;
export type AdsDefinition = keyof typeof ADS_DEFINITIONS;

export interface AdsPortalDayInput {
  date: string;
  definition: string;
  adSpendPaise: number | null;
  adSalesPaise: number | null;
  totalSalesPaise: number | null;
  adOrders: number | null;
  impressions: number | null;
  menuVisits: number | null;
  totalOrders: number | null;
  deliveryPct: number | null;
}

export interface AdsPortalRollup {
  definition: "ads_portal_attributed";
  label: string;
  days: number;
  adSpendPaise: number | null;
  adSalesPaise: number | null;
  totalSalesPaise: number | null;
  adOrders: number | null;
  impressions: number | null;
  menuVisits: number | null;
  totalOrders: number | null;
  /** Σ ad sales ÷ Σ ad spend, 2 places. Not a percent. */
  roi: number | null;
  /** Σ ad orders ÷ Σ total orders × 100, 2 places. */
  adOrdersPct: number | null;
  /** Budget delivery % is a day value: null for more than one day. */
  deliveryPct: number | null;
}

function ratio(numerator: number | null, denominator: number | null, scale = 1): number | null {
  if (numerator == null || denominator == null || denominator <= 0) return null;
  return Math.round((numerator * scale * 100) / denominator) / 100;
}

/**
 * Rebuilds ads-portal ratios for a range. Refuses rows of any other
 * definition, so a business-report figure can never be added in.
 */
export function rollupAdsPortal(rows: AdsPortalDayInput[]): AdsPortalRollup {
  for (const row of rows) {
    if (row.definition !== "ads_portal_attributed") {
      throw new Error(
        `Ads definitions are never added together (got ${row.definition} with ads_portal_attributed).`,
      );
    }
  }
  const spend = sumOrNull(rows.map((row) => row.adSpendPaise));
  const sales = sumOrNull(rows.map((row) => row.adSalesPaise));
  const adOrders = sumOrNull(rows.map((row) => row.adOrders));
  const totalOrders = sumOrNull(rows.map((row) => row.totalOrders));
  return {
    definition: "ads_portal_attributed",
    label: ADS_DEFINITIONS.ads_portal_attributed.label,
    days: rows.length,
    adSpendPaise: spend,
    adSalesPaise: sales,
    totalSalesPaise: sumOrNull(rows.map((row) => row.totalSalesPaise)),
    adOrders,
    impressions: sumOrNull(rows.map((row) => row.impressions)),
    menuVisits: sumOrNull(rows.map((row) => row.menuVisits)),
    totalOrders,
    roi: ratio(sales, spend),
    adOrdersPct: ratio(adOrders, totalOrders, 100),
    deliveryPct: rows.length === 1 ? (rows[0]?.deliveryPct ?? null) : null,
  };
}

export interface ItemDayInput {
  date: string;
  itemName: string;
  category: string;
  subcategory: string;
  qtySold: number | null;
  unitPricePaise: number | null;
  ordersWithItem: number | null;
  itemRating: number | null;
}

export interface ItemRollup {
  days: number;
  qtySold: number | null;
  /** Null across more than one item: an order with two items counts in both. */
  ordersWithItem: number | null;
  /** Σ qty ÷ Σ orders with item, one item only. */
  qtyPerOrder: number | null;
  /** Qty-weighted menu price over days that sold. */
  unitPricePaise: number | null;
  /** qty × menu price, before discounts. An estimate: the file has no revenue column. */
  estimatedRevenuePaise: number | null;
  revenueIsEstimate: true;
  /** Ratings are day values (no rating count in the file): the latest rated day. */
  latestRating: { date: string; rating: number } | null;
}

function itemKey(row: ItemDayInput): string {
  return `${row.itemName}\t${row.category}\t${row.subcategory}`;
}

/**
 * Rebuilds item figures for a range. An absent day on a covered date is 0
 * sold, so pass only stored rows; a null part keeps its sum unknown.
 */
export function rollupItemSales(rows: ItemDayInput[]): ItemRollup {
  const oneItem = new Set(rows.map(itemKey)).size <= 1;
  const qty = sumOrNull(rows.map((row) => row.qtySold));
  const orders = oneItem ? sumOrNull(rows.map((row) => row.ordersWithItem)) : null;
  const priced = rows.filter((row) => (row.qtySold ?? 0) > 0);
  const pricedQty = sumOrNull(priced.map((row) => row.qtySold));
  const revenue = sumOrNull(
    priced.map((row) =>
      row.unitPricePaise == null || row.qtySold == null ? null : row.unitPricePaise * row.qtySold,
    ),
  );
  const rated = rows
    .filter((row) => row.itemRating != null && row.itemRating > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    days: new Set(rows.map((row) => row.date)).size,
    qtySold: qty,
    ordersWithItem: orders,
    qtyPerOrder: oneItem ? ratio(qty, orders) : null,
    unitPricePaise:
      revenue != null && pricedQty != null && pricedQty > 0
        ? Math.round(revenue / pricedQty)
        : null,
    estimatedRevenuePaise: revenue,
    revenueIsEstimate: true,
    latestRating:
      oneItem && rated[0] ? { date: rated[0].date, rating: rated[0].itemRating as number } : null,
  };
}

/**
 * One channel of Swiggy's pending payout for one week, as shown on `asOf`
 * (`report: "payout_estimate"`). The snapshot day is the file's period:
 * periodStart = asOf, periodEnd = asOf + 1 (exclusive). `weekEnd` is inclusive.
 */
export const StagedPayoutEstimateRowSchema = z.looseObject({
  platform: z.literal("swiggy"),
  asOf: IsoDate,
  channel: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((value) => value.toLowerCase()),
  weekStart: IsoDate,
  weekEnd: IsoDate,
  weekEndInclusive: z.literal(true).optional(),
  expectedPayoutDate: IsoDate.nullable().optional(),
  payoutId: Text,
  orders: Count,
  unresolvedOrders: Count,
  netPayoutPaise: Paise,
  status: Text,
  statusMessage: Text,
  isEstimate: z.literal(true),
  source: z.string().min(1).max(100).optional(),
});
export type StagedPayoutEstimateRow = z.infer<typeof StagedPayoutEstimateRowSchema>;

/** The portal's own total of its other channels. Never added to them. */
export const PAYOUT_ESTIMATE_ALL_CHANNEL = "all";

export interface PayoutEstimateInput {
  asOf: string;
  channel: string;
  weekStart: string;
  /** Inclusive last day of the week. */
  weekEnd: string;
  orders: number | null;
  netPayoutPaise: number | null;
}

export interface PayoutEstimateWeek {
  asOf: string;
  weekStart: string;
  weekEnd: string;
  isEstimate: true;
  /** The portal total when it sent one, else the sum of the channels. Never both. */
  netPayoutPaise: number | null;
  orders: number | null;
  totalFrom: "all" | "channels";
  channels: Array<{ channel: string; orders: number | null; netPayoutPaise: number | null }>;
  /** The portal total differs from its channels (a channel is missing or rounded). */
  channelsDisagree: boolean;
}

/**
 * One total per snapshot and week. Channel `all` already contains the other
 * channels, so it is used alone and never added to swiggy + toing; without it
 * the channels are summed. `channelsDisagree` flags a portal total that does
 * not equal its channels. Pass the rows of one asOf only (a later snapshot
 * replaces an earlier one, they are not added).
 */
export function payoutEstimateWeeks(rows: PayoutEstimateInput[]): PayoutEstimateWeek[] {
  const snapshots = new Set(rows.map((row) => row.asOf));
  if (snapshots.size > 1) {
    throw new Error("Estimates from different asOf days are never added together.");
  }
  const weeks = new Map<string, PayoutEstimateInput[]>();
  for (const row of rows) {
    const list = weeks.get(row.weekStart) ?? [];
    list.push(row);
    weeks.set(row.weekStart, list);
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, list]) => {
      const all = list.find((row) => row.channel === PAYOUT_ESTIMATE_ALL_CHANNEL);
      const parts = list.filter((row) => row.channel !== PAYOUT_ESTIMATE_ALL_CHANNEL);
      const partMoney = sumOrNull(parts.map((row) => row.netPayoutPaise));
      const partOrders = sumOrNull(parts.map((row) => row.orders));
      const first = list[0] as PayoutEstimateInput;
      return {
        asOf: first.asOf,
        weekStart,
        weekEnd: first.weekEnd,
        isEstimate: true as const,
        netPayoutPaise: all ? all.netPayoutPaise : partMoney,
        orders: all ? all.orders : partOrders,
        totalFrom: all ? ("all" as const) : ("channels" as const),
        channels: parts
          .map((row) => ({
            channel: row.channel,
            orders: row.orders,
            netPayoutPaise: row.netPayoutPaise,
          }))
          .sort((a, b) => a.channel.localeCompare(b.channel)),
        channelsDisagree:
          all != null &&
          parts.length > 0 &&
          (all.netPayoutPaise !== partMoney || all.orders !== partOrders),
      };
    });
}

export interface SettledCycleSpan {
  cycleStart: string;
  /** Exclusive. */
  cycleEnd: string;
}

/**
 * When a settled payout cycle hides a pending estimate. `full_week_cover`
 * (current): hide only when the cycle covers the estimate's own week
 * (`cycleStart` <= `weekStart` and exclusive `cycleEnd` after inclusive
 * `weekEnd`). Partial or adjacent overlap does not hide it. Switch to
 * `any_overlap` if a cycle that merely overlaps the week should hide it.
 */
export const ESTIMATE_HIDE_WHEN = "full_week_cover" as const;
export type EstimateHideWhen = "full_week_cover" | "any_overlap";

function weekStopExclusive(weekEndInclusive: string): string {
  const stop = new Date(`${weekEndInclusive}T00:00:00.000Z`);
  stop.setUTCDate(stop.getUTCDate() + 1);
  return stop.toISOString().slice(0, 10);
}

/** True when the settled cycle covers every day of the estimate week. */
export function settledCycleCoversEstimateWeek(
  week: { weekStart: string; weekEnd: string },
  cycle: SettledCycleSpan,
): boolean {
  return cycle.cycleStart <= week.weekStart && cycle.cycleEnd > week.weekEnd;
}

function settledCycleOverlapsEstimateWeek(
  week: { weekStart: string; weekEnd: string },
  cycle: SettledCycleSpan,
): boolean {
  return cycle.cycleStart < weekStopExclusive(week.weekEnd) && cycle.cycleEnd > week.weekStart;
}

/**
 * True when a settled payout cycle should hide this estimate (rows stay stored).
 * `weekEnd` is inclusive; a cycle's `cycleEnd` is exclusive.
 */
export function estimateIsSettled(
  week: { weekStart: string; weekEnd: string },
  settledCycles: SettledCycleSpan[],
  when: EstimateHideWhen = ESTIMATE_HIDE_WHEN,
): boolean {
  const matches =
    when === "any_overlap" ? settledCycleOverlapsEstimateWeek : settledCycleCoversEstimateWeek;
  return settledCycles.some((cycle) => matches(week, cycle));
}
