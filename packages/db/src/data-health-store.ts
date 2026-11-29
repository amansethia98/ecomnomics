import type { DataHealthPlatform, DataHealthStatus } from "@rakazo/contracts";
import {
  clampedDays,
  dayHealth,
  daysBetween,
  indiaCivilDate,
  utcMidnight,
} from "@rakazo/contracts";

export interface DataHealthRecord {
  restaurantId: string;
  spaceId: string;
  outletId: string;
  platform: DataHealthPlatform;
  date: string;
  status: DataHealthStatus;
  lagBanner: boolean;
  fetchId: string | null;
  previousFetchId: string | null;
}

export interface DataHealthWriter {
  get(
    outletId: string,
    platform: DataHealthPlatform,
    date: string,
  ): Promise<DataHealthRecord | null>;
  upsert(record: DataHealthRecord): Promise<void>;
}

function withScope(
  scope: Pick<DataHealthRecord, "restaurantId" | "spaceId" | "outletId" | "platform">,
  date: string,
  status: DataHealthStatus,
  lagBanner: boolean,
  fetchId: string | null,
  previousFetchId: string | null,
): DataHealthRecord {
  return { ...scope, date, status, lagBanner, fetchId, previousFetchId };
}

/**
 * First store of a day is fresh. A later file for the same day is restated.
 * Does not overwrite a stored day as late or missing.
 */
export async function recordStoredDays(
  writer: DataHealthWriter,
  scope: Pick<DataHealthRecord, "restaurantId" | "spaceId" | "outletId" | "platform">,
  dates: readonly string[],
  fetchId: string,
  storedAt: string,
  asOf: string,
): Promise<DataHealthRecord[]> {
  const out: DataHealthRecord[] = [];
  for (const date of dates) {
    const existing = await writer.get(scope.outletId, scope.platform, date);
    const stores = existing?.fetchId
      ? [
          { fetchId: existing.fetchId, storedAt: existing.fetchId === fetchId ? storedAt : "" },
          ...(existing.fetchId === fetchId ? [] : [{ fetchId, storedAt }]),
        ]
      : [{ fetchId, storedAt }];
    const health = dayHealth({ date, platform: scope.platform, stores }, asOf);
    const record = withScope(
      scope,
      date,
      health.status,
      health.lagBanner,
      fetchId,
      existing?.fetchId && existing.fetchId !== fetchId
        ? existing.fetchId
        : (existing?.previousFetchId ?? null),
    );
    await writer.upsert(record);
    out.push(record);
  }
  return out;
}

/** Days requested but past the effective period end are late, not zero. */
export async function recordClampedDays(
  writer: DataHealthWriter,
  scope: Pick<DataHealthRecord, "restaurantId" | "spaceId" | "outletId" | "platform">,
  requestedStart: string,
  requestedEnd: string,
  effectiveEnd: string,
  asOf: string,
): Promise<DataHealthRecord[]> {
  const out: DataHealthRecord[] = [];
  for (const date of clampedDays(requestedStart, requestedEnd, effectiveEnd)) {
    const existing = await writer.get(scope.outletId, scope.platform, date);
    if (existing && (existing.status === "fresh" || existing.status === "restated")) continue;
    const health = dayHealth(
      { date, platform: scope.platform, stores: [], clampedOff: true },
      asOf,
    );
    const record = withScope(
      scope,
      date,
      health.status,
      health.lagBanner,
      existing?.fetchId ?? null,
      existing?.previousFetchId ?? null,
    );
    await writer.upsert(record);
    out.push(record);
  }
  return out;
}

/**
 * Unstored days in [start, end) that are not already late/fresh/restated
 * become missing. A missing day is never written as a numeric zero.
 */
export async function fillMissingDays(
  writer: DataHealthWriter,
  scope: Pick<DataHealthRecord, "restaurantId" | "spaceId" | "outletId" | "platform">,
  dates: readonly string[],
  asOf: string,
): Promise<DataHealthRecord[]> {
  const out: DataHealthRecord[] = [];
  for (const date of dates) {
    const existing = await writer.get(scope.outletId, scope.platform, date);
    if (existing && existing.status !== "missing") continue;
    const health = dayHealth({ date, platform: scope.platform, stores: [] }, asOf);
    if (health.status !== "missing" && health.status !== "late") continue;
    const record = withScope(
      scope,
      date,
      health.status,
      health.lagBanner,
      null,
      existing?.previousFetchId ?? null,
    );
    await writer.upsert(record);
    out.push(record);
  }
  return out;
}

