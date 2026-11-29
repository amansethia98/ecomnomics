import type { OfferCampaignRow, OwnerMetricsQuery, OwnerMetricsResponse } from "@rakazo/contracts";
import {
  civilRangeBounds,
  comparisonRange,
  indiaCivilDate,
  isHiddenOnOwnerScreen,
} from "@rakazo/contracts";
import { getLogger } from "@rakazo/logging";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { applyLabelAging } from "./metric-label-aging.js";
import type { OwnerCycleFact, OwnerOrderFact } from "./owner-metrics-assemble.js";
import {
  assembleOwnerMetrics,
  fetchCoverageSpans,
  ownerMetricLoadKeys,
  parseMissingPeriods,
  storedHealthDays,
} from "./owner-metrics-assemble.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

const PLATFORMS = ["zomato", "swiggy"] as const;

/**
 * Confirms the user is a member of the restaurant's space, then reads inside
 * that tenant so row security applies. A non-member gets the same not-found
 * answer as a missing restaurant.
 */
export async function readOwnerMetricsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerMetricsQuery,
): Promise<OwnerMetricsResponse> {
  const restaurant = await runAsSystem("restaurant metrics membership", () =>
    db.restaurant.findFirst({
      where: {
        id: restaurantId,
        space: { deletingAt: null, memberships: { some: { userId } } },
      },
      select: { id: true, spaceId: true },
    }),
  );
  if (!restaurant) {
    throw new RestaurantAgentError("not_found", 404, "Restaurant not found.");
  }
  const keys = query.keys.filter((key) => !isHiddenOnOwnerScreen(key));
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readOwnerMetrics(
      db,
      { restaurantId: restaurant.id, spaceId: restaurant.spaceId },
      { ...query, keys },
    ),
  );
}

/**
 * One read for a restaurant's outlets. A fixed set of queries loads the window,
 * then the rollup runs in memory. Callers already hold the tenant context.
 */
