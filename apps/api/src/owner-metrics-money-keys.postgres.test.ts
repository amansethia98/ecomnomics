import type { PrismaClient } from "@rakazo/db";
import { createDb, createOutlet, ensureRestaurant, runAsSystem } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

describePostgres("owner money and offline metric keys (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let routes: ReturnType<typeof restaurantOwnerRoutes>;
  const ids = {
    a: { org: `mk-a-org-${suffix}`, user: `mk-a-user-${suffix}`, space: `mk-a-${suffix}` },
    b: { org: `mk-b-org-${suffix}`, user: `mk-b-user-${suffix}`, space: `mk-b-${suffix}` },
  };
  let restaurantA = "";
  let restaurantB = "";
  let outletA = "";
  let outletB = "";

  beforeAll(async () => {
    const owner = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = owner.prisma;
    db = app.prisma;
    stop = async () => {
      await owner.prisma.$disconnect();
      await owner.pool.end();
      await app.prisma.$disconnect();
      await app.pool.end();
    };
    routes = restaurantOwnerRoutes({
      prisma: db,
      getSession: async (headers) => {
        const token = headers.get("authorization")?.replace("Bearer ", "");
        if (token === ids.a.user || token === ids.b.user) return { userId: token };
        return null;
      },
    });

    await runAsSystem("money keys fixture", async () => {
      for (const key of ["a", "b"] as const) {
        const row = ids[key];
        await ownerDb.organization.create({
          data: { id: row.org, name: key, slug: row.org, createdAt: new Date() },
        });
        await ownerDb.user.create({
          data: {
            id: row.user,
            name: key,
            email: `${row.user}@example.com`,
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
          data: { id: row.space, organizationId: row.org, name: key, createdByUserId: row.user },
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
          name: key === "a" ? "Money Kitchen" : "Other Money Kitchen",
        });
        if (key === "a") restaurantA = restaurant.id;
        else restaurantB = restaurant.id;
      }
      const first = await createOutlet(ownerDb, restaurantA, {
        name: "North",
        city: "Testcity",
        swiggyRid: "400001",
        zomatoResId: "400002",
      });
      const other = await createOutlet(ownerDb, restaurantB, {
        name: "Other",
        city: "Testcity",
        swiggyRid: "400003",
        zomatoResId: "400004",
      });
      outletA = first.id;
      outletB = other.id;

      await ownerDb.metricValue.create({
        data: {
          restaurantId: restaurantA,
          spaceId: ids.a.space,
          outletId: outletA,
          platform: "zomato",
          granularity: "day",
          periodStart: new Date("2026-01-08T00:00:00.000Z"),
          periodEnd: new Date("2026-01-09T00:00:00.000Z"),
          key: "offline_time_hours",
          value: 2,
          runId: "money-keys",
          source: "fixture",
          capturedAt: new Date(),
          rowRole: "fact",
        },
      });

      await ownerDb.payoutCycle.create({
        data: {
          restaurantId: restaurantA,
          spaceId: ids.a.space,
          outletId: outletA,
          platform: "zomato",
          cycleId: `a-${suffix}`,
          cycleStart: new Date("2026-01-05T00:00:00.000Z"),
          cycleEnd: new Date("2026-01-12T00:00:00.000Z"),
          settlementStatus: "settled",
          settlementDate: new Date("2026-01-14T00:00:00.000Z"),
          netPayoutPaise: 80_000,
          paidAmountPaise: 79_000,
          orderCount: 10,
        },
      });
      await ownerDb.payoutAdjustment.create({
        data: {
          restaurantId: restaurantA,
          spaceId: ids.a.space,
          outletId: outletA,
          platform: "zomato",
          cycleId: `a-${suffix}`,
          type: "Ads",
          periodFrom: new Date("2026-01-05T00:00:00.000Z"),
          periodTo: new Date("2026-01-12T00:00:00.000Z"),
          amountPaise: 1_000,
          bookedCycle: `a-${suffix}`,
        },
      });
      await ownerDb.payoutCycle.create({
        data: {
          restaurantId: restaurantB,
          spaceId: ids.b.space,
          outletId: outletB,
          platform: "zomato",
          cycleId: `b-${suffix}`,
          cycleStart: new Date("2026-01-05T00:00:00.000Z"),
          cycleEnd: new Date("2026-01-12T00:00:00.000Z"),
          settlementStatus: "settled",
          settlementDate: new Date("2026-01-14T00:00:00.000Z"),
          netPayoutPaise: 777_777,
          paidAmountPaise: 777_777,
          orderCount: 3,
        },
      });
      await ownerDb.payoutEstimate.create({
        data: {
          restaurantId: restaurantA,
          spaceId: ids.a.space,
          outletId: outletA,
          platform: "swiggy",
          asOf: new Date("2026-01-08T00:00:00.000Z"),
          channel: "all",
          weekStart: new Date("2026-01-05T00:00:00.000Z"),
          weekEnd: new Date("2026-01-11T00:00:00.000Z"),
          expectedPayoutDate: new Date("2026-01-14T00:00:00.000Z"),
          netPayoutPaise: 55_555,
          isEstimate: true,
          source: "swiggy_payout_details_v3",
          status: "Pending",
        },
      });
      await ownerDb.payoutEstimate.create({
        data: {
          restaurantId: restaurantB,
          spaceId: ids.b.space,
          outletId: outletB,
          platform: "swiggy",
          asOf: new Date("2026-01-08T00:00:00.000Z"),
          channel: "all",
          weekStart: new Date("2026-01-05T00:00:00.000Z"),
          weekEnd: new Date("2026-01-11T00:00:00.000Z"),
          netPayoutPaise: 888_888,
          isEstimate: true,
          source: "swiggy_payout_details_v3",
          status: "Pending",
        },
      });
    });
  });

  afterAll(async () => {
    await runAsSystem("money keys cleanup", async () => {
      await ownerDb.organization.deleteMany({
        where: { id: { in: [ids.a.org, ids.b.org] } },
      });
      await ownerDb.user.deleteMany({ where: { id: { in: [ids.a.user, ids.b.user] } } });
    });
    await stop();
  });

  const keys =
    "keys=expected_payout_paise&keys=payout_delta_paise&keys=payout_status&keys=next_payout_estimate_paise&keys=offline_time_minutes";

  async function call(restaurantId: string, user: string, extra = "", platform = "all") {
    return routes.request(
      `/api/v1/restaurants/${restaurantId}/metrics?platform=${platform}&from=2026-01-05&to=2026-01-12&basis=order_date&${keys}${extra}`,
      { headers: { authorization: `Bearer ${user}` } },
    );
  }

  it("serves A's money and minutes keys and cannot see or infer B", async () => {
    const own = await call(restaurantA, ids.a.user);
    expect(own.status).toBe(200);
    const body = (await own.json()) as {
      values: Array<{
        key: string;
        platform: string;
        value: number | null;
        status: string;
        code?: string;
      }>;
    };
    const expected = body.values.find((row) => row.key === "expected_payout_paise");
    expect(expected?.value).toBe(79_000);
    expect(body.values.find((row) => row.key === "payout_delta_paise")?.value).toBe(0);
    expect(body.values.find((row) => row.key === "payout_status")?.code).toBe("matched");
    expect(
      body.values.find(
        (row) => row.key === "next_payout_estimate_paise" && row.platform === "swiggy",
      )?.value,
    ).toBe(55_555);
    expect(
      body.values.find((row) => row.key === "offline_time_minutes" && row.platform === "zomato")
        ?.value,
    ).toBe(120);
    const packed = JSON.stringify(body);
    expect(packed).not.toContain("777777");
    expect(packed).not.toContain("888888");
    expect(packed).not.toContain(outletB);
    expect(packed).not.toContain(restaurantB);

    const guessed = await call(restaurantA, ids.a.user, `&outletIds=${outletB}`);
    expect(guessed.status).toBe(404);
    const guessBody = (await guessed.json()) as { error: string };
    expect(guessBody.error).toBe("Restaurant not found.");
    expect(JSON.stringify(guessBody)).not.toContain("888888");
    expect(JSON.stringify(guessBody)).not.toContain(outletB);

    const other = await call(restaurantB, ids.a.user);
    expect(other.status).toBe(404);
  });
});
