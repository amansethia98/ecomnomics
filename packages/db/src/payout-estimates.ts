import type { PayoutEstimateInput, PayoutEstimateWeek, SettledCycleSpan } from "@rakazo/contracts";
import { estimateIsSettled, payoutEstimateWeeks } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import type { RestaurantScope } from "./restaurant-agent.js";

export interface PayoutEstimateView extends PayoutEstimateWeek {
  expectedPayoutDate: string | null;
  status: string | null;
  /** A settled payout cycle covers this whole week: the estimate is hidden unless asked for. */
  hidden: boolean;
}

function dayText(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * The newest estimate per week for an outlet (one total per week: channel
 * `all` alone, or the channels summed, never both). Once a settled payout
 * cycle covers the estimate's own week it is hidden, not deleted: pass
 * `includeHidden` to see it. An adjacent or partial cycle does not hide it.
 * Superseded rows are history and never shown.
 */
export async function readPayoutEstimates(
  db: PrismaClient,
  scope: RestaurantScope,
  input: { outletId: string; includeHidden?: boolean },
): Promise<PayoutEstimateView[]> {
  const rows = await db.payoutEstimate.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: input.outletId,
      platform: "swiggy",
      supersededAt: null,
    },
    orderBy: [{ weekStart: "asc" }, { asOf: "asc" }, { channel: "asc" }],
  });
  if (rows.length === 0) return [];
  // The newest snapshot of a week replaces older ones.
  const newest = new Map<string, string>();
  for (const row of rows) {
    const week = dayText(row.weekStart);
    const asOf = dayText(row.asOf);
    if (asOf > (newest.get(week) ?? "")) newest.set(week, asOf);
  }
  const current = rows.filter((row) => dayText(row.asOf) === newest.get(dayText(row.weekStart)));
  const cycles = await db.payoutCycle.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      outletId: input.outletId,
      platform: "swiggy",
      settlementStatus: "settled",
      supersededAt: null,
    },
    select: { cycleStart: true, cycleEnd: true },
  });
  const settled: SettledCycleSpan[] = cycles.map((cycle) => ({
    cycleStart: dayText(cycle.cycleStart),
    cycleEnd: dayText(cycle.cycleEnd),
  }));

  const byAsOf = new Map<string, PayoutEstimateInput[]>();
  const meta = new Map<string, { expectedPayoutDate: string | null; status: string | null }>();
  for (const row of current) {
    const asOf = dayText(row.asOf);
    const list = byAsOf.get(asOf) ?? [];
    list.push({
      asOf,
      channel: row.channel,
      weekStart: dayText(row.weekStart),
      weekEnd: dayText(row.weekEnd),
      orders: row.orders,
      netPayoutPaise: row.netPayoutPaise == null ? null : Number(row.netPayoutPaise.toString()),
    });
    byAsOf.set(asOf, list);
    meta.set(`${asOf}|${dayText(row.weekStart)}`, {
      expectedPayoutDate: row.expectedPayoutDate ? dayText(row.expectedPayoutDate) : null,
      status: row.status,
    });
  }
  const views = [...byAsOf.values()]
    .flatMap((list) => payoutEstimateWeeks(list))
    .map((week) => ({
      ...week,
      ...(meta.get(`${week.asOf}|${week.weekStart}`) ?? { expectedPayoutDate: null, status: null }),
      hidden: estimateIsSettled(week, settled),
    }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  return input.includeHidden ? views : views.filter((view) => !view.hidden);
}