export async function readOwnerMetrics(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerMetricsQuery,
  today = indiaCivilDate(new Date()),
): Promise<OwnerMetricsResponse> {
  const started = performance.now();
  const outlets = await db.outlet.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      ...(query.outletIds ? { id: { in: query.outletIds } } : { active: true }),
    },
    select: { id: true, name: true, active: true },
    orderBy: { name: "asc" },
  });
  const known = new Set(outlets.map((outlet) => outlet.id));
  if (query.outletIds?.some((id) => !known.has(id))) {
    throw new RestaurantAgentError("unknown_outlet", 422, "Outlet is not part of this restaurant.");
  }
  if (query.outletIds && outlets.some((outlet) => !outlet.active)) {
    throw new RestaurantAgentError("unknown_outlet", 422, "Outlet is not part of this restaurant.");
  }
  const outletIds = query.outletIds ?? outlets.map((outlet) => outlet.id);
  await applyLabelAging(db, scope);
  const platforms = query.platform === "all" ? [...PLATFORMS] : [query.platform];
  let loadFrom = query.from;
  if (query.compare) {
    const previousStart = comparisonRange(query.from, query.to, query.compare).from;
    if (previousStart < loadFrom) loadFrom = previousStart;
  }
  const range = civilRangeBounds(loadFrom, query.to);
  const keys = ownerMetricLoadKeys(query.keys);
  const where = {
    restaurantId: scope.restaurantId,
    spaceId: scope.spaceId,
    outletId: { in: outletIds },
    platform: { in: platforms },
    supersededAt: null,
  };
  const [facts, history, fetches, orders, adjustments, cycles, healthRows, offerRows] =
    await Promise.all([
      loadMetricFacts(db, scope, outletIds, platforms, keys, range.start, range.end),
      db.metricValue.findMany({
        where: {
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: { in: outletIds },
          platform: { in: platforms },
          key: { in: keys },
          supersededAt: { not: null },
          periodStart: { lt: range.end },
          periodEnd: { gt: range.start },
        },
        select: {
          outletId: true,
          platform: true,
          key: true,
          granularity: true,
          periodStart: true,
          periodEnd: true,
        },
      }),
      db.metricFetch.findMany({
        where: {
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: { in: outletIds },
          platform: { in: platforms },
          status: "stored",
          requestedPeriodStart: { lt: range.end },
          requestedPeriodEnd: { gt: range.start },
        },
        select: {
          outletId: true,
          platform: true,
          status: true,
          requestedPeriodStart: true,
          requestedPeriodEnd: true,
          missingPeriods: true,
        },
      }),
      db.payoutOrder.findMany({
        where: {
          ...where,
          OR: [
            { orderDate: { gte: range.start, lt: range.end } },
            { settlementDate: { gte: range.start, lt: range.end } },
          ],
        },
        select: {
          outletId: true,
          platform: true,
          orderDate: true,
          settlementStatus: true,
          settlementDate: true,
          utrLast4: true,
          category: true,
          customerHash: true,
          grossSalesPaise: true,
          discountPaise: true,
          commissionPaise: true,
          platformFeesPaise: true,
          taxesPaise: true,
          tdsPaise: true,
          tcsPaise: true,
          cvPaise: true,
          gstCollectedPaise: true,
          complaintsCancellationChargesPaise: true,
          netPayoutPaise: true,
          paidAmountPaise: true,
          pendingFields: true,
        },
      }),
      db.payoutAdjustment.findMany({
        where,
        select: {
          outletId: true,
          platform: true,
          type: true,
          periodFrom: true,
          periodTo: true,
          amountPaise: true,
          bookedCycle: true,
        },
      }),
      db.payoutCycle.findMany({
        where,
        select: {
          outletId: true,
          platform: true,
          cycleId: true,
          settlementStatus: true,
          settlementDate: true,
          utrLast4: true,
          platformNetPayoutPaise: true,
          paidAmountPaise: true,
        },
      }),
      db.dataHealthDay.findMany({
        where: {
          restaurantId: scope.restaurantId,
          spaceId: scope.spaceId,
          outletId: { in: outletIds },
          platform: { in: platforms },
          date: { gte: range.start, lt: range.end },
        },
        select: {
          outletId: true,
          platform: true,
          date: true,
          status: true,
          lagBanner: true,
        },
      }),
      query.includeOffers === true
        ? db.offerCampaignRow.findMany({
            where: {
              restaurantId: scope.restaurantId,
              spaceId: scope.spaceId,
              outletId: { in: outletIds },
              platform: { in: platforms },
              supersededAt: null,
              periodStart: { lt: range.end },
              periodEnd: { gt: range.start },
            },
            select: {
              outletId: true,
              platform: true,
              periodStart: true,
              periodEnd: true,
              offerName: true,
              offerCode: true,
              orders: true,
              discountPaise: true,
              salesPaise: true,
              source: true,
            },
          })
        : Promise.resolve([]),
    ]);
  const cycleById = new Map(cycles.map((cycle) => [cycle.cycleId, cycle]));
  const response = assembleOwnerMetrics({
    query,
    today,
    outlets,
    facts: facts.flatMap((row) => {
      if (!isPlatform(row.platform)) return [];
      return [
        {
          outletId: row.outletId,
          platform: row.platform,
          key: row.key,
          date: indiaCivilDate(row.periodStart),
          value: row.value == null ? null : Number(row.value),
          valueBoolean: row.valueBoolean,
          state: labelState(row.state),
          granularity: row.granularity,
          periodEnd: indiaCivilDate(row.periodEnd),
        },
      ];
    }),
    fetches: fetches.flatMap((row) => {
      if (!isPlatform(row.platform)) return [];
      const platform = row.platform;
      const from = indiaCivilDate(row.requestedPeriodStart);
      const to = indiaCivilDate(row.requestedPeriodEnd);
      return fetchCoverageSpans(from, to, parseMissingPeriods(row.missingPeriods)).map((span) => ({
        outletId: row.outletId,
        platform,
        status: row.status,
        from: span.from,
        to: span.to,
      }));
    }),
    history: history.flatMap((row) => {
      if (!isPlatform(row.platform)) return [];
      return [
        {
          outletId: row.outletId,
          platform: row.platform,
          key: row.key,
          from: indiaCivilDate(row.periodStart),
          to: indiaCivilDate(row.periodEnd),
        },
      ];
    }),
    orders: orders.flatMap((row) => {
      const platform = row.platform;
      if (!isPlatform(platform)) return [];
      if (row.settlementStatus !== "settled" && row.settlementStatus !== "pending") return [];
      return [orderFact({ ...row, platform })];
    }),
    adjustments: adjustments.flatMap((row) => {
      if (!isPlatform(row.platform)) return [];
      const cycle = cycleById.get(row.bookedCycle);
      const status = cycle?.settlementStatus === "settled" ? "settled" : "pending";
      return [
        {
          outletId: row.outletId,
          platform: row.platform,
          type: row.type,
          periodFrom: indiaCivilDate(row.periodFrom),
          periodTo: indiaCivilDate(row.periodTo),
          amountPaise: row.amountPaise,
          settlementDate: cycle?.settlementDate ? indiaCivilDate(cycle.settlementDate) : null,
          settlementStatus: status,
        },
      ];
    }),
    cycles: cycles.flatMap((row) => {
      const platform = row.platform;
      if (!isPlatform(platform)) return [];
      if (row.settlementStatus !== "settled" && row.settlementStatus !== "pending") return [];
      return [cycleFact({ ...row, platform })];
    }),
    healthDays: storedHealthDays(healthRows),
    offers: offerRows.flatMap((row) => {
      if (row.platform !== "zomato" && row.platform !== "swiggy") return [];
      if (
        row.source !== "zomato_track_offers" &&
        row.source !== "swiggy_coupon_performance" &&
        row.source !== "swiggy_discount_summary"
      ) {
        return [];
      }
      return [
        {
          outletId: row.outletId,
          platform: row.platform,
          periodStart: indiaCivilDate(row.periodStart),
          periodEnd: indiaCivilDate(row.periodEnd),
          offerName: row.offerName,
          offerCode: row.offerCode,
          orders: row.orders,
          discountPaise: row.discountPaise == null ? null : Number(row.discountPaise),
          salesPaise: row.salesPaise == null ? null : Number(row.salesPaise),
          source: row.source,
        } satisfies OfferCampaignRow,
      ];
    }),
  });
  getLogger().info("owner.metrics.read", {
    durationMs: Math.round(performance.now() - started),
    outlets: outletIds.length,
    days: daysBetweenSafe(query.from, query.to),
    keys: query.keys.length,
  });
  return response;
}

