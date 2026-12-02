import { createHash } from "node:crypto";
import type {
  StagedAdsDailyRow,
  StagedItemDailyRow,
  StagedOfferDailyRow,
  StagedOfferRow,
  StagedPayoutEstimateRow,
  StagingEnvelope,
  StagingReport,
} from "@rakazo/contracts";
import {
  civilDays,
  STAGING_REPORTS,
  STAGING_SCHEMA_VERSION,
  StagedAdsDailyRowSchema,
  StagedItemDailyRowSchema,
  StagedOfferDailyRowSchema,
  StagedOfferRowSchema,
  StagedPayoutEstimateRowSchema,
  StagingEnvelopeSchema,
  stagedOfferSource,
  stagingRowsCanonicalJson,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { assertFetchOpen } from "./fetch-holds.js";
import type { Prisma } from "./generated/prisma/client.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { lockMetricWindow, RestaurantAgentError } from "./restaurant-agent.js";

export interface IngestStagingResult {
  importId: string;
  report: StagingReport;
  status: "stored" | "skipped" | "stale" | "rejected_mismatch";
  reason: string | null;
  written: number;
  superseded: number;
  unchanged: number;
  coverage: { days: number; hasRows: number; emptyConfirmed: number };
  /**
   * offers_daily only: days another, overlapping payout cycle already covers.
   * The shorter cycle (a weekly annexure) is the one source for its days, so
   * a longer one (a month annexure) never adds to them. Null when nothing overlapped.
   */
  overlap: OverlapFlag | null;
}

export interface OverlapFlag {
  /** Days of this file that were not stored: a shorter (or equal) cycle already has them. */
  skippedDays: string[];
  skippedRows: number;
  /** Rows of an older, longer cycle superseded because this shorter cycle covers their day. */
  supersededRows: number;
  supersededDays: string[];
}

type Tx = Prisma.TransactionClient;
type Decimalish = { toString(): string } | number | null;

/** A stored row's comparable values and the row to insert when they change. */
export interface PlannedRow {
  key: string;
  values: Record<string, string | number | boolean | null>;
  data: Record<string, unknown>;
}

const NO_COVERAGE = { days: 0, hasRows: 0, emptyConfirmed: 0 };

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function dayText(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function fail(code: string, status: number, message: string): never {
  throw new RestaurantAgentError(code, status, message);
}

/** Percentages are stored with 4 decimals, so compare and store the rounded value. */
function pct(value: number | null | undefined): number | null {
  return value == null ? null : Number(value.toFixed(4));
}

function num(value: Decimalish | undefined): number | null {
  if (value == null) return null;
  return typeof value === "number" ? value : Number(value.toString());
}

function text(value: string | number | null | undefined): string | null {
  if (value == null) return null;
  const out = String(value).trim();
  // Sheet placeholders such as "-" or "[  ]" mean no value.
  return /^[\s\-[\]]*$/.test(out) ? null : out;
}

function sameValues(
  stored: Record<string, unknown>,
  next: Record<string, string | number | boolean | null>,
): boolean {
  for (const [field, value] of Object.entries(next)) {
    const current = stored[field];
    if (typeof value === "number" || (value === null && isDecimalish(current))) {
      if (num(current as Decimalish) !== value) return false;
      continue;
    }
    if ((current ?? null) !== value) return false;
  }
  return true;
}

function isDecimalish(value: unknown): boolean {
  return typeof value === "number" || (value != null && typeof value === "object");
}

/**
 * Checks one staged file without touching the database: JSON, schema name and
 * version, report, period, row count, the rows hash, and every row against
 * the spec. Returns the rows the import would write.
 */
export function parseStagingFile(bodyText: string): {
  envelope: StagingEnvelope;
  report: StagingReport;
  /** Checks every row against the spec; run after the outlet checks. */
  plan: () => PlannedRow[];
} {
  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    fail("invalid_body", 400, "The body is not JSON.");
  }
  const envelope = StagingEnvelopeSchema.parse(body);
  if (envelope.schemaVersion !== STAGING_SCHEMA_VERSION) {
    fail(
      "unsupported_schema_version",
      422,
      `Only schemaVersion ${STAGING_SCHEMA_VERSION} is accepted.`,
    );
  }
  if (!(STAGING_REPORTS as readonly string[]).includes(envelope.report)) {
    fail("unsupported_report", 422, `Report ${envelope.report} is not imported yet.`);
  }
  const report = envelope.report as StagingReport;
  if (envelope.schema !== `ecomnomics.staging.${report}`) {
    fail("invalid_body", 422, "schema does not match report.");
  }
  if (envelope.periodEnd <= envelope.periodStart) {
    fail("invalid_body", 422, "periodEnd must be after periodStart (it is exclusive).");
  }
  if (envelope.rowCount !== envelope.rows.length) {
    fail("hash_mismatch", 422, "rowCount does not match the rows sent.");
  }
  if (sha256(stagingRowsCanonicalJson(bodyText)) !== envelope.rowsSha256) {
    fail("hash_mismatch", 422, "rowsSha256 does not match the rows sent.");
  }

  const plan = () =>
    report === "offers"
      ? planOfferRows(envelope.rows, envelope)
      : report === "offers_daily"
        ? planOfferDailyRows(envelope.rows, envelope)
        : report === "ads_daily"
          ? planAdsRows(envelope.rows, envelope)
          : report === "items_daily"
            ? planItemRows(envelope.rows, envelope)
            : planPayoutEstimateRows(envelope.rows, envelope);
  return { envelope, report, plan };
}

/**
 * Stores one staged file from the fetch job. A replay of the same rows is a
 * no-op; changed rows supersede the old ones (history is kept); rows that a
 * re-sent file no longer has are superseded too.
 */
export async function ingestStagingReport(
  db: PrismaClient,
  scope: RestaurantScope,
  bodyText: string,
): Promise<IngestStagingResult> {
  const { envelope, report, plan } = parseStagingFile(bodyText);
  const outlet = await db.outlet.findFirst({
    where: { id: envelope.outletId, restaurantId: scope.restaurantId, spaceId: scope.spaceId },
    select: { zomatoResId: true, swiggyRid: true },
  });
  if (!outlet) fail("unknown_outlet", 422, "Outlet is not part of this restaurant.");
  const platformOutletId = envelope.platform === "zomato" ? outlet.zomatoResId : outlet.swiggyRid;
  if (!platformOutletId) {
    fail("missing_platform_id", 422, `The outlet has no ${envelope.platform} id yet.`);
  }

  const base = {
    restaurantId: scope.restaurantId,
    spaceId: scope.spaceId,
    outletId: envelope.outletId,
    platform: envelope.platform,
    report,
    schemaVersion: envelope.schemaVersion,
    periodStart: day(envelope.periodStart),
    periodEnd: day(envelope.periodEnd),
    rowsSha256: envelope.rowsSha256,
    previousRowsSha256: envelope.previousRowsSha256 ?? null,
    rawSha256: envelope.rawSha256 ?? null,
    rowCount: envelope.rowCount,
    runId: envelope.runId,
    source: envelope.source,
    fetchedAt: new Date(envelope.fetchedAt),
  };

  if (platformOutletId !== envelope.platformOutletId) {
    const reason = "The file's platform outlet id does not match this outlet.";
    const row = await db.stagingImport.create({
      data: { ...base, status: "rejected_mismatch", reason },
    });
    return result(row.id, report, "rejected_mismatch", reason);
  }
  await assertFetchOpen(db, scope, envelope.outletId, envelope.platform);
  const planned = plan();

  return db.$transaction(async (tx) => {
    await lockMetricWindow(
      tx,
      [
        "staging",
        envelope.outletId,
        envelope.platform,
        report,
        envelope.periodStart,
        envelope.periodEnd,
      ].join("|"),
    );
    const latest = await tx.stagingImport.findFirst({
      where: {
        outletId: envelope.outletId,
        platform: envelope.platform,
        report,
        periodStart: base.periodStart,
        periodEnd: base.periodEnd,
        status: "stored",
      },
      orderBy: [{ fetchedAt: "desc" }, { createdAt: "desc" }],
      select: { rowsSha256: true, fetchedAt: true },
    });
    if (latest && latest.rowsSha256 === envelope.rowsSha256) {
      const reason = "These rows are already stored.";
      const row = await tx.stagingImport.create({ data: { ...base, status: "skipped", reason } });
      return result(row.id, report, "skipped", reason, planned.length);
    }
    if (latest && latest.fetchedAt > base.fetchedAt) {
      const reason = "A newer file for this period is already stored.";
      const row = await tx.stagingImport.create({ data: { ...base, status: "stale", reason } });
      return result(row.id, report, "stale", reason);
    }
    const imported = await tx.stagingImport.create({ data: { ...base, status: "stored" } });
    const common = {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: envelope.outletId,
      platform: envelope.platform,
      stagingImportId: imported.id,
    };
    const counts =
      report === "offers"
        ? await writeOfferRows(tx, envelope, planned, common, base.fetchedAt)
        : report === "offers_daily"
          ? await writeOfferDailyRows(tx, envelope, planned, common, base.fetchedAt)
          : report === "ads_daily"
            ? await writeAdsRows(tx, envelope, planned, common, base.fetchedAt)
            : report === "items_daily"
              ? await writeItemRows(tx, envelope, planned, common, base.fetchedAt)
              : await writePayoutEstimateRows(tx, envelope, planned, common, base.fetchedAt);
    const coverage = await writeCoverage(tx, scope, envelope, report, imported.id, planned);
    const overlap = counts.overlap ?? null;
    const reason = overlap
      ? `Overlapping payout cycles (restatement candidates): ${overlap.skippedRows} rows on ${overlap.skippedDays.length} days were not stored because a shorter cycle already has those days; ${overlap.supersededRows} rows of a longer cycle were superseded.`
      : null;
    await tx.stagingImport.update({
      where: { id: imported.id },
      data: { written: counts.written, superseded: counts.superseded, reason },
    });
    return {
      importId: imported.id,
      report,
      status: "stored" as const,
      reason,
      written: counts.written,
      superseded: counts.superseded,
      unchanged: counts.unchanged,
      coverage,
      overlap,
    };
  });
}

function result(
  importId: string,
  report: StagingReport,
  status: IngestStagingResult["status"],
  reason: string | null,
  unchanged = 0,
): IngestStagingResult {
  return {
    importId,
    report,
    status,
    reason,
    written: 0,
    superseded: 0,
    unchanged,
    coverage: NO_COVERAGE,
    overlap: null,
  };
}

type EnvelopeLike = { platform: "zomato" | "swiggy"; periodStart: string; periodEnd: string };

function parseRows<T>(
  rows: Array<Record<string, unknown>>,
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
): T[] {
  const out: T[] = [];
  for (const [index, row] of rows.entries()) {
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      fail("invalid_rows", 422, `Row ${index + 1} does not match the staging spec.`);
    }
    out.push(parsed.data);
  }
  return out;
}

