import type { OverviewData, OwnerOverviewQuery } from "@rakazo/contracts";
import {
  addIsoDays,
  adsPaiseFrom,
  civilDayBounds,
  civilRangeBounds,
  gstSplitSums,
  indiaCivilDate,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import type {
  OverviewApp,
  OverviewAssembleInput,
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
import type { PayoutCycleSpan, PayoutDayRow } from "./payout-day-estimate.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/** How far back payout cycles are read: enough for the trailing payout weeks even when late. */
const CYCLE_LOOKBACK_DAYS = 120;
/** Extra days before the shown range, so the payout weeks behind its first day are loaded too. */
const CYCLE_LEAD_DAYS = 35;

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
type PayoutDaySumRow = {
  outletId: string;
  platform: string;
  orderDate: Date;
  cycleId: string;
  net: number;
  gross: number;
  charges: number;
  refunds: number;
  cancelled: number;
  discounts: number;
  commission: number;
  fees: number;
  taxes: number;
  tds_tcs: number;
  cv: number;
  gst_collected: number;
  gst_deduction: number;
  gst_collected_blank: number;
  tds: number;
  tcs: number;
};

/** The Accounting parts of one day's sums; the 9(5) split is the shared gstSplit rule. */
function accountingDayParts(app: OverviewApp, row: PayoutDaySumRow) {
  const collected = Number(row.gst_collected);
  const blank = Number(row.gst_collected_blank);
  const split = gstSplitSums(app, {
    collectedPaise: collected,
    deductionPaise: Number(row.gst_deduction),
    collectedBlankPaise: blank,
  });
  return {
    cvPaise: Number(row.cv),
    // Every row's GST counts as collected. Zomato rows with a blank cell are left out of the split
    // (the reader then marks the range Not available); Swiggy's count as all paid by Swiggy.
    gstCollectedPaise: collected + blank,
    gstPaid95Paise: split.paidByAppPaise,
    gstLeftPaise: split.leftWithYouPaise,
    tdsPaise: Number(row.tds),
    tcsPaise: Number(row.tcs),
  };
}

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
  // Overview and Payouts read the same payout days as Charges, P&L and Accounting.
  return loadOverview(db, scope, query, today, (input) =>
    assembleOverview({ ...input, keepLaggingFeeds: true }),
  );
}

/** Loads Overview's rows once and hands them to an assembler (Overview, Charges). */
export async function loadOverview<T>(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today: string,
  assemble: (input: OverviewAssembleInput) => T,
): Promise<T> {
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
    return assemble({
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
    allApps,
    asOf,
    from: loadFrom,
  } = overviewScopedWindow(request, today, outlets, selectedOutletIds, spans);
  // Payout cycles from well before the range, and daily facts from the same day, so the
  // estimate's trailing payout weeks have both their payout rows and their daily base.
  const lookback = addIsoDays(asOf, -CYCLE_LOOKBACK_DAYS);
  const lead = addIsoDays(loadFrom, -CYCLE_LEAD_DAYS);
  const [cycleDay = lookback] = [lead, lookback].sort();
  const [factsFrom = loadFrom] = [cycleDay, loadFrom].sort();
  const window = civilRangeBounds(factsFrom, addIsoDays(asOf, 1));
  const cycleFrom = civilDayBounds(cycleDay).start;

  if (apps.length === 0) {
    return assemble({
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

  const [factRows, cycleRows, cancelledRows, orderDayRows, adjustmentRows] = await Promise.all([
    db.$queryRaw<FactRow[]>`
      SELECT DISTINCT ON ("outletId", platform, key, "periodStart")
        "outletId", platform, key, "periodStart", "value"::float8 AS value
      FROM "restaurant_metric_values"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(allApps)})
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
        AND platform IN (${Prisma.join(allApps)})
        AND "supersededAt" IS NULL
        AND upper("orderStatus") <> 'DELIVERED'
        AND "net_payout_paise" IS NOT NULL
        AND "cycleStart" >= ${cycleFrom}
      GROUP BY "outletId", platform, "cycleId"
    `,
    db.$queryRaw<PayoutDaySumRow[]>`
      SELECT "outletId", platform, "orderDate", "cycleId",
        coalesce(sum("net_payout_paise"), 0)::float8 AS net,
        coalesce(sum("gross_sales_paise"), 0)::float8 AS gross,
        coalesce(sum(
          coalesce("commission_paise", 0) + coalesce("platform_fees_paise", 0)
          + coalesce("taxes_paise", 0) + coalesce("tds_paise", 0) + coalesce("tcs_paise", 0)
        ), 0)::float8 AS charges,
        coalesce(sum("complaints_cancellation_charges_paise"), 0)::float8 AS refunds,
        coalesce(sum("net_payout_paise") FILTER (WHERE upper("orderStatus") <> 'DELIVERED'), 0)::float8
          AS cancelled,
        coalesce(sum("discount_paise"), 0)::float8 AS discounts,
        coalesce(sum("commission_paise"), 0)::float8 AS commission,
        coalesce(sum("platform_fees_paise"), 0)::float8 AS fees,
        coalesce(sum("taxes_paise"), 0)::float8 AS taxes,
        coalesce(sum(coalesce("tds_paise", 0) + coalesce("tcs_paise", 0)), 0)::float8 AS tds_tcs,
        coalesce(sum("cv_paise"), 0)::float8 AS cv,
        coalesce(sum("gst_collected_paise") FILTER (WHERE "gst_deduction_paise" IS NOT NULL), 0)::float8
          AS gst_collected,
        coalesce(sum("gst_deduction_paise"), 0)::float8 AS gst_deduction,
        coalesce(sum("gst_collected_paise") FILTER (WHERE "gst_deduction_paise" IS NULL), 0)::float8
          AS gst_collected_blank,
        coalesce(sum("tds_paise"), 0)::float8 AS tds,
        coalesce(sum("tcs_paise"), 0)::float8 AS tcs
      FROM "payout_orders"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND "outletId" IN (${Prisma.join(selectedOutletIds)})
        AND platform IN (${Prisma.join(allApps)})
        AND "supersededAt" IS NULL
        AND "cycleStart" >= ${cycleFrom}
      GROUP BY "outletId", platform, "orderDate", "cycleId"
    `,
    db.payoutAdjustment.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: selectedOutletIds },
        platform: { in: [...allApps] },
        supersededAt: null,
        periodFrom: { gte: cycleFrom },
      },
      select: { outletId: true, platform: true, cycleId: true, type: true, amountPaise: true },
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

  // Kind H: order sums per day, and each cycle's ad charge (spread over its days).
  const payoutOrders: PayoutDayRow[] = orderDayRows
    .filter((row) => isApp(row.platform))
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as OverviewApp,
      date: indiaCivilDate(row.orderDate),
      cycleId: row.cycleId,
      netPayoutPaise: Number(row.net),
      orderValuePaise: Number(row.gross),
      chargesPaise: Number(row.charges),
      refundsPaise: Number(row.refunds),
      cancelledPayoutPaise: Number(row.cancelled),
      discountsPaise: Number(row.discounts),
      commissionPaise: Number(row.commission),
      feesPaise: Number(row.fees),
      taxesPaise: Number(row.taxes),
      tdsTcsPaise: Number(row.tds_tcs),
      ...accountingDayParts(row.platform as OverviewApp, row),
    }));
  const cycleKey = (row: { outletId: string; platform: string; cycleId: string }) =>
    `${row.outletId}|${row.platform}|${row.cycleId}`;
  const withOrders = new Set(payoutOrders.map(cycleKey));
  const orderNetBy = new Map<string, number>();
  for (const row of payoutOrders) {
    orderNetBy.set(cycleKey(row), (orderNetBy.get(cycleKey(row)) ?? 0) + row.netPayoutPaise);
  }
  const adjustmentsBy = new Map<string, { label: string; amountPaise: number }[]>();
  for (const row of adjustmentRows) {
    const list = adjustmentsBy.get(cycleKey(row)) ?? [];
    list.push({ label: row.type, amountPaise: row.amountPaise });
    adjustmentsBy.set(cycleKey(row), list);
  }
  const payoutCycles: PayoutCycleSpan[] = cycles.map((cycle) => ({
    outletId: cycle.outletId,
    platform: cycle.platform,
    cycleId: cycle.cycleId,
    from: cycle.from,
    toInclusive: cycle.toInclusive,
    adsPaise: adsPaiseFrom(cycle.adSpendPaise, adjustmentsBy.get(cycleKey(cycle)) ?? []) ?? 0,
    hasAdLine: adsPaiseFrom(cycle.adSpendPaise, adjustmentsBy.get(cycleKey(cycle)) ?? []) != null,
    hasOrders: withOrders.has(cycleKey(cycle)),
    paidPaise: cycle.paidAmountPaise,
    orderNetPaise: orderNetBy.get(cycleKey(cycle)) ?? 0,
  }));

  return assemble({
    request,
    today,
    outlets,
    selectedOutletIds,
    spans,
    facts,
    cycles,
    cancelled,
    payoutCycles,
    payoutOrders,
  });
}
