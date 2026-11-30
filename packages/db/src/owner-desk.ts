import type { PaymentAdjustment, PaymentCycle, PaymentOrder } from "@rakazo/contracts";
import {
  addIsoDays,
  briefUrgentCount,
  civilDateOrNull,
  composeOwnerDocuments,
  composeOwnerMenu,
  composeOwnerPayments,
  indiaCivilDate,
  MONEY_CHECK_WEEKS,
  ratingsForWindow,
  utcMidnight,
} from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

interface LicencePatch {
  reference: string | null;
  expiresOn: string | null;
  gstin: string | null;
}

async function memberRestaurant(db: PrismaClient, userId: string, restaurantId: string) {
  const restaurant = await runAsSystem("owner desk membership", () =>
    db.restaurant.findFirst({
      where: { id: restaurantId, space: { deletingAt: null, memberships: { some: { userId } } } },
      select: { id: true, spaceId: true },
    }),
  );
  if (!restaurant) throw new RestaurantAgentError("not_found", 404, "Restaurant not found.");
  return { restaurantId: restaurant.id, spaceId: restaurant.spaceId };
}

export function resolvePaymentOutletIds(
  outlets: ReadonlyArray<{ id: string; active: boolean }>,
  requestedId: string | undefined,
): string[] {
  if (requestedId) {
    const found = outlets.find((outlet) => outlet.id === requestedId);
    if (!found?.active) {
      throw new RestaurantAgentError(
        "unknown_outlet",
        422,
        "Outlet is not part of this restaurant.",
      );
    }
    return [found.id];
  }
  return outlets.filter((outlet) => outlet.active).map((outlet) => outlet.id);
}