function assertUniqueKeys(planned: PlannedRow[]): void {
  const seen = new Set<string>();
  for (const row of planned) {
    if (seen.has(row.key)) fail("invalid_rows", 422, "Two rows share the same key.");
    seen.add(row.key);
  }
}

function planOfferRows(rows: Array<Record<string, unknown>>, envelope: EnvelopeLike): PlannedRow[] {
  const parsed = parseRows<StagedOfferRow>(rows, StagedOfferRowSchema);
  const source = stagedOfferSource(envelope.platform);
  const planned = parsed.map((row) => {
    if (
      row.platform !== envelope.platform ||
      row.periodStart !== envelope.periodStart ||
      row.periodEnd !== envelope.periodEnd
    ) {
      fail("invalid_rows", 422, "A row's platform or period does not match the file.");
    }
    const zomato = envelope.platform === "zomato";
    const promo = row.promoDiscountPaise ?? null;
    const other = row.otherDiscountPaise ?? null;
    const values = {
      channel: text(row.channel) ?? "",
      offerKey: row.offerKey,
      validity: text(row.validity) ?? "",
      instance: row.instance ?? 1,
      offerName: row.offerName,
      offerCode: text(row.offerCode),
      campaignId: text(row.campaignId),
      isNoOffer: row.isNoOffer ?? false,
      isItemLevel: row.isItemLevel ?? false,
      targetCustomers: text(row.targetCustomers),
      restaurantSharePct: pct(row.restaurantSharePct),
      ordersDelivered: row.ordersDelivered ?? null,
      ordersAll: row.ordersAll ?? null,
      subtotalDeliveredPaise: row.subtotalDeliveredPaise ?? null,
      promoDiscountPaise: promo,
      otherDiscountPaise: other,
      gmvPaise: row.gmvPaise ?? null,
      effectiveDiscountPct: pct(row.effectiveDiscountPct),
      // The owner offers list reads these three.
      orders: zomato ? (row.ordersDelivered ?? null) : (row.ordersAll ?? null),
      // Zomato's "Discount given" is promo only; other discount stays in its own column.
      discountPaise: zomato ? promo : (row.discountPaise ?? null),
      salesPaise: zomato ? (row.subtotalDeliveredPaise ?? null) : (row.gmvPaise ?? null),
      source,
    };
    return {
      key: [
        values.channel,
        values.offerKey,
        values.validity,
        values.targetCustomers ?? "",
        values.instance,
      ].join("\u0000"),
      values,
      data: {
        ...values,
        periodStart: day(envelope.periodStart),
        periodEnd: day(envelope.periodEnd),
      },
    };
  });
  assertUniqueKeys(planned);
  return planned;
}

