import type { ToplineData } from "@rakazo/contracts";
import { addIsoDays, TOPLINE_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { createDb, createOutlet, ensureRestaurant, runAsSystem } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RestaurantOwnerRouteOptions } from "./restaurant-owner-routes.js";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

// Made-up restaurants only. "Today" is pinned so every date below is fixed.
const TODAY = "2026-03-10";
const FIRST_DAY = "2026-02-01";
const LAST = { zomato: "2026-03-09", swiggy: "2026-03-07" } as const;
// Zomato weeks start Monday, Swiggy weeks Sunday. Stored cycle ends are exclusive.
const WEEKS = {
  zomato: ["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"],
  swiggy: ["2026-02-01", "2026-02-08", "2026-02-15", "2026-02-22"],
} as const;

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

describePostgres("live Topline (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let ownerDb: PrismaClient;
  let stop: () => Promise<void>;
  const ids = {
    a: { org: `tl-a-org-${suffix}`, user: `tl-a-user-${suffix}`, space: `tl-a-${suffix}` },
    b: { org: `tl-b-org-${suffix}`, user: `tl-b-user-${suffix}`, space: `tl-b-${suffix}` },
  };
  const options: RestaurantOwnerRouteOptions = {
    prisma: undefined as unknown as PrismaClient,
    getSession: async (headers) => {
      const token = headers.get("authorization")?.replace("Bearer ", "");
      return token && Object.values(ids).some((row) => row.user === token)
        ? { userId: token }
        : null;
    },
    overviewToday: () => TODAY,
  };
  let routes: ReturnType<typeof restaurantOwnerRoutes>;
  const restaurant = { a: "", b: "" };
  const outlet = { one: "", two: "", other: "" };

  beforeAll(async () => {
    const owner = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = owner.prisma;
    options.prisma = app.prisma;
    stop = async () => {
      await owner.prisma.$disconnect();
      await owner.pool.end();
      await app.prisma.$disconnect();
      await app.pool.end();
    };
    routes = restaurantOwnerRoutes(options);

    await runAsSystem("topline fixture", async () => {
      for (const key of ["a", "b"] as const) {
        const row = ids[key];
        await ownerDb.organization.create({
          data: { id: row.org, name: key, slug: row.org, createdAt: new Date() },
        });
        await ownerDb.user.create({
          data: { id: row.user, name: key, email: `${row.user}@example.com`, emailVerified: true },
        });
        await ownerDb.member.create({
          data: {
            id: `${row.user}-m`,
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
            id: `${row.user}-s`,
            spaceId: row.space,
            userId: row.user,
            organizationId: row.org,
            role: "owner",
            createdAt: new Date(),
          },
        });
        const made = await ensureRestaurant(ownerDb, {
          spaceId: row.space,
          name: key === "a" ? "Sample Tiffin House" : "Other Sample Kitchen",
        });
        restaurant[key] = made.id;
      }
      outlet.one = (
        await createOutlet(ownerDb, restaurant.a, {
          name: "Alpha Road",
          city: "Testcity",
          zomatoResId: "91101",
          swiggyRid: "91102",
        })
      ).id;
      outlet.two = (
        await createOutlet(ownerDb, restaurant.a, {
          name: "Beta Market",
          city: "Testcity",
          zomatoResId: "91201",
        })
      ).id;
      outlet.other = (
        await createOutlet(ownerDb, restaurant.b, {
          name: "Elsewhere",
          city: "Testcity",
          zomatoResId: "91301",
        })
      ).id;

      const rows: unknown[] = [];
      const fact = (
        restaurantId: string,
        spaceId: string,
        outletId: string,
        platform: string,
        day: string,
        key: string,
        value: number,
      ) => {
        const start = new Date(`${day}T00:00:00.000Z`);
        rows.push({
          restaurantId,
          spaceId,
          outletId,
          platform,
          granularity: "day",
          periodStart: start,
          periodEnd: new Date(start.getTime() + 86_400_000),
          key,
          value,
          runId: "topline-fixture",
          source: "fixture",
          capturedAt: new Date(),
          rowRole: "fact",
        });
      };
      const pairs = [
        { outletId: outlet.one, platform: "zomato" as const },
        { outletId: outlet.one, platform: "swiggy" as const },
        { outletId: outlet.two, platform: "zomato" as const },
      ];
      for (const { outletId, platform } of pairs) {
        for (const day of days(FIRST_DAY, LAST[platform])) {
          const add = (key: string, value: number) =>
            fact(restaurant.a, ids.a.space, outletId, platform, day, key, value);
          add(platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise", 1_000);
          add("discount_paise", 100);
          add("delivered_orders", 2);
          add(platform === "zomato" ? "lunch_orders" : "orders_band_450_650", 2);
        }
      }
      for (const day of days(FIRST_DAY, LAST.zomato)) {
        fact(restaurant.b, ids.b.space, outlet.other, "zomato", day, "ops_sales_paise", 7_777_700);
        fact(restaurant.b, ids.b.space, outlet.other, "zomato", day, "delivered_orders", 7);
      }
      await ownerDb.metricValue.createMany({
        data: rows as NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"],
      });

      // Alpha Road's payout files: settled weeks with rows, plus a newer Zomato cycle with none.
      // Beta Market has no payout files at all.
      const cycles: unknown[] = [];
      const orders: unknown[] = [];
      let n = 0;
      const cycle = (
        restaurantId: string,
        spaceId: string,
        outletId: string,
        platform: "zomato" | "swiggy",
        start: string,
        withRows: boolean,
        gross: readonly number[],
      ) => {
        const cycleId = `${platform}-${outletId}-${start}`;
        const base = {
          restaurantId,
          spaceId,
          outletId,
          platform,
          cycleId,
          cycleStart: new Date(`${start}T00:00:00.000Z`),
          cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
          settlementStatus: "settled",
        };
        cycles.push({ ...base, paidAmountPaise: 10_000, grossSalesPaise: 20_000 });
        if (!withRows) return;
        for (const day of days(start, addIsoDays(start, 6))) {
          const order = (value: number, status: string, superseded = false) => {
            n += 1;
            orders.push({
              ...base,
              platformOrderId: `tl-${n}-${suffix}`,
              orderDate: new Date(`${day}T00:00:00.000Z`),
              orderStatus: status,
              grossSalesPaise: value,
              itemTotalPaise: value - 20,
              packagingPaise: 20,
              ...(superseded ? { supersededAt: new Date() } : {}),
            });
          };
          for (const value of gross) order(value, "DELIVERED");
          order(99_999, "CANCELLED");
          order(88_888, "DELIVERED", true);
        }
      };
      for (const platform of ["zomato", "swiggy"] as const) {
        for (const start of WEEKS[platform]) {
          cycle(restaurant.a, ids.a.space, outlet.one, platform, start, true, [500, 600]);
        }
      }
      cycle(restaurant.a, ids.a.space, outlet.one, "zomato", "2026-03-02", false, []);
      cycle(restaurant.b, ids.b.space, outlet.other, "zomato", "2026-02-16", true, [77_700]);
      await ownerDb.payoutCycle.createMany({
        data: cycles as NonNullable<Parameters<typeof ownerDb.payoutCycle.createMany>[0]>["data"],
      });
      await ownerDb.payoutOrder.createMany({
        data: orders as NonNullable<Parameters<typeof ownerDb.payoutOrder.createMany>[0]>["data"],
      });
    });
    options.overviewLiveRestaurants = restaurant.a;
  }, 120_000);

  afterAll(async () => {
    await runAsSystem("topline cleanup", async () => {
      await ownerDb.organization.deleteMany({
        where: { id: { in: Object.values(ids).map((row) => row.org) } },
      });
      await ownerDb.user.deleteMany({
        where: { id: { in: Object.values(ids).map((row) => row.user) } },
      });
    });
    await stop();
  });

  async function get(query = "", restaurantId = restaurant.a, user = ids.a.user) {
    return routes.request(
      `/api/v1/restaurants/${restaurantId}/topline${query ? `?${query}` : ""}`,
      {
        headers: { authorization: `Bearer ${user}` },
      },
    );
  }
  async function topline(query = "") {
    const response = await get(query);
    expect(response.status).toBe(200);
    return (await response.json()) as ToplineData;
  }
  function card(data: ToplineData, key: string) {
    const found = data.cards.find((item) => item.key === key);
    if (!found) throw new Error(`no ${key}`);
    return found;
  }

  it("estimates GOV from daily rows and hides per-order cards while the range is partly settled", async () => {
    const data = await topline();
    expect(data.asOf).toBe("2026-03-07");
    // 1–7 Mar: Alpha Zomato + Alpha Swiggy + Beta Zomato, each (1,000 + 100) a day.
    expect(card(data, "gov").value).toBe(7 * 3 * 1_100);
    expect(card(data, "orders").value).toBe(7 * 3 * 2);
    expect(card(data, "aov").value).toBe(550);
    for (const key of ["max", "min", "median", "packaging", "packaging_pct"]) {
      expect(card(data, key).state).toBe("hidden");
    }
    expect(data.gate).toMatchObject({
      covered: false,
      settledThrough: "2026-02-28",
      settledView: { from: "2026-02-22", toInclusive: "2026-02-28" },
      outletsWithoutPayout: ["Beta Market"],
    });
  });

  it("shows max, min, median and packaging from current delivered rows in a settled range", async () => {
    const data = await topline("preset=custom&from=2026-02-16&toInclusive=2026-02-22");
    expect(data.gate.covered).toBe(true);
    expect(data.gate.compareCovered).toBe(true);
    // Cancelled, superseded and the other restaurant's rows never count.
    expect(card(data, "max")).toMatchObject({ state: "shown", value: 600, previous: 600 });
    expect(card(data, "min").value).toBe(500);
    expect(card(data, "median").value).toBe(550);
    expect(card(data, "packaging").value).toBe(7 * 2 * 2 * 20);
    expect(card(data, "packaging_pct").value).toBeCloseTo((40 / (480 + 580)) * 100, 6);
    expect(data.note).toContain("No payout files yet for Beta Market");
    expect(data.mealtime?.counts[1]).toBe(7 * 2 * 2);
    expect(data.billSize?.counts[2]).toBe(7 * 2);
  });

  it("follows the platform filter, and answers off or not found like Overview", async () => {
    const swiggy = await topline(
      "platform=swiggy&preset=custom&from=2026-02-22&toInclusive=2026-02-28",
    );
    expect(swiggy.platforms.map((block) => block.platform)).toEqual(["swiggy"]);
    expect(swiggy.gate.covered).toBe(true);
    expect(swiggy.mealtime).toBeNull();

    const off = await get("", restaurant.b, ids.b.user);
    expect(off.status).toBe(409);
    expect(((await off.json()) as { code: string }).code).toBe(TOPLINE_LIVE_OFF_CODE);
    const stranger = await get("", restaurant.a, ids.b.user);
    expect(stranger.status).toBe(404);
  });
});
