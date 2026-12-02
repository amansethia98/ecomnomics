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
 * Round A accepts the offers reports. Other reports are refused until their
 * tables exist.
 */
export const STAGING_SCHEMA_VERSION = 1;
export const STAGING_REPORTS = ["offers", "offers_daily"] as const;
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

function cycleLength(row: OfferDailyInput): number {
  if (!row.cycleStart || !row.cycleEnd) return 0;
  return Date.parse(row.cycleEnd) - Date.parse(row.cycleStart);
}

/**
 * Day totals per (date, channel, offer) across payout cycles. A payout cycle
 * groups by settlement, so one order date can be split over two cycles that
 * follow each other: those are added. Two cycles that overlap (a Swiggy month
 * annexure and a weekly invoice list the same orders) are never added: the
 * longest cycle is kept and `overlappingCycles` is true.
 */
export function offerDailyTotals(
  rows: OfferDailyInput[],
): Array<
  { date: string; channel: string; offerKey: string; overlappingCycles: boolean } & OfferRollup
> {
  const groups = new Map<string, OfferDailyInput[]>();
  for (const row of rows) {
    const key = `${row.date}\t${row.channel}\t${row.offerKey}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()]
    .map((group) => {
      const overlapping = group.some((a) => group.some((b) => cyclesOverlap(a, b)));
      let kept = group;
      if (overlapping) {
        const longest = [...group].sort(
          (a, b) =>
            cycleLength(b) - cycleLength(a) ||
            (b.cycleStart ?? "").localeCompare(a.cycleStart ?? ""),
        )[0]!;
        kept = group.filter(
          (row) => row.cycleStart === longest.cycleStart && row.cycleEnd === longest.cycleEnd,
        );
      }
      return {
        date: group[0]!.date,
        channel: group[0]!.channel,
        offerKey: group[0]!.offerKey,
        overlappingCycles: overlapping,
        ...rollupOfferRows(kept, { sameOffer: true }),
      };
    })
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