function planOfferDailyRows(
  rows: Array<Record<string, unknown>>,
  envelope: EnvelopeLike,
): PlannedRow[] {
  const parsed = parseRows<StagedOfferDailyRow>(rows, StagedOfferDailyRowSchema);
  const source = stagedOfferSource(envelope.platform);
  const planned = parsed.map((row) => {
    if (row.platform !== envelope.platform) {
      fail("invalid_rows", 422, "A row's platform does not match the file.");
    }
    const values = {
      date: row.date,
      channel: text(row.channel) ?? "",
      offerKey: row.offerKey,
      campaignId: text(row.campaignId),
      ordersDelivered: row.ordersDelivered ?? null,
      ordersAll: row.ordersAll ?? null,
      subtotalDeliveredPaise: row.subtotalDeliveredPaise ?? row.itemTotalDeliveredPaise ?? null,
      promoDiscountPaise: row.promoDiscountPaise ?? null,
      otherDiscountPaise: row.otherDiscountPaise ?? null,
      restaurantDiscountPaise: row.restaurantDiscountPaise ?? null,
      source,
    };
    const { date, ...rest } = values;
    return {
      key: [date, values.channel, values.offerKey].join("\u0000"),
      values: rest,
      data: {
        ...rest,
        date: day(date),
        cycleStart: day(envelope.periodStart),
        cycleEnd: day(envelope.periodEnd),
      },
    };
  });
  assertUniqueKeys(planned);
  return planned;
}

