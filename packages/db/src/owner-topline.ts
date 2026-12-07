import type {
  OverviewPoint,
  OwnerToplineQuery,
  ToplineApp,
  ToplineAppWeeks,
  ToplineDailyPanel,
  ToplineData,
  ToplineOrder,
} from "@rakazo/contracts";
import {
  addIsoDays,
  civilDayBounds,
  civilRangeBounds,
  indiaCivilDate,
  TOPLINE_BILL_SIZE_KEYS,
  TOPLINE_MEALTIME_KEYS,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import type {
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import {
  chooseWeeks,
  OVERVIEW_ORDERS_KEY,
  overviewAsOf,
  overviewScopedSpans,
  overviewSelectedApps,
} from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/** Enough payout cycles for six months of Monthly trend plus the paid-week choice. */
const TOPLINE_LOOKBACK_DAYS = 220;
const PANEL_DAYS = 7;

/** One delivered, current payout order with a known gross. */
export type ToplineOrderRow = {
  outletId: string;
  platform: ToplineApp;
  cycleFrom: string;
  orderDate: string;
  valuePaise: number;
  packagingPaise: number | null;
};

export type ToplineAssembleInput = {
  today: string;
  platform: OwnerToplineQuery["platform"];
  outlets: readonly OverviewOutletRow[];
  selectedOutletIds: readonly string[];
  spans: readonly OverviewFeedSpan[];
  cycles: readonly OverviewCycleRow[];
  orders: readonly ToplineOrderRow[];
  facts: readonly OverviewDailyFact[];
};

function emptyPoint(date: string): OverviewPoint {
  return {
    date,
    salesPaise: 0,
    orders: 0,
    zomato: { salesPaise: 0, orders: 0 },
    swiggy: { salesPaise: 0, orders: 0 },
    outlets: {},
  };
}

function maxIso(values: readonly string[]): string | null {
  return [...values].sort().at(-1) ?? null;
}

/** Daily-report counts summed per outlet over the panel days. A key with no rows stays null. */
function panel(
  platform: ToplineApp,
  keys: readonly string[],
  facts: readonly OverviewDailyFact[],
  selectedOutletIds: readonly string[],
  from: string,
  toInclusive: string,
): ToplineDailyPanel {
  const byOutlet: Record<string, Record<string, number | null>> = {};
  for (const id of selectedOutletIds) {
    byOutlet[id] = Object.fromEntries(keys.map((key) => [key, null]));
  }
  for (const fact of facts) {
    if (fact.platform !== platform || !keys.includes(fact.key) || fact.value == null) continue;
    if (fact.date < from || fact.date > toInclusive) continue;
    const row = byOutlet[fact.outletId];
    if (!row) continue;
    row[fact.key] = (row[fact.key] ?? 0) + fact.value;
  }
  return { platform, from, toInclusive, byOutlet };
}

/** Pure: builds the Topline payload from loaded rows. */
export function assembleTopline(input: ToplineAssembleInput): ToplineData {
  const selected = new Set(input.selectedOutletIds);
  const cycles = input.cycles.filter((cycle) => selected.has(cycle.outletId));
  const apps = overviewSelectedApps(
    input.platform,
    input.outlets,
    input.selectedOutletIds,
    input.spans,
    cycles,
  );
  const weeks = chooseWeeks(cycles, apps);
  const appWeeks: ToplineAppWeeks[] = apps.map((platform) => {
    const choice = weeks.get(platform);
    const week = (value: { from: string; toInclusive: string } | null | undefined) =>
      value ? { from: value.from, toInclusive: value.toInclusive } : null;
    return {
      platform,
      latestPaidWeek: week(choice?.chosen),
      previousPaidWeek: week(choice?.previous),
      pendingWeek: week(choice?.pending),
    };
  });
  const orders = input.orders.filter(
    (order) => selected.has(order.outletId) && apps.includes(order.platform),
  );
  const pick = (which: "latestPaidWeek" | "previousPaidWeek"): ToplineOrder[] =>
    orders
      .filter((order) => {
        const week = appWeeks.find((item) => item.platform === order.platform)?.[which];
        return week != null && order.cycleFrom === week.from;
      })
      .map(({ outletId, platform, valuePaise, packagingPaise }) => ({
        outletId,
        platform,
        valuePaise,
        packagingPaise,
      }));

  // Trend: only orders from paid cycles, through the last day every shown app has paid.
  const paidCycle = new Set(
    cycles
      .filter((cycle) => cycle.paidAmountPaise != null)
      .map((cycle) => `${cycle.outletId}|${cycle.platform}|${cycle.from}`),
  );
  // Each app runs through its own latest paid week, so the newest paired week is whole.
  const appThrough = new Map(
    appWeeks.flatMap((item) =>
      item.latestPaidWeek ? [[item.platform, item.latestPaidWeek.toInclusive] as const] : [],
    ),
  );
  const historyThrough = maxIso([...appThrough.values()]);
  const byDay = new Map<string, OverviewPoint>();
  if (historyThrough) {
    for (const order of orders) {
      const through = appThrough.get(order.platform);
      if (!through || order.orderDate > through) continue;
      if (!paidCycle.has(`${order.outletId}|${order.platform}|${order.cycleFrom}`)) continue;
      const point = byDay.get(order.orderDate) ?? emptyPoint(order.orderDate);
      point.salesPaise += order.valuePaise;
      point.orders += 1;
      point[order.platform].salesPaise += order.valuePaise;
      point[order.platform].orders += 1;
      const outlets = point.outlets ?? {};
      const outlet = outlets[order.outletId] ?? {
        salesPaise: 0,
        orders: 0,
        zomato: { salesPaise: 0, orders: 0 },
        swiggy: { salesPaise: 0, orders: 0 },
      };
      outlet.salesPaise += order.valuePaise;
      outlet.orders += 1;
      outlet[order.platform].salesPaise += order.valuePaise;
      outlet[order.platform].orders += 1;
      outlets[order.outletId] = outlet;
      point.outlets = outlets;
      byDay.set(order.orderDate, point);
    }
  }

  const spans = overviewScopedSpans(input.spans, input.selectedOutletIds, apps);
  const asOf = overviewAsOf(spans, input.today);
  const panelFrom = addIsoDays(asOf, -(PANEL_DAYS - 1));
  const hasDaily = spans.length > 0;
  return {
    asOf,
    lastUpdatedLabel: "",
    outlets: input.outlets.map((outlet) => ({
      id: outlet.id,
      name: outlet.name,
      ...(outlet.area ? { area: outlet.area } : {}),
      platforms: [...outlet.linked],
    })),
    apps: appWeeks,
    current: pick("latestPaidWeek"),
    previous: pick("previousPaidWeek"),
    history: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    historyThrough,
    mealtime:
      hasDaily && apps.includes("zomato")
        ? panel(
            "zomato",
            TOPLINE_MEALTIME_KEYS,
            input.facts,
            input.selectedOutletIds,
            panelFrom,
            asOf,
          )
        : null,
    billSize:
      hasDaily && apps.includes("swiggy")
        ? panel(
            "swiggy",
            TOPLINE_BILL_SIZE_KEYS,
            input.facts,
            input.selectedOutletIds,
            panelFrom,
            asOf,
          )
        : null,
  };
}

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
type OrderRow = {
  outletId: string;
  platform: string;
  cycleStart: Date;
  orderDate: Date;
  gross: number;
  packaging: number | null;
};
type FactRow = {
  outletId: string;
  platform: string;
  key: string;
  periodStart: Date;
  value: number | null;
};

function isApp(value: string): value is ToplineApp {
  return value === "zomato" || value === "swiggy";
}

/** Four reads, then pure assembly. Callers already hold the tenant context. */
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
  const base = {
    today,
    platform: query.platform,
    outlets,
    selectedOutletIds,
  };
  if (selectedOutletIds.length === 0) {
    return assembleTopline({ ...base, spans: [], cycles: [], orders: [], facts: [] });
  }
  const since = civilDayBounds(addIsoDays(today, -TOPLINE_LOOKBACK_DAYS)).start;
  const [spanRows, cycleRows, orderRows] = await Promise.all([
    db.$queryRaw<SpanRow[]>`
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
    `,
    db.payoutCycle.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: selectedOutletIds },
        supersededAt: null,
        cycleStart: { gte: since },
      },
      select: {
        outletId: true,
        platform: true,
        cycleId: true,
        cycleStart: true,
        cycleEnd: true,
        paidAmountPaise: true,
      },
    }),
    // Delivered only; a null (pending) gross is left out, never counted as 0.
    db.$queryRaw<OrderRow[]>`
      SELECT "outletId", platform, "cycleStart", "orderDate",
        "gross_sales_paise"::float8 AS gross, "packaging_paise"::float8 AS packaging
      FROM "payout_orders"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN ('zomato', 'swiggy')
        AND "supersededAt" IS NULL
        AND upper("orderStatus") = 'DELIVERED'
        AND "gross_sales_paise" IS NOT NULL
        AND "cycleStart" >= ${since}
    `,
  ]);
  const spans: OverviewFeedSpan[] = spanRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as ToplineApp,
      first: indiaCivilDate(row.first),
      latest: indiaCivilDate(row.latest),
    }));
  const cycles: OverviewCycleRow[] = cycleRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as ToplineApp,
      cycleId: row.cycleId,
      from: indiaCivilDate(row.cycleStart),
      toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
      paidAmountPaise: row.paidAmountPaise,
      grossSalesPaise: null,
      commissionPaise: null,
      platformFeesPaise: null,
      taxesPaise: null,
      tdsPaise: null,
      tcsPaise: null,
      complaintsCancellationChargesPaise: null,
      adSpendPaise: null,
    }));
  const orders: ToplineOrderRow[] = orderRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as ToplineApp,
      cycleFrom: indiaCivilDate(row.cycleStart),
      orderDate: indiaCivilDate(row.orderDate),
      valuePaise: Number(row.gross),
      packagingPaise: row.packaging == null ? null : Number(row.packaging),
    }));
  const asOf = overviewAsOf(
    overviewScopedSpans(
      spans,
      selectedOutletIds,
      overviewSelectedApps(query.platform, outlets, selectedOutletIds, spans, cycles),
    ),
    today,
  );
  const window = civilRangeBounds(addIsoDays(asOf, -(PANEL_DAYS - 1)), addIsoDays(asOf, 1));
  const factRows = await db.$queryRaw<FactRow[]>`
    SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
      "outletId", platform, key, "periodStart", "value"::float8 AS value
    FROM "restaurant_metric_values"
    WHERE "restaurantId" = ${scope.restaurantId}
      AND "spaceId" = ${scope.spaceId}
      AND "outletId" IN (${Prisma.join(selectedOutletIds)})
      AND platform IN ('zomato', 'swiggy')
      AND key IN (${Prisma.join([...TOPLINE_MEALTIME_KEYS, ...TOPLINE_BILL_SIZE_KEYS])})
      AND granularity = 'day'
      AND "rowRole" = 'fact'
      AND "supersededAt" IS NULL
      AND "periodStart" >= ${window.start}
      AND "periodStart" < ${window.end}
    ORDER BY "outletId", platform, key, "periodStart", "capturedAt" DESC
  `;
  const facts: OverviewDailyFact[] = factRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as ToplineApp,
      key: row.key,
      date: indiaCivilDate(row.periodStart),
      value: row.value == null ? null : Number(row.value),
    }));
  return assembleTopline({ ...base, spans, cycles, orders, facts });
}
