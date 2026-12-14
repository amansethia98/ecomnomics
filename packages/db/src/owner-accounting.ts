import type {
  AccountingApp,
  AccountingData,
  AccountingGstin,
  AccountingPaymentInput,
  OwnerOverviewQuery,
} from "@rakazo/contracts";
import {
  ACCOUNTING_LIVE_OFF_CODE,
  addIsoDays,
  adsPaiseFrom,
  buildAccounting,
  comparisonRange,
  effectiveGstin,
  indiaCivilDate,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { loadOverview } from "./owner-overview.js";
import { assembleOverviewDetailed } from "./owner-overview-assemble.js";
import { requireRestaurantViewer } from "./restaurant-access.js";
import type { RestaurantScope } from "./restaurant-agent.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsTenant } from "./row-security.js";

/**
 * Live Accounting Summary for a member of the restaurant. Membership is checked first, then the
 * live switch, so a stranger never learns whether a restaurant has the live page.
 */
export async function readAccountingForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  query: OwnerOverviewQuery,
  options: { live: (restaurantId: string) => boolean; today?: string },
): Promise<AccountingData> {
  const restaurant = await requireRestaurantViewer(db, userId, restaurantId);
  if (!options.live(restaurant.restaurantId)) {
    throw new RestaurantAgentError(
      ACCOUNTING_LIVE_OFF_CODE,
      409,
      "The live Accounting Summary is not switched on yet.",
    );
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readAccounting(
      db,
      { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      query,
      options.today ?? indiaCivilDate(new Date()),
    ),
  );
}

const APPS: readonly AccountingApp[] = ["zomato", "swiggy"];
function isApp(value: string): value is AccountingApp {
  return value === "zomato" || value === "swiggy";
}
function utcDay(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/**
 * Overview's answer with the charge and Accounting parts (lagging feeds kept, as P&L reads them),
 * plus the bank payments by pay date, the GSTINs and the owner's ads_include_gst. Read only.
 */
export async function readAccounting(
  db: PrismaClient,
  scope: Pick<RestaurantScope, "restaurantId" | "spaceId">,
  query: OwnerOverviewQuery,
  today = indiaCivilDate(new Date()),
): Promise<AccountingData> {
  const loaded = await loadOverview(db, scope, query, today, (input) => {
    const detailed = assembleOverviewDetailed({ ...input, charges: true, accounting: true });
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
                accounting: true,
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
  // One period, no comparison (design D2): the range is the shown range as Overview reads it.
  const range = comparisonRange({
    preset: query.preset,
    asOf: overview.asOf,
    compare: "off",
    custom,
  });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);

  const outletRows = await db.outlet.findMany({
    where: { restaurantId: scope.restaurantId, spaceId: scope.spaceId, active: true },
    select: { id: true, name: true, gstin: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const selectedIds = query.outletIds
    ? outletRows.map((row) => row.id).filter((id) => query.outletIds?.includes(id))
    : outletRows.map((row) => row.id);
  const selected = outletRows.filter((row) => selectedIds.includes(row.id));
  const nameOf = new Map((loaded.outlets ?? []).map((outlet) => [outlet.id, outlet.name] as const));
  const shownName = (id: string, fallback: string) => nameOf.get(id) ?? fallback;

  const [restaurantRow, licence, adsInputs, blankRows, cycleRows, lastCycles] = await Promise.all([
    db.restaurant.findFirst({
      where: { id: scope.restaurantId, spaceId: scope.spaceId },
      select: { name: true },
    }),
    db.ownerLicence.findUnique({
      where: { restaurantId: scope.restaurantId },
      select: { gstin: true },
    }),
    db.ownerInput.findMany({
      where: {
        restaurantId: scope.restaurantId,
        spaceId: scope.spaceId,
        supersededAt: null,
        key: "ads_include_gst",
        effectiveFrom: { lte: utcDay(toInclusive) },
      },
      select: {
        outletId: true,
        unit: true,
        valueNumeric: true,
        valueText: true,
        effectiveFrom: true,
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    selectedIds.length === 0
      ? Promise.resolve([] as { outletId: string; platform: string; _count: { _all: number } }[])
      : db.payoutOrder.groupBy({
          by: ["outletId", "platform"],
          where: {
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: { in: selectedIds },
            platform: "zomato",
            supersededAt: null,
            gstDeductionPaise: null,
            orderDate: { gte: utcDay(from), lte: utcDay(toInclusive) },
          },
          _count: { _all: true },
        }),
    selectedIds.length === 0
      ? Promise.resolve([])
      : db.payoutCycle.findMany({
          where: {
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: { in: selectedIds },
            platform: { in: [...APPS] },
            supersededAt: null,
            settlementDate: {
              gte: utcDay(addIsoDays(from, -1)),
              lte: utcDay(addIsoDays(toInclusive, 1)),
            },
          },
          select: {
            outletId: true,
            platform: true,
            cycleId: true,
            cycleStart: true,
            cycleEnd: true,
            settlementDate: true,
            paidAmountPaise: true,
            adSpendPaise: true,
          },
        }),
    // The last order day any paid cycle covers, per outlet and app, whatever the range.
    selectedIds.length === 0
      ? Promise.resolve([])
      : db.payoutCycle.groupBy({
          by: ["outletId", "platform"],
          where: {
            restaurantId: scope.restaurantId,
            spaceId: scope.spaceId,
            outletId: { in: selectedIds },
            platform: { in: [...APPS] },
            supersededAt: null,
            settlementDate: { not: null },
          },
          _max: { cycleEnd: true },
        }),
  ]);

  // Per app, the earliest outlet's last covered order day (the day a Both figure is exact to).
  const stopBy = new Map<AccountingApp, string>();
  for (const row of lastCycles) {
    if (!isApp(row.platform) || !row._max.cycleEnd) continue;
    const day = addIsoDays(indiaCivilDate(row._max.cycleEnd), -1);
    const known = stopBy.get(row.platform);
    if (known == null || day < known) stopBy.set(row.platform, day);
  }
  const payoutStops = [...stopBy].map(([app, ordersTo]) => ({ app, ordersTo }));

  // Bank payments: each cycle paid inside the range, with its orders minus its ad charge.
  const paidCycles = cycleRows.filter((row) => {
    if (!row.settlementDate || !isApp(row.platform)) return false;
    const day = indiaCivilDate(row.settlementDate);
    return day >= from && day <= toInclusive;
  });
  const cycleIds = [...new Set(paidCycles.map((row) => row.cycleId))];
  const [orderSums, adjustments] =
    cycleIds.length === 0
      ? [[], []]
      : await Promise.all([
          db.payoutOrder.groupBy({
            by: ["outletId", "platform", "cycleId"],
            where: {
              restaurantId: scope.restaurantId,
              spaceId: scope.spaceId,
              outletId: { in: selectedIds },
              cycleId: { in: cycleIds },
              supersededAt: null,
            },
            _sum: { netPayoutPaise: true },
          }),
          db.payoutAdjustment.findMany({
            where: {
              restaurantId: scope.restaurantId,
              spaceId: scope.spaceId,
              outletId: { in: selectedIds },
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
    `${row.outletId}|${row.platform}|${row.cycleId}`;
  const ordersBy = new Map(orderSums.map((row) => [key(row), row._sum.netPayoutPaise ?? 0]));
  const adjustmentsBy = new Map<string, { label: string; amountPaise: number }[]>();
  for (const row of adjustments) {
    const list = adjustmentsBy.get(key(row)) ?? [];
    list.push({ label: row.type, amountPaise: row.amountPaise });
    adjustmentsBy.set(key(row), list);
  }
  const outletName = new Map(selected.map((row) => [row.id, shownName(row.id, row.name)] as const));
  const payments: AccountingPaymentInput[] = paidCycles.map((row) => ({
    app: row.platform as AccountingApp,
    outletId: row.outletId,
    outletName: outletName.get(row.outletId) ?? "",
    paidOn: indiaCivilDate(row.settlementDate as Date),
    from: indiaCivilDate(row.cycleStart),
    toInclusive: addIsoDays(indiaCivilDate(row.cycleEnd), -1),
    paidPaise: row.paidAmountPaise,
    ordersNetPaise: ordersBy.get(key(row)) ?? 0,
    adsPaise: adsPaiseFrom(row.adSpendPaise, adjustmentsBy.get(key(row)) ?? []) ?? 0,
  }));

  // GSTIN per outlet: its own, else the restaurant's (owner_licences).
  const gstins: AccountingGstin[] = selected.map((row) => {
    const found = effectiveGstin(row.gstin, licence?.gstin);
    return {
      outletId: row.id,
      name: shownName(row.id, row.name),
      gstin: found.gstin,
      source: found.source,
    };
  });

  // ads_include_gst: the restaurant-wide row in force on the range's last day. The key has no app
  // column, so it applies to both apps. Unset means the ad charge includes 18% GST.
  const adsRow = adsInputs.find((row) => row.outletId == null) ?? null;
  const adsFalse =
    adsRow != null &&
    ((adsRow.valueNumeric != null && Number(adsRow.valueNumeric) === 0) ||
      adsRow.valueText?.trim().toLowerCase() === "false");
  const adsIncludeGst = { zomato: !adsFalse, swiggy: !adsFalse };

  const blankBy = new Map(blankRows.map((row) => [row.outletId, row._count._all] as const));
  const zomatoBlank = (ids: readonly string[]) => ids.some((id) => (blankBy.get(id) ?? 0) > 0);

  const accounting = buildAccounting({
    restaurantName: restaurantRow?.name ?? "",
    from,
    toInclusive,
    asOf: overview.asOf,
    today,
    filter: query.platform,
    platforms: overview.platforms,
    adsIncludeGst,
    gstUnknown: { zomato: zomatoBlank(selectedIds) },
    payments,
    payoutStops,
    gstins,
    outlets: loaded.outlets?.map((outlet) => ({
      ...outlet,
      gstUnknown: { zomato: zomatoBlank([outlet.id]) },
    })),
  });
  return { ...overview, accounting };
}