function assertDayInFile(date: string, envelope: EnvelopeLike): void {
  if (date < envelope.periodStart || date >= envelope.periodEnd) {
    fail("invalid_rows", 422, "A row's date is outside the file's period.");
  }
}

function planAdsRows(rows: Array<Record<string, unknown>>, envelope: EnvelopeLike): PlannedRow[] {
  if (envelope.platform !== "zomato") {
    fail("invalid_rows", 422, "Ads portal files are Zomato only.");
  }
  const parsed = parseRows<StagedAdsDailyRow>(rows, StagedAdsDailyRowSchema);
  const planned = parsed.map((row) => {
    assertDayInFile(row.date, envelope);
    const values = {
      definition: row.definition,
      adSpendPaise: row.adSpendPaise ?? null,
      adSalesPaise: row.adSalesPaise ?? null,
      totalSalesPaise: row.totalSalesPaise ?? null,
      adOrders: row.adOrders ?? null,
      impressions: row.impressions ?? null,
      menuVisits: row.menuVisits ?? null,
      totalOrders: row.totalOrders ?? null,
      roi: pct(row.roi),
      adOrdersPct: pct(row.adOrdersPct),
      deliveryPct: pct(row.deliveryPct),
      productIds: text(row.productIds),
      source: text(row.source) ?? "zomato_ads_portal",
    };
    return {
      key: [row.date, values.definition].join("\u0000"),
      values,
      data: { ...values, date: day(row.date) },
    };
  });
  assertUniqueKeys(planned);
  return planned;
}

