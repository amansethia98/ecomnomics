import type {
  ChargesBlock,
  ChargesCycle,
  ChargesData,
  ChargesMissingCycle,
  OwnerOverviewQuery,
} from "@rakazo/contracts";
import {
  addIsoDays,
  adsPaiseFrom,
  CHARGES_LIVE_OFF_CODE,
  chargesCycleId,
  civilDayBounds,
  comparisonRange,
  indiaCivilDate,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { loadOverview } from "./owner-overview.js";
import type { OverviewFeedSpan } from "./owner-overview-assemble.js";
import { assembleOverviewDetailed } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

type App = "zomato" | "swiggy";
const APP_ORDER: readonly App[] = ["zomato", "swiggy"];
/** Cycles are weekly; a cycle not in yet is the next week after the newest stored one. */
const CYCLE_DAYS = 7;

/** A stored cycle with its order-row sums, as the cycle list needs it. Dates are IST civil days. */
export type ChargesCycleInput = {
  outletId: string;
  platform: App;
  cycleId: string;
  from: string;
  toInclusive: string;
  settlementDate: string | null;
  settled: boolean;
  paidPaise: number | null;
  /** The cycle row's ad charge; null when neither the row nor an ad line has it. */
  adsPaise: number | null;
  adLines: { label: string; paise: number }[];
  refLast4: string | null;
  /** Σ of the cycle's current order rows; null when it has none. */
  orders: {
    orderValue: number;
    discounts: number;
    commission: number;
    fees: number;
    taxes: number;
    tds: number;
    tcs: number;
    gstCollected: number;
    refunds: number;
    net: number;
    delivered: number;
    cancelled: number;
  } | null;
};

/**
 * The cycle list: every cycle touching the range, totals built from its order rows (they equal
 * the cycle row to the paisa where both exist), newest first. A cycle with no order rows is not
 * a figure yet and is left out (it shows in the "Not in yet" line instead).
 */
export function assembleChargeCycles(input: {
  cycles: readonly ChargesCycleInput[];
  outlets: readonly { id: string; name: string }[];
  /**
   * From the payout estimate, keyed `outletId|platform|cycleId`: the worked-out ad charge of a
   * cycle with no ad line yet, or null when it can't be worked out.
   */
  cycleAdCharges?: ReadonlyMap<string, number | null>;
}): ChargesCycle[] {
  const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  const order = new Map(input.outlets.map((outlet, index) => [outlet.id, index]));
  const { cycleAdCharges } = input;
  const sorted = input.cycles
    .filter((cycle) => cycle.orders)
    .sort(
      (a, b) =>
        b.from.localeCompare(a.from) ||
        APP_ORDER.indexOf(a.platform) - APP_ORDER.indexOf(b.platform) ||
        (order.get(a.outletId) ?? 0) - (order.get(b.outletId) ?? 0),
    );
  const seen = new Map<string, number>();
  return sorted.map((cycle) => {
    const sums = cycle.orders ?? {
      orderValue: 0,
      discounts: 0,
      commission: 0,
      fees: 0,
      taxes: 0,
      tds: 0,
      tcs: 0,
      gstCollected: 0,
      refunds: 0,
      net: 0,
      delivered: 0,
      cancelled: 0,
    };
    const base = chargesCycleId(cycle.platform, cycle.from);
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    const charges = sums.commission + sums.fees + sums.taxes + sums.tds + sums.tcs;
    const ads = cycle.adsPaise;
    const net = Math.round(sums.net - (ads ?? 0));
    const status: ChargesCycle["status"] =
      !cycle.settled && !cycle.settlementDate
        ? "pending"
        : cycle.paidPaise == null
          ? "settled_no_amount"
          : "paid";
    return {
      id: chargesCycleId(cycle.platform, cycle.from, nth),
      app: cycle.platform,
      outletName: nameOf.get(cycle.outletId) ?? "One outlet",
      from: cycle.from,
      toInclusive: cycle.toInclusive,
      status,
      settlementDate: status === "paid" ? cycle.settlementDate : null,
      orderValuePaise: sums.orderValue,
      discountsPaise: sums.discounts,
      commissionPaise: sums.commission,
      feesPaise: sums.fees,
      taxesPaise: sums.taxes,
      tdsPaise: sums.tds,
      tcsPaise: sums.tcs,
      chargesPaise: charges,
      gstCollectedPaise: sums.gstCollected,
      refundsPaise: sums.refunds,
      adsPaise: ads,
      adLines: cycle.adLines,
      netPayoutPaise: net,
      paidPaise: status === "paid" ? cycle.paidPaise : null,
      duePaise: status === "pending" ? net : null,
      ...(ads == null
        ? {
            adLineMissing: true,
            // Not in the estimate's list: no daily ad spend on its days, so nothing to take off.
            estimatedAdsPaise: (() => {
              const k = cycle.outletId + "|" + cycle.platform + "|" + cycle.cycleId;
              return cycleAdCharges?.has(k) ? (cycleAdCharges.get(k) ?? null) : 0;
            })(),
          }
        : {}),
      refLast4: cycle.refLast4 ? cycle.refLast4.slice(-4) : null,
      delivered: sums.delivered,
      cancelled: sums.cancelled,
    };
  });
}

/**
 * Weekly cycles expected in the range whose file has not arrived: the weeks after each
 * outlet-app's newest stored cycle that start on or before the range end and on or before its
 * newest daily report (an app with no daily data for those days isn't expected to have a file).
 * Zomato first, newest first.
 */
export function missingChargeCycles(input: {
  from: string;
  toInclusive: string;
  newest: readonly { outletId: string; platform: App; toInclusive: string }[];
  spans: readonly Pick<OverviewFeedSpan, "outletId" | "platform" | "latest">[];
  outlets: readonly { id: string; name: string }[];
  /** Stored cycles in the range: one with no order rows yet is not in yet either. */
  stored?: readonly Pick<
    ChargesCycleInput,
    "outletId" | "platform" | "from" | "toInclusive" | "orders"
  >[];
}): ChargesMissingCycle[] {
  const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  const out: ChargesMissingCycle[] = [];
  for (const cycle of input.stored ?? []) {
    if (cycle.orders) continue;
    out.push({
      app: cycle.platform,
      outletName: nameOf.get(cycle.outletId) ?? "One outlet",
      from: cycle.from,
      toInclusive: cycle.toInclusive,
    });
  }
  for (const item of input.newest) {
    const span = input.spans.find(
      (row) => row.outletId === item.outletId && row.platform === item.platform,
    );
    if (!span) continue;
    const limit = span.latest < input.toInclusive ? span.latest : input.toInclusive;
    for (
      let start = addIsoDays(item.toInclusive, 1);
      start <= limit;
      start = addIsoDays(start, CYCLE_DAYS)
    ) {
      const end = addIsoDays(start, CYCLE_DAYS - 1);
      if (end < input.from) continue;
      out.push({
        app: item.platform,
        outletName: nameOf.get(item.outletId) ?? "One outlet",
        from: start,
        toInclusive: end,
      });
    }
  }
  return out.sort(
    (a, b) =>
      APP_ORDER.indexOf(a.app) - APP_ORDER.indexOf(b.app) ||
      b.from.localeCompare(a.from) ||
      a.outletName.localeCompare(b.outletName),
  );
}

/**
 * Live Charges for a member of the restaurant. Membership is checked first, then the live
 * switch, so a stranger never learns whether a restaurant has live Charges.
 */
export async function readChargesForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<ChargesData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(
      CHARGES_LIVE_OFF_CODE,
      409,
      "Live Charges is not switched on yet.",
    );
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readCharges(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

type CycleSumRow = {
  outletId: string;
  platform: string;
  cycleId: string;
  gross: number;
  disc: number;
  comm: number;
  fees: number;
  tax: number;
  tds: number;
  tcs: number;
  gstc: number;
  cc: number;
  net: number;
  delivered: number;
  cancelled: number;
};

/** Overview's answer (same range, same timeline), every chart day per app, and the cycles. */
export async function readCharges(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<ChargesData> {
  const loaded = await loadOverview(db, scope, query, today, (input) => ({
    ...assembleOverviewDetailed({ ...input, charges: true }),
    spans: input.spans,
  }));
  const overview = loaded.data;
  const range = comparisonRange({
    preset: query.preset,
    asOf: overview.asOf,
    compare: "off",
    custom:
      query.preset === "custom" && query.from && query.toInclusive
        ? { from: query.from, toInclusive: query.toInclusive }
        : undefined,
  });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);
  const empty = (): ChargesBlock => ({ from, toInclusive, days: [], cycles: [], notInYet: [] });
  const outlets = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const outletIds = query.outletIds
    ? outlets.filter((outlet) => query.outletIds?.includes(outlet.id)).map((outlet) => outlet.id)
    : outlets.map((outlet) => outlet.id);
  const days = loaded.chartDays.map((row) => ({
    app: row.app,
    date: row.date,
    kind: row.kind,
    orderValuePaise: row.orderValuePaise,
    chargesPaise: row.chargesPaise,
    commissionPaise: row.commissionPaise,
  }));
  if (outletIds.length === 0) return { ...overview, charges: empty() };

  const rangeStart = civilDayBounds(from).start;
  const rangeEnd = civilDayBounds(addIsoDays(toInclusive, 1)).start;
  const [cycleRows, newestRows, settledRows] = await Promise.all([
    db.payoutCycle.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: outletIds },
        platform: { in: [...APP_ORDER] },
        supersededAt: null,
        cycleStart: { lt: rangeEnd },
        cycleEnd: { gt: rangeStart },
      },
      select: {
        outletId: true,
        platform: true,
        cycleId: true,
        cycleStart: true,
        cycleEnd: true,
        settlementDate: true,
        settlementStatus: true,
        paidAmountPaise: true,
        adSpendPaise: true,
        utrLast4: true,
      },
    }),
    db.payoutCycle.groupBy({
      by: ["outletId", "platform"],
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: outletIds },
        platform: { in: [...APP_ORDER] },
        supersededAt: null,
      },
      _max: { cycleEnd: true },
    }),
    db.payoutCycle.groupBy({
      by: ["platform"],
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        outletId: { in: outletIds },
        platform: { in: [...APP_ORDER] },
        supersededAt: null,
        settlementStatus: { equals: "settled", mode: "insensitive" },
      },
      _max: { cycleEnd: true },
    }),
  ]);
  const cycleIds = [...new Set(cycleRows.map((row) => row.cycleId))];
  const [sumRows, adjustments] =
    cycleIds.length === 0
      ? [[] as CycleSumRow[], []]
      : await Promise.all([
          db.$queryRaw<CycleSumRow[]>`
            SELECT "outletId", platform, "cycleId",
              coalesce(sum("gross_sales_paise"), 0)::float8 AS gross,
              coalesce(sum("discount_paise"), 0)::float8 AS disc,
              coalesce(sum("commission_paise"), 0)::float8 AS comm,
              coalesce(sum("platform_fees_paise"), 0)::float8 AS fees,
              coalesce(sum("taxes_paise"), 0)::float8 AS tax,
              coalesce(sum("tds_paise"), 0)::float8 AS tds,
              coalesce(sum("tcs_paise"), 0)::float8 AS tcs,
              coalesce(sum("gst_collected_paise"), 0)::float8 AS gstc,
              coalesce(sum("complaints_cancellation_charges_paise"), 0)::float8 AS cc,
              coalesce(sum("net_payout_paise"), 0)::float8 AS net,
              (count(*) FILTER (WHERE upper("orderStatus") = 'DELIVERED'))::float8 AS delivered,
              (count(*) FILTER (WHERE upper("orderStatus") <> 'DELIVERED'))::float8 AS cancelled
            FROM "payout_orders"
            WHERE "restaurantId" = ${scope.restaurantId}
              AND "spaceId" = ${scope.spaceId}
              AND "outletId" IN (${Prisma.join(outletIds)})
              AND "cycleId" IN (${Prisma.join(cycleIds)})
              AND "supersededAt" IS NULL
            GROUP BY "outletId", platform, "cycleId"
          `,
          db.payoutAdjustment.findMany({
            where: {
              restaurantId: scope.restaurantId,
              spaceId: scope.spaceId,
              outletId: { in: outletIds },
              cycleId: { in: cycleIds },
              supersededAt: null,
            },
            select: {
              outletId: true,
              platform: true,
              cycleId: true,
              type: true,
              amountPaise: true,
            },
          }),
        ]);
  const key = (row: { outletId: string; platform: string; cycleId: string }) =>
    row.outletId + "|" + row.platform + "|" + row.cycleId;
  const sumsBy = new Map(sumRows.map((row) => [key(row), row]));
  const adjustBy = new Map<string, { label: string; amountPaise: number }[]>();
  for (const row of adjustments) {
    const list = adjustBy.get(key(row)) ?? [];
    list.push({ label: row.type, amountPaise: row.amountPaise });
    adjustBy.set(key(row), list);
  }
  const isApp = (value: string): value is App => value === "zomato" || value === "swiggy";
  const cycles: ChargesCycleInput[] = cycleRows
    .filter((row) => isApp(row.platform))
    .map((row) => {
      const sums = sumsBy.get(key(row));
      const lines = adjustBy.get(key(row)) ?? [];
      const ads = adsPaiseFrom(row.adSpendPaise, lines);
      const adLines = lines
        .filter((line) => adsPaiseFrom(null, [line]) != null)
        .map((line) => ({ label: line.label, paise: line.amountPaise }));
      return {
        outletId: row.outletId,
        platform: row.platform as App,
        cycleId: row.cycleId,
        from: indiaCivilDate(row.cycleStart),
        // A cycle's stored end is exclusive.
        toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
        settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
        settled: row.settlementStatus.toLowerCase() === "settled",
        paidPaise: row.paidAmountPaise,
        adsPaise: ads,
        adLines: adLines.length > 0 || ads == null ? adLines : [{ label: "Ads", paise: ads }],
        refLast4: row.utrLast4,
        orders: sums
          ? {
              orderValue: Number(sums.gross),
              discounts: Number(sums.disc),
              commission: Number(sums.comm),
              fees: Number(sums.fees),
              taxes: Number(sums.tax),
              tds: Number(sums.tds),
              tcs: Number(sums.tcs),
              gstCollected: Number(sums.gstc),
              refunds: Number(sums.cc),
              net: Number(sums.net),
              delivered: Number(sums.delivered),
              cancelled: Number(sums.cancelled),
            }
          : null,
      };
    });
  const newest = newestRows
    .filter((row) => isApp(row.platform) && row._max.cycleEnd)
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as App,
      toInclusive: addIsoDays(indiaCivilDate(row._max.cycleEnd as Date), -1),
    }));
  const selectedOutlets = outlets.filter((outlet) => outletIds.includes(outlet.id));
  // A lagging app left out of this range still has a last actual payout to name (the
  // callout and "Last actual payout" read it); the estimate only sees in-range feeds.
  const settledEnd = new Map(
    settledRows
      .filter((row) => row._max.cycleEnd)
      .map((row) => [row.platform, addIsoDays(indiaCivilDate(row._max.cycleEnd as Date), -1)]),
  );
  const platforms = overview.platforms.map((block) => {
    const estimate = block.payoutEstimate;
    const last = settledEnd.get(block.platform);
    if (!estimate || estimate.lastActual || estimate.days > 0 || !last) return block;
    return { ...block, payoutEstimate: { ...estimate, lastActual: last } };
  });
  return {
    ...overview,
    platforms,
    charges: {
      from,
      toInclusive,
      days,
      cycles: assembleChargeCycles({
        cycles,
        outlets: selectedOutlets,
        cycleAdCharges: loaded.cycleAdCharges,
      }),
      notInYet: missingChargeCycles({
        from,
        toInclusive,
        newest,
        spans: loaded.spans,
        outlets: selectedOutlets,
        stored: cycles,
      }),
    },
  };
}
