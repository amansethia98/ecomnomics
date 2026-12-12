import type {
  DiscountsApp,
  DiscountsBlock,
  DiscountsData,
  DiscountsDay,
  DiscountsOffer,
  DiscountsOfferDay,
  OwnerOverviewQuery,
} from "@rakazo/contracts";
import {
  addIsoDays,
  civilDayBounds,
  comparisonRange,
  DISCOUNTS_LIVE_OFF_CODE,
  indiaCivilDate,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { loadOverview } from "./owner-overview.js";
import { assembleOverviewDetailed, OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

const APPS: readonly DiscountsApp[] = ["zomato", "swiggy"];

/**
 * Which stored daily key fills each Discounts field, per app. Zomato has no stored order value:
 * it is sales + discount (matches its payout files within 0.2%). Swiggy stores its own (gmv).
 */
export const DISCOUNTS_DAILY_KEYS: Record<
  DiscountsApp,
  {
    discount: string;
    sales: string;
    discountedOrders: string;
    orderValue?: string;
    offerSales?: string;
  }
> = {
  zomato: {
    discount: "discount_paise",
    sales: "ops_sales_paise",
    discountedOrders: "offer_orders",
    offerSales: "offer_gross_sales_paise",
  },
  swiggy: {
    discount: "discount_paise",
    sales: "swiggy_net_sales_paise",
    discountedOrders: "discounted_orders",
    orderValue: "swiggy_gmv_paise",
  },
};

/** Every stored key the page reads (orders included). */
export const DISCOUNTS_KEYS: readonly string[] = [
  ...new Set([
    OVERVIEW_ORDERS_KEY,
    ...APPS.flatMap((app) => Object.values(DISCOUNTS_DAILY_KEYS[app]) as string[]),
  ]),
].sort();

/** One stored key's sum on an app day over the picked outlets, and how many outlets had it. */
export type DiscountsKeySum = {
  platform: string;
  key: string;
  date: string;
  total: number;
  outlets: number;
};

/**
 * App days from the per-key sums. A day exists when it has a delivered-orders figure. A field is
 * null (no figure, never 0) when fewer outlets have it than reported orders that day. Zomato's
 * order value needs both its sales and its discount.
 */
export function assembleDiscountsDays(rows: readonly DiscountsKeySum[]): DiscountsDay[] {
  const byDay = new Map<string, Map<string, DiscountsKeySum>>();
  for (const row of rows) {
    if (row.platform !== "zomato" && row.platform !== "swiggy") continue;
    const id = row.platform + "|" + row.date;
    const map = byDay.get(id) ?? new Map<string, DiscountsKeySum>();
    // Rows stored on India midnight (the older form) and on UTC midnight land on the same civil
    // day: add them up instead of letting one replace the other.
    const seen = map.get(row.key);
    map.set(
      row.key,
      seen ? { ...seen, total: seen.total + row.total, outlets: seen.outlets + row.outlets } : row,
    );
    byDay.set(id, map);
  }
  const out: DiscountsDay[] = [];
  for (const [id, keys] of byDay) {
    const [app, date] = id.split("|") as [DiscountsApp, string];
    const orders = keys.get(OVERVIEW_ORDERS_KEY);
    if (!orders || orders.outlets === 0) continue;
    const sumOf = (key: string | undefined): number | null => {
      if (!key) return null;
      const row = keys.get(key);
      if (!row || row.outlets < orders.outlets) return null;
      return row.total;
    };
    const map = DISCOUNTS_DAILY_KEYS[app];
    const discount = sumOf(map.discount);
    const sales = sumOf(map.sales);
    out.push({
      app,
      date,
      orders: orders.total,
      discount,
      sales,
      orderValue:
        app === "zomato"
          ? discount == null || sales == null
            ? null
            : sales + discount
          : sumOf(map.orderValue),
      discountedOrders: sumOf(map.discountedOrders),
      offerSales: sumOf(map.offerSales),
    });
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
 * Live Discounts for a member of the restaurant. Membership is checked first, then the live
 * switch, so a stranger never learns whether a restaurant has live Discounts.
 */
export async function readDiscountsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<DiscountsData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(
      DISCOUNTS_LIVE_OFF_CODE,
      409,
      "Live Discounts is not switched on yet.",
    );
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readDiscounts(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

type KeySumRow = { platform: string; key: string; day: Date; total: number; outlets: number };
type LatestRow = { platform: string; latest: Date };
type OfferRow = {
  platform: string;
  ps: Date;
  pe: Date;
  name: string | null;
  nooffer: boolean | null;
  orders: number;
  promo: number;
  other: number;
  subtotal: number;
};
type OfferDayRow = { platform: string; day: Date; orders: number; promo: number; other: number };
type OfferOutletRow = { platform: string; outletId: string };

/**
 * Overview's answer (same range and the same payout estimate as Charges and Refunds, lagging
 * feeds kept), plus every app day of daily-report discount figures for the chart window and the
 * earlier period, and the offer rows from the payout files.
 */
export async function readDiscounts(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<DiscountsData> {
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
  const empty: DiscountsBlock = {
    from,
    toInclusive,
    compareFrom,
    compareToInclusive,
    days: [],
    offers: [],
    offerDays: [],
    offerOutlets: [],
    latestDaily: apps.map((app) => ({ app, date: null })),
  };
  if (outletIds.length === 0) return { ...overview, discounts: empty };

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
  // Offer weeks (dates, periodEnd exclusive) that overlap the range.
  const offerFrom = new Date(from + "T00:00:00.000Z");
  const offerTo = new Date(addIsoDays(toInclusive, 1) + "T00:00:00.000Z");
  const [sumRows, latestRows, offerRows, offerDayRows, offerOutletRows] = await Promise.all([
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
          AND key IN (${Prisma.join([...DISCOUNTS_KEYS])})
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
    db.$queryRaw<OfferRow[]>`
      SELECT platform, "periodStart" AS ps, "periodEnd" AS pe, "offerName" AS name,
        "isNoOffer" AS nooffer,
        coalesce(sum(coalesce("ordersDelivered", "orders")), 0)::float8 AS orders,
        coalesce(sum("promoDiscountPaise"), 0)::float8 AS promo,
        coalesce(sum("otherDiscountPaise"), 0)::float8 AS other,
        coalesce(sum("subtotalDeliveredPaise"), 0)::float8 AS subtotal
      FROM "offer_campaign_rows"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(outletIds)})
        AND platform IN (${Prisma.join([...apps])})
        AND "supersededAt" IS NULL
        AND "periodStart" < ${offerTo}
        AND "periodEnd" > ${offerFrom}
      GROUP BY platform, "periodStart", "periodEnd", "offerName", "isNoOffer"
    `,
    db.$queryRaw<OfferDayRow[]>`
      SELECT platform, "date" AS day,
        coalesce(sum("ordersDelivered"), 0)::float8 AS orders,
        coalesce(sum("promoDiscountPaise"), 0)::float8 AS promo,
        coalesce(sum("otherDiscountPaise"), 0)::float8 AS other
      FROM "offer_daily_rows"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(outletIds)})
        AND platform IN (${Prisma.join([...apps])})
        AND "supersededAt" IS NULL
        AND "date" >= ${offerFrom}
        AND "date" < ${offerTo}
      GROUP BY platform, "date"
    `,
    db.$queryRaw<OfferOutletRow[]>`
      SELECT DISTINCT platform, "outletId"
      FROM "offer_campaign_rows"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(outletIds)})
        AND platform IN (${Prisma.join([...apps])})
        AND "supersededAt" IS NULL
    `,
  ]);
  const days = assembleDiscountsDays(
    sumRows.map((row) => ({
      platform: row.platform,
      key: row.key,
      date: indiaCivilDate(row.day),
      total: Number(row.total),
      outlets: Number(row.outlets),
    })),
  ).filter((day) => day.date <= toInclusive && !missingDays.has(day.date));
  const isApp = (value: string): value is DiscountsApp => value === "zomato" || value === "swiggy";
  const dateOf = (value: Date) => value.toISOString().slice(0, 10);
  const offers: DiscountsOffer[] = offerRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      app: row.platform as DiscountsApp,
      from: dateOf(row.ps),
      toInclusive: addIsoDays(dateOf(row.pe), -1),
      name: row.name ?? "",
      noOffer: row.nooffer === true,
      orders: Number(row.orders),
      promoPaise: Number(row.promo),
      otherPaise: Number(row.other),
      subtotalPaise: Number(row.subtotal),
    }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
  const offerDays: DiscountsOfferDay[] = offerDayRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      app: row.platform as DiscountsApp,
      date: dateOf(row.day),
      orders: Number(row.orders),
      promoPaise: Number(row.promo),
      otherPaise: Number(row.other),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.app.localeCompare(b.app));
  const latest = new Map(latestRows.map((row) => [row.platform, indiaCivilDate(row.latest)]));
  return {
    ...overview,
    discounts: {
      from,
      toInclusive,
      compareFrom,
      compareToInclusive,
      days,
      offers,
      offerDays,
      offerOutlets: offerOutletRows
        .filter((row) => isApp(row.platform))
        .map((row) => ({ app: row.platform as DiscountsApp, outletId: row.outletId })),
      latestDaily: apps.map((app) => ({ app, date: latest.get(app) ?? null })),
    },
  };
}