export interface IngestHealthWindow {
  restaurantId: string;
  spaceId: string;
  outletId: string;
  platform: DataHealthPlatform;
  report: "daily" | "weekly" | "monthly" | "payout";
  requestedStart: string;
  requestedEnd: string;
  observedPeriods: readonly { start: string; end: string }[];
  fetchId: string;
  storedAt: string;
  asOf: string;
}

/**
 * Writes data_health_days when a daily business file is stored. A first store
 * is fresh, a later file for the same day is restated, and days clamped off
 * the partner page (Swiggy's lag) are late, not zero. Weekly and monthly
 * files do not overwrite daily health, just as they do not overwrite daily facts.
 */
export async function writeDataHealthForIngest(
  writer: DataHealthWriter,
  input: IngestHealthWindow,
): Promise<DataHealthRecord[]> {
  if (input.report !== "daily") return [];
  const scope = {
    restaurantId: input.restaurantId,
    spaceId: input.spaceId,
    outletId: input.outletId,
    platform: input.platform,
  };
  const storedDates = [...new Set(input.observedPeriods.map((period) => period.start))].sort();
  let effectiveEnd = input.requestedStart;
  for (const period of input.observedPeriods) {
    if (period.end > effectiveEnd) effectiveEnd = period.end;
  }
  const stored = await recordStoredDays(
    writer,
    scope,
    storedDates,
    input.fetchId,
    input.storedAt,
    input.asOf,
  );
  const late = await recordClampedDays(
    writer,
    scope,
    input.requestedStart,
    input.requestedEnd,
    effectiveEnd,
    input.asOf,
  );
  const clamped = new Set(clampedDays(input.requestedStart, input.requestedEnd, effectiveEnd));
  const storedSet = new Set(storedDates);
  const missingDates = daysBetween(input.requestedStart, input.requestedEnd).filter(
    (date) => !storedSet.has(date) && !clamped.has(date),
  );
  const missing = await fillMissingDays(writer, scope, missingDates, input.asOf);
  return [...stored, ...late, ...missing];
}

interface StoredHealthRow {
  id: string;
  restaurantId: string;
  spaceId: string;
  outletId: string;
  platform: string;
  date: Date;
  status: string;
  lagBanner: boolean;
  fetchId: string | null;
  previousFetchId: string | null;
}

export interface DataHealthDb {
  dataHealthDay: {
    findFirst(args: {
      where: { outletId: string; platform: string; date: Date };
    }): Promise<StoredHealthRow | null>;
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  };
}

function toRecord(row: StoredHealthRow): DataHealthRecord {
  return {
    restaurantId: row.restaurantId,
    spaceId: row.spaceId,
    outletId: row.outletId,
    platform: row.platform === "swiggy" ? "swiggy" : "zomato",
    date: indiaCivilDate(row.date),
    status: row.status as DataHealthStatus,
    lagBanner: row.lagBanner,
    fetchId: row.fetchId,
    previousFetchId: row.previousFetchId,
  };
}

/** Prisma-backed writer used by the live file-store ingest. */
export function prismaDataHealthWriter(db: DataHealthDb): DataHealthWriter {
  return {
    async get(outletId, platform, date) {
      const row = await db.dataHealthDay.findFirst({
        where: { outletId, platform, date: utcMidnight(date) },
      });
      return row ? toRecord(row) : null;
    },
    async upsert(record) {
      const date = utcMidnight(record.date);
      const existing = await db.dataHealthDay.findFirst({
        where: { outletId: record.outletId, platform: record.platform, date },
      });
      const data = {
        restaurantId: record.restaurantId,
        spaceId: record.spaceId,
        outletId: record.outletId,
        platform: record.platform,
        date,
        status: record.status,
        lagBanner: record.lagBanner,
        fetchId: record.fetchId,
        previousFetchId: record.previousFetchId,
      };
      if (existing) {
        await db.dataHealthDay.update({
          where: { id: existing.id },
          data: {
            status: record.status,
            lagBanner: record.lagBanner,
            fetchId: record.fetchId,
            previousFetchId: record.previousFetchId,
          },
        });
        return;
      }
      await db.dataHealthDay.create({ data });
    },
  };
}
