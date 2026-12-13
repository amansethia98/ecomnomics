import type { OwnerOverviewQuery, PayoutBank, PayoutsData } from "@rakazo/contracts";
import {
  addIsoDays,
  adsPaiseFrom,
  civilDayBounds,
  comparisonRange,
  indiaCivilDate,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { readOverview } from "./owner-overview.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/** How far back a cycle with no pay date yet is still shown as due. */
const DUE_LOOKBACK_DAYS = 45;

/** A stored payout cycle as the bank panel needs it. Dates are IST civil days. */
export type PayoutBankCycle = {
  outletId: string;
  platform: "zomato" | "swiggy";
  cycleId: string;
  from: string;
  toInclusive: string;
  /** The day the money landed, or null when the file has no pay date yet. */
  settlementDate: string | null;
  /** The file marks the cycle settled (paid), even when it carries no pay date. */
  settled: boolean;
  paidPaise: number | null;
  /** Ad charge for the cycle (invoice plus adjustments). */
  adsPaise: number;
  /** The file has an ad line for the cycle (a real ₹0 counts). Missing: taken as true. */
  hasAdLine?: boolean;
  /** Σ of the cycle's current order rows' net payout (before ads); null when it has no rows. */
  orderNetPaise: number | null;
  refLast4: string | null;
};

/**
 * Bank payments that landed in the shown dates, exact (kind E). A missing paid amount is worked
 * out as order net payout minus ad charge and labelled. A cycle that is not settled yet, has
 * order rows and no pay date is listed as due.
 */
export function assemblePayoutBank(input: {
  from: string;
  toInclusive: string;
  cycles: readonly PayoutBankCycle[];
  outlets: readonly { id: string; name: string }[];
}): PayoutBank {
  const nameOf = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  const rows: PayoutBank["rows"] = [];
  const due: PayoutBank["due"] = [];
  for (const cycle of input.cycles) {
    const outletName = nameOf.get(cycle.outletId) ?? "One outlet";
    const adLineMissing = cycle.hasAdLine === false;
    const workedOut =
      cycle.orderNetPaise == null ? null : Math.round(cycle.orderNetPaise - cycle.adsPaise);
    if (cycle.settlementDate) {
      if (cycle.settlementDate < input.from || cycle.settlementDate > input.toInclusive) continue;
      const paise = cycle.paidPaise ?? workedOut;
      if (paise == null) continue;
      rows.push({
        date: cycle.settlementDate,
        app: cycle.platform,
        cycleFrom: cycle.from,
        cycleTo: cycle.toInclusive,
        outletName,
        paise,
        workedOut: cycle.paidPaise == null,
        refLast4: cycle.refLast4,
        ...(cycle.paidPaise == null && adLineMissing ? { adLineMissing: true } : {}),
      });
    } else if (!cycle.settled && workedOut != null) {
      due.push({
        app: cycle.platform,
        cycleFrom: cycle.from,
        cycleTo: cycle.toInclusive,
        outletName,
        paise: workedOut,
        ...(adLineMissing ? { adLineMissing: true } : {}),
      });
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || a.app.localeCompare(b.app));
  due.sort((a, b) => b.cycleFrom.localeCompare(a.cycleFrom));
  return { from: input.from, toInclusive: input.toInclusive, rows, due };
}

/** Live Payouts for a member of the restaurant; the reads run inside the tenant. */
export async function readPayoutsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<PayoutsData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readPayouts(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      today,
    ),
  );
}

/** Overview's answer (same range, same timeline), then the bank payments in that range. */
export async function readPayouts(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<PayoutsData> {
  const overview = await readOverview(db, scope, query, today);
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
  const outlets = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: { id: true, name: true },
  });
  const outletIds = query.outletIds
    ? outlets.filter((outlet) => query.outletIds?.includes(outlet.id)).map((outlet) => outlet.id)
    : outlets.map((outlet) => outlet.id);
  if (outletIds.length === 0) {
    return { ...overview, bank: { from, toInclusive, rows: [], due: [] } };
  }
  const paidFrom = civilDayBounds(from).start;
  const paidTo = civilDayBounds(addIsoDays(toInclusive, 1)).start;
  const dueFrom = civilDayBounds(addIsoDays(overview.asOf, -DUE_LOOKBACK_DAYS)).start;
  const cycleRows = await db.payoutCycle.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: { in: outletIds },
      platform: { in: ["zomato", "swiggy"] },
      supersededAt: null,
      OR: [
        { settlementDate: { gte: paidFrom, lt: paidTo } },
        { settlementDate: null, cycleStart: { gte: dueFrom } },
      ],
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
  });
  const cycleIds = [...new Set(cycleRows.map((row) => row.cycleId))];
  const [orderSums, adjustments] =
    cycleIds.length === 0
      ? [[], []]
      : await Promise.all([
          db.payoutOrder.groupBy({
            by: ["outletId", "platform", "cycleId"],
            where: {
              restaurantId: scope.restaurantId,
              spaceId: scope.spaceId,
              outletId: { in: outletIds },
              cycleId: { in: cycleIds },
              supersededAt: null,
            },
            _sum: { netPayoutPaise: true },
            _count: { _all: true },
          }),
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
  const netBy = new Map(
    orderSums
      .filter((row) => row._count._all > 0)
      .map((row) => [key(row), Number(row._sum.netPayoutPaise ?? 0)]),
  );
  const adjustBy = new Map<string, { label: string; amountPaise: number }[]>();
  for (const row of adjustments) {
    const list = adjustBy.get(key(row)) ?? [];
    list.push({ label: row.type, amountPaise: row.amountPaise });
    adjustBy.set(key(row), list);
  }
  const cycles: PayoutBankCycle[] = cycleRows
    .filter((row) => row.platform === "zomato" || row.platform === "swiggy")
    .map((row) => ({
      outletId: row.outletId,
      platform: row.platform as "zomato" | "swiggy",
      cycleId: row.cycleId,
      from: indiaCivilDate(row.cycleStart),
      // A cycle's stored end is exclusive.
      toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
      settlementDate: row.settlementDate ? indiaCivilDate(row.settlementDate) : null,
      settled: row.settlementStatus.toLowerCase() === "settled",
      paidPaise: row.paidAmountPaise,
      adsPaise: adsPaiseFrom(row.adSpendPaise, adjustBy.get(key(row)) ?? []) ?? 0,
      hasAdLine: adsPaiseFrom(row.adSpendPaise, adjustBy.get(key(row)) ?? []) != null,
      orderNetPaise: netBy.get(key(row)) ?? null,
      refLast4: row.utrLast4,
    }));
  return {
    ...overview,
    bank: assemblePayoutBank({ from, toInclusive, cycles, outlets }),
  };
}
