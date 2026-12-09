import type { OwnerToplineQuery, ToplineData } from "@rakazo/contracts";
import { addIsoDays, civilDayBounds, civilRangeBounds, indiaCivilDate } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import type {
  OverviewApp,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import { OVERVIEW_ORDERS_KEY, overviewScopedWindow } from "./owner-overview-assemble.js";
import type { ToplineCycleRow, ToplineOrderRow } from "./owner-topline-assemble.js";
import { assembleTopline, TOPLINE_DAILY_KEYS } from "./owner-topline-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/**
 * Live Topline for a member of the restaurant. A non-member gets the same not-found answer as a
 * missing restaurant; the read runs inside the tenant so row security applies.
 */
export async function readToplineForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerToplineQuery,
  today = indiaCivilDate(new Date()),
): Promise<ToplineData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readTopline(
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
type CycleRow = {
  outletId: string;
  platform: string;
  cycleStart: Date;
  cycleEnd: Date;
  rows: number;
};
type OrderRow = {
  outletId: string;
  platform: string;
  orderDate: Date;
  gross: number;
  itemTotal: number | null;
  packaging: number | null;
};

function isApp(value: string): value is OverviewApp {
  return value === "zomato" || value === "swiggy";
}

/** Outlets and feed spans, then daily facts, settled cycles and orders, then pure assembly. */
export async function readTopline(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerToplineQuery,
  today = indiaCivilDate(new Date()),
): Promise<ToplineData> {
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
  const empty = { request, today, outlets, selectedOutletIds, facts: [], cycles: [], orders: [] };
  if (selectedOutletIds.length === 0) return assembleTopline({ ...empty, spans: [] });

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
  if (apps.length === 0) return assembleTopline({ ...empty, spans });
  const window = civilRangeBounds(loadFrom, addIsoDays(asOf, 1));
  // Order days are civil dates stored at a midnight; a day of slack each side, then trimmed.
  const orderWindow = civilRangeBounds(addIsoDays(loadFrom, -1), addIsoDays(asOf, 2));

  const [factRows, cycleRows, orderRows] = await Promise.all([
    db.$queryRaw<FactRow[]>`
      SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
        "outletId", platform, key, "periodStart", "value"::float8 AS value
      FROM "restaurant_metric_values"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(apps)})
        AND key IN (${Prisma.join([...TOPLINE_DAILY_KEYS])})
        AND granularity = 'day'
        AND "rowRole" = 'fact'
        AND "supersededAt" IS NULL
        AND "periodStart" >= ${window.start}
        AND "periodStart" < ${window.end}
      ORDER BY "outletId", platform, key, "periodStart", "capturedAt" DESC
    `,
    // Settled = a stored current cycle that has current order rows (any status).
    db.$queryRaw<CycleRow[]>`
      SELECT c."outletId", c.platform, c."cycleStart", c."cycleEnd", count(o.id)::int AS rows
      FROM "payout_cycles" c
      JOIN "payout_orders" o
        ON o."spaceId" = c."spaceId"
        AND o."outletId" = c."outletId"
        AND o.platform = c.platform
        AND o."cycleId" = c."cycleId"
        AND o."supersededAt" IS NULL
      WHERE c."restaurantId" = ${scope.restaurantId}
        AND c."spaceId" = ${scope.spaceId}
        AND c."outletId" IN (${Prisma.join(selectedOutletIds)})
        AND c.platform IN (${Prisma.join(apps)})
        AND c."supersededAt" IS NULL
        AND c."cycleEnd" > ${orderWindow.start}
        AND c."cycleStart" < ${orderWindow.end}
      GROUP BY c."outletId", c.platform, c."cycleId", c."cycleStart", c."cycleEnd"
    `,
    // Delivered only; a null (pending) gross is left out, never counted as 0.
    db.$queryRaw<OrderRow[]>`
      SELECT "outletId", platform, "orderDate",
        "gross_sales_paise"::float8 AS gross,
        "item_total_paise"::float8 AS "itemTotal",
        "packaging_paise"::float8 AS packaging
      FROM "payout_orders"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(apps)})
        AND "supersededAt" IS NULL
        AND upper("orderStatus") = 'DELIVERED'
        AND "gross_sales_paise" IS NOT NULL
        AND "orderDate" >= ${orderWindow.start}
        AND "orderDate" < ${orderWindow.end}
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
  const cycles: ToplineCycleRow[] = cycleRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      from: indiaCivilDate(row.cycleStart),
      // A cycle's stored end is exclusive.
      toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
      rows: Number(row.rows),
    }));
  const orders: ToplineOrderRow[] = orderRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      date: indiaCivilDate(row.orderDate),
      valuePaise: Number(row.gross),
      itemTotalPaise: row.itemTotal == null ? null : Number(row.itemTotal),
      packagingPaise: row.packaging == null ? null : Number(row.packaging),
    }))
    .filter((row) => row.date >= loadFrom && row.date <= asOf);
  return assembleTopline({ ...empty, spans, facts, cycles, orders });
}