export async function readPaymentsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  outletId: string | undefined,
  selectedId: string | null | undefined,
) {
  const restaurant = await memberRestaurant(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, async () => {
    const today = indiaCivilDate(new Date());
    const windowFrom = addIsoDays(today, -(MONEY_CHECK_WEEKS * 7));
    const windowTo = addIsoDays(today, 1);
    const outlets = await db.outlet.findMany({
      where: { restaurantId, spaceId: restaurant.spaceId },
      select: { id: true, active: true },
    });
    const outletIds = resolvePaymentOutletIds(outlets, outletId);
    if (outletIds.length === 0) {
      return composeOwnerPayments({
        cycles: [],
        orders: [],
        adjustments: [],
        selectedId: selectedId ?? null,
        today,
      });
    }
    const cycleScope = {
      restaurantId,
      spaceId: restaurant.spaceId,
      supersededAt: null,
      outletId: { in: outletIds },
    };
    const [cycles, earliestRows] = await Promise.all([
      db.payoutCycle.findMany({
        where: {
          ...cycleScope,
          cycleStart: { lt: utcMidnight(windowTo) },
          cycleEnd: { gt: utcMidnight(windowFrom) },
        },
        orderBy: { cycleEnd: "desc" },
        include: { outlet: { select: { name: true } } },
      }),
      db.payoutCycle.findMany({
        where: cycleScope,
        orderBy: { cycleStart: "asc" },
        distinct: ["outletId", "platform"],
        select: {
          outletId: true,
          platform: true,
          cycleStart: true,
          cycleEnd: true,
        },
      }),
    ]);
    const mapped = cycles.flatMap((cycle) => {
      const platform = namedPlatform(cycle.platform);
      if (!platform) return [];
      const row: PaymentCycle = {
        id: cycleKey(cycle.outletId, platform, cycle.cycleId),
        outletId: cycle.outletId,
        platform,
        from: indiaCivilDate(cycle.cycleStart),
        to: indiaCivilDate(cycle.cycleEnd),
        orderCount: cycle.orderCount,
        netPayoutPaise: cycle.netPayoutPaise,
        paidAmountPaise: cycle.paidAmountPaise,
        grossSalesPaise: cycle.grossSalesPaise,
        outletName: cycle.outlet.name,
        commissionPaise: cycle.commissionPaise,
        feesPaise: cycle.platformFeesPaise,
        taxesPaise: cycle.taxesPaise,
        tdsPaise: cycle.tdsPaise,
        tcsPaise: cycle.tcsPaise,
        adsPaise: cycle.adSpendPaise,
        discountsPaise: cycle.discountPaise,
        gstPaise: cycle.gstCollectedPaise,
        complaintsPaise: cycle.complaintsCancellationChargesPaise,
        settlementStatus: cycle.settlementStatus,
        settlementDate: cycle.settlementDate ? indiaCivilDate(cycle.settlementDate) : null,
        utrLast4: cycle.utrLast4,
        pendingFields: cycle.pendingFields,
      };
      return [row];
    });
    const selected =
      mapped.find((cycle) => cycle.id === selectedId) ??
      [...mapped].sort((left, right) => right.to.localeCompare(left.to))[0];
    const source = selected
      ? cycles.find(
          (cycle) =>
            cycleKey(cycle.outletId, namedPlatform(cycle.platform) ?? "", cycle.cycleId) ===
            selected.id,
        )
      : undefined;
    const [orders, adjustments] = await Promise.all([
      source
        ? db.payoutOrder.findMany({
            where: {
              restaurantId,
              spaceId: restaurant.spaceId,
              outletId: source.outletId,
              platform: source.platform,
              cycleId: source.cycleId,
              supersededAt: null,
            },
            orderBy: { orderDate: "desc" },
            select: {
              platformOrderId: true,
              orderDate: true,
              netPayoutPaise: true,
              grossSalesPaise: true,
              discountPaise: true,
              commissionPaise: true,
              platformFeesPaise: true,
              taxesPaise: true,
              tdsPaise: true,
              tcsPaise: true,
              gstCollectedPaise: true,
              gstDeductionPaise: true,
              complaintsCancellationChargesPaise: true,
              category: true,
            },
          })
        : Promise.resolve([]),
      cycles.length === 0
        ? Promise.resolve([])
        : db.payoutAdjustment.findMany({
            where: {
              restaurantId,
              spaceId: restaurant.spaceId,
              supersededAt: null,
              OR: cycles.map((cycle) => ({
                outletId: cycle.outletId,
                platform: cycle.platform,
                cycleId: cycle.cycleId,
              })),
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
    const orderRows: PaymentOrder[] = orders.map((order) => ({
      cycleId: selected?.id ?? "",
      orderId: order.platformOrderId,
      date: indiaCivilDate(order.orderDate),
      netPayoutPaise: order.netPayoutPaise,
      grossSalesPaise: order.grossSalesPaise,
      discountPaise: order.discountPaise,
      commissionPaise: order.commissionPaise,
      feesPaise: order.platformFeesPaise,
      taxesPaise: order.taxesPaise,
      tdsPaise: order.tdsPaise,
      tcsPaise: order.tcsPaise,
      gstCollectedPaise: order.gstCollectedPaise,
      gstDeductionPaise: order.gstDeductionPaise,
      complaintsPaise: order.complaintsCancellationChargesPaise,
      category: order.category,
    }));
    const adjustmentRows: PaymentAdjustment[] = adjustments.flatMap((row) => {
      const platform = namedPlatform(row.platform);
      if (!platform) return [];
      return [
        {
          cycleId: cycleKey(row.outletId, platform, row.cycleId),
          label: row.type,
          amountPaise: row.amountPaise,
        },
      ];
    });
    const earliestStored = earliestRows.flatMap((row) => {
      const platform = namedPlatform(row.platform);
      if (!platform) return [];
      return [
        {
          outletId: row.outletId,
          platform,
          from: indiaCivilDate(row.cycleStart),
          to: indiaCivilDate(row.cycleEnd),
        },
      ];
    });
    return composeOwnerPayments({
      cycles: mapped,
      orders: orderRows,
      adjustments: adjustmentRows,
      selectedId: selected?.id ?? null,
      today,
      earliestStored,
    });
  });
}

export async function readDocumentsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
) {
  const restaurant = await memberRestaurant(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, () =>
    readDocumentsInside(db, restaurant, indiaCivilDate(new Date())),
  );
}

export async function saveLicenceForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  patch: LicencePatch,
) {
  const restaurant = await memberRestaurant(db, userId, restaurantId);
  const expiresOn = civilDateOrNull(patch.expiresOn);
  if (patch.expiresOn != null && expiresOn == null) {
    throw new RestaurantAgentError("invalid_body", 400, "That licence date is not valid.");
  }
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, async () => {
    await db.ownerLicence.upsert({
      where: { restaurantId },
      create: {
        restaurantId,
        spaceId: restaurant.spaceId,
        reference: blank(patch.reference),
        expiresOn: expiresOn ? utcMidnight(expiresOn) : null,
        gstin: blank(patch.gstin),
      },
      update: {
        reference: blank(patch.reference),
        expiresOn: expiresOn ? utcMidnight(expiresOn) : null,
        gstin: blank(patch.gstin),
      },
    });
    return readDocumentsInside(db, restaurant, indiaCivilDate(new Date()));
  });
}

async function readDocumentsInside(
  db: PrismaClient,
  restaurant: { restaurantId: string; spaceId: string },
  today: string,
) {
  const [licence, reports] = await Promise.all([
    db.ownerLicence.findUnique({ where: { restaurantId: restaurant.restaurantId } }),
    db.report.findMany({
      where: { restaurantId: restaurant.restaurantId, spaceId: restaurant.spaceId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        kind: true,
        periodStart: true,
        periodEnd: true,
        createdAt: true,
        summaryMarkdown: true,
      },
    }),
  ]);
  return composeOwnerDocuments({
    today,
    reference: licence?.reference ?? null,
    expiresOn: licence?.expiresOn ? indiaCivilDate(licence.expiresOn) : null,
    gstin: licence?.gstin ?? null,
    reports: reports.map((report) => ({
      id: report.id,
      kind: report.kind,
      from: indiaCivilDate(report.periodStart),
      to: indiaCivilDate(report.periodEnd),
      createdOn: indiaCivilDate(report.createdAt),
      createdAt: report.createdAt.toISOString(),
      urgent: briefUrgentCount(report.summaryMarkdown),
    })),
  });
}

export async function readMenuForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  outletId: string | undefined,
) {
  const restaurant = await memberRestaurant(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, async () => {
    const stamps = await db.platformWindowItem.findMany({
      where: {
        restaurantId,
        spaceId: restaurant.spaceId,
        ...(outletId ? { outletId } : {}),
      },
      distinct: ["outletId", "platform", "periodEnd"],
      select: { outletId: true, platform: true, periodEnd: true },
    });
    const windows = latestMenuWindows(stamps);
    const swiggy = await swiggyMenuFacts(db, restaurant, outletId);
    if (windows.length === 0) return composeOwnerMenu([], swiggy);
    const items = await db.platformWindowItem.findMany({
      where: {
        restaurantId,
        spaceId: restaurant.spaceId,
        OR: windows.map((window) => ({
          outletId: window.outletId,
          platform: window.platform,
          periodEnd: window.periodEnd,
        })),
      },
      select: { itemName: true, platform: true, revenuePaise: true },
    });
    return composeOwnerMenu(
      items.flatMap((item) => {
        const platform = namedPlatform(item.platform);
        if (!platform) return [];
        return [{ name: item.itemName, platform, revenuePaise: item.revenuePaise }];
      }),
      swiggy,
    );
  });
}

export async function readRatingsForMember(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
  outletId: string | undefined,
) {
  const restaurant = await memberRestaurant(db, userId, restaurantId);
  return runAsTenant({ spaceId: restaurant.spaceId, userId }, async () => {
    const today = indiaCivilDate(new Date());
    const rows = await db.metricValue.findMany({
      where: {
        restaurantId: restaurant.restaurantId,
        spaceId: restaurant.spaceId,
        key: {
          in: [
            "rating",
            "poor_rated_orders",
            "rated_orders",
            "ops_sales_paise",
            "swiggy_net_sales_paise",
            ...COMPLAINT_KEYS,
          ],
        },
        state: "ok",
        supersededAt: null,
        rowRole: { in: ["fact", "platform_check"] },
        periodStart: { lte: utcMidnight(today) },
        ...(outletId ? { outletId } : {}),
      },
      orderBy: { periodStart: "desc" },
      select: { key: true, platform: true, value: true, rowRole: true, periodStart: true },
      take: 4000,
    });
    return ratingsForWindow(
      rows.flatMap((row) => {
        if (row.value == null) return [];
        return [
          {
            platform: row.platform,
            key: row.key,
            value: Number(row.value),
            rowRole: row.rowRole,
            date: indiaCivilDate(row.periodStart),
          },
        ];
      }),
      today,
    );
  });
}

const MENU_FACT_KEYS = [
  "menu_score",
  "menu_photo_pct",
  "menu_desc_pct",
  "top5_items_revenue_paise",
] as const;

const COMPLAINT_KEYS = [
  "complaints_missing",
  "complaints_quality",
  "complaints_packaging",
  "complaints_wrong",
] as const;

async function swiggyMenuFacts(
  db: PrismaClient,
  restaurant: { restaurantId: string; spaceId: string },
  outletId: string | undefined,
) {
  const facts = await latestFacts(db, restaurant, MENU_FACT_KEYS, outletId);
  const present = MENU_FACT_KEYS.some((key) => facts.values.has(`swiggy|${key}`));
  if (!present) return null;
  const photo = facts.values.get("swiggy|menu_photo_pct") ?? null;
  const description = facts.values.get("swiggy|menu_desc_pct") ?? null;
  return {
    score: facts.values.get("swiggy|menu_score") ?? null,
    scoreAsOf: facts.dates.get("swiggy|menu_score") ?? null,
    scorePoints: [...(facts.series.get("swiggy|menu_score") ?? [])].reverse(),
    photoPct: photo == null ? null : Math.round(photo),
    descriptionPct: description == null ? null : Math.round(description),
    top5RevenuePaise: facts.values.get("swiggy|top5_items_revenue_paise") ?? null,
    top5SharePct: await top5Share(db, restaurant, outletId),
  };
}

async function top5Share(
  db: PrismaClient,
  restaurant: { restaurantId: string; spaceId: string },
  outletId: string | undefined,
): Promise<number | null> {
  const since = utcMidnight(addIsoDays(indiaCivilDate(new Date()), -84));
  const rows = await db.metricValue.findMany({
    where: {
      restaurantId: restaurant.restaurantId,
      spaceId: restaurant.spaceId,
      platform: "swiggy",
      state: "ok",
      supersededAt: null,
      rowRole: "fact",
      key: { in: ["top5_items_revenue_paise", "swiggy_net_sales_paise"] },
      periodStart: { gte: since },
      ...(outletId ? { outletId } : {}),
    },
    select: { key: true, value: true },
  });
  let top = 0;
  let sales = 0;
  for (const row of rows) {
    if (row.value == null) continue;
    if (row.key === "top5_items_revenue_paise") top += Number(row.value);
    if (row.key === "swiggy_net_sales_paise") sales += Number(row.value);
  }
  if (sales <= 0 || top <= 0) return null;
  return Math.round((top / sales) * 100);
}

async function latestFacts(
  db: PrismaClient,
  restaurant: { restaurantId: string; spaceId: string },
  keys: readonly string[],
  outletId: string | undefined,
) {
  const rows = await db.metricValue.findMany({
    where: {
      restaurantId: restaurant.restaurantId,
      spaceId: restaurant.spaceId,
      key: { in: [...keys] },
      state: "ok",
      supersededAt: null,
      rowRole: "fact",
      ...(outletId ? { outletId } : {}),
    },
    orderBy: { periodStart: "desc" },
    select: { key: true, platform: true, value: true, periodStart: true },
    take: 800,
  });
  const kept = new Map<string, number | null>();
  const dates = new Map<string, string>();
  const series = new Map<string, number[]>();
  for (const row of rows) {
    if (row.value == null) continue;
    const id = `${row.platform}|${row.key}`;
    const points = series.get(id) ?? [];
    if (points.length < 12) {
      points.push(Number(row.value));
      series.set(id, points);
    }
    if (kept.has(id)) continue;
    kept.set(id, Number(row.value));
    dates.set(id, indiaCivilDate(row.periodStart));
  }
  return { values: kept, dates, series };
}

/** The newest menu window for each outlet and app. A later window on one app does not drop the other. */
export function latestMenuWindows<
  T extends { outletId: string; platform: string; periodEnd: Date },
>(rows: readonly T[]): T[] {
  const kept = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.outletId}|${row.platform}`;
    const current = kept.get(key);
    if (!current || row.periodEnd.getTime() > current.periodEnd.getTime()) kept.set(key, row);
  }
  return [...kept.values()];
}

function cycleKey(outletId: string, platform: string, cycleId: string): string {
  return `${outletId}:${platform}:${cycleId}`;
}

function namedPlatform(value: string | null | undefined): "zomato" | "swiggy" | null {
  return value === "zomato" || value === "swiggy" ? value : null;
}

function blank(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}
