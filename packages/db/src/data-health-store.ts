import type { DataHealthPlatform, DataHealthStatus } from "@rakazo/contracts";
import { clampedDays, dayHealth } from "@rakazo/contracts";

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
