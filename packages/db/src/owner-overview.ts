import type { OverviewData, OwnerOverviewQuery } from "@rakazo/contracts";
import { addIsoDays, civilDayBounds, civilRangeBounds, indiaCivilDate } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import type {
  OverviewApp,
  OverviewCancelledRow,
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import {
  assembleOverview,
  OVERVIEW_DAILY_KEYS,
  OVERVIEW_ORDERS_KEY,
  overviewScopedWindow,
} from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/** How far back payout cycles are read: enough for the latest two paid weeks even when late. */
const CYCLE_LOOKBACK_DAYS = 120;

/**
 * Live Overview for a member of the restaurant. A non-member gets the same
 * not-found answer as a missing restaurant; the read runs inside the tenant so
 * row security applies.
 */
export async function readOverviewForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<OverviewData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readOverview(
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
type CancelledRow = { outletId: string; platform: string; cycleId: string; total: number };

function isApp(value: string): value is OverviewApp {
  return value === "zomato" || value === "swiggy";
}

/** A fixed set of five reads, then pure assembly. Callers already hold the tenant context. */
export async function readOverview(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<OverviewData> {
  const outletRows = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: {
      id: true,
      name: true,
      area: true,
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
    grain: query.grain,
    platform: query.platform,
  } as const;

  if (selectedOutletIds.length === 0) {
    return assembleOverview({
      request,
      today,
      outlets,
      selectedOutletIds,
      spans: [],
      facts: [],
      cycles: [],
      cancelled: [],
    });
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
    asOf,
    from: loadFrom,
  } = overviewScopedWindow(request, today, outlets, selectedOutletIds, spans);
  const window = civilRangeBounds(loadFrom, addIsoDays(asOf, 1));
  const cycleFrom = civilDayBounds(addIsoDays(asOf, -CYCLE_LOOKBACK_DAYS)).start;

  if (apps.length === 0) {
    return assembleOverview({
      request,
      today,
      outlets,
      selectedOutletIds,
      spans,
      facts: [],
      cycles: [],
      cancelled: [],
    });
  }

  const [factRows, cycleRows, cancelledRows] = await Promise.all([
    db.$queryRaw<FactRow[]>`
      SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
        "outletId", platform, key, "periodStart", "value"::float8 AS value
      FROM "restaurant_metric_values"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(apps)})
        AND key IN (${Prisma.join([...OVERVIEW_DAILY_KEYS])})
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
        platform: { in: [...apps] },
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
        commissionPaise: true,
        platformFeesPaise: true,
        taxesPaise: true,
        tdsPaise: true,
        tcsPaise: true,
        complaintsCancellationChargesPaise: true,
        adSpendPaise: true,
      },
    }),
    db.$queryRaw<CancelledRow[]>`
      SELECT "outletId", platform, "cycleId", sum("net_payout_paise")::float8 AS total
      FROM "payout_orders"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(apps)})
        AND "supersededAt" IS NULL
        AND upper("orderStatus") <> 'DELIVERED'
        AND "net_payout_paise" IS NOT NULL
        AND "cycleStart" >= ${cycleFrom}
      GROUP BY "outletId", platform, "cycleId"
    `,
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
  // A cycle's stored end is exclusive; the page shows the last civil day.
  const cycles: OverviewCycleRow[] = cycleRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      cycleId: row.cycleId,
      from: indiaCivilDate(row.cycleStart),
      toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
      paidAmountPaise: row.paidAmountPaise,
      grossSalesPaise: row.grossSalesPaise,
      commissionPaise: row.commissionPaise,
      platformFeesPaise: row.platformFeesPaise,
      taxesPaise: row.taxesPaise,
      tdsPaise: row.tdsPaise,
      tcsPaise: row.tcsPaise,
      complaintsCancellationChargesPaise: row.complaintsCancellationChargesPaise,
      adSpendPaise: row.adSpendPaise,
    }));
  const cancelled: OverviewCancelledRow[] = cancelledRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      cycleId: row.cycleId,
      netPayoutPaise: Number(row.total),
    }));

  return assembleOverview({
    request,
    today,
    outlets,
    selectedOutletIds,
    spans,
    facts,
    cycles,
    cancelled,
  });
}
