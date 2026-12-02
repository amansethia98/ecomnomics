import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { coverageForRange, offerDailyTotals, stagingRowsCanonicalJson } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  createDb,
  createOutlet,
  ensureRestaurant,
  mintAgentToken,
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

function envelope(
  outletId: string,
  report: "offers" | "offers_daily",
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
    periodStart: start,
    periodEnd: end,
    periodEndExclusive: true,
    fetchedAt: "2026-04-01T03:00:00+05:30",
    runId: "test-run",
    source: "payout_workbook",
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
          zomatoResId: "Z-TEST-0001",
          swiggyRid: "S-TEST-0001",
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
        report: "ads_daily",
        schema: "ecomnomics.staging.ads_daily",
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
