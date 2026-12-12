import { funnelGapLines, indiaCivilDate, ownerViewFromRestaurant } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import type { LabelRejectMode } from "./metric-label-admin.js";
import {
  addLabelAlias,
  approveLabelFinding,
  listLabelFindings,
  listMetricLabels,
  listUnknownLabels,
  readLabelFinding,
  rejectLabelFinding,
  resolveLayoutFinding,
  retireLabelAlias,
} from "./metric-label-admin.js";
import { runAsPlatformAdmin } from "./row-security.js";

export interface PlatformAdminAudit {
  adminUserId: string;
  action: string;
  restaurantId: string | null;
  target: string;
  ip: string | null;
}

export interface PlatformAdminRestaurant {
  restaurantId: string;
  spaceId: string;
  name: string;
  timezone: string;
  outlets: Array<{
    outletId: string;
    name: string;
    city: string;
    active: boolean;
    zomato: { resId: string; commissionPct: number | null } | null;
    swiggy: { rid: string; commissionPct: number | null } | null;
  }>;
  fetches: Array<{
    createdAt: string;
    platform: string;
    status: string;
    runId: string;
    attemptCount: number;
    periodStart: string;
    outletName: string;
    reportKind: string;
  }>;
  reports: Array<{ kind: string | null; on: string; createdAt?: string }>;
  quality: string[];
  jobRuns: Array<{
    runId: string;
    skill: string;
    outletId: string | null;
    status: string;
    startedAt: string;
    endedAt: string | null;
    costPaise: number | null;
    costUsdMicros: number | null;
    fxRate: number | null;
    model: string | null;
  }>;
  /** Every fetch-job run this restaurant has ever had, not just the newest few. */
  fetchRunCount?: number;
  /** Each app's newest stored daily-report day (the days the Overview chip reads). Null when an app has none. */
  dailyThrough?: { zomato: string | null; swiggy: string | null };
  /** The newest stored daily-report day per outlet and app. */
  storedDays?: Array<{ outlet: string; platform: string; day: string | null }>;
  fetchRuns: Array<{
    runId: string;
    kind: string;
    manual: boolean;
    machine: string | null;
    scheduledFor: string | null;
    startedAt: string;
    endedAt: string | null;
    status: string;
    error: string | null;
    steps: Array<{
      outletName: string | null;
      platform: string;
      dataType: string;
      periodStart: string | null;
      periodEnd: string | null;
      method: string;
      status: string;
      seconds: number | null;
      attempts: number;
      error: string | null;
    }>;
  }>;
}

function asNumber(value: { toString(): string } | null | undefined): number | null {
  if (value == null) return null;
  return Number(value.toString());
}

type OutletRow = {
  id: string;
  name: string;
  city: string;
  active: boolean;
  zomatoResId: string | null;
  zomatoCommissionPct: { toString(): string } | null;
  swiggyRid: string | null;
  swiggyCommissionPct: { toString(): string } | null;
};

type JobRow = {
  runId: string;
  skill: string;
  outletId: string | null;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
  costPaise: number | null;
  costUsdMicros: bigint | null;
  fxRate: { toString(): string } | null;
  model: string | null;
};

type FetchRunRow = {
  runId: string;
  kind: string;
  manual: boolean;
  machine: string | null;
  scheduledFor: Date | null;
  startedAt: Date;
  endedAt: Date | null;
  status: string;
  error: string | null;
  steps: Array<{
    outletId: string | null;
    platform: string;
    dataType: string;
    periodStart: Date | null;
    periodEnd: Date | null;
    method: string;
    status: string;
    seconds: number | null;
    attempts: number;
    error: string | null;
  }>;
};