function planItemRows(rows: Array<Record<string, unknown>>, envelope: EnvelopeLike): PlannedRow[] {
  if (envelope.platform !== "zomato") {
    fail("invalid_rows", 422, "Item sales files are Zomato only.");
  }
  const parsed = parseRows<StagedItemDailyRow>(rows, StagedItemDailyRowSchema);
  const planned = parsed.map((row) => {
    assertDayInFile(row.date, envelope);
    const rating = row.itemRating == null || row.itemRating <= 0 ? null : row.itemRating;
    const values = {
      itemName: row.itemName.trim(),
      category: text(row.category) ?? "",
      subcategory: text(row.subcategory) ?? "",
      qtySold: row.qtySold ?? null,
      unitPricePaise: row.unitPricePaise ?? null,
      ordersWithItem: row.ordersWithItem ?? null,
      qtyPerOrder: pct(row.qtyPerOrder),
      // 0.00 in the file means no rating that day.
      itemRating: rating == null ? null : Number(rating.toFixed(2)),
      source: text(row.source) ?? "zomato_item_sales_report",
    };
    return {
      key: [row.date, values.itemName, values.category, values.subcategory].join("\u0000"),
      values,
      data: { ...values, date: day(row.date) },
    };
  });
  assertUniqueKeys(planned);
  return planned;
}

function planPayoutEstimateRows(
  rows: Array<Record<string, unknown>>,
  envelope: EnvelopeLike,
): PlannedRow[] {
  if (envelope.platform !== "swiggy") {
    fail("invalid_rows", 422, "Payout estimate files are Swiggy only.");
  }
  const parsed = parseRows<StagedPayoutEstimateRow>(rows, StagedPayoutEstimateRowSchema);
  const planned = parsed.map((row) => {
    // The snapshot day is the file's period (periodEnd = asOf + 1, exclusive).
    assertDayInFile(row.asOf, envelope);
    if (row.weekEnd < row.weekStart) {
      fail("invalid_rows", 422, "A row's weekEnd is before its weekStart.");
    }
    const values = {
      weekEnd: row.weekEnd,
      expectedPayoutDate: row.expectedPayoutDate ?? null,
      payoutId: text(row.payoutId),
      orders: row.orders ?? null,
      unresolvedOrders: row.unresolvedOrders ?? null,
      netPayoutPaise: row.netPayoutPaise ?? null,
      status: text(row.status),
      statusMessage: text(row.statusMessage),
      isEstimate: true,
      source: text(row.source) ?? "swiggy_payout_details",
    };
    return {
      key: [row.asOf, row.channel, row.weekStart].join("\u0000"),
      values,
      data: {
        ...values,
        asOf: day(row.asOf),
        channel: row.channel,
        weekStart: day(row.weekStart),
        weekEnd: day(row.weekEnd),
        expectedPayoutDate: row.expectedPayoutDate ? day(row.expectedPayoutDate) : null,
      },
    };
  });
  assertUniqueKeys(planned);
  return planned;
}

interface WriteCounts {
  written: number;
  superseded: number;
  unchanged: number;
  overlap?: OverlapFlag | null;
}

function diff(
  stored: Array<Record<string, unknown> & { id: string }>,
  keyOf: (row: Record<string, unknown>) => string,
  planned: PlannedRow[],
): { supersedeIds: string[]; inserts: PlannedRow[]; unchanged: number } {
  const current = new Map<string, Record<string, unknown> & { id: string }>();
  const supersedeIds: string[] = [];
  for (const row of stored) {
    const key = keyOf(row);
    if (current.has(key)) supersedeIds.push(row.id);
    else current.set(key, row);
  }
  const inserts: PlannedRow[] = [];
  let unchanged = 0;
  const kept = new Set<string>();
  for (const row of planned) {
    const existing = current.get(row.key);
    if (existing && sameValues(existing, row.values)) {
      unchanged += 1;
      kept.add(row.key);
      continue;
    }
    inserts.push(row);
  }
  // Changed rows and rows the new file no longer has are both superseded.
  for (const [key, row] of current) if (!kept.has(key)) supersedeIds.push(row.id);
  return { supersedeIds, inserts, unchanged };
}

