import type {
  OwnerOverviewQuery,
  RefundsApp,
  RefundsBlock,
  RefundsCancelledDay,
  RefundsData,
  RefundsDay,
  RefundsDayField,
} from "@rakazo/contracts";
import {
  addIsoDays,
  civilDayBounds,
  comparisonRange,
  indiaCivilDate,
  REFUNDS_DAY_FIELDS,
  REFUNDS_LIVE_OFF_CODE,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { loadOverview } from "./owner-overview.js";
import { assembleOverviewDetailed, OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

const APPS: readonly RefundsApp[] = ["zomato", "swiggy"];

/**
 * Which stored daily key fills each Refunds field, per app. Zomato stores not-refunded
 * complaints (refunded = complaints − not refunded); Swiggy stores refunded complaints.
 */
export const REFUNDS_DAILY_KEYS: Record<
  RefundsApp,
  Partial<Record<RefundsDayField | "nonRefunded", string>>
> = {
  zomato: {
    complaints: "complaints",
    nonRefunded: "non_refunded_complaints",
    missing: "complaints_missing",
    quality: "complaints_quality",
    wrong: "complaints_wrong",
    packaging: "complaints_packaging",
    restaurantCancelled: "rejected_orders",
    poorRated: "poor_rated_orders",
    rated: "rated_orders",
    prepWeightedSum: "kpt_weighted_sum",
    readyOnTime: "for_accurate_est",
    late10: "delayed_orders_kpt10",
    ratingSum: "rating_snapshot_sum",
    ratingDays: "rating_snapshot_days",
    badOrders: "bad_orders",
    offlineHours: "offline_time_hours",
  },
  swiggy: {
    complaints: "complaints",
    refunded: "refunded_complaints",
    missing: "complaints_missing",
    quality: "complaints_quality",
    wrong: "complaints_wrong",
    packaging: "complaints_packaging",
    quantity: "complaints_quantity",
    restaurantCancelled: "restaurant_cancelled_orders",
    poorRated: "poor_rated_orders",
    rated: "rated_orders",
    prepWeightedSum: "kpt_weighted_sum",
    readyOnTime: "mfr_accurate_orders",
    late10: "delayed_orders_gt10",
    boltLate5: "bolt_delayed_orders_gt5",
    boltOrders: "bolt_orders",
  },
};

/** Every stored key the page reads (orders included). */
export const REFUNDS_KEYS: readonly string[] = [
  ...new Set([
    OVERVIEW_ORDERS_KEY,
    ...APPS.flatMap((app) => Object.values(REFUNDS_DAILY_KEYS[app]) as string[]),
  ]),
].sort();

/** One stored key's sum on an app day over the picked outlets, and how many outlets had it. */
export type RefundsKeySum = {
  platform: string;
  key: string;
  date: string;
  total: number;
  outlets: number;
};

/**
 * App days from the per-key sums. A day exists when it has a delivered-orders figure. A field is
 * null (no figure, never 0) when fewer outlets have it than reported orders that day; Zomato's
 * refunded figure needs both complaints and not-refunded complaints.
 */
export function assembleRefundsDays(rows: readonly RefundsKeySum[]): RefundsDay[] {
  const byDay = new Map<string, Map<string, RefundsKeySum>>();
  for (const row of rows) {
    if (row.platform !== "zomato" && row.platform !== "swiggy") continue;
    const id = row.platform + "|" + row.date;
    const map = byDay.get(id) ?? new Map<string, RefundsKeySum>();
    // Rows stored on India midnight (the older form) and on UTC midnight land on the same civil
    // day: add them up instead of letting one replace the other.
    const seen = map.get(row.key);
    map.set(
      row.key,
      seen ? { ...seen, total: seen.total + row.total, outlets: seen.outlets + row.outlets } : row,
    );
    byDay.set(id, map);
  }
  const out: RefundsDay[] = [];
  for (const [id, keys] of byDay) {
    const [app, date] = id.split("|") as [RefundsApp, string];
    const orders = keys.get(OVERVIEW_ORDERS_KEY);
    if (!orders || orders.outlets === 0) continue;
    const sumOf = (key: string | undefined): number | null => {
      if (!key) return null;
      const row = keys.get(key);
      if (!row || row.outlets < orders.outlets) return null;
      return row.total;
    };
    const map = REFUNDS_DAILY_KEYS[app];
    const day = { app, date, orders: orders.total } as RefundsDay;
    for (const field of REFUNDS_DAY_FIELDS) day[field] = sumOf(map[field]);
    if (app === "zomato") {
      const complaints = sumOf(map.complaints);
      const notRefunded = sumOf(map.nonRefunded);
      day.refunded =
        complaints == null || notRefunded == null ? null : Math.max(0, complaints - notRefunded);
    }
    out.push(day);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.app.localeCompare(b.app));
}

function firstOfMonth(iso: string, monthsBack: number): string {
  const [year = 0, month = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 - monthsBack, 1));
  return date.toISOString().slice(0, 10);
}

function mondayOf(iso: string): string {
  const weekday = (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7;
  return addIsoDays(iso, -weekday);
}

/**
 * Live Refunds for a member of the restaurant. Membership is checked first, then the live
 * switch, so a stranger never learns whether a restaurant has live Refunds.
 */
export async function readRefundsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<RefundsData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(
      REFUNDS_LIVE_OFF_CODE,
      409,
      "Live Refunds is not switched on yet.",
    );
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readRefunds(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

type KeySumRow = { platform: string; key: string; day: Date; total: number; outlets: number };
type CancelledDayRow = { platform: string; day: Date; n: number; cc: number };
type LatestRow = { platform: string; latest: Date };

/**
 * Overview's answer (same range and the same payout estimate as Charges, lagging feeds kept),
 * plus every app day of daily-report counts for the chart window and the earlier period, and
 * the cancelled orders in the payout files by order day.
 */
export async function readRefunds(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<RefundsData> {
  const loaded = await loadOverview(db, scope, query, today, (input) =>
    assembleOverviewDetailed({ ...input, keepLaggingFeeds: true }),
  );
  const overview = loaded.data;
  // Overview's own verdict on which days count: a day where some live outlet-app has no order
  // count is out for every app, on both pages.
  const missingDays = new Set(loaded.likeForLike.missing);
  const custom =
    query.preset === "custom" && query.from && query.toInclusive
      ? { from: query.from, toInclusive: query.toInclusive }
      : undefined;
  const range = comparisonRange({
    preset: query.preset,
    asOf: overview.asOf,
    compare: "on",
    custom,
    // Compare on trims the range to like-for-like days, as Overview does.
    ...(query.compare === "on"
      ? {
          availableDays: loaded.likeForLike.available,
          firstDataDay: loaded.likeForLike.firstDataDay,
        }
      : {}),
  });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);
  const compareFrom = range.compare?.from ?? null;
  const compareToInclusive = range.compare ? addIsoDays(range.compare.to, -1) : null;
  const outlets = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: { id: true },
  });
  const outletIds = query.outletIds
    ? outlets.filter((outlet) => query.outletIds?.includes(outlet.id)).map((outlet) => outlet.id)
    : outlets.map((outlet) => outlet.id);
  const apps = query.platform === "zomato" || query.platform === "swiggy" ? [query.platform] : APPS;
  const empty: RefundsBlock = {
    from,
    toInclusive,
    compareFrom,
    compareToInclusive,
    days: [],
    cancelled: [],
    latestDaily: apps.map((app) => ({ app, date: null })),
  };
  if (outletIds.length === 0) return { ...overview, refunds: empty };

  // The chart can show the 8 weeks or 6 months ending at the range; comparisons need the
  // earlier period. One read covers all of them.
  const windowFrom = [
    compareFrom ?? from,
    from,
    firstOfMonth(toInclusive, 5),
    addIsoDays(mondayOf(toInclusive), -49),
  ].sort()[0] as string;
  const start = civilDayBounds(windowFrom).start;
  const end = civilDayBounds(addIsoDays(toInclusive, 1)).start;
  const [sumRows, cancelledRows, latestRows] = await Promise.all([
    db.$queryRaw<KeySumRow[]>`
      SELECT platform, key, "periodStart" AS day,
        sum("value")::float8 AS total, count(*)::int AS outlets
      FROM (
        SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
          "outletId", platform, key, "periodStart", "value"
        FROM "restaurant_metric_values"
        WHERE "restaurantId" = ${scope.restaurantId}
          AND "spaceId" = ${scope.spaceId}
          AND "outletId" IN (${Prisma.join(outletIds)})
          AND platform IN (${Prisma.join([...apps])})
          AND key IN (${Prisma.join([...REFUNDS_KEYS])})
          AND granularity = 'day'
          AND "rowRole" = 'fact'
          AND "supersededAt" IS NULL
          AND "periodStart" >= ${start}
          AND "periodStart" < ${end}
        ORDER BY "outletId", platform, key, "periodStart", "capturedAt" DESC
      ) latest
      WHERE "value" IS NOT NULL
      GROUP BY platform, key, "periodStart"
    `,
    db.$queryRaw<CancelledDayRow[]>`
      SELECT platform, "orderDate" AS day, count(*)::float8 AS n,
        coalesce(sum("complaints_cancellation_charges_paise"), 0)::float8 AS cc
      FROM "payout_orders"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(outletIds)})
        AND platform IN (${Prisma.join([...apps])})
        AND "supersededAt" IS NULL
        AND upper("orderStatus") <> 'DELIVERED'
        AND "orderDate" >= ${start}
        AND "orderDate" < ${end}
      GROUP BY platform, "orderDate"
    `,
    db.$queryRaw<LatestRow[]>`
      SELECT platform, min(latest) AS latest FROM (
        SELECT "outletId", platform, max("periodStart") AS latest
        FROM "restaurant_metric_values"
        WHERE "restaurantId" = ${scope.restaurantId}
          AND "spaceId" = ${scope.spaceId}
          AND "outletId" IN (${Prisma.join(outletIds)})
          AND platform IN (${Prisma.join([...apps])})
          AND key = ${OVERVIEW_ORDERS_KEY}
          AND granularity = 'day'
          AND "rowRole" = 'fact'
          AND "supersededAt" IS NULL
          AND "value" IS NOT NULL
          AND "periodStart" < ${civilDayBounds(today).start}
        GROUP BY "outletId", platform
      ) per_outlet
      GROUP BY platform
    `,
  ]);
  const days = assembleRefundsDays(
    sumRows.map((row) => ({
      platform: row.platform,
      key: row.key,
      date: indiaCivilDate(row.day),
      total: Number(row.total),
      outlets: Number(row.outlets),
    })),
  ).filter((day) => day.date <= toInclusive && !missingDays.has(day.date));
  const cancelledBy = new Map<string, RefundsCancelledDay>();
  for (const row of cancelledRows) {
    if (row.platform !== "zomato" && row.platform !== "swiggy") continue;
    const date = indiaCivilDate(row.day);
    const id = row.platform + "|" + date;
    const item = cancelledBy.get(id) ?? { app: row.platform, date, count: 0, chargesPaise: 0 };
    item.count += Number(row.n);
    item.chargesPaise += Number(row.cc);
    cancelledBy.set(id, item);
  }
  const latest = new Map(latestRows.map((row) => [row.platform, indiaCivilDate(row.latest)]));
  return {
    ...overview,
    refunds: {
      from,
      toInclusive,
      compareFrom,
      compareToInclusive,
      days,
      cancelled: [...cancelledBy.values()].sort(
        (a, b) => a.date.localeCompare(b.date) || a.app.localeCompare(b.app),
      ),
      latestDaily: apps.map((app) => ({ app, date: latest.get(app) ?? null })),
    },
  };
}
