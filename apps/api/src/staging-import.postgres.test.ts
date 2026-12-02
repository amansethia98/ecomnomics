import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  coverageForRange,
  offerDailyTotals,
  payoutEstimateWeeks,
  rollupAdsPortal,
  stagingRowsCanonicalJson,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  createDb,
  createOutlet,
  ensureRestaurant,
  mintAgentToken,
  readPayoutEstimates,
  readStagingCoverage,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restaurantAgentRoutes } from "./restaurant-agent-routes.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

// All fixtures are synthetic: made-up offers, ids and figures.
function fixture(name: string, outletId: string): string {
  return readFileSync(
    new URL(`../../../packages/contracts/fixtures/staging/${name}`, import.meta.url),
    "utf8",
  ).replace("__OUTLET_ID__", outletId);
}

function sha(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

type Row = Record<string, unknown>;

function zCycle(start: string, end: string, key: string, delivered: number, promo: number): Row {
  return {
    platform: "zomato",
    periodStart: start,
    periodEnd: end,
    channel: null,
    offerKey: key,
    offerName: key,
    offerCode: key === "NA" ? null : key,
    isNoOffer: key === "NA",
    ordersDelivered: delivered,
    ordersAll: delivered,
    subtotalDeliveredPaise: delivered * 25_000,
    promoDiscountPaise: promo,
    otherDiscountPaise: 0,
    gmvPaise: null,
    effectiveDiscountPct: null,
    source: "zomato_payout_order_level",
  };
}

function zDay(date: string, key: string, delivered: number, promo: number): Row {
  return {
    platform: "zomato",
    date,
    channel: null,
    offerKey: key,
    ordersDelivered: delivered,
    ordersAll: delivered,
    subtotalDeliveredPaise: delivered * 25_000,
    promoDiscountPaise: promo,
    otherDiscountPaise: 0,
  };
}

function adsDay(date: string, spend: number, sales: number, adOrders: number): Row {
  return {
    platform: "zomato",
    date,
    adSpendPaise: spend,
    adSalesPaise: sales,
    adOrders,
    roi: spend ? Math.round((sales / spend) * 100) / 100 : null,
    impressions: 1000,
    menuVisits: 50,
    adOrdersPct: null,
    deliveryPct: 100,
    totalSalesPaise: 600_000,
    totalOrders: 20,
    productIds: "1,2",
    definition: "ads_portal_attributed",
    source: "zomato_ads_portal",
  };
}

function itemDay(date: string, name: string, qty: number): Row {
  return {
    platform: "zomato",
    date,
    itemName: name,
    category: "Sample Rolls",
    subcategory: "Veg",
    qtySold: qty,
    unitPricePaise: 10_000,
    ordersWithItem: qty,
    qtyPerOrder: 1,
    itemRating: null,
    source: "zomato_item_sales_report",
  };
}

function envelope(
  outletId: string,
  report: "offers" | "offers_daily" | "ads_daily" | "items_daily" | "payout_estimate",
  start: string,
  end: string,
  rows: Row[],
  extra: Row = {},
): string {
  return JSON.stringify({
    schema: `ecomnomics.staging.${report}`,
    schemaVersion: 1,
    platform: "zomato",
    report,
    outletId,
    platformOutletId: "Z-TEST-0001",
    granularity: report === "offers" ? "payout_cycle" : "day",
    source: report === "ads_daily" ? "zomato_ads_portal" : "payout_workbook",
    periodStart: start,
    periodEnd: end,
    periodEndExclusive: true,
    fetchedAt: "2026-04-01T03:00:00+05:30",
    runId: "test-run",
    rowCount: rows.length,
    rowsSha256: sha(stagingRowsCanonicalJson(JSON.stringify({ rows }))),
    previousRowsSha256: null,
    rows,
    ...extra,
  });
}

describePostgres("staging import, offers (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let agent: ReturnType<typeof restaurantAgentRoutes>;
  let tokenA = "";
  let restaurantA = "";
  let outletA = "";
  let outletB = "";
  const spaceA = `stg-a-${suffix}`;
  const spaceB = `stg-b-${suffix}`;
  const userA = `stg-user-a-${suffix}`;
  const userB = `stg-user-b-${suffix}`;
  const asA = <T>(fn: () => Promise<T>) => runAsTenant({ spaceId: spaceA, userId: userA }, fn);
  const asB = <T>(fn: () => Promise<T>) => runAsTenant({ spaceId: spaceB, userId: userB }, fn);

  beforeAll(async () => {
    const ownerConn = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = ownerConn.prisma;
    db = app.prisma;
    stop = async () => {
      await ownerConn.prisma.$disconnect();
      await ownerConn.pool.end();
      await app.prisma.$disconnect();
      await app.pool.end();
    };
    agent = restaurantAgentRoutes({
      prisma: db,
      uploadSecret: "test-upload-secret",
      publicBaseUrl: "http://127.0.0.1:3100",
    });
    await runAsSystem("staging import fixture", async () => {
      let restaurantB = "";
      for (const row of [
        { key: "a", org: `stg-a-org-${suffix}`, user: userA, space: spaceA },
        { key: "b", org: `stg-b-org-${suffix}`, user: userB, space: spaceB },
      ]) {
        await ownerDb.organization.create({
          data: { id: row.org, name: row.key, slug: row.org, createdAt: new Date() },
        });
        await ownerDb.user.create({
          data: {
            id: row.user,
            name: row.key,
            email: `${row.user}@ecomnomics.test`,
            emailVerified: true,
          },
        });
        await ownerDb.member.create({
          data: {
            id: `${row.user}-member`,
            organizationId: row.org,
            userId: row.user,
            role: "owner",
            createdAt: new Date(),
          },
        });
        await ownerDb.space.create({
          data: {
            id: row.space,
            organizationId: row.org,
            name: row.key,
            createdByUserId: row.user,
          },
        });
        await ownerDb.spaceMember.create({
          data: {
            id: `${row.user}-space`,
            spaceId: row.space,
            userId: row.user,
            organizationId: row.org,
            role: "owner",
            createdAt: new Date(),
          },
        });
        const restaurant = await ensureRestaurant(ownerDb, {
          spaceId: row.space,
          name: `Sample Kitchen ${row.key}`,
        });
        if (row.key === "a") restaurantA = restaurant.id;
        else restaurantB = restaurant.id;
      }
      outletA = (
        await createOutlet(ownerDb, restaurantA, {
          name: "Sample Kitchen",
          city: "Testcity",
          zomatoResId: "Z-TEST-0001",
          swiggyRid: "S-TEST-0001",
        })
      ).id;
      outletB = (
        await createOutlet(ownerDb, restaurantB, {
          name: "Other Kitchen",
          city: "Testcity",
          zomatoResId: "Z-TEST-0002",
          swiggyRid: "S-TEST-0002",
        })
      ).id;
      tokenA = await mintAgentToken(ownerDb, restaurantA, "staging");
    });
  });

  afterAll(async () => {
    await stop();
  });

  async function post(body: string, token = tokenA) {
    const response = await agent.request("/agent/v1/staging-reports", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it("stores a Zomato offers file with provenance, and a replay is a no-op", async () => {
    const text = fixture("zomato-offers.json", outletA);
    const first = await post(text);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: "stored", written: 3, superseded: 0 });
    expect(first.body.coverage).toEqual({ days: 7, hasRows: 7, emptyConfirmed: 0 });

    const rows = await asA(() =>
      db.offerCampaignRow.findMany({
        where: { outletId: outletA, supersededAt: null, periodStart: new Date("2026-03-02") },
        orderBy: { offerKey: "asc" },
      }),
    );
    expect(rows.map((row) => row.source)).toEqual([
      "zomato_payout_order_level",
      "zomato_payout_order_level",
      "zomato_payout_order_level",
    ]);
    const promo = rows.find((row) => row.offerCode === "TRYNEW50");
    expect(promo).toMatchObject({ orders: 8, ordersAll: 9, channel: "", validity: "" });
    expect(Number(promo?.salesPaise)).toBe(200_000);
    expect(Number(promo?.effectiveDiscountPct)).toBe(12.5);
    const deal = rows.find((row) => row.offerCode === "FLAT99");
    // Zomato's displayed discount is promo only; other discount is kept apart.
    expect(Number(deal?.discountPaise)).toBe(8_000);
    expect(Number(deal?.otherDiscountPaise)).toBe(1_500);
    const imported = await asA(() =>
      db.stagingImport.findUniqueOrThrow({ where: { id: String(first.body.importId) } }),
    );
    expect(imported).toMatchObject({
      status: "stored",
      report: "offers",
      runId: "fixture-run-1",
      rowCount: 3,
      written: 3,
    });
    expect(imported.rowsSha256).toBe(JSON.parse(text).rowsSha256);
    expect(rows.every((row) => row.stagingImportId === imported.id)).toBe(true);

    const replay = await post(text);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ status: "skipped", written: 0, superseded: 0 });
    expect(
      await asA(() =>
        db.offerCampaignRow.count({
          where: { outletId: outletA, periodStart: new Date("2026-03-02") },
        }),
      ),
    ).toBe(3);
  });

  it("stores Swiggy channels as separate rows", async () => {
    const result = await post(fixture("swiggy-offers.json", outletA));
    expect(result.body).toMatchObject({ status: "stored", written: 4 });
    const rows = await asA(() =>
      db.offerCampaignRow.findMany({
        where: { outletId: outletA, platform: "swiggy", supersededAt: null },
      }),
    );
    // The same offer listed twice in one block is kept twice, told apart by instance.
    expect(
      rows
        .filter((row) => row.channel === "toing")
        .map((row) => row.instance)
        .sort(),
    ).toEqual([1, 2]);
    expect(
      rows
        .filter((row) => row.offerKey === "TESTSAVE" && row.instance === 1)
        .map((row) => row.channel)
        .sort(),
    ).toEqual(["swiggy", "toing"]);
    expect(rows.every((row) => row.source === "swiggy_discount_summary")).toBe(true);
    expect(Number(rows.find((row) => row.channel === "toing")?.restaurantSharePct)).toBe(100);
  });

  it("keeps history on a restatement and supersedes a vanished row", async () => {
    const start = "2026-03-16";
    const end = "2026-03-23";
    const first = await post(
      envelope(outletA, "offers", start, end, [
        zCycle(start, end, "NA", 10, 0),
        zCycle(start, end, "KEEP10", 4, 1_000),
        zCycle(start, end, "GONE20", 2, 2_000),
      ]),
    );
    expect(first.body).toMatchObject({ status: "stored", written: 3 });

    const second = await post(
      envelope(
        outletA,
        "offers",
        start,
        end,
        [zCycle(start, end, "NA", 10, 0), zCycle(start, end, "KEEP10", 5, 1_250)],
        { fetchedAt: "2026-04-02T03:00:00+05:30" },
      ),
    );
    expect(second.body).toMatchObject({
      status: "stored",
      written: 1,
      superseded: 2,
      unchanged: 1,
    });

    const all = await asA(() =>
      db.offerCampaignRow.findMany({
        where: { outletId: outletA, periodStart: new Date(start) },
      }),
    );
    expect(all).toHaveLength(4);
    const current = all.filter((row) => row.supersededAt === null);
    expect(current.map((row) => row.offerKey).sort()).toEqual(["KEEP10", "NA"]);
    expect(current.find((row) => row.offerKey === "KEEP10")?.ordersDelivered).toBe(5);
    const old = all.filter((row) => row.supersededAt !== null);
    expect(old.map((row) => `${row.offerKey}:${row.ordersDelivered}`).sort()).toEqual([
      "GONE20:2",
      "KEEP10:4",
    ]);

    // An older file for the same period does not overwrite the newer one.
    const stale = await post(
      envelope(outletA, "offers", start, end, [zCycle(start, end, "NA", 99, 0)], {
        fetchedAt: "2026-03-30T03:00:00+05:30",
      }),
    );
    expect(stale.body).toMatchObject({ status: "stale", written: 0 });
    expect(
      await asA(() =>
        db.offerCampaignRow.count({
          where: { outletId: outletA, periodStart: new Date(start), supersededAt: null },
        }),
      ),
    ).toBe(2);
  });

  it("marks a confirmed zero day apart from a day with no data", async () => {
    const result = await post(fixture("zomato-offers-daily.json", outletA));
    expect(result.body).toMatchObject({ status: "stored", written: 6 });
    const stored = await asA(() =>
      readStagingCoverage(
        db,
        { restaurantId: restaurantA, spaceId: spaceA, userId: userA },
        {
          outletId: outletA,
          platform: "zomato",
          report: "offers_daily",
          from: "2026-02-28",
          to: "2026-03-11",
        },
      ),
    );
    const states = Object.fromEntries(
      coverageForRange("2026-02-28", "2026-03-11", stored).map((day) => [day.date, day.state]),
    );
    expect(states).toMatchObject({
      "2026-02-28": "missing",
      // Order date before the cycle, from the same file.
      "2026-03-01": "has_rows",
      "2026-03-04": "has_rows",
      // In the cycle with no orders: a real zero.
      "2026-03-05": "empty_confirmed",
      "2026-03-08": "empty_confirmed",
      // After the cycle: nothing was fetched, so no data, never zero.
      "2026-03-09": "missing",
      "2026-03-10": "missing",
    });
  });

  it("adds one order date across two payout cycles and never downgrades a day to zero", async () => {
    const first = await post(
      envelope(outletA, "offers_daily", "2026-05-04", "2026-05-11", [
        zDay("2026-05-10", "TRYNEW50", 2, 1_000),
      ]),
    );
    expect(first.body).toMatchObject({ status: "stored", written: 1 });
    const second = await post(
      envelope(outletA, "offers_daily", "2026-05-11", "2026-05-18", [
        zDay("2026-05-10", "TRYNEW50", 1, 3_000),
        zDay("2026-05-12", "TRYNEW50", 1, 500),
      ]),
    );
    expect(second.body).toMatchObject({ status: "stored", written: 2 });
    const rows = await asA(() =>
      db.offerDailyRow.findMany({
        where: { outletId: outletA, supersededAt: null, date: new Date("2026-05-10") },
      }),
    );
    expect(rows).toHaveLength(2);
    const [total] = offerDailyTotals(
      rows.map((row) => ({
        platform: "zomato" as const,
        date: row.date.toISOString().slice(0, 10),
        channel: row.channel,
        offerKey: row.offerKey,
        ordersDelivered: row.ordersDelivered,
        ordersAll: row.ordersAll,
        subtotalDeliveredPaise:
          row.subtotalDeliveredPaise == null ? null : Number(row.subtotalDeliveredPaise),
        promoDiscountPaise: row.promoDiscountPaise == null ? null : Number(row.promoDiscountPaise),
        otherDiscountPaise: row.otherDiscountPaise == null ? null : Number(row.otherDiscountPaise),
      })),
    );
    expect(total).toMatchObject({
      ordersDelivered: 3,
      promoDiscountPaise: 4_000,
      subtotalDeliveredPaise: 75_000,
      effectiveDiscountPct: 5.33,
    });
    const day = await asA(() =>
      db.stagingCoverageDay.findFirstOrThrow({
        where: { outletId: outletA, report: "offers_daily", date: new Date("2026-05-10") },
      }),
    );
    expect(day.status).toBe("has_rows");
  });

  it("rejects a file for another outlet, or with changed rows, and stores nothing", async () => {
    const wrongPlatformId = fixture("zomato-offers.json", outletA)
      .replace('"Z-TEST-0001"', '"Z-TEST-9999"')
      .replace('"2026-03-02"', '"2026-06-01"')
      .replace('"2026-03-09"', '"2026-06-08"');
    const mismatch = await post(wrongPlatformId);
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({ code: "file_identity", status: "rejected_mismatch" });
    expect(
      await asA(() =>
        db.stagingImport.count({ where: { outletId: outletA, status: "rejected_mismatch" } }),
      ),
    ).toBe(1);
    expect(
      await asA(() =>
        db.offerCampaignRow.count({
          where: { outletId: outletA, periodStart: new Date("2026-06-01") },
        }),
      ),
    ).toBe(0);

    const otherRestaurant = await post(fixture("zomato-offers.json", outletB));
    expect(otherRestaurant.status).toBe(422);
    expect(otherRestaurant.body.code).toBe("unknown_outlet");

    const tampered = fixture("zomato-offers.json", outletA).replace(
      '"ordersDelivered": 8',
      '"ordersDelivered": 80',
    );
    const changed = await post(tampered);
    expect(changed.status).toBe(422);
    expect(changed.body.code).toBe("hash_mismatch");

    const later = await post(
      envelope(outletA, "offers", "2026-06-01", "2026-06-08", [], {
        report: "orders_daily",
        schema: "ecomnomics.staging.orders_daily",
      }),
    );
    expect(later.status).toBe(422);
    expect(later.body.code).toBe("unsupported_report");

    const version = await post(
      envelope(outletA, "offers", "2026-06-01", "2026-06-08", [], { schemaVersion: 2 }),
    );
    expect(version.status).toBe(422);
    expect(version.body.code).toBe("unsupported_schema_version");
  });

  it("stores ads-portal days apart from the business report's ads, never summed", async () => {
    // The business report's ads for the same day, as the existing import stores them.
    await runAsSystem("business report ads fixture", () =>
      ownerDb.metricValue.createMany({
        data: [
          ["ad_spend_paise", 100_000],
          ["ads_sales_paise", 900_000],
          ["ad_orders", 24],
        ].map(([key, value]) => ({
          restaurantId: restaurantA,
          spaceId: spaceA,
          outletId: outletA,
          platform: "zomato",
          granularity: "day",
          periodStart: new Date("2026-03-02T00:00:00.000Z"),
          periodEnd: new Date("2026-03-03T00:00:00.000Z"),
          key: String(key),
          value: Number(value),
          runId: "business-report",
          source: "business-report",
          capturedAt: new Date("2026-03-03T03:00:00.000Z"),
        })),
      }),
    );
    const result = await post(fixture("zomato-ads-daily.json", outletA));
    expect(result.body).toMatchObject({ status: "stored", written: 3 });
    expect(result.body.coverage).toEqual({ days: 3, hasRows: 3, emptyConfirmed: 0 });

    const business = await asA(() =>
      db.metricValue.findMany({
        where: { outletId: outletA, key: { in: ["ads_sales_paise", "ad_orders"] } },
      }),
    );
    expect(business.map((row) => Number(row.value)).sort((a, b) => a - b)).toEqual([24, 900_000]);
    const portal = await asA(() =>
      db.adsPortalDaily.findMany({ where: { outletId: outletA, supersededAt: null } }),
    );
    expect(portal.every((row) => row.definition === "ads_portal_attributed")).toBe(true);
    const day2 = portal.find((row) => row.date.toISOString().startsWith("2026-03-02"));
    expect(Number(day2?.adSalesPaise)).toBe(150_000);
    expect(Number(day2?.deliveryPct)).toBe(116);
    const total = rollupAdsPortal(
      portal.map((row) => ({
        date: row.date.toISOString().slice(0, 10),
        definition: row.definition,
        adSpendPaise: Number(row.adSpendPaise),
        adSalesPaise: Number(row.adSalesPaise),
        totalSalesPaise: Number(row.totalSalesPaise),
        adOrders: row.adOrders,
        impressions: row.impressions,
        menuVisits: row.menuVisits,
        totalOrders: row.totalOrders,
        deliveryPct: row.deliveryPct == null ? null : Number(row.deliveryPct),
      })),
    );
    expect(total).toMatchObject({ adSalesPaise: 200_000, adOrders: 4, roi: 1, deliveryPct: null });
    expect(() =>
      rollupAdsPortal([
        {
          date: "2026-03-02",
          definition: "ads_business_report",
          adSpendPaise: 100_000,
          adSalesPaise: 900_000,
          totalSalesPaise: null,
          adOrders: 24,
          impressions: null,
          menuVisits: null,
          totalOrders: null,
          deliveryPct: null,
        },
      ]),
    ).toThrow(/never added together/);
    // The table only holds the portal definition.
    await expect(
      asA(() =>
        db.adsPortalDaily.create({
          data: {
            restaurantId: restaurantA,
            spaceId: spaceA,
            outletId: outletA,
            platform: "zomato",
            date: new Date("2026-03-20"),
            definition: "ads_business_report",
            source: "test",
          },
        }),
      ),
    ).rejects.toThrow();

    // The portal did not offer 2026-03-05 yet: no data, not zero.
    const stored = await asA(() =>
      readStagingCoverage(
        db,
        { restaurantId: restaurantA, spaceId: spaceA, userId: userA },
        {
          outletId: outletA,
          platform: "zomato",
          report: "ads_daily",
          from: "2026-03-02",
          to: "2026-03-06",
        },
      ),
    );
    expect(coverageForRange("2026-03-02", "2026-03-06", stored).map((day) => day.state)).toEqual([
      "has_rows",
      "has_rows",
      "has_rows",
      "missing",
    ]);
  });

  it("restates an ads day and keeps days the new file does not have", async () => {
    const result = await post(
      envelope(
        outletA,
        "ads_daily",
        "2026-03-04",
        "2026-03-07",
        [adsDay("2026-03-04", 10_000, 30_000, 1), adsDay("2026-03-05", 20_000, 0, 0)],
        { fetchedAt: "2026-04-03T03:00:00+05:30" },
      ),
    );
    expect(result.body).toMatchObject({ status: "stored", written: 2, superseded: 1 });
    const all = await asA(() => db.adsPortalDaily.findMany({ where: { outletId: outletA } }));
    const current = all.filter((row) => row.supersededAt === null);
    expect(current.map((row) => row.date.toISOString().slice(0, 10)).sort()).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
      "2026-03-05",
    ]);
    const history = all.filter((row) => row.supersededAt !== null);
    expect(history.map((row) => Number(row.adSpendPaise))).toEqual([0]);
  });

  it("stores item days: rating 0.00 is null, a renamed item is new, a day with no rows is zero", async () => {
    const result = await post(fixture("zomato-items-daily.json", outletA));
    expect(result.body).toMatchObject({ status: "stored", written: 4 });
    expect(result.body.coverage).toEqual({ days: 3, hasRows: 2, emptyConfirmed: 1 });
    const rows = await asA(() =>
      db.itemDailySale.findMany({ where: { outletId: outletA, supersededAt: null } }),
    );
    expect(new Set(rows.map((row) => row.itemName))).toEqual(
      new Set(["Sample Paneer Roll", "Sample Paneer Wrap", "Sample Masala Fries"]),
    );
    const unrated = rows.find(
      (row) =>
        row.itemName === "Sample Masala Fries" && row.date.toISOString().startsWith("2026-03-02"),
    );
    expect(unrated?.itemRating).toBeNull();
    const stored = await asA(() =>
      readStagingCoverage(
        db,
        { restaurantId: restaurantA, spaceId: spaceA, userId: userA },
        {
          outletId: outletA,
          platform: "zomato",
          report: "items_daily",
          from: "2026-03-02",
          to: "2026-03-06",
        },
      ),
    );
    expect(coverageForRange("2026-03-02", "2026-03-06", stored).map((day) => day.state)).toEqual([
      "has_rows",
      "has_rows",
      "empty_confirmed",
      "missing",
    ]);
  });

  it("supersedes an item that a re-sent day no longer has", async () => {
    const result = await post(
      envelope(
        outletA,
        "items_daily",
        "2026-03-03",
        "2026-03-04",
        [itemDay("2026-03-03", "Sample Paneer Wrap", 3)],
        { fetchedAt: "2026-04-03T03:00:00+05:30" },
      ),
    );
    // The wrap's price and orders differ from the fixture, so it is restated; the fries vanished.
    expect(result.body).toMatchObject({ status: "stored", superseded: 2, written: 1 });
    const current = await asA(() =>
      db.itemDailySale.findMany({
        where: { outletId: outletA, supersededAt: null, date: new Date("2026-03-03") },
      }),
    );
    expect(current.map((row) => row.itemName)).toEqual(["Sample Paneer Wrap"]);
    expect(
      await asA(() =>
        db.itemDailySale.count({ where: { outletId: outletA, date: new Date("2026-03-03") } }),
      ),
    ).toBe(3);
    const outside = await post(
      envelope(outletA, "items_daily", "2026-03-03", "2026-03-04", [
        itemDay("2026-03-09", "Sample Paneer Wrap", 1),
      ]),
    );
    expect(outside.status).toBe(422);
    expect(outside.body.code).toBe("invalid_rows");
  });

  const swiggyFile = {
    platform: "swiggy",
    platformOutletId: "S-TEST-0001",
    granularity: "snapshot",
  };
  function estRow(asOf: string, channel: string, orders: number, net: number): Row {
    return {
      platform: "swiggy",
      asOf,
      channel,
      payoutId: "0",
      weekStart: "2026-03-03",
      weekEnd: "2026-03-09",
      weekEndInclusive: true,
      expectedPayoutDate: "2026-03-12",
      orders,
      unresolvedOrders: 0,
      netPayoutPaise: net,
      status: "Pending",
      statusMessage: "Expected by 2026-03-12",
      isEstimate: true,
      source: "swiggy_payout_details",
    };
  }
  function estimateFile(asOf: string, next: string, rows: Row[], fetchedAt: string): string {
    return envelope(outletA, "payout_estimate", asOf, next, rows, { ...swiggyFile, fetchedAt });
  }
  const sp = () => ({ restaurantId: restaurantA, spaceId: spaceA, userId: userA });

  it("stores a Swiggy payout estimate as an estimate, covers its day, and a replay is a no-op", async () => {
    const result = await post(fixture("swiggy-payout-estimate.json", outletA));
    expect(result.body).toMatchObject({ status: "stored", written: 3, superseded: 0 });
    expect(result.body.coverage).toEqual({ days: 1, hasRows: 1, emptyConfirmed: 0 });
    const rows = await asA(() =>
      db.payoutEstimate.findMany({ where: { outletId: outletA, supersededAt: null } }),
    );
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.isEstimate && row.platform === "swiggy")).toBe(true);
    expect(rows.every((row) => row.asOf.toISOString().startsWith("2026-03-04"))).toBe(true);
    // Settled money is untouched.
    expect(await asA(() => db.payoutCycle.count({ where: { outletId: outletA } }))).toBe(0);

    // Channel "all" is never added to swiggy + toing.
    const [week] = payoutEstimateWeeks(
      rows.map((row) => ({
        asOf: row.asOf.toISOString().slice(0, 10),
        channel: row.channel,
        weekStart: row.weekStart.toISOString().slice(0, 10),
        weekEnd: row.weekEnd.toISOString().slice(0, 10),
        orders: row.orders,
        netPayoutPaise: Number(row.netPayoutPaise),
      })),
    );
    expect(week).toMatchObject({ netPayoutPaise: 400_000, orders: 10, totalFrom: "all" });

    const again = await post(fixture("swiggy-payout-estimate.json", outletA));
    expect(again.body).toMatchObject({ status: "skipped" });
    const stored = await asA(() =>
      readStagingCoverage(db, sp(), {
        outletId: outletA,
        platform: "swiggy",
        report: "payout_estimate",
        from: "2026-03-03",
        to: "2026-03-06",
      }),
    );
    expect(coverageForRange("2026-03-03", "2026-03-06", stored).map((day) => day.state)).toEqual([
      "missing",
      "has_rows",
      "missing",
    ]);
  });

  it("refuses an empty period, a row outside it, and anything but Swiggy estimates", async () => {
    const rows = [estRow("2026-03-04", "all", 1, 1000)];
    const empty = await post(
      estimateFile("2026-03-04", "2026-03-04", rows, "2026-04-01T03:00:00+05:30"),
    );
    expect(empty.status).toBe(422);
    expect(empty.body.code).toBe("invalid_body");
    const outside = await post(
      estimateFile("2026-03-05", "2026-03-06", rows, "2026-04-01T03:00:00+05:30"),
    );
    expect(outside.status).toBe(422);
    expect(outside.body.code).toBe("invalid_rows");
    const notEstimate = await post(
      estimateFile(
        "2026-03-04",
        "2026-03-05",
        [{ ...estRow("2026-03-04", "all", 1, 1000), isEstimate: false }],
        "2026-04-01T03:00:00+05:30",
      ),
    );
    expect(notEstimate.body.code).toBe("invalid_rows");
    const zomato = await post(
      envelope(outletA, "payout_estimate", "2026-03-04", "2026-03-05", rows),
    );
    expect(zomato.body.code).toBe("invalid_rows");
    expect(
      await asA(() =>
        db.payoutEstimate.count({ where: { outletId: outletA, supersededAt: null } }),
      ),
    ).toBe(3);
    // The table itself refuses a non-estimate or a non-Swiggy row.
    const base = {
      restaurantId: restaurantA,
      spaceId: spaceA,
      outletId: outletA,
      asOf: new Date("2026-03-20"),
      channel: "all",
      weekStart: new Date("2026-03-17"),
      weekEnd: new Date("2026-03-23"),
      source: "test",
    };
    await expect(
      asA(() =>
        db.payoutEstimate.create({ data: { ...base, platform: "swiggy", isEstimate: false } }),
      ),
    ).rejects.toThrow();
    await expect(
      asA(() => db.payoutEstimate.create({ data: { ...base, platform: "zomato" } })),
    ).rejects.toThrow();
  });

  it("supersedes the same day's estimate when it is re-sent, and keeps the history", async () => {
    const result = await post(
      estimateFile(
        "2026-03-04",
        "2026-03-05",
        [estRow("2026-03-04", "all", 12, 450_000), estRow("2026-03-04", "swiggy", 12, 450_000)],
        "2026-04-02T03:00:00+05:30",
      ),
    );
    // all and swiggy changed; the toing row the new file no longer has is superseded too.
    expect(result.body).toMatchObject({ status: "stored", written: 2, superseded: 3 });
    const all = await asA(() => db.payoutEstimate.findMany({ where: { outletId: outletA } }));
    expect(all.filter((row) => row.supersededAt === null)).toHaveLength(2);
    expect(all.filter((row) => row.supersededAt !== null)).toHaveLength(3);
    expect(all).toHaveLength(5);
  });

  it("keeps each day's snapshot, shows the newest, and hides it only when its own week is settled", async () => {
    const next = await post(
      estimateFile(
        "2026-03-05",
        "2026-03-06",
        [estRow("2026-03-05", "all", 15, 500_000), estRow("2026-03-05", "swiggy", 15, 500_000)],
        "2026-04-03T03:00:00+05:30",
      ),
    );
    expect(next.body).toMatchObject({ status: "stored", written: 2, superseded: 0 });
    // The earlier day's rows are still current history, not replaced.
    expect(
      await asA(() =>
        db.payoutEstimate.count({
          where: { outletId: outletA, supersededAt: null, asOf: new Date("2026-03-04") },
        }),
      ),
    ).toBe(2);

    const visible = await asA(() => readPayoutEstimates(db, sp(), { outletId: outletA }));
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({
      asOf: "2026-03-05",
      weekStart: "2026-03-03",
      netPayoutPaise: 500_000,
      orders: 15,
      hidden: false,
      isEstimate: true,
    });
    const before = await asA(() => db.payoutEstimate.count({ where: { outletId: outletA } }));

    const settled = (cycleId: string, start: string, end: string, net: number) =>
      runAsSystem("staging import settled cycle", () =>
        ownerDb.payoutCycle.create({
          data: {
            restaurantId: restaurantA,
            spaceId: spaceA,
            outletId: outletA,
            platform: "swiggy",
            cycleId,
            cycleStart: new Date(start),
            cycleEnd: new Date(end),
            settlementStatus: "settled",
            netPayoutPaise: net,
          },
        }),
      );

    // An adjacent settled week (ends when this week starts) does not hide the estimate.
    await settled("sample-adjacent-week", "2026-02-24", "2026-03-03", 400_000);
    const stillVisible = await asA(() => readPayoutEstimates(db, sp(), { outletId: outletA }));
    expect(stillVisible).toHaveLength(1);
    expect(stillVisible[0]?.hidden).toBe(false);
    expect(await asA(() => db.payoutEstimate.count({ where: { outletId: outletA } }))).toBe(before);

    // A settled cycle for this same week hides the estimate but does not delete it.
    await settled("sample-same-week", "2026-03-03", "2026-03-10", 510_000);
    expect(await asA(() => readPayoutEstimates(db, sp(), { outletId: outletA }))).toEqual([]);
    const hidden = await asA(() =>
      readPayoutEstimates(db, sp(), { outletId: outletA, includeHidden: true }),
    );
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.hidden).toBe(true);
    expect(await asA(() => db.payoutEstimate.count({ where: { outletId: outletA } }))).toBe(before);
    // Nothing from the estimate went into the settled cycle.
    const cycle = await asA(() =>
      db.payoutCycle.findFirst({ where: { outletId: outletA, cycleId: "sample-same-week" } }),
    );
    expect(cycle?.netPayoutPaise).toBe(510_000);
  });

  it("confirms an empty snapshot as zero rows for its day and supersedes what it had", async () => {
    const result = await post(
      estimateFile("2026-03-05", "2026-03-06", [], "2026-04-04T03:00:00+05:30"),
    );
    expect(result.body).toMatchObject({ status: "stored", written: 0, superseded: 2 });
    expect(result.body.coverage).toEqual({ days: 1, hasRows: 0, emptyConfirmed: 1 });
  });

  const swiggyDaily = { platform: "swiggy", platformOutletId: "S-TEST-0001" };
  function sDay(date: string, channel: string, orders: number): Row {
    return {
      platform: "swiggy",
      date,
      channel,
      offerKey: "9001",
      campaignId: "9001",
      ordersDelivered: orders,
      ordersAll: orders,
      itemTotalDeliveredPaise: orders * 10_000,
      restaurantDiscountPaise: orders * 1000,
    };
  }
  async function swiggyDayTotals() {
    const rows = await asA(() =>
      db.offerDailyRow.findMany({
        where: { outletId: outletA, platform: "swiggy", supersededAt: null },
      }),
    );
    const byDate = new Map<string, number>();
    const itemTotals = new Map<string, number>();
    for (const row of rows) {
      const date = row.date.toISOString().slice(0, 10);
      byDate.set(date, (byDate.get(date) ?? 0) + (row.ordersAll ?? 0));
      itemTotals.set(date, (itemTotals.get(date) ?? 0) + Number(row.subtotalDeliveredPaise ?? 0));
    }
    const totals = offerDailyTotals(
      rows.map((row) => ({
        platform: "swiggy" as const,
        date: row.date.toISOString().slice(0, 10),
        channel: row.channel,
        offerKey: row.offerKey,
        cycleStart: row.cycleStart.toISOString().slice(0, 10),
        cycleEnd: row.cycleEnd.toISOString().slice(0, 10),
        ordersDelivered: row.ordersDelivered,
        ordersAll: row.ordersAll,
        subtotalDeliveredPaise:
          row.subtotalDeliveredPaise == null ? null : Number(row.subtotalDeliveredPaise),
        promoDiscountPaise: null,
        otherDiscountPaise: null,
      })),
    );
    return { byDate, itemTotals, totals };
  }

  it("keeps one source per day: a weekly annexure wins and the month never adds to it", async () => {
    const weekly = await post(fixture("swiggy-offers-daily-weekly.json", outletA));
    expect(weekly.body).toMatchObject({ status: "stored", written: 3, overlap: null });
    const monthly = await post(fixture("swiggy-offers-daily-monthly.json", outletA));
    // Two month rows list orders the weekly file already has (one order relabelled
    // train_order -> swiggy): not stored, flagged. 2026-03-15 has no weekly coverage.
    expect(monthly.body).toMatchObject({
      status: "stored",
      written: 1,
      superseded: 0,
      overlap: { skippedDays: ["2026-03-02", "2026-03-03"], skippedRows: 2, supersededRows: 0 },
    });
    expect(String(monthly.body.reason)).toMatch(/restatement candidates/);
    const { byDate, itemTotals, totals } = await swiggyDayTotals();
    expect(Object.fromEntries(byDate)).toEqual({
      "2026-03-02": 6,
      "2026-03-03": 2,
      "2026-03-15": 3,
    });
    // The item total (itemTotalDeliveredPaise) is the weekly figure too, never doubled.
    expect(Object.fromEntries(itemTotals)).toEqual({
      "2026-03-02": 60_000,
      "2026-03-03": 20_000,
      "2026-03-15": 30_000,
    });
    // The weekly labels win: the relabelled order stays on train_order.
    const march2 = totals.filter((total) => total.date === "2026-03-02");
    expect(march2.map((total) => [total.channel, total.ordersAll])).toEqual([
      ["swiggy", 5],
      ["train_order", 1],
    ]);
    // Sent again: no change.
    expect((await post(fixture("swiggy-offers-daily-monthly.json", outletA))).body.status).toBe(
      "skipped",
    );
    // A restated month file still does not add to the weekly days.
    const restated = await post(
      envelope(
        outletA,
        "offers_daily",
        "2026-03-01",
        "2026-04-01",
        [
          sDay("2026-03-02", "swiggy", 6),
          sDay("2026-03-03", "toing", 2),
          sDay("2026-03-15", "swiggy", 4),
        ],
        { ...swiggyDaily, fetchedAt: "2026-04-05T03:00:00+05:30" },
      ),
    );
    expect(restated.body).toMatchObject({
      status: "stored",
      written: 1,
      superseded: 1,
      overlap: { skippedRows: 2 },
    });
    expect([...(await swiggyDayTotals()).byDate.values()].reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("lets a weekly file that arrives after the month take over its days", async () => {
    const month = await post(
      envelope(
        outletA,
        "offers_daily",
        "2026-04-01",
        "2026-05-01",
        [
          sDay("2026-04-06", "swiggy", 6),
          sDay("2026-04-07", "toing", 2),
          sDay("2026-04-20", "swiggy", 3),
        ],
        swiggyDaily,
      ),
    );
    expect(month.body).toMatchObject({ status: "stored", written: 3, overlap: null });
    const week = await post(
      envelope(
        outletA,
        "offers_daily",
        "2026-04-05",
        "2026-04-12",
        [
          sDay("2026-04-06", "swiggy", 5),
          sDay("2026-04-06", "train_order", 1),
          sDay("2026-04-07", "toing", 2),
        ],
        swiggyDaily,
      ),
    );
    expect(week.body).toMatchObject({
      status: "stored",
      written: 3,
      superseded: 2,
      overlap: { skippedRows: 0, supersededRows: 2, supersededDays: ["2026-04-06", "2026-04-07"] },
    });
    const { byDate } = await swiggyDayTotals();
    expect(byDate.get("2026-04-06")).toBe(6);
    expect(byDate.get("2026-04-07")).toBe(2);
    expect(byDate.get("2026-04-20")).toBe(3);
    // The month's rows for the weekly days stay as history.
    const history = await asA(() =>
      db.offerDailyRow.count({
        where: { outletId: outletA, platform: "swiggy", supersededAt: { not: null } },
      }),
    );
    expect(history).toBeGreaterThanOrEqual(2);
  });

  it("keeps staged rows inside their space (RLS)", async () => {
    for (const read of [
      () => db.offerCampaignRow.count({ where: { outletId: outletA } }),
      () => db.offerDailyRow.count({ where: { outletId: outletA } }),
      () => db.stagingImport.count({ where: { outletId: outletA } }),
      () => db.stagingCoverageDay.count({ where: { outletId: outletA } }),
      () => db.adsPortalDaily.count({ where: { outletId: outletA } }),
      () => db.itemDailySale.count({ where: { outletId: outletA } }),
      () => db.payoutEstimate.count({ where: { outletId: outletA } }),
    ]) {
      expect(await asA(read)).toBeGreaterThan(0);
      expect(await asB(read)).toBe(0);
    }
    await expect(
      asB(() =>
        db.offerDailyRow.create({
          data: {
            restaurantId: restaurantA,
            spaceId: spaceA,
            outletId: outletA,
            platform: "zomato",
            date: new Date("2026-07-01"),
            cycleStart: new Date("2026-07-01"),
            cycleEnd: new Date("2026-07-08"),
            offerKey: "INTRUDER",
            source: "zomato_payout_order_level",
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asB(() =>
        db.stagingCoverageDay.create({
          data: {
            restaurantId: restaurantA,
            spaceId: spaceB,
            outletId: outletA,
            platform: "zomato",
            report: "offers_daily",
            date: new Date("2026-07-01"),
            status: "empty_confirmed",
          },
        }),
      ),
    ).rejects.toThrow();
  });
});