function present(row: {
  id: string;
  spaceId: string;
  name: string;
  timezone: string;
  outlets: OutletRow[];
  jobRuns: JobRow[];
  fetchRuns: FetchRunRow[];
  _count?: { fetchRuns: number };
  fetches: Array<{
    createdAt: Date;
    platform: string;
    status: string;
    runId: string;
    attemptCount: number;
    requestedPeriodStart: Date;
    reportKind: string;
    outlet: { name: string };
  }>;
  reports: Array<{ kind: string | null; businessDate: Date | null; createdAt: Date }>;
  quality?: string[];
  dailyThrough?: { zomato: string | null; swiggy: string | null };
  storedDays?: Array<{ outlet: string; platform: string; day: string | null }>;
}): PlatformAdminRestaurant {
  return {
    restaurantId: row.id,
    spaceId: row.spaceId,
    name: row.name,
    timezone: row.timezone,
    outlets: row.outlets.map((outlet) => ({
      outletId: outlet.id,
      name: outlet.name,
      city: outlet.city,
      active: outlet.active,
      zomato: outlet.zomatoResId
        ? { resId: outlet.zomatoResId, commissionPct: asNumber(outlet.zomatoCommissionPct) }
        : null,
      swiggy: outlet.swiggyRid
        ? { rid: outlet.swiggyRid, commissionPct: asNumber(outlet.swiggyCommissionPct) }
        : null,
    })),
    fetches: row.fetches.map((fetch) => ({
      createdAt: fetch.createdAt.toISOString(),
      platform: fetch.platform,
      status: fetch.status,
      runId: fetch.runId,
      attemptCount: fetch.attemptCount,
      periodStart: indiaCivilDate(fetch.requestedPeriodStart),
      outletName: fetch.outlet.name,
      reportKind: fetch.reportKind,
    })),
    reports: row.reports.map((report) => ({
      kind: report.kind,
      on: indiaCivilDate(report.createdAt),
      createdAt: report.createdAt.toISOString(),
    })),
    quality: row.quality ?? [],
    jobRuns: row.jobRuns.map((job) => ({
      runId: job.runId,
      skill: job.skill,
      outletId: job.outletId,
      status: job.status,
      startedAt: job.startedAt.toISOString(),
      endedAt: job.endedAt?.toISOString() ?? null,
      costPaise: job.costPaise,
      costUsdMicros: job.costUsdMicros == null ? null : Number(job.costUsdMicros),
      fxRate: asNumber(job.fxRate),
      model: job.model,
    })),
    fetchRunCount: row._count?.fetchRuns ?? row.fetchRuns.length,
    ...(row.dailyThrough ? { dailyThrough: row.dailyThrough } : {}),
    ...(row.storedDays ? { storedDays: row.storedDays } : {}),
    fetchRuns: row.fetchRuns.map((run) => ({
      runId: run.runId,
      kind: run.kind,
      manual: run.manual,
      machine: run.machine,
      scheduledFor: run.scheduledFor?.toISOString() ?? null,
      startedAt: run.startedAt.toISOString(),
      endedAt: run.endedAt?.toISOString() ?? null,
      status: run.status,
      error: run.error,
      steps: run.steps.map((step) => ({
        outletName: step.outletId
          ? (row.outlets.find((outlet) => outlet.id === step.outletId)?.name ?? null)
          : null,
        platform: step.platform,
        dataType: step.dataType,
        periodStart: step.periodStart ? indiaCivilDate(step.periodStart) : null,
        periodEnd: step.periodEnd ? indiaCivilDate(step.periodEnd) : null,
        method: step.method,
        status: step.status,
        seconds: step.seconds,
        attempts: step.attempts,
        error: step.error,
      })),
    })),
  };
}

const restaurantSelect = {
  id: true,
  _count: { select: { fetchRuns: true } },
  spaceId: true,
  name: true,
  timezone: true,
  outlets: {
    orderBy: { name: "asc" as const },
    select: {
      id: true,
      name: true,
      city: true,
      active: true,
      zomatoResId: true,
      zomatoCommissionPct: true,
      swiggyRid: true,
      swiggyCommissionPct: true,
    },
  },
  fetches: {
    orderBy: { createdAt: "desc" as const },
    take: 40,
    select: {
      createdAt: true,
      platform: true,
      status: true,
      runId: true,
      attemptCount: true,
      requestedPeriodStart: true,
      reportKind: true,
      outlet: { select: { name: true } },
    },
  },
  reports: {
    orderBy: { createdAt: "desc" as const },
    take: 8,
    select: { kind: true, businessDate: true, createdAt: true },
  },
  jobRuns: {
    orderBy: { startedAt: "desc" as const },
    take: 20,
    select: {
      runId: true,
      skill: true,
      outletId: true,
      status: true,
      startedAt: true,
      endedAt: true,
      costPaise: true,
      costUsdMicros: true,
      fxRate: true,
      model: true,
    },
  },
  fetchRuns: {
    orderBy: { startedAt: "desc" as const },
    // Platform health counts how long an app has been blocked from these, so keep about two weeks of nights.
    take: 30,
    select: {
      runId: true,
      kind: true,
      manual: true,
      machine: true,
      scheduledFor: true,
      startedAt: true,
      endedAt: true,
      status: true,
      error: true,
      steps: {
        orderBy: { position: "asc" as const },
        select: {
          outletId: true,
          platform: true,
          dataType: true,
          periodStart: true,
          periodEnd: true,
          method: true,
          status: true,
          seconds: true,
          attempts: true,
          error: true,
        },
      },
    },
  },
};