async function writeOfferRows(
  tx: Tx,
  envelope: EnvelopeLike,
  planned: PlannedRow[],
  common: Record<string, unknown>,
  at: Date,
): Promise<WriteCounts> {
  const stored = await tx.offerCampaignRow.findMany({
    where: {
      outletId: common.outletId as string,
      platform: envelope.platform,
      periodStart: day(envelope.periodStart),
      periodEnd: day(envelope.periodEnd),
      source: stagedOfferSource(envelope.platform),
      supersededAt: null,
    },
  });
  const plan = diff(
    stored,
    (row) =>
      [row.channel, row.offerKey, row.validity, row.targetCustomers ?? "", row.instance].join(
        "\u0000",
      ),
    planned,
  );
  if (plan.supersedeIds.length > 0) {
    await tx.offerCampaignRow.updateMany({
      where: { id: { in: plan.supersedeIds } },
      data: { supersededAt: at },
    });
  }
  if (plan.inserts.length > 0) {
    await tx.offerCampaignRow.createMany({
      data: plan.inserts.map(
        (row) => ({ ...common, ...row.data }) as Prisma.OfferCampaignRowCreateManyInput,
      ),
    });
  }
  return {
    written: plan.inserts.length,
    superseded: plan.supersedeIds.length,
    unchanged: plan.unchanged,
  };
}

/**
 * Daily totals have exactly one source per outlet, platform and day. When two
 * payout cycles overlap (a Swiggy weekly annexure inside a month annexure),
 * the shorter cycle owns its days: a longer file never adds rows to them, and
 * a shorter file that arrives later supersedes the longer file's rows on the
 * days it has (history kept). Cycles that only follow each other still add up
 * (one order date can be split over two settlements).
 */
async function writeOfferDailyRows(
  tx: Tx,
  envelope: EnvelopeLike,
  allPlanned: PlannedRow[],
  common: Record<string, unknown>,
  at: Date,
): Promise<WriteCounts> {
  const cycleStart = day(envelope.periodStart);
  const cycleEnd = day(envelope.periodEnd);
  const length = cycleEnd.getTime() - cycleStart.getTime();
  const plannedDates = [...new Set(allPlanned.map((row) => dayText(row.data.date as Date)))];
  const others =
    plannedDates.length === 0
      ? []
      : await tx.offerDailyRow.findMany({
          where: {
            outletId: common.outletId as string,
            platform: envelope.platform,
            supersededAt: null,
            date: { in: plannedDates.map(day) },
            cycleStart: { lt: cycleEnd },
            cycleEnd: { gt: cycleStart },
            NOT: { cycleStart, cycleEnd },
          },
          select: { id: true, date: true, cycleStart: true, cycleEnd: true },
        });
  const shortest = new Map<string, number>();
  for (const row of others) {
    const date = dayText(row.date);
    const span = row.cycleEnd.getTime() - row.cycleStart.getTime();
    shortest.set(date, Math.min(shortest.get(date) ?? Number.POSITIVE_INFINITY, span));
  }
  // An equal-length cycle that is already stored wins too: the first source stays.
  const ownedElsewhere = new Set(
    [...shortest].filter(([, span]) => span <= length).map(([date]) => date),
  );
  const planned = allPlanned.filter((row) => !ownedElsewhere.has(dayText(row.data.date as Date)));
  const takeOver = new Set(
    plannedDates.filter((date) => shortest.has(date) && !ownedElsewhere.has(date)),
  );
  const takeOverIds = others.filter((row) => takeOver.has(dayText(row.date))).map((row) => row.id);
  const stored = await tx.offerDailyRow.findMany({
    where: {
      outletId: common.outletId as string,
      platform: envelope.platform,
      cycleStart,
      cycleEnd,
      supersededAt: null,
    },
  });
  const plan = diff(
    stored,
    (row) => [dayText(row.date as Date), row.channel, row.offerKey].join("\u0000"),
    planned,
  );
  const supersedeIds = [...plan.supersedeIds, ...takeOverIds];
  if (supersedeIds.length > 0) {
    await tx.offerDailyRow.updateMany({
      where: { id: { in: supersedeIds } },
      data: { supersededAt: at },
    });
  }
  if (plan.inserts.length > 0) {
    await tx.offerDailyRow.createMany({
      data: plan.inserts.map(
        (row) => ({ ...common, ...row.data }) as Prisma.OfferDailyRowCreateManyInput,
      ),
    });
  }
  const skippedRows = allPlanned.length - planned.length;
  const overlap: OverlapFlag | null =
    skippedRows > 0 || takeOverIds.length > 0
      ? {
          skippedDays: [...ownedElsewhere].sort(),
          skippedRows,
          supersededRows: takeOverIds.length,
          supersededDays: [...takeOver].sort(),
        }
      : null;
  return {
    written: plan.inserts.length,
    superseded: supersedeIds.length,
    unchanged: plan.unchanged,
    overlap,
  };
}

