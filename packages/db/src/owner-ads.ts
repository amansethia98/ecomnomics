import type {
  AdsApp,
  AdsBlock,
  AdsData,
  AdsDay,
  AdsPayoutWeek,
  OwnerOverviewQuery,
} from "@rakazo/contracts";
import {
  ADS_LIVE_OFF_CODE,
  addIsoDays,
  civilDayBounds,
  comparisonRange,
  indiaCivilDate,
  isPayoutAdLine,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { loadOverview } from "./owner-overview.js";
import { assembleOverviewDetailed, OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

const APPS: readonly AdsApp[] = ["zomato", "swiggy"];

type AdsFieldKey = Exclude<keyof AdsDay, "app" | "date" | "orders">;

/**
 * Which stored daily key fills each Ads field, per app. Swiggy has no daily ad cost: its
 * cpc_spend_paise is never read (Swiggy charges ads weekly in the payout). The apps' own stored
 * ratios (ads_roi, ads_ctr_pct, cpc_roas, ads depth) are never read either.
 */
export const ADS_DAILY_KEYS: Record<AdsApp, Partial<Record<AdsFieldKey, string>>> = {
  zomato: {
    sales: "ops_sales_paise",
    spend: "ad_spend_paise",
    adSales: "ads_sales_paise",
    adOrders: "ad_orders",
    views: "ads_impressions",
    menuOpens: "ads_menu_opens",
  },
  swiggy: {
    sales: "swiggy_net_sales_paise",
    adSales: "cpc_sales_paise",
    adOrders: "cpc_orders",
    menuOpens: "cpc_menu_opens",
    cbaSpend: "cba_spend_paise",
    cbaViews: "cba_impressions",
    cbaOrders: "cba_orders",
    cbaSales: "cba_sales_paise",
  },
};

const FIELDS: readonly AdsFieldKey[] = [
  "sales",
  "spend",
  "adSales",
  "adOrders",
  "views",
  "menuOpens",
  "cbaSpend",
  "cbaViews",
  "cbaOrders",
  "cbaSales",
];

/** Every stored key the page reads (orders included). */
export const ADS_KEYS: readonly string[] = [
  ...new Set([
    OVERVIEW_ORDERS_KEY,
    ...APPS.flatMap((app) => Object.values(ADS_DAILY_KEYS[app]) as string[]),
  ]),
].sort();

/** One stored key's sum on an app day over the picked outlets, and how many outlets had it. */
export type AdsKeySum = {
  platform: string;
  key: string;
  date: string;
  total: number;
  outlets: number;
};

/**
 * App days from the per-key sums. A day exists when it has a delivered-orders figure. A field is
 * null (no figure, never 0) when fewer outlets have it than reported orders that day. Rows stored
 * on India midnight and on UTC midnight of one civil day are added up.
 */
export function assembleAdsDays(rows: readonly AdsKeySum[]): AdsDay[] {
  const byDay = new Map<string, Map<string, AdsKeySum>>();
  for (const row of rows) {
    if (row.platform !== "zomato" && row.platform !== "swiggy") continue;
    const id = row.platform + "|" + row.date;
    const map = byDay.get(id) ?? new Map<string, AdsKeySum>();
    const seen = map.get(row.key);
    map.set(
      row.key,
      seen ? { ...seen, total: seen.total + row.total, outlets: seen.outlets + row.outlets } : row,
    );
    byDay.set(id, map);
  }
  const out: AdsDay[] = [];
  for (const [id, keys] of byDay) {
    const [app, date] = id.split("|") as [AdsApp, string];
    const orders = keys.get(OVERVIEW_ORDERS_KEY);
    if (!orders || orders.outlets === 0) continue;
    const map = ADS_DAILY_KEYS[app];
    const day: AdsDay = {
      app,
      date,
      orders: orders.total,
      sales: null,
      spend: null,
      adSales: null,
      adOrders: null,
      views: null,
      menuOpens: null,
      cbaSpend: null,
      cbaViews: null,
      cbaOrders: null,
      cbaSales: null,
    };
    for (const field of FIELDS) {
      const key = map[field];
      if (!key) continue;
      const row = keys.get(key);
      day[field] = !row || row.outlets < orders.outlets ? null : row.total;
    }
    out.push(day);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.app.localeCompare(b.app));
}

type CycleRow = { platform: string; cs: Date; ce: Date; paid: boolean };
type LineRow = { platform: string; cs: Date; ce: Date; type: string; amount: number };

/**
 * Payout weeks with their ad lines, by app and week, summed over outlets. A week is paid when
 * every outlet's week is settled. Only ad lines count (isPayoutAdLine).
 */
export function assembleAdsWeeks(cycles: readonly CycleRow[], lines: readonly LineRow[]) {
  const weeks = new Map<string, AdsPayoutWeek>();
  const idOf = (platform: string, cs: Date, ce: Date) =>
    platform + "|" + indiaCivilDate(cs) + "|" + indiaCivilDate(ce);
  for (const row of cycles) {
    if (row.platform !== "zomato" && row.platform !== "swiggy") continue;
    const from = indiaCivilDate(row.cs);
    const to = addIsoDays(indiaCivilDate(row.ce), -1);
    if (to < from) continue;
    weeks.set(idOf(row.platform, row.cs, row.ce), {
      app: row.platform,
      from,
      toInclusive: to,
      paid: row.paid === true,
      lines: [],
    });
  }
  for (const row of lines) {
    if (!isPayoutAdLine(row.type)) continue;
    const week = weeks.get(idOf(row.platform, row.cs, row.ce));
    if (!week) continue;
    const seen = week.lines.find((line) => line.type === row.type);
    if (seen) seen.amountPaise += Number(row.amount);
    else week.lines.push({ type: row.type, amountPaise: Number(row.amount) });
  }
  return [...weeks.values()]
    .filter((week) => week.lines.length > 0)
    .sort((a, b) => a.from.localeCompare(b.from) || a.app.localeCompare(b.app));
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
 * Live Ads for a member of the restaurant. Membership is checked first, then the live switch, so
 * a stranger never learns whether a restaurant has live Ads.
 */
export async function readAdsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<AdsData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(ADS_LIVE_OFF_CODE, 409, "Live Ads is not switched on yet.");
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readAds(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

type KeySumRow = { platform: string; key: string; day: Date; total: number; outlets: number };
type LatestRow = { platform: string; latest: Date };

/**
 * Overview's answer (same range, lagging feeds kept), plus every app day of daily-report ad
 * figures for the chart window and the earlier period, and the payout weeks' ad lines.
 */
export async function readAds(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<AdsData> {
  const loaded = await loadOverview(db, scope, query, today, (input) =>
    assembleOverviewDetailed({ ...input, keepLaggingFeeds: true }),
  );
  const overview = loaded.data;
  // Overview's own verdict on which days count: a day where some live outlet-app has no order
  // count is out for every app, on every page.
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
  const empty: AdsBlock = {
    from,
    toInclusive,
    compareFrom,
    compareToInclusive,
    days: [],
    weeks: [],
    latestDaily: apps.map((app) => ({ app, date: null })),
  };
  if (outletIds.length === 0) return { ...overview, ads: empty };

  // The chart can show the 8 weeks or 6 months ending at the range; comparisons need the
  // earlier period. One read covers all of them (and the payout weeks touching them).
  const windowFrom = [
    compareFrom ?? from,
    from,
    firstOfMonth(toInclusive, 5),
    addIsoDays(mondayOf(toInclusive), -49),
  ].sort()[0] as string;
  const start = civilDayBounds(windowFrom).start;
  const end = civilDayBounds(addIsoDays(toInclusive, 1)).start;
  // Payout weeks (cycleEnd exclusive) touching the window, with a week of slack either side for
  // weeks stored on India midnight.
  const weekFrom = civilDayBounds(addIsoDays(windowFrom, -7)).start;
  const weekTo = civilDayBounds(addIsoDays(toInclusive, 8)).start;
  const [sumRows, latestRows, cycleRows, lineRows] = await Promise.all([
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
          AND key IN (${Prisma.join([...ADS_KEYS])})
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
    db.$queryRaw<CycleRow[]>`
      SELECT platform, "cycleStart" AS cs, "cycleEnd" AS ce,
        bool_and("settlementStatus" = 'settled') AS paid
      FROM "payout_cycles"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(outletIds)})
        AND platform IN (${Prisma.join([...apps])})
        AND "supersededAt" IS NULL
        AND "cycleEnd" > ${weekFrom}
        AND "cycleStart" < ${weekTo}
      GROUP BY platform, "cycleStart", "cycleEnd"
    `,
    db.$queryRaw<LineRow[]>`
      SELECT c.platform, c."cycleStart" AS cs, c."cycleEnd" AS ce, a.type,
        sum(a.amount_paise)::float8 AS amount
      FROM "payout_adjustments" a
      JOIN "payout_cycles" c
        ON c."cycleId" = a."cycleId"
        AND c.platform = a.platform
        AND c."outletId" = a."outletId"
        AND c."spaceId" = a."spaceId"
        AND c."supersededAt" IS NULL
      WHERE a."restaurantId" = ${scope.restaurantId}
        AND a."spaceId" = ${scope.spaceId}
        AND a."outletId" IN (${Prisma.join(outletIds)})
        AND a.platform IN (${Prisma.join([...apps])})
        AND a."supersededAt" IS NULL
        AND c."cycleEnd" > ${weekFrom}
        AND c."cycleStart" < ${weekTo}
      GROUP BY c.platform, c."cycleStart", c."cycleEnd", a.type
    `,
  ]);
  const days = assembleAdsDays(
    sumRows.map((row) => ({
      platform: row.platform,
      key: row.key,
      date: indiaCivilDate(row.day),
      total: Number(row.total),
      outlets: Number(row.outlets),
    })),
  ).filter((day) => day.date <= toInclusive && !missingDays.has(day.date));
  const weeks = assembleAdsWeeks(cycleRows, lineRows);
  const latest = new Map(latestRows.map((row) => [row.platform, indiaCivilDate(row.latest)]));
  return {
    ...overview,
    ads: {
      from,
      toInclusive,
      compareFrom,
      compareToInclusive,
      days,
      weeks,
      latestDaily: apps.map((app) => ({ app, date: latest.get(app) ?? null })),
    },
  };
}
