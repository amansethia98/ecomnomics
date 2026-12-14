import type { OwnerInputRow, OwnerInputUnit, OwnerOverviewQuery, PnlData } from "@rakazo/contracts";
import {
  addIsoDays,
  buildPnl,
  comparisonRange,
  indiaCivilDate,
  OWNER_INPUT_UNITS,
  PNL_LIVE_OFF_CODE,
  PNL_STORED_KEYS,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { loadOverview } from "./owner-overview.js";
import { assembleOverviewDetailed } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/**
 * Live P&L for a member of the restaurant. Membership is checked first, then the live switch, so a
 * stranger never learns whether a restaurant has live P&L.
 */
export async function readPnlForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<PnlData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(PNL_LIVE_OFF_CODE, 409, "Live P&L is not switched on yet.");
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readPnl(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

function isUnit(value: string): value is OwnerInputUnit {
  return (OWNER_INPUT_UNITS as readonly string[]).includes(value);
}

/**
 * Overview's answer (same range and the same payout estimate as Charges, with the charge parts and
 * lagging feeds kept), plus the statement built from it and the owner's own inputs. Reads
 * owner_inputs only; nothing is written.
 */
export async function readPnl(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<PnlData> {
  const loaded = await loadOverview(db, scope, query, today, (input) => {
    const detailed = assembleOverviewDetailed({ ...input, charges: true });
    // The By-outlet view: each picked outlet runs through the same assembler on the rows already
    // loaded (nothing more is read), so its payout figures are its own.
    const outlets =
      input.outlets.length > 1
        ? input.outlets
            .filter((outlet) => input.selectedOutletIds.includes(outlet.id))
            .map((outlet) => ({
              id: outlet.id,
              name: outlet.name,
              platforms: assembleOverviewDetailed({
                ...input,
                selectedOutletIds: [outlet.id],
                charges: true,
              }).data.platforms,
            }))
        : undefined;
    return { ...detailed, outlets };
  });
  const overview = loaded.data;
  const custom =
    query.preset === "custom" && query.from && query.toInclusive
      ? { from: query.from, toInclusive: query.toInclusive }
      : undefined;
  // The same range as Overview's: compare days are trimmed to days every live feed has.
  const range = comparisonRange({
    preset: query.preset,
    asOf: overview.asOf,
    compare: query.compare === "on" ? "on" : "off",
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
  const allOutletIds = outlets.map((outlet) => outlet.id);
  const selectedOutletIds = query.outletIds
    ? allOutletIds.filter((id) => query.outletIds?.includes(id))
    : allOutletIds;
  const inputRows = await db.ownerInput.findMany({
    where: {
      restaurantId: scope.restaurantId,
      spaceId: scope.spaceId,
      supersededAt: null,
      key: { in: [...PNL_STORED_KEYS] },
    },
    select: {
      outletId: true,
      key: true,
      unit: true,
      valueNumeric: true,
      valueText: true,
      effectiveFrom: true,
      createdAt: true,
      supersededAt: true,
    },
  });
  const inputs: OwnerInputRow[] = inputRows
    .filter((row) => isUnit(row.unit))
    .map((row) => ({
      outletId: row.outletId,
      key: row.key,
      unit: row.unit as OwnerInputUnit,
      valueNumeric: row.valueNumeric == null ? null : Number(row.valueNumeric),
      valueText: row.valueText,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      supersededAt: row.supersededAt ? row.supersededAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

  const pnl = buildPnl({
    from,
    toInclusive,
    compareFrom,
    compareToInclusive,
    compareOn: query.compare === "on" && range.compare != null,
    filter: query.platform,
    platforms: overview.platforms,
    inputs,
    selectedOutletIds,
    allOutletIds,
    outlets: loaded.outlets,
  });
  return { ...overview, pnl };
}
