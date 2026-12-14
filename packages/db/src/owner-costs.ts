import type { OwnerCostRow, OwnerCostsData, OwnerCostsSave } from "@rakazo/contracts";
import {
  COST_READ_KEYS,
  COSTS_CHANGED_CODE,
  COSTS_LIVE_OFF_CODE,
  costChangesProblem,
  costInputDef,
  costInputForKey,
  costRowsVersion,
  indiaCivilDate,
  monthOf,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { OVERVIEW_ORDERS_KEY } from "./owner-overview-assemble.js";
import { requireRestaurantOwner, requireRestaurantViewer } from "./restaurant-access.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { canManageRestaurant } from "./restaurant-roles.js";
import { runAsTenant } from "./row-security.js";

type Scope = { restaurantId: string; spaceId: string };
type Options = { live: (restaurantId: string) => boolean; today?: string; readOnly?: boolean };

/**
 * Settings > Your costs for a member: owners and staff may read (staff only see). Membership is
 * checked first, then the live switch, so a stranger never learns whether the page is on.
 */
export async function readOwnerCostsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  options: Options,
): Promise<OwnerCostsData> {
  const membership = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(membership.restaurantId)) {
    throw new RestaurantAgentError(COSTS_LIVE_OFF_CODE, 409, "Live costs are not switched on yet.");
  }
  const canEdit = canManageRestaurant(membership.role) && !options.readOnly;
  return runAsTenant({ spaceId: membership.spaceId, userId }, () =>
    readOwnerCosts(db, membership, options.today ?? indiaCivilDate(new Date()), canEdit),
  );
}

async function readOwnerCosts(
  db: PrismaClient,
  scope: Scope,
  today: string,
  canEdit: boolean,
): Promise<OwnerCostsData> {
  const [restaurant, outlets, rows, first] = await Promise.all([
    db.restaurant.findFirst({
      where: { id: scope.restaurantId, spaceId: scope.spaceId },
      select: { name: true },
    }),
    db.outlet.findMany({
      where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    readCostRows(db, scope),
    db.$queryRaw<Array<{ first: Date | null }>>`
      SELECT min("periodStart") AS first
      FROM "restaurant_metric_values"
      WHERE "restaurantId" = ${scope.restaurantId}
        AND "spaceId" = ${scope.spaceId}
        AND platform IN ('zomato', 'swiggy')
        AND key = ${OVERVIEW_ORDERS_KEY}
        AND granularity = 'day'
        AND "rowRole" = 'fact'
        AND "supersededAt" IS NULL
        AND "value" IS NOT NULL
    `,
  ]);
  const firstReportDay = first[0]?.first ? indiaCivilDate(first[0].first) : null;
  const currentMonth = monthOf(today);
  const firstMonth = firstReportDay ? monthOf(firstReportDay) : currentMonth;
  return {
    restaurantName: restaurant?.name ?? "",
    outlets,
    firstReportDay,
    firstReportMonth: [firstMonth, currentMonth].sort()[0] ?? currentMonth,
    currentMonth,
    today,
    rows,
    version: costRowsVersion(rows),
    canEdit,
  };
}

async function readCostRows(
  db: Pick<PrismaClient, "ownerInput">,
  scope: Scope,
): Promise<OwnerCostRow[]> {
  const found = await db.ownerInput.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      key: { in: [...COST_READ_KEYS] },
      unit: { in: ["paise", "pct"] },
    },
    select: {
      id: true,
      outletId: true,
      key: true,
      unit: true,
      valueNumeric: true,
      effectiveFrom: true,
      createdAt: true,
      supersededAt: true,
    },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  return found
    .filter((row) => row.valueNumeric != null)
    .map((row) => ({
      id: row.id,
      outletId: row.outletId,
      key: row.key,
      unit: row.unit === "pct" ? "pct" : "paise",
      value: Number(row.valueNumeric),
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      createdAt: row.createdAt.toISOString(),
      supersededAt: row.supersededAt ? row.supersededAt.toISOString() : null,
    }));
}

/**
 * Saves typed costs: owner only. All or nothing, in one transaction:
 * - a stale version (rows changed since the page loaded) is refused, nothing written;
 * - a current row for the same outlet, input and month is replaced (supersededAt = now), and
 *   for food & packing that covers the other key too (a switch between % and ₹ in one month);
 * - the new rows are added. Rows of other months are never touched, nothing is deleted.
 */
export async function saveOwnerCostsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  save: OwnerCostsSave,
  options: Options,
): Promise<OwnerCostsData> {
  const membership = await requireRestaurantOwner(db, userId, restaurantId);
  if (!options.live(membership.restaurantId)) {
    throw new RestaurantAgentError(COSTS_LIVE_OFF_CODE, 409, "Live costs are not switched on yet.");
  }
  const today = options.today ?? indiaCivilDate(new Date());
  return runAsTenant({ spaceId: membership.spaceId, userId }, async () => {
    const before = await readOwnerCosts(db, membership, today, true);
    const problem = costChangesProblem(save.changes, {
      firstReportMonth: before.firstReportMonth,
      currentMonth: before.currentMonth,
      outletIds: before.outlets.map((outlet) => outlet.id),
    });
    if (problem) throw new RestaurantAgentError("invalid_body", 400, problem);
    await db.$transaction(async (tx) => {
      // One save at a time per restaurant, so two saves can't pass each other.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`owner-costs:${membership.restaurantId}`}, 0))::text AS "lock"`;
      const rows = await readCostRows(tx, membership);
      if (costRowsVersion(rows) !== save.version) {
        throw new RestaurantAgentError(
          COSTS_CHANGED_CODE,
          409,
          "These costs changed since you opened this page. Reload to see them.",
        );
      }
      const now = new Date();
      for (const change of save.changes) {
        const input = costInputForKey(change.key);
        const def = input ? costInputDef(input) : null;
        const keys = def ? [def.moneyKey, ...(def.pctKey ? [def.pctKey] : [])] : [change.key];
        await tx.ownerInput.updateMany({
          where: {
            restaurantId: membership.restaurantId,
            spaceId: membership.spaceId,
            outletId: change.outletId,
            key: { in: keys },
            effectiveFrom: new Date(`${change.effectiveFrom}T00:00:00.000Z`),
            supersededAt: null,
          },
          data: { supersededAt: now },
        });
        await tx.ownerInput.create({
          data: {
            restaurantId: membership.restaurantId,
            spaceId: membership.spaceId,
            outletId: change.outletId,
            key: change.key,
            unit: change.unit,
            valueNumeric: change.value,
            effectiveFrom: new Date(`${change.effectiveFrom}T00:00:00.000Z`),
            createdByUserId: userId,
          },
        });
      }
    });
    return readOwnerCosts(db, membership, today, true);
  });
}