/** Ads days are superseded only for the dates the new file has: a day the portal did not offer is not a vanished row. */
async function writeAdsRows(
  tx: Tx,
  envelope: EnvelopeLike,
  planned: PlannedRow[],
  common: Record<string, unknown>,
  at: Date,
): Promise<WriteCounts> {
  const dates = [...new Set(planned.map((row) => dayText(row.data.date as Date)))].map(day);
  const stored =
    dates.length === 0
      ? []
      : await tx.adsPortalDaily.findMany({
          where: {
            outletId: common.outletId as string,
            platform: envelope.platform,
            date: { in: dates },
            supersededAt: null,
          },
        });
  const plan = diff(
    stored,
    (row) => [dayText(row.date as Date), row.definition].join("\u0000"),
    planned,
  );
  if (plan.supersedeIds.length > 0) {
    await tx.adsPortalDaily.updateMany({
      where: { id: { in: plan.supersedeIds } },
      data: { supersededAt: at },
    });
  }
  if (plan.inserts.length > 0) {
    await tx.adsPortalDaily.createMany({
      data: plan.inserts.map(
        (row) => ({ ...common, ...row.data }) as Prisma.AdsPortalDailyCreateManyInput,
      ),
    });
  }
  return {
    written: plan.inserts.length,
    superseded: plan.supersedeIds.length,
    unchanged: plan.unchanged,
  };
}

/** The item file covers every day of its period: an item missing on a day sold 0, so its old row is superseded. */
async function writeItemRows(
  tx: Tx,
  envelope: EnvelopeLike,
  planned: PlannedRow[],
  common: Record<string, unknown>,
  at: Date,
): Promise<WriteCounts> {
  const stored = await tx.itemDailySale.findMany({
    where: {
      outletId: common.outletId as string,
      platform: envelope.platform,
      date: { gte: day(envelope.periodStart), lt: day(envelope.periodEnd) },
      supersededAt: null,
    },
  });
  const plan = diff(
    stored,
    (row) =>
      [dayText(row.date as Date), row.itemName, row.category, row.subcategory].join("\u0000"),
    planned,
  );
  if (plan.supersedeIds.length > 0) {
    await tx.itemDailySale.updateMany({
      where: { id: { in: plan.supersedeIds } },
      data: { supersededAt: at },
    });
  }
  if (plan.inserts.length > 0) {
    await tx.itemDailySale.createMany({
      data: plan.inserts.map(
        (row) => ({ ...common, ...row.data }) as Prisma.ItemDailySaleCreateManyInput,
      ),
    });
  }
  return {
    written: plan.inserts.length,
    superseded: plan.supersedeIds.length,
    unchanged: plan.unchanged,
  };
}

/**
 * An estimate file is a snapshot of one asOf day. A re-sent file for that day
 * supersedes the day's old rows (including rows it no longer has); other days'
 * snapshots stay as history. Nothing is deleted.
 */
async function writePayoutEstimateRows(
  tx: Tx,
  envelope: EnvelopeLike,
  planned: PlannedRow[],
  common: Record<string, unknown>,
  at: Date,
): Promise<WriteCounts> {
  const stored = (
    await tx.payoutEstimate.findMany({
      where: {
        outletId: common.outletId as string,
        platform: envelope.platform,
        asOf: { gte: day(envelope.periodStart), lt: day(envelope.periodEnd) },
        supersededAt: null,
      },
    })
  ).map((row) => ({
    ...row,
    weekEnd: dayText(row.weekEnd),
    expectedPayoutDate: row.expectedPayoutDate ? dayText(row.expectedPayoutDate) : null,
  }));
  const plan = diff(
    stored,
    (row) =>
      [dayText(row.asOf as Date), row.channel, dayText(row.weekStart as Date)].join("\u0000"),
    planned,
  );
  if (plan.supersedeIds.length > 0) {
    await tx.payoutEstimate.updateMany({
      where: { id: { in: plan.supersedeIds } },
      data: { supersededAt: at },
    });
  }
  if (plan.inserts.length > 0) {
    await tx.payoutEstimate.createMany({
      data: plan.inserts.map(
        (row) => ({ ...common, ...row.data }) as Prisma.PayoutEstimateCreateManyInput,
      ),
    });
  }
  return {
    written: plan.inserts.length,
    superseded: plan.supersedeIds.length,
    unchanged: plan.unchanged,
  };
}

