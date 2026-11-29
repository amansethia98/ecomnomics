import { createHash } from "node:crypto";
import type { IngestMetricReportInput, StoredWindowRow } from "@rakazo/contracts";
import {
  civilDayBounds,
  civilRangeBounds,
  comparePlatformValue,
  evaluateBusinessReport,
  indiaCivilDate,
  METRIC_PARSER_VERSION,
  missingPlatformIdReason,
  planReplaceWindow,
  reportGranularity,
  rollupMetrics,
  utcMidnight,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { prismaDataHealthWriter, writeDataHealthForIngest } from "./data-health-store.js";
import { assertFetchOpen, noteIdentityMismatch } from "./fetch-holds.js";
import type { Prisma } from "./generated/prisma/client.js";
import {
  fetchCoversCurrentLabels,
  findingIdFromSource,
  labelRegistryVersion,
  noteRelabelFailures,
} from "./metric-label-aging.js";
import type { RecordedLabelFinding } from "./metric-label-findings.js";
import { recordLabelFindings } from "./metric-label-findings.js";
import { loadLabelBook } from "./metric-labels.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { lockMetricWindow, metricWindowLockKey, RestaurantAgentError } from "./restaurant-agent.js";

export interface IngestMetricReportResult {
  fetchId: string;
  status: "stored" | "skipped" | "rejected_mismatch" | "parse_failed" | "missing_platform_id";
  reason: string | null;
  written: number;
  superseded: number;
  checks: number;
  layoutChanged?: boolean;
  /** True when this post parsed bytes that were already stored under an older label set. */
  reingested?: boolean;
  labels?: {
    pendingSlots: number;
    findings: Array<{ findingId: string; slotId: string; kind: string; status: string }>;
  };
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function ingestBusinessReport(
  db: PrismaClient,
  scope: RestaurantScope,
  input: IngestMetricReportInput & { csv: string },
): Promise<IngestMetricReportResult> {
  const outlet = await db.outlet.findFirst({
    where: { id: input.outletId, restaurantId: scope.restaurantId, spaceId: scope.spaceId },
    select: { name: true, city: true, zomatoResId: true, swiggyRid: true },
  });
  if (!outlet) {
    throw new RestaurantAgentError("unknown_outlet", 422, "Outlet is not part of this restaurant.");
  }
  await assertFetchOpen(db, scope, input.outletId, input.platform);
  const restaurantId = input.platform === "zomato" ? outlet.zomatoResId : outlet.swiggyRid;
  const digest = sha256(input.csv);
  const requestedStart = utcMidnight(input.periodStart);
  const requestedEnd = utcMidnight(input.periodEnd);
  const capturedAt = new Date(input.capturedAt);
  if (!restaurantId) {
    const reason = missingPlatformIdReason(input.platform);
    const fetch = await db.metricFetch.create({
      data: fetchData(scope, input, {
        status: "missing_platform_id",
        digest,
        attempt: input.attempt ?? 1,
        reason,
        requestedRestaurantId: null,
        requestedName: outlet.name,
        requestedCity: outlet.city,
        requestedStart,
        requestedEnd,
        observed: null,
        capturedAt,
      }),
    });
    return {
      fetchId: fetch.id,
      status: "missing_platform_id",
      reason,
      written: 0,
      superseded: 0,
      checks: 0,
    };
  }
  const evaluation = evaluateBusinessReport(
    input.csv,
    {
      platform: input.platform,
      report: input.report,
      restaurantId,
      name: outlet.name,
      city: outlet.city,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
    },
    await loadLabelBook(db),
  );
  const observed = evaluation.observed;
  const warning =
    evaluation.ok && evaluation.warnings.length > 0 ? evaluation.warnings.join(" ") : null;

  if (!evaluation.ok) {
    const status = evaluation.identity ? "rejected_mismatch" : "parse_failed";
    const fetch = await db.metricFetch.create({
      data: fetchData(scope, input, {
        status,
        digest,
        attempt: input.attempt ?? 1,
        reason: evaluation.layout ? "layout_changed" : evaluation.reason,
        requestedRestaurantId: restaurantId,
        requestedName: outlet.name,
        requestedCity: outlet.city,
        requestedStart,
        requestedEnd,
        observed,
        capturedAt,
        identityMismatch: evaluation.layout ? false : evaluation.identity,
      }),
    });
    if (evaluation.identity) {
      await noteIdentityMismatch(db, scope, input.outletId, input.platform);
    }
    const findings = evaluation.layout
      ? await db.$transaction((tx) =>
          recordLabelFindings(tx, {
            findings: evaluation.labelDetection?.findings ?? [
              layoutFinding(input.platform, input.report),
            ],
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: input.outletId,
            fetchId: fetch.id,
            periods: [],
          }),
        )
      : [];
    return {
      fetchId: fetch.id,
      status,
      reason: evaluation.layout ? "layout_changed" : evaluation.reason,
      written: 0,
      superseded: 0,
      checks: 0,
      ...(evaluation.layout ? { layoutChanged: true, labels: labelSummary(0, findings) } : {}),
    };
  }

  const registryVersion = await labelRegistryVersion(db);
  const duplicate = await db.metricFetch.findFirst({
    where: {
      outletId: input.outletId,
      platform: input.platform,
      reportKind: input.report,
      sha256: digest,
      parserVersion: METRIC_PARSER_VERSION,
      requestedPeriodStart: requestedStart,
      requestedPeriodEnd: requestedEnd,
      status: "stored",
    },
    orderBy: [{ capturedAt: "desc" }, { createdAt: "desc" }],
    select: { id: true, pendingLabels: true, labelSetVersion: true },
  });
  const reingested = duplicate != null && !fetchCoversCurrentLabels(duplicate, registryVersion);
  if (duplicate && !reingested) {
    const fetch = await db.metricFetch.create({
      data: fetchData(scope, input, {
        status: "skipped",
        digest,
        attempt: input.attempt ?? 1,
        reason: "This file was already stored.",
        requestedRestaurantId: restaurantId,
        requestedName: outlet.name,
        requestedCity: outlet.city,
        requestedStart,
        requestedEnd,
        observed,
        capturedAt,
      }),
    });
    return {
      fetchId: fetch.id,
      status: "skipped",
      reason: null,
      written: 0,
      superseded: 0,
      checks: 0,
    };
  }

  const granularity = evaluation.granularity;
  const periods = evaluation.observed.periods;
  const ownedKeys = [...new Set(evaluation.rows.map((row) => row.key))];
  const result = await db.$transaction(async (tx) => {
    const locks = [
      ...new Set(
        periods.map((period) =>
          metricWindowLockKey({
            outletId: input.outletId,
            platform: input.platform,
            granularity,
            periodStart: period.start,
            periodEnd: period.end,
          }),
        ),
      ),
    ].sort();
    for (const key of locks) await lockMetricWindow(tx, key);
    const fetch = await tx.metricFetch.create({
      data: fetchData(scope, input, {
        status: "stored",
        digest,
        attempt: input.attempt ?? 1,
        reason: warning,
        requestedRestaurantId: restaurantId,
        requestedName: outlet.name,
        requestedCity: outlet.city,
        requestedStart,
        requestedEnd,
        observed,
        capturedAt,
        missingPeriods: evaluation.missingPeriods,
        labelSetVersion: registryVersion,
      }),
    });
    const existing = await tx.metricValue.findMany({
      where: {
        outletId: input.outletId,
        platform: input.platform,
        granularity,
        supersededAt: null,
        key: { in: ownedKeys },
        OR: periods.map((period) => {
          const start = civilDayBounds(period.start);
          const end = civilDayBounds(period.end);
          return {
            periodStart: { gte: start.start, lt: start.end },
            periodEnd: { gte: end.start, lt: end.end },
          };
        }),
      },
    });
    const mapped: StoredWindowRow[] = [];
    const duplicateIds: string[] = [];
    const seen = new Set<string>();
    for (const row of existing) {
      const item: StoredWindowRow = {
        id: row.id,
        key: row.key,
        periodStart: indiaCivilDate(row.periodStart),
        periodEnd: indiaCivilDate(row.periodEnd),
        rowRole: row.rowRole === "platform_check" ? ("platform_check" as const) : ("fact" as const),
        value: row.value == null ? null : Number(row.value.toString()),
        source: row.source,
        state:
          row.state === "pending_label"
            ? "pending_label"
            : row.state === "label_unrecoverable"
              ? "label_unrecoverable"
              : "ok",
      };
      const slot = `${item.periodStart}\t${item.periodEnd}\t${item.key}\t${item.rowRole}`;
      if (seen.has(slot)) {
        duplicateIds.push(row.id);
        continue;
      }
      seen.add(slot);
      mapped.push(item);
    }
    const labelFindings = evaluation.labelDetection
      ? await recordLabelFindings(tx, {
          findings: evaluation.labelDetection.findings,
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: input.outletId,
          fetchId: fetch.id,
          periods: [...new Set(evaluation.rows.map((row) => row.periodStart))],
        })
      : [];
    const findingFor = new Map(labelFindings.map((finding) => [finding.slotId, finding.findingId]));
    const periodIndex = new Map(
      evaluation.observed.periods.map((period, index) => [period.start, index]),
    );
    const pendingSource = new Map<string, string>();
    for (const item of evaluation.labelDetection?.pending ?? []) {
      const findingId = findingFor.get(item.slotId);
      if (item.key && findingId) pendingSource.set(`${item.key}\t${item.periodIndex}`, findingId);
    }
    const plan = planReplaceWindow(
      mapped,
      evaluation.rows.map((row) => ({
        key: row.key,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        rowRole: row.rowRole,
        value: row.value,
        state: row.state,
        source:
          row.state === "pending_label"
            ? `pending_label:${pendingSource.get(`${row.key}\t${periodIndex.get(row.periodStart)}`) ?? "absent"}`
            : row.source,
      })),
    );
    const supersedeIds = [...plan.supersedeIds, ...duplicateIds];
    if (supersedeIds.length > 0) {
      await tx.metricValue.updateMany({
        where: { id: { in: supersedeIds } },
        data: { supersededAt: capturedAt },
      });
    }
    if (plan.inserts.length > 0) {
      await tx.metricValue.createMany({
        data: plan.inserts.map((row) => ({
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: input.outletId,
          platform: input.platform,
          granularity,
          periodStart: utcMidnight(row.periodStart),
          periodEnd: utcMidnight(row.periodEnd),
          key: row.key,
          rowRole: row.rowRole,
          value: row.value,
          state: row.state ?? "ok",
          runId: input.runId,
          source: row.source,
          capturedAt,
          fetchId: fetch.id,
        })),
      });
    }
    if (evaluation.items.length > 0) {
      await tx.platformWindowItem.createMany({
        data: evaluation.items.map((item) => ({
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: input.outletId,
          platform: input.platform,
          periodStart: utcMidnight(item.periodStart),
          periodEnd: utcMidnight(item.periodEnd),
          rank: item.rank,
          itemName: item.itemName,
          revenuePaise: item.revenuePaise,
          fetchId: fetch.id,
        })),
      });
    }
    const checks = await writeChecks(tx, scope, input, fetch.id, capturedAt, evaluation);
    const pendingSlots = new Set(
      evaluation.rows.filter((row) => row.state === "pending_label").map((row) => row.key),
    ).size;
    const pendingLeft =
      plan.inserts.filter((row) => row.state === "pending_label").length +
      mapped.filter((row) => row.state === "pending_label" && !supersedeIds.includes(row.id))
        .length;
    await tx.metricFetch.update({
      where: { id: fetch.id },
      data: { pendingLabels: pendingLeft, labelSetVersion: registryVersion },
    });
    if (reingested && pendingLeft > 0) {
      const stillPending = [
        ...plan.inserts.filter((row) => row.state === "pending_label"),
        ...mapped.filter((row) => row.state === "pending_label" && !supersedeIds.includes(row.id)),
      ];
      const failures = stillPending.flatMap((row) => {
        const findingId = findingIdFromSource(row.source);
        if (!findingId) return [];
        return [
          {
            outletId: input.outletId,
            platform: input.platform,
            findingId,
            periodStart: row.periodStart,
          },
        ];
      });
      await noteRelabelFailures(tx, scope, indiaCivilDate(capturedAt), failures);
    }
    await writeDataHealthForIngest(prismaDataHealthWriter(tx), {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: input.outletId,
      platform: input.platform,
      report: input.report,
      requestedStart: input.periodStart,
      requestedEnd: input.periodEnd,
      observedPeriods: evaluation.observed.periods,
      fetchId: fetch.id,
      storedAt: input.capturedAt,
      asOf: indiaCivilDate(capturedAt),
    });
    return {
      fetchId: fetch.id,
      written: plan.inserts.length,
      superseded: supersedeIds.length,
      checks,
      labels: labelSummary(pendingSlots, labelFindings),
    };
  });
  return {
    ...result,
    status: "stored",
    reason: warning,
    ...(reingested ? { reingested: true } : {}),
  };
}

async function writeChecks(
  tx: Prisma.TransactionClient,
  scope: RestaurantScope,
  input: IngestMetricReportInput,
  fetchId: string,
  checkedAt: Date,
  evaluation: Extract<ReturnType<typeof evaluateBusinessReport>, { ok: true }>,
): Promise<number> {
  if (input.report === "daily") return 0;
  const granularity = reportGranularity(input.platform, input.report);
  let written = 0;
  for (const period of evaluation.observed.periods) {
    const range = civilRangeBounds(period.start, period.end);
    const facts = await tx.metricValue.findMany({
      where: {
        outletId: input.outletId,
        platform: input.platform,
        granularity: "day",
        rowRole: "fact",
        supersededAt: null,
        periodStart: { gte: range.start, lt: range.end },
      },
    });
    const rollup = rollupMetrics(
      facts.map((row) => ({
        key: row.key,
        platform: input.platform,
        granularity: row.granularity,
        periodStart: indiaCivilDate(row.periodStart),
        periodEnd: indiaCivilDate(row.periodEnd),
        value: row.value == null ? null : Number(row.value.toString()),
        rowRole: "fact" as const,
      })),
      {
        platform: input.platform,
        from: period.start,
        to: period.end,
        today: period.end,
        basis: "order_date",
      },
    );
    const rebuilt = new Map(rollup.values.map((value) => [value.key, value.value]));
    const checks = evaluation.rows.filter(
      (row) =>
        row.rowRole === "platform_check" &&
        row.periodStart === period.start &&
        row.periodEnd === period.end,
    );
    const data = [];
    for (const row of checks) {
      const comparison = comparePlatformValue(
        row.key,
        input.platform,
        granularity,
        rebuilt.get(row.key) ?? null,
        row.value,
      );
      if (comparison.action !== "check" || row.state === "pending_label") continue;
      data.push({
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: input.outletId,
        platform: input.platform,
        key: row.key,
        periodStart: utcMidnight(period.start),
        periodEnd: utcMidnight(period.end),
        rebuiltValue: rebuilt.get(row.key) ?? null,
        platformValue: row.value,
        gap: comparison.gap,
        tolerance: comparison.tolerance,
        pass: comparison.pass,
        fetchId,
        checkedAt,
      });
    }
    if (data.length > 0) {
      await tx.metricCheck.createMany({ data });
      written += data.length;
    }
  }
  return written;
}

function labelSummary(pendingSlots: number, findings: RecordedLabelFinding[]) {
  return {
    pendingSlots,
    findings: findings.map((finding) => ({
      findingId: finding.findingId,
      slotId: finding.slotId,
      kind: finding.kind,
      status: finding.status,
    })),
  };
}

function layoutFinding(platform: "swiggy" | "zomato", report: string) {
  return {
    kind: "layout_change" as const,
    platform,
    family: "business" as const,
    reportKind: report,
    section: "",
    slotId: "",
    oldLabel: "",
    candidateLabel: null,
    candidateNorm: null,
    summable: false,
    allowAutoApply: false,
    rowIndex: null,
    pendingPeriods: [],
    evidence: {
      similarity: { jaccard: 0, editRatio: 0 },
      position: {
        rowIndex: null,
        neighboursBefore: null,
        neighboursAfter: null,
        sameNeighbours: false,
      },
      unitMatch: false,
      kindMatch: false,
      valueEvidence: { method: "none" as const, count: 0, min: null, max: null, median: null },
      contradictions: [],
    },
    ruleInput: {
      absentInSection: 0,
      unknownInSection: 0,
      samePlace: false,
      unitMatch: false,
      kindMatch: false,
      nameSimilar: false,
      aliasCollision: false,
      otherFinding: false,
      relationPass: false,
      continuityPass: false,
      summable: false,
      outlets: 0,
      files: 0,
      nights: 0,
      contradiction: false,
      allowAutoApply: false,
      switchOn: false,
    },
  };
}

function fetchData(
  scope: RestaurantScope,
  input: IngestMetricReportInput,
  details: {
    status: IngestMetricReportResult["status"];
    digest: string;
    attempt: number;
    reason: string | null;
    requestedRestaurantId: string | null;
    requestedName: string;
    requestedCity: string;
    requestedStart: Date;
    requestedEnd: Date;
    observed: {
      restaurantId: string;
      name: string;
      city: string;
      periods: Array<{ start: string; end: string; label: string }>;
    } | null;
    capturedAt: Date;
    identityMismatch?: boolean;
    missingPeriods?: Array<{ start: string; end: string }>;
    labelSetVersion?: number;
  },
) {
  const first = details.observed?.periods[0];
  const last = details.observed?.periods.at(-1);
  return {
    restaurantId: scope.restaurantId,
    spaceId: scope.spaceId,
    outletId: input.outletId,
    platform: input.platform,
    reportKind: input.report,
    status: details.status,
    requestedRestaurantId: details.requestedRestaurantId,
    requestedName: details.requestedName,
    requestedCity: details.requestedCity,
    requestedPeriodStart: details.requestedStart,
    requestedPeriodEnd: details.requestedEnd,
    observedRestaurantId: details.observed?.restaurantId ?? null,
    observedName: details.observed?.name ?? null,
    observedCity: details.observed?.city ?? null,
    observedPeriodStart: first ? utcMidnight(first.start) : null,
    observedPeriodEnd: last ? utcMidnight(last.end) : null,
    observedLabels: details.observed?.periods.map((period) => period.label).join(", ") ?? null,
    sha256: details.digest,
    rawSha256: input.rawSha256 ?? null,
    attemptCount: details.attempt,
    identityMismatch: details.identityMismatch ?? null,
    missingPeriods: details.missingPeriods?.length
      ? details.missingPeriods.map((period) => `${period.start}/${period.end}`).join(",")
      : null,
    source: input.source,
    parserVersion: METRIC_PARSER_VERSION,
    labelSetVersion: details.labelSetVersion ?? null,
    reason: details.reason,
    runId: input.runId,
    capturedAt: details.capturedAt,
  };
}
