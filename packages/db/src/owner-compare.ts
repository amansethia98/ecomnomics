import type { CompareData, OwnerCompareQuery } from "@rakazo/contracts";
import { addIsoDays, civilDayBounds, civilRangeBounds, indiaCivilDate } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import type { CompareCycleRow, CompareHealthDay } from "./owner-compare-assemble.js";
import { assembleCompare, COMPARE_DAILY_KEYS } from "./owner-compare-assemble.js";
import type {
  OverviewApp,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import { OVERVIEW_ORDERS_KEY, overviewScopedWindow } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/** How far back payout cycles are read (same window idea as Overview). */
const CYCLE_LOOKBACK_DAYS = 120;
const CYCLE_LEAD_DAYS = 35;

/**
 * Live Compare for a member of the restaurant. Same live switch as Overview (caller enforces).
 * A non-member gets the same not-found answer as a missing restaurant.
 */
export async function readCompareForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerCompareQuery,
  today = indiaCivilDate(new Date()),
): Promise<CompareData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readCompare(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      today,
    ),
  );
}

type SpanRow = { outletId: string; platform: string; first: Date; latest: Date };
type FactRow = {
  outletId: string;
  platform: string;
  key: string;
  periodStart: Date;
  value: number | null;
};

function isApp(value: string): value is OverviewApp {
  return value === "zomato" || value === "swiggy";
}

/** Outlets, spans, daily facts, payout cycles and data_health, then pure assembly. */
export async function readCompare(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerCompareQuery,
  today = indiaCivilDate(new Date()),
): Promise<CompareData> {
  const outletRows = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: {
      id: true,
      name: true,
      area: true,
      city: true,
      zomatoResId: true,
      zomatoLoginId: true,
      swiggyRid: true,
      swiggyLoginId: true,
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const outlets: OverviewOutletRow[] = outletRows.map((row) => ({
    id: row.id,
    name: row.name,
    area: row.area,
    city: row.city,
    linked: [
      ...(row.zomatoResId || row.zomatoLoginId ? (["zomato"] as const) : []),
      ...(row.swiggyRid || row.swiggyLoginId ? (["swiggy"] as const) : []),
    ],
  }));
  const known = new Set(outlets.map((outlet) => outlet.id));
  if (query.outletIds?.some((id) => !known.has(id))) {
    throw new RestaurantAgentError("not_found", 404, "Outlet not found.");
  }
  const selectedOutletIds = query.outletIds ? [...new Set(query.outletIds)] : [...known];
  const request = {
    preset: query.preset,
    custom:
      query.preset === "custom" && query.from && query.toInclusive
        ? { from: query.from, toInclusive: query.toInclusive }
        : undefined,
    compare: query.compare,
    grain: "day" as const,
    platform: query.platform,
  };
  const empty = {
    request,
    today,
    outlets,
    selectedOutletIds,
    facts: [] as OverviewDailyFact[],
    cycles: [] as CompareCycleRow[],
    health: [] as CompareHealthDay[],
  };
  if (selectedOutletIds.length === 0) {
    return assembleCompare({ ...empty, spans: [] });
  }

  const spanRows = await db.$queryRaw<SpanRow[]>`
    SELECT "outletId", platform, min("periodStart") AS first, max("periodStart") AS latest
    FROM "restaurant_metric_values"
    WHERE "restaurantId" = ${scope.restaurantId}
      AND "spaceId" = ${scope.spaceId}
      AND "outletId" IN (${Prisma.join(selectedOutletIds)})
      AND platform IN ('zomato', 'swiggy')
      AND key = ${OVERVIEW_ORDERS_KEY}
      AND granularity = 'day'
      AND "rowRole" = 'fact'
      AND "supersededAt" IS NULL
      AND "value" IS NOT NULL
      AND "periodStart" < ${civilDayBounds(today).start}
    GROUP BY "outletId", platform
  `;
  const spans: OverviewFeedSpan[] = spanRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      first: indiaCivilDate(row.first),
      latest: indiaCivilDate(row.latest),
    }));
  const {
    apps,
    allApps,
    asOf,
    from: loadFrom,
  } = overviewScopedWindow(request, today, outlets, selectedOutletIds, spans);
  if (apps.length === 0) return assembleCompare({ ...empty, spans });

  const lookback = addIsoDays(asOf, -CYCLE_LOOKBACK_DAYS);
  const lead = addIsoDays(loadFrom, -CYCLE_LEAD_DAYS);
  const [cycleDay = lookback] = [lead, lookback].sort();
  const [factsFrom = loadFrom] = [cycleDay, loadFrom].sort();
  const window = civilRangeBounds(factsFrom, addIsoDays(asOf, 1));
  const cycleFrom = civilDayBounds(cycleDay).start;
  const healthWindow = civilRangeBounds(loadFrom, addIsoDays(asOf, 1));

  const [factRows, cycleRows, healthRows] = await Promise.all([
    db.$queryRaw<FactRow[]>`
      SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
        "outletId", platform, key, "periodStart", "value"::float8 AS value
      FROM "restaurant_metric_values"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(allApps)})
        AND key IN (${Prisma.join([...COMPARE_DAILY_KEYS])})
        AND granularity = 'day'
        AND "rowRole" = 'fact'
        AND "supersededAt" IS NULL
        AND "periodStart" >= ${window.start}
        AND "periodStart" < ${window.end}
      ORDER BY "outletId", platform, key, "periodStart", "capturedAt" DESC
    `,
    db.payoutCycle.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: selectedOutletIds },
        platform: { in: [...allApps] },
        supersededAt: null,
        cycleStart: { gte: cycleFrom },
      },
      select: {
        outletId: true,
        platform: true,
        cycleId: true,
        cycleStart: true,
        cycleEnd: true,
        paidAmountPaise: true,
        grossSalesPaise: true,
        discountPaise: true,
        commissionPaise: true,
        platformFeesPaise: true,
        taxesPaise: true,
        tdsPaise: true,
        tcsPaise: true,
        complaintsCancellationChargesPaise: true,
        adSpendPaise: true,
        settlementDate: true,
      },
    }),
    db.dataHealthDay.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: selectedOutletIds },
        platform: { in: [...allApps] },
        date: { gte: healthWindow.start, lt: healthWindow.end },
      },
      select: {
        outletId: true,
        platform: true,
        date: true,
        status: true,
      },
    }),
  ]);

  const facts: OverviewDailyFact[] = factRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      key: row.key,
      date: indiaCivilDate(row.periodStart),
      value: row.value == null ? null : Number(row.value),
    }));
  const cycles: CompareCycleRow[] = cycleRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      cycleId: row.cycleId,
      from: indiaCivilDate(row.cycleStart),
      toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
      paidAmountPaise: row.paidAmountPaise,
      grossSalesPaise: row.grossSalesPaise,
      discountPaise: row.discountPaise,
      commissionPaise: row.commissionPaise,
      platformFeesPaise: row.platformFeesPaise,
      taxesPaise: row.taxesPaise,
      tdsPaise: row.tdsPaise,
      tcsPaise: row.tcsPaise,
      complaintsCancellationChargesPaise: row.complaintsCancellationChargesPaise,
      adSpendPaise: row.adSpendPaise,
      settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
    }));
  const health: CompareHealthDay[] = healthRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      date: indiaCivilDate(row.date),
      status: row.status,
    }));

  return assembleCompare({
    request,
    today,
    outlets,
    selectedOutletIds,
    spans,
    facts,
    cycles,
    health,
  });
}