/**
 * Marks each day the file covered. The state comes from the current stored
 * rows, so another cycle's rows for the same day are never hidden as zero.
 */
async function writeCoverage(
  tx: Tx,
  scope: RestaurantScope,
  envelope: EnvelopeLike & { outletId: string },
  report: StagingReport,
  importId: string,
  planned: PlannedRow[],
): Promise<IngestStagingResult["coverage"]> {
  // Ads: only the days the portal returned are covered. A day it did not
  // offer (not out yet, before ads started) stays without a mark: no data.
  const dates =
    report === "ads_daily"
      ? new Set<string>()
      : new Set(civilDays(envelope.periodStart, envelope.periodEnd));
  if (report === "offers_daily" || report === "ads_daily") {
    for (const row of planned) dates.add(dayText(row.data.date as Date));
  }
  const withRows = new Set<string>();
  if (report === "ads_daily") {
    for (const date of dates) withRows.add(date);
  } else if (report === "payout_estimate") {
    const rows = await tx.payoutEstimate.findMany({
      where: {
        outletId: envelope.outletId,
        platform: envelope.platform,
        supersededAt: null,
        asOf: { in: [...dates].map(day) },
      },
      select: { asOf: true },
      distinct: ["asOf"],
    });
    for (const row of rows) withRows.add(dayText(row.asOf));
  } else if (report === "items_daily") {
    const rows = await tx.itemDailySale.findMany({
      where: {
        outletId: envelope.outletId,
        platform: envelope.platform,
        supersededAt: null,
        date: { in: [...dates].map(day) },
      },
      select: { date: true },
      distinct: ["date"],
    });
    for (const row of rows) withRows.add(dayText(row.date));
  } else if (report === "offers_daily") {
    const rows = await tx.offerDailyRow.findMany({
      where: {
        outletId: envelope.outletId,
        platform: envelope.platform,
        supersededAt: null,
        date: { in: [...dates].map(day) },
      },
      select: { date: true },
      distinct: ["date"],
    });
    for (const row of rows) withRows.add(dayText(row.date));
  } else {
    const rows = await tx.offerCampaignRow.findMany({
      where: {
        outletId: envelope.outletId,
        platform: envelope.platform,
        source: stagedOfferSource(envelope.platform),
        supersededAt: null,
        periodStart: { lt: day(envelope.periodEnd) },
        periodEnd: { gt: day(envelope.periodStart) },
      },
      select: { periodStart: true, periodEnd: true },
    });
    for (const row of rows) {
      for (const date of civilDays(dayText(row.periodStart), dayText(row.periodEnd))) {
        withRows.add(date);
      }
    }
  }
  let hasRows = 0;
  for (const date of [...dates].sort()) {
    const status = withRows.has(date) ? "has_rows" : "empty_confirmed";
    if (status === "has_rows") hasRows += 1;
    await tx.stagingCoverageDay.upsert({
      where: {
        outletId_platform_report_date: {
          outletId: envelope.outletId,
          platform: envelope.platform,
          report,
          date: day(date),
        },
      },
      create: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: envelope.outletId,
        platform: envelope.platform,
        report,
        date: day(date),
        status,
        stagingImportId: importId,
      },
      update: { status, stagingImportId: importId },
    });
  }
  return { days: dates.size, hasRows, emptyConfirmed: dates.size - hasRows };
}

/** Coverage rows for a report and range, for the shared `coverageForRange` helper. */
export async function readStagingCoverage(
  db: PrismaClient,
  scope: RestaurantScope,
  input: { outletId: string; platform: string; report: StagingReport; from: string; to: string },
): Promise<Array<{ date: string; status: "has_rows" | "empty_confirmed" }>> {
  const rows = await db.stagingCoverageDay.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: input.outletId,
      platform: input.platform,
      report: input.report,
      date: { gte: day(input.from), lt: day(input.to) },
    },
    orderBy: { date: "asc" },
    select: { date: true, status: true },
  });
  return rows.map((row) => ({
    date: dayText(row.date),
    status: row.status === "has_rows" ? "has_rows" : "empty_confirmed",
  }));
}