/**
 * Reads through the platform-admin connection. The select list has no token
 * hashes, secrets, passwords, report files, or job error text.
 */
async function qualityByRestaurant(
  db: PrismaClient,
  restaurantIds: string[],
): Promise<Map<string, string[]>> {
  if (restaurantIds.length === 0) return new Map();
  const since = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000);
  const values = await db.metricValue.findMany({
    where: {
      restaurantId: { in: restaurantIds },
      key: { in: ["cart_builds", "placed_orders", "swiggy_funnel_orders"] },
      state: "ok",
      supersededAt: null,
      granularity: "day",
      periodStart: { gte: since },
    },
    select: { restaurantId: true, platform: true, key: true, value: true, periodStart: true },
    take: 500,
  });
  const grouped = new Map<
    string,
    Array<{
      from: string;
      grain: "day";
      platform: "zomato" | "swiggy";
      key: string;
      value: number | null;
      state: "ok";
    }>
  >();
  for (const row of values) {
    const platform = row.platform === "swiggy" ? "swiggy" : "zomato";
    const list = grouped.get(row.restaurantId) ?? [];
    list.push({
      from: indiaCivilDate(row.periodStart),
      grain: "day",
      platform,
      key: row.key,
      value: row.value == null ? null : Number(row.value),
      state: "ok",
    });
    grouped.set(row.restaurantId, list);
  }
  return new Map([...grouped].map(([id, readings]) => [id, funnelGapLines(readings)]));
}

/**
 * Each app's newest stored daily-report day per restaurant: the same rows (delivered orders, one day, current fact) the Overview
 * chip's "Daily reports till" reads. Platform health compares this to yesterday instead of guessing from the download log.
 */
async function dailyThroughByRestaurant(
  db: PrismaClient,
  restaurantIds: string[],
): Promise<Map<string, { zomato: string | null; swiggy: string | null }>> {
  const result = new Map<string, { zomato: string | null; swiggy: string | null }>();
  if (restaurantIds.length === 0) return result;
  const groups = await db.metricValue.groupBy({
    by: ["restaurantId", "platform"],
    where: {
      restaurantId: { in: restaurantIds },
      platform: { in: ["zomato", "swiggy"] },
      key: "delivered_orders",
      granularity: "day",
      rowRole: "fact",
      supersededAt: null,
      value: { not: null },
    },
    _max: { periodStart: true },
  });
  for (const id of restaurantIds) result.set(id, { zomato: null, swiggy: null });
  for (const group of groups) {
    const latest = group._max.periodStart;
    const entry = result.get(group.restaurantId);
    if (!latest || !entry) continue;
    if (group.platform === "zomato") entry.zomato = indiaCivilDate(latest);
    if (group.platform === "swiggy") entry.swiggy = indiaCivilDate(latest);
  }
  return result;
}

/** The newest stored daily-report day per outlet and app (same rows as dailyThroughByRestaurant), for the "no new data since" line. */
async function storedDaysByRestaurant(
  db: PrismaClient,
  rows: ReadonlyArray<{ id: string; outlets: ReadonlyArray<{ id: string; name: string }> }>,
): Promise<Map<string, Array<{ outlet: string; platform: string; day: string | null }>>> {
  const result = new Map<string, Array<{ outlet: string; platform: string; day: string | null }>>();
  if (rows.length === 0) return result;
  const groups = await db.metricValue.groupBy({
    by: ["restaurantId", "outletId", "platform"],
    where: {
      restaurantId: { in: rows.map((row) => row.id) },
      platform: { in: ["zomato", "swiggy"] },
      key: "delivered_orders",
      granularity: "day",
      rowRole: "fact",
      supersededAt: null,
      value: { not: null },
    },
    _max: { periodStart: true },
  });
  for (const row of rows) {
    result.set(
      row.id,
      groups
        .filter((group) => group.restaurantId === row.id && group._max.periodStart)
        .map((group) => ({
          outlet:
            row.outlets.find((outlet) => outlet.id === group.outletId)?.name ?? "Unnamed outlet",
          platform: group.platform,
          day: indiaCivilDate(group._max.periodStart as Date),
        })),
    );
  }
  return result;
}