interface MetricFactRow {
  outletId: string;
  platform: string;
  key: string;
  granularity: string;
  periodStart: Date;
  periodEnd: Date;
  value: number | null;
  valueBoolean: boolean | null;
  state: string;
}

function loadMetricFacts(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  outletIds: readonly string[],
  platforms: readonly string[],
  keys: readonly string[],
  start: Date,
  end: Date,
): Promise<MetricFactRow[]> {
  if (outletIds.length === 0 || keys.length === 0) return Promise.resolve([]);
  return db.$queryRaw<MetricFactRow[]>`
    SELECT "outletId",
      platform,
      key,
      granularity,
      "periodStart",
      "periodEnd",
      "value"::float8 AS value,
      "valueBoolean",
      state
    FROM "restaurant_metric_values"
    WHERE "restaurantId" = ${scope.restaurantId}
      AND "spaceId" = ${scope.spaceId}
      AND "outletId" IN (${Prisma.join(outletIds)})
      AND platform IN (${Prisma.join(platforms)})
      AND "supersededAt" IS NULL
      AND key IN (${Prisma.join(keys)})
      AND "periodStart" >= ${start}
      AND "periodStart" < ${end}
  `;
}

function labelState(value: string): "ok" | "pending_label" | "label_unrecoverable" {
  if (value === "pending_label" || value === "label_unrecoverable") return value;
  return "ok";
}

function paid(value: number | null): number {
  return value ?? 0;
}

function orderFact(row: {
  outletId: string;
  platform: "zomato" | "swiggy";
  orderDate: Date;
  settlementStatus: string;
  settlementDate: Date | null;
  utrLast4: string | null;
  category: string | null;
  customerHash: string | null;
  grossSalesPaise: number | null;
  discountPaise: number | null;
  commissionPaise: number | null;
  platformFeesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  cvPaise: number | null;
  gstCollectedPaise: number | null;
  complaintsCancellationChargesPaise: number | null;
  netPayoutPaise: number | null;
  paidAmountPaise: number | null;
  pendingFields: string[];
}): OwnerOrderFact {
  return {
    outletId: row.outletId,
    platform: row.platform,
    orderDate: indiaCivilDate(row.orderDate),
    settlementStatus: row.settlementStatus === "settled" ? "settled" : "pending",
    settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
    utrLast4: row.utrLast4,
    category: row.category,
    customerHash: row.customerHash,
    grossSalesPaise: paid(row.grossSalesPaise),
    discountPaise: paid(row.discountPaise),
    commissionPaise: paid(row.commissionPaise),
    platformFeesPaise: paid(row.platformFeesPaise),
    taxesPaise: paid(row.taxesPaise),
    tdsPaise: paid(row.tdsPaise),
    tcsPaise: paid(row.tcsPaise),
    cvPaise: paid(row.cvPaise),
    gstCollectedPaise: paid(row.gstCollectedPaise),
    complaintsCancellationChargesPaise: paid(row.complaintsCancellationChargesPaise),
    netPayoutPaise: paid(row.netPayoutPaise),
    paidAmountPaise: row.paidAmountPaise,
    pendingFields: row.pendingFields,
  };
}

function cycleFact(row: {
  outletId: string;
  platform: "zomato" | "swiggy";
  settlementStatus: string;
  settlementDate: Date | null;
  utrLast4: string | null;
  platformNetPayoutPaise: number | null;
  paidAmountPaise: number | null;
}): OwnerCycleFact {
  return {
    outletId: row.outletId,
    platform: row.platform,
    settlementStatus: row.settlementStatus === "settled" ? "settled" : "pending",
    settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
    utrLast4: row.utrLast4,
    platformNetPayoutPaise: row.platformNetPayoutPaise,
    paidAmountPaise: row.paidAmountPaise,
  };
}

function isPlatform(value: string): value is "zomato" | "swiggy" {
  return value === "zomato" || value === "swiggy";
}

function daysBetweenSafe(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}
