import type { OfferCampaignRow, OwnerMetricsQuery, OwnerMetricsResponse } from "@rakazo/contracts";
import { civilRangeBounds, indiaCivilDate, ownerCompareRange } from "@rakazo/contracts";
import { getLogger } from "@rakazo/logging";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { applyLabelAging } from "./metric-label-aging.js";
import type {
  OwnerCycleFact,
  OwnerEstimateFact,
  OwnerOrderFact,
} from "./owner-metrics-assemble.js";
import {
  assembleOwnerMetrics,
  fetchCoverageSpans,
  ownerMetricLoadKeys,
  parseMissingPeriods,
  storedHealthDays,
} from "./owner-metrics-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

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
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readOwnerMetrics(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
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
  const scopedIds = await resolveOwnerScopeOutletIds(db, scope, query);
  const outlets = await db.outlet.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      ...(scopedIds ? { id: { in: scopedIds } } : { active: true }),
    },
    select: { id: true, name: true, active: true, status: true },
    orderBy: { name: "asc" },
  });
  const outletIds = scopedIds ?? outlets.map((outlet) => outlet.id);
  await applyLabelAging(db, scope);
  const platforms = query.platform === "all" ? [...PLATFORMS] : [query.platform];
  let loadFrom = query.from;
  const compareRange = ownerCompareRange(query);
  if (compareRange && compareRange.from < loadFrom) loadFrom = compareRange.from;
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
          cycleStart: true,
          cycleEnd: true,
          settlementStatus: true,
          settlementDate: true,
          utrLast4: true,
          netPayoutPaise: true,
          orderCount: true,
          pendingFields: true,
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
              channel: true,
            },
          })
        : Promise.resolve([]),
    ]);
  const adsPortalRows =
    outletIds.length === 0
      ? []
      : await db.adsPortalDaily.findMany({
          where: {
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: { in: outletIds },
            supersededAt: null,
            date: { gte: range.start, lt: range.end },
          },
          select: {
            outletId: true,
            date: true,
            definition: true,
            adSpendPaise: true,
            adSalesPaise: true,
            totalSalesPaise: true,
            adOrders: true,
            impressions: true,
            menuVisits: true,
            totalOrders: true,
            deliveryPct: true,
          },
        });
  const estimateRows =
    outletIds.length === 0 || (query.platform !== "all" && query.platform !== "swiggy")
      ? []
      : await db.payoutEstimate.findMany({
          where: {
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: { in: outletIds },
            platform: "swiggy",
            supersededAt: null,
          },
          select: {
            outletId: true,
            platform: true,
            asOf: true,
            channel: true,
            weekStart: true,
            weekEnd: true,
            netPayoutPaise: true,
            expectedPayoutDate: true,
            status: true,
          },
        });
  const cycleById = new Map(cycles.map((cycle) => [cycle.cycleId, cycle]));
  const response = assembleOwnerMetrics({
    query: scopedIds ? { ...query, outletIds } : query,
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
          bookedCycle: row.bookedCycle,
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
        row.source !== "swiggy_discount_summary" &&
        row.source !== "zomato_payout_order_level"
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
          ...(row.channel ? { channel: row.channel } : {}),
        } satisfies OfferCampaignRow,
      ];
    }),
    adsPortalDays: adsPortalRows.flatMap((row) => {
      if (row.definition !== "ads_portal_attributed") return [];
      return [
        {
          outletId: row.outletId,
          date: indiaCivilDate(row.date),
          definition: "ads_portal_attributed" as const,
          adSpendPaise: row.adSpendPaise == null ? null : Number(row.adSpendPaise),
          adSalesPaise: row.adSalesPaise == null ? null : Number(row.adSalesPaise),
          totalSalesPaise: row.totalSalesPaise == null ? null : Number(row.totalSalesPaise),
          adOrders: row.adOrders,
          impressions: row.impressions,
          menuVisits: row.menuVisits,
          totalOrders: row.totalOrders,
          deliveryPct: row.deliveryPct == null ? null : Number(row.deliveryPct),
        },
      ];
    }),
    estimates: estimateRows.flatMap((row): OwnerEstimateFact[] => {
      if (row.platform !== "swiggy") return [];
      return [
        {
          outletId: row.outletId,
          platform: "swiggy",
          asOf: indiaCivilDate(row.asOf),
          channel: row.channel,
          weekStart: indiaCivilDate(row.weekStart),
          weekEnd: indiaCivilDate(row.weekEnd),
          netPayoutPaise: row.netPayoutPaise == null ? null : Number(row.netPayoutPaise.toString()),
          expectedPayoutDate: row.expectedPayoutDate
            ? indiaCivilDate(row.expectedPayoutDate)
            : null,
          status: row.status,
        },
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
  cycleId: string;
  cycleStart: Date;
  cycleEnd: Date;
  settlementStatus: string;
  settlementDate: Date | null;
  utrLast4: string | null;
  netPayoutPaise: number | null;
  orderCount: number | null;
  pendingFields: string[];
  platformNetPayoutPaise: number | null;
  paidAmountPaise: number | null;
}): OwnerCycleFact {
  return {
    outletId: row.outletId,
    platform: row.platform,
    cycleId: row.cycleId,
    from: indiaCivilDate(row.cycleStart),
    to: indiaCivilDate(row.cycleEnd),
    settlementStatus: row.settlementStatus,
    settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
    utrLast4: row.utrLast4,
    netPayoutPaise: row.netPayoutPaise,
    orderCount: row.orderCount,
    pendingFields: row.pendingFields,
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

const SCOPE_NOT_FOUND = "Restaurant not found.";

async function resolveOwnerScopeOutletIds(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerMetricsQuery,
): Promise<string[] | undefined> {
  if (!query.brandIds?.length && !query.outletIds?.length) return undefined;
  if (query.outletIds?.length) {
    const found = await db.outlet.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        id: { in: query.outletIds },
      },
      select: { id: true },
    });
    if (found.length !== new Set(query.outletIds).size) {
      throw new RestaurantAgentError("not_found", 404, SCOPE_NOT_FOUND);
    }
  }
  const ids = new Set<string>(query.outletIds ?? []);
  if (query.brandIds?.length) {
    const brands = await db.restaurantBrand.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        id: { in: query.brandIds },
      },
      select: { id: true, outlets: { select: { id: true } } },
    });
    if (brands.length !== new Set(query.brandIds).size) {
      throw new RestaurantAgentError("not_found", 404, SCOPE_NOT_FOUND);
    }
    for (const brand of brands) {
      for (const outlet of brand.outlets) ids.add(outlet.id);
    }
  }
  return [...ids];
}