export function createPlatformAdminStore(db: PrismaClient) {
  return {
    async listRestaurants(audit: PlatformAdminAudit): Promise<PlatformAdminRestaurant[]> {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: { ...audit, ip: audit.ip?.slice(0, 64) ?? null } });
        const rows = await db.restaurant.findMany({
          orderBy: { name: "asc" },
          select: restaurantSelect,
        });
        const ids = rows.map((row) => row.id);
        const quality = await qualityByRestaurant(db, ids);
        const dailyThrough = await dailyThroughByRestaurant(db, ids);
        const storedDays = await storedDaysByRestaurant(db, rows);
        return rows.map((row) =>
          present({
            ...row,
            quality: quality.get(row.id) ?? [],
            dailyThrough: dailyThrough.get(row.id),
            storedDays: storedDays.get(row.id),
          }),
        );
      });
    },
    async viewAsOwner(restaurantId: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: { ...audit, ip: audit.ip?.slice(0, 64) ?? null } });
        const row = await db.restaurant.findUnique({
          where: { id: restaurantId },
          select: restaurantSelect,
        });
        return row ? ownerViewFromRestaurant(present(row)) : null;
      });
    },
    async readRestaurant(
      restaurantId: string,
      audit: PlatformAdminAudit,
    ): Promise<PlatformAdminRestaurant | null> {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: { ...audit, ip: audit.ip?.slice(0, 64) ?? null } });
        const row = await db.restaurant.findUnique({
          where: { id: restaurantId },
          select: restaurantSelect,
        });
        return row ? present(row) : null;
      });
    },
    async clearFetchHold(
      restaurantId: string,
      outletId: string,
      platform: "zomato" | "swiggy",
      audit: PlatformAdminAudit,
    ): Promise<{ outletId: string; platform: "zomato" | "swiggy"; clearedAt: string } | null> {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: { ...audit, ip: audit.ip?.slice(0, 64) ?? null } });
        const hold = await db.fetchHold.findFirst({
          where: { restaurantId, outletId, platform, clearedAt: null },
          select: { id: true },
        });
        if (!hold) return null;
        const cleared = await db.fetchHold.update({
          where: { id: hold.id },
          data: { clearedAt: new Date(), clearedBy: audit.adminUserId },
          select: { clearedAt: true },
        });
        if (!cleared.clearedAt) return null;
        return { outletId, platform, clearedAt: cleared.clearedAt.toISOString() };
      });
    },
    async listLabelFindings(
      query: { status?: string; platform?: string; kind?: string },
      audit: PlatformAdminAudit,
    ) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return listLabelFindings(db, query);
      });
    },
    async readLabelFinding(findingId: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return readLabelFinding(db, findingId);
      });
    },
    async approveLabelFinding(findingId: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return approveLabelFinding(db, findingId, audit.adminUserId);
      });
    },
    async rejectLabelFinding(findingId: string, mode: LabelRejectMode, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return rejectLabelFinding(db, findingId, audit.adminUserId, mode);
      });
    },
    async resolveLayoutFinding(findingId: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return resolveLayoutFinding(db, findingId, audit.adminUserId);
      });
    },
    async listMetricLabels(
      query: { platform?: string; family?: string },
      audit: PlatformAdminAudit,
    ) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return listMetricLabels(db, query);
      });
    },
    async addLabelAlias(slotId: string, label: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return addLabelAlias(db, slotId, label, audit.adminUserId);
      });
    },
    async retireLabelAlias(aliasId: string, audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return retireLabelAlias(db, aliasId, audit.adminUserId);
      });
    },
    async listUnknownLabels(audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return listUnknownLabels(db);
      });
    },
    async recordAudit(audit: PlatformAdminAudit) {
      return runAsPlatformAdmin(audit.adminUserId, async () => {
        await db.adminAuditLog.create({ data: auditRow(audit) });
        return { ok: true as const };
      });
    },
  };
}

function auditRow(audit: PlatformAdminAudit) {
  return { ...audit, ip: audit.ip?.slice(0, 64) ?? null };
}

export type PlatformAdminStore = ReturnType<typeof createPlatformAdminStore>;
