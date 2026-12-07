import type { OverviewData, ToplineData } from "@rakazo/contracts";
import {
  addIsoDays,
  formatOwnerDateRange,
  OverviewDataSchema,
  ToplineDataSchema,
  toplineStats,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  createDb,
  createOutlet,
  ensureRestaurant,
  readOverview,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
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
const FIRST_DAY = "2026-01-01";
const ZOMATO_LAST = "2026-03-09";
const SWIGGY_LAST = "2026-03-07"; // Swiggy runs two days behind.
const ZERO_DAY = "2026-01-15";
const MISSING = { outlet: "two", platform: "zomato", day: "2026-03-03" } as const;
const FACTOR = { one: 1, two: 2 } as const;

function dayIndex(day: string): number {
  return Math.round(
    (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${FIRST_DAY}T00:00:00Z`)) / 86_400_000,
  );
}

function daily(outlet: keyof typeof FACTOR, platform: "zomato" | "swiggy", day: string) {
  const f = FACTOR[outlet];
  const i = dayIndex(day);
  if (day === ZERO_DAY) return { sales: 0, orders: 0, ads: 0, discount: 0 };
  if (platform === "zomato") {
    const m = 1 + (i % 3);
    // Orders are not proportional to sales across outlets, so per-outlet AOVs differ.
    return {
      sales: 10_000 * f * m,
      orders: (f === 1 ? 2 : 3) * m,
      ads: 500 * f,
      discount: 300 * f,
    };
  }
  const m = 1 + (i % 2);
  return { sales: 8_000 * f * m, orders: (f === 1 ? 1 : 2) * m, ads: 0, discount: 300 * f };
}

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function expectedDaily(
  list: readonly string[],
  platforms: Array<"zomato" | "swiggy"> = ["zomato", "swiggy"],
) {
  let sales = 0;
  let orders = 0;
  let zomatoAds = 0;
  let discounts = 0;
  for (const day of list) {
    for (const outlet of ["one", "two"] as const) {
      for (const platform of platforms) {
        const row = daily(outlet, platform, day);
        sales += row.sales;
        orders += row.orders;
        discounts += row.discount;
        if (platform === "zomato") zomatoAds += row.ads;
      }
    }
  }
  return { sales, orders, zomatoAds, discounts };
}

// Payout weeks. Zomato weeks start Monday, Swiggy weeks Sunday. Stored ends are exclusive.
const ZOMATO_WEEKS = ["2026-02-09", "2026-02-16", "2026-02-23", "2026-03-02"];
const SWIGGY_WEEKS = ["2026-02-08", "2026-02-15", "2026-02-22", "2026-03-01"];
function week(platform: "zomato" | "swiggy", index: number, f: number) {
  const z = platform === "zomato";
  return {
    paidAmountPaise: ((z ? 50_000 : 40_000) + index * 1_000) * f,
    grossSalesPaise: (z ? 100_000 : 90_000) * f,
    commissionPaise: 10_000 * f,
    platformFeesPaise: 2_000 * f,
    taxesPaise: 1_800 * f,
    tdsPaise: 500 * f,
    tcsPaise: 400 * f,
    complaintsCancellationChargesPaise: 700 * f,
    adSpendPaise: z ? null : 3_000 * f,
  };
}

describePostgres("live Overview (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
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
  const ids = {
    a: { org: `ov-a-org-${suffix}`, user: `ov-a-user-${suffix}`, space: `ov-a-${suffix}` },
    b: { org: `ov-b-org-${suffix}`, user: `ov-b-user-${suffix}`, space: `ov-b-${suffix}` },
    c: { org: `ov-c-org-${suffix}`, user: `ov-c-user-${suffix}`, space: `ov-c-${suffix}` },
  };
  const restaurant = { a: "", b: "", c: "" };
  const outlet = { one: "", two: "", empty: "", other: "" };

  beforeAll(async () => {
    const owner = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = owner.prisma;
    db = app.prisma;
    options.prisma = db;
    stop = async () => {
      await owner.prisma.$disconnect();
      await owner.pool.end();
      await app.prisma.$disconnect();
      await app.pool.end();
    };
    routes = restaurantOwnerRoutes(options);

    await runAsSystem("overview fixture", async () => {
      for (const key of ["a", "b", "c"] as const) {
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
          name: { a: "Sample Tiffin House", b: "Other Sample Kitchen", c: "Busy Sample Chain" }[
            key
          ],
        });
        restaurant[key] = made.id;
      }
      const make = (restaurantId: string, name: string, n: number, linked = true) =>
        createOutlet(ownerDb, restaurantId, {
          name,
          city: "Testcity",
          ...(linked ? { zomatoResId: `90${n}01`, swiggyRid: `90${n}02` } : {}),
        });
      outlet.one = (await make(restaurant.a, "Alpha Road", 1)).id;
      outlet.two = (await make(restaurant.a, "Beta Market", 2)).id;
      outlet.empty = (await make(restaurant.a, "Gamma Lane", 3)).id;
      outlet.other = (await make(restaurant.b, "Elsewhere", 4)).id;

      // Restaurant A: two outlets with daily rows, one outlet with none.
      const rows: NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"] = [];
      const push = (
        restaurantId: string,
        spaceId: string,
        outletId: string,
        platform: string,
        day: string,
        key: string,
        value: number | null,
        extra: { rowRole?: string; supersededAt?: Date; india?: boolean } = {},
      ) => {
        const start = extra.india
          ? new Date(`${day}T00:00:00.000+05:30`)
          : new Date(`${day}T00:00:00.000Z`);
        (rows as unknown[]).push({
          restaurantId,
          spaceId,
          outletId,
          platform,
          granularity: "day",
          periodStart: start,
          periodEnd: new Date(start.getTime() + 86_400_000),
          key,
          value,
          runId: "overview-fixture",
          source: "fixture",
          capturedAt: new Date(),
          rowRole: extra.rowRole ?? "fact",
          supersededAt: extra.supersededAt ?? null,
        });
      };
      for (const name of ["one", "two"] as const) {
        for (const platform of ["zomato", "swiggy"] as const) {
          const last = platform === "zomato" ? ZOMATO_LAST : SWIGGY_LAST;
          // One outlet stores Swiggy days on India midnight, the older form.
          const india = name === "two" && platform === "swiggy";
          for (const day of days(FIRST_DAY, last)) {
            const row = daily(name, platform, day);
            const salesKey = platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise";
            push(restaurant.a, ids.a.space, outlet[name], platform, day, salesKey, row.sales, {
              india,
            });
            const missing =
              name === MISSING.outlet && platform === MISSING.platform && day === MISSING.day;
            if (!missing) {
              push(
                restaurant.a,
                ids.a.space,
                outlet[name],
                platform,
                day,
                "delivered_orders",
                row.orders,
                { india },
              );
            }
            if (platform === "zomato") {
              push(
                restaurant.a,
                ids.a.space,
                outlet[name],
                platform,
                day,
                "ad_spend_paise",
                row.ads,
                { india },
              );
            }
            push(
              restaurant.a,
              ids.a.space,
              outlet[name],
              platform,
              day,
              "discount_paise",
              row.discount,
              { india },
            );
          }
        }
      }
      // Rows that must never show: the platform's own check figure and a replaced value.
      push(
        restaurant.a,
        ids.a.space,
        outlet.one,
        "zomato",
        "2026-03-05",
        "ops_sales_paise",
        9_999_999,
        {
          rowRole: "platform_check",
        },
      );
      push(
        restaurant.a,
        ids.a.space,
        outlet.one,
        "zomato",
        "2026-03-05",
        "ops_sales_paise",
        8_888_888,
        {
          supersededAt: new Date(),
        },
      );
      // Restaurant B: large figures that must never leak into A.
      for (const day of days("2026-02-01", ZOMATO_LAST)) {
        push(restaurant.b, ids.b.space, outlet.other, "zomato", day, "ops_sales_paise", 77_777_700);
        push(restaurant.b, ids.b.space, outlet.other, "zomato", day, "delivered_orders", 777);
      }
      await ownerDb.metricValue.createMany({ data: rows });

      // Payout cycles for A. Zomato's newest week is paid for Alpha only, so it is not a full week.
      const cycles: NonNullable<Parameters<typeof ownerDb.payoutCycle.createMany>[0]>["data"] = [];
      for (const name of ["one", "two"] as const) {
        for (const platform of ["zomato", "swiggy"] as const) {
          const starts = platform === "zomato" ? ZOMATO_WEEKS : SWIGGY_WEEKS;
          starts.forEach((start, index) => {
            const values = week(platform, index, FACTOR[name]);
            const paid = index < 3 || (platform === "zomato" && name === "one");
            (cycles as unknown[]).push({
              restaurantId: restaurant.a,
              spaceId: ids.a.space,
              outletId: outlet[name],
              platform,
              cycleId: `${platform}-${name}-${index}-${suffix}`,
              cycleStart: new Date(`${start}T00:00:00.000Z`),
              cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
              settlementStatus: paid ? "settled" : "pending",
              ...values,
              paidAmountPaise: paid ? values.paidAmountPaise : null,
            });
          });
        }
      }
      (cycles as unknown[]).push({
        restaurantId: restaurant.b,
        spaceId: ids.b.space,
        outletId: outlet.other,
        platform: "zomato",
        cycleId: `zomato-other-${suffix}`,
        cycleStart: new Date("2026-02-23T00:00:00.000Z"),
        cycleEnd: new Date("2026-03-02T00:00:00.000Z"),
        settlementStatus: "settled",
        paidAmountPaise: 66_666_600,
        grossSalesPaise: 99_999_900,
      });
      await ownerDb.payoutCycle.createMany({ data: cycles });

      const order = (
        name: "one" | "two",
        platform: "zomato" | "swiggy",
        index: number,
        status: string,
        net: number,
        n: number,
      ) => {
        const start = (platform === "zomato" ? ZOMATO_WEEKS : SWIGGY_WEEKS)[index] ?? "";
        return {
          restaurantId: restaurant.a,
          spaceId: ids.a.space,
          outletId: outlet[name],
          platform,
          platformOrderId: `ord-${n}-${suffix}`,
          orderDate: new Date(`${start}T00:00:00.000Z`),
          cycleId: `${platform}-${name}-${index}-${suffix}`,
          cycleStart: new Date(`${start}T00:00:00.000Z`),
          cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
          settlementStatus: "settled",
          orderStatus: status,
          netPayoutPaise: net,
        };
      };
      await ownerDb.payoutOrder.createMany({
        data: [
          order("one", "zomato", 2, "CANCELLED", 1_500, 1),
          order("one", "zomato", 2, "DELIVERED", 99_999, 2),
          order("two", "zomato", 2, "REJECTED", 500, 3),
          order("two", "swiggy", 2, "cancelled", 300, 4),
          order("one", "zomato", 1, "CANCELLED", 800, 5),
          // Topline: delivered orders with a payout-file value, plus cancelled ones that must not count.
          {
            ...order("one", "zomato", 2, "DELIVERED", 0, 10),
            grossSalesPaise: 40_000,
            itemTotalPaise: 38_000,
            packagingPaise: 2_000,
          },
          {
            ...order("two", "zomato", 2, "DELIVERED", 0, 11),
            grossSalesPaise: 60_000,
            itemTotalPaise: 57_000,
            packagingPaise: 3_000,
          },
          {
            ...order("one", "swiggy", 2, "DELIVERED", 0, 12),
            grossSalesPaise: 50_000,
            itemTotalPaise: 49_000,
            packagingPaise: 1_000,
          },
          { ...order("two", "swiggy", 2, "DELIVERED", 0, 13), grossSalesPaise: 30_000 },
          {
            ...order("one", "zomato", 2, "CANCELLED", 0, 14),
            grossSalesPaise: 0,
            itemTotalPaise: 70_000,
            packagingPaise: 5_000,
          },
          {
            ...order("two", "swiggy", 2, "CANCELLED", 0, 15),
            grossSalesPaise: 90_000,
            itemTotalPaise: 88_000,
            packagingPaise: 2_000,
          },
          {
            ...order("one", "zomato", 1, "DELIVERED", 0, 16),
            grossSalesPaise: 45_000,
            itemTotalPaise: 43_000,
            packagingPaise: 2_000,
          },
        ],
      });

      // Restaurant C: 25 outlets × 90 days × both apps, for the speed check.
      const busy: unknown[] = [];
      const busyOutlets: string[] = [];
      for (let n = 0; n < 25; n++) {
        busyOutlets.push(
          (
            await createOutlet(ownerDb, restaurant.c, {
              name: `Branch ${String(n + 1).padStart(2, "0")}`,
              city: "Testcity",
              zomatoResId: `81${String(n).padStart(3, "0")}`,
              swiggyRid: `82${String(n).padStart(3, "0")}`,
            })
          ).id,
        );
      }
      const busyDays = days(addIsoDays(TODAY, -180), addIsoDays(TODAY, -1));
      for (const outletId of busyOutlets) {
        for (const platform of ["zomato", "swiggy"] as const) {
          for (const day of busyDays) {
            for (const key of [
              platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise",
              "delivered_orders",
              "ad_spend_paise",
              "discount_paise",
            ]) {
              const start = new Date(`${day}T00:00:00.000Z`);
              busy.push({
                restaurantId: restaurant.c,
                spaceId: ids.c.space,
                outletId,
                platform,
                granularity: "day",
                periodStart: start,
                periodEnd: new Date(start.getTime() + 86_400_000),
                key,
                value: key === "delivered_orders" ? 10 : 10_000,
                runId: "overview-busy",
                source: "fixture",
                capturedAt: new Date(),
                rowRole: "fact",
              });
            }
          }
        }
      }
      for (let i = 0; i < busy.length; i += 5_000) {
        await ownerDb.metricValue.createMany({
          data: busy.slice(i, i + 5_000) as NonNullable<
            Parameters<typeof ownerDb.metricValue.createMany>[0]
          >["data"],
        });
      }
    });
    options.overviewLiveRestaurants = `${restaurant.a}, ${restaurant.b},${restaurant.c}`;
  }, 180_000);

  afterAll(async () => {
    await runAsSystem("overview cleanup", async () => {
      await ownerDb.organization.deleteMany({
        where: { id: { in: Object.values(ids).map((row) => row.org) } },
      });
      await ownerDb.user.deleteMany({
        where: { id: { in: Object.values(ids).map((row) => row.user) } },
      });
    });
    await stop();
  });

  async function get(restaurantId: string, user: string, query = "") {
    return routes.request(
      `/api/v1/restaurants/${restaurantId}/overview${query ? `?${query}` : ""}`,
      {
        headers: { authorization: `Bearer ${user}` },
      },
    );
  }

  async function overview(query = "", restaurantId = restaurant.a, user = ids.a.user) {
    const response = await get(restaurantId, user, query);
    expect(response.status).toBe(200);
    const body = (await response.json()) as OverviewData;
    // Contract: the response is exactly the screen's OverviewData.
    expect(OverviewDataSchema.parse(body)).toEqual(body);
    return body;
  }

  function cardOf(data: OverviewData, key: string) {
    const card = data.cards.find((item) => item.key === key);
    if (!card) throw new Error(`no ${key} card`);
    return card;
  }

  const CURRENT = days("2026-03-01", "2026-03-07").filter((day) => day !== MISSING.day);
  const PREVIOUS = days("2026-02-22", "2026-02-28").filter((day) => day !== "2026-02-24");

  it("sums two outlets like-for-like, stops at the day both apps have, and names Swiggy's lag", async () => {
    const data = await overview();
    expect(data.asOf).toBe(SWIGGY_LAST);
    const now = expectedDaily(CURRENT);
    const before = expectedDaily(PREVIOUS);
    expect(cardOf(data, "sales")).toMatchObject({ value: now.sales, previous: before.sales });
    expect(cardOf(data, "orders")).toMatchObject({ value: now.orders, previous: before.orders });
    expect(cardOf(data, "discounts")).toMatchObject({
      value: now.discounts,
      previous: before.discounts,
    });
    expect(cardOf(data, "ad_spend")).toMatchObject({
      value: now.zomatoAds,
      previous: before.zomatoAds,
    });
    // The missing day and its pair are left out of both sides, and the note says so.
    expect(data.daily.map((point) => point.date)).toEqual(CURRENT);
    expect(data.compareDaily.map((point) => point.date)).toEqual(PREVIOUS);
    expect(data.historyDaily?.some((point) => point.date === MISSING.day)).toBe(false);
    expect(data.note).toContain("No data for 3 Mar");
    // Swiggy's lag shows in data-till and the lag note.
    const zomato = data.platforms.find((block) => block.platform === "zomato");
    const swiggy = data.platforms.find((block) => block.platform === "swiggy");
    expect(zomato?.latestDaily).toBe(ZOMATO_LAST);
    expect(swiggy?.latestDaily).toBe(SWIGGY_LAST);
    expect(data.lagNote).toContain("Swiggy figures after 7 Mar haven't come in yet");
    // The check figure and the replaced row never count.
    expect(cardOf(data, "sales").value).toBeLessThan(9_999_999);
    // Every point's outlet parts add up to the point.
    for (const point of data.daily) {
      const parts = Object.values(point.outlets ?? {});
      expect(parts.reduce((sum, part) => sum + part.salesPaise, 0)).toBe(point.salesPaise);
      expect(Object.keys(point.outlets ?? {})).not.toContain(outlet.empty);
    }
  });

  it("loads Zomato-only last 7 through Zomato's latest days when Swiggy lags, with no false missing-day flags", async () => {
    const both = await overview();
    expect(both.asOf).toBe(SWIGGY_LAST);
    expect(both.daily.map((point) => point.date)).toContain(SWIGGY_LAST);
    expect(both.daily.map((point) => point.date)).not.toContain("2026-03-08");
    const bothSales = cardOf(both, "sales").value;
    const bothOrders = cardOf(both, "orders").value;

    const data = await overview("platform=zomato");
    expect(data.asOf).toBe(ZOMATO_LAST);
    const dates = data.daily.map((point) => point.date);
    expect(dates).toContain("2026-03-08");
    expect(dates).toContain("2026-03-09");
    expect(data.note ?? "").not.toContain("8 Mar");
    expect(data.note ?? "").not.toContain("9 Mar");
    const current = days("2026-03-03", "2026-03-09").filter((day) => day !== MISSING.day);
    expect(cardOf(data, "sales").value).toBe(expectedDaily(current, ["zomato"]).sales);
    expect(cardOf(data, "orders").value).toBe(expectedDaily(current, ["zomato"]).orders);
    // Compare window is also based on Zomato's asOf, so it has figures.
    expect(cardOf(data, "sales").previous).not.toBeNull();

    // Both is unchanged.
    const bothAgain = await overview();
    expect(bothAgain.asOf).toBe(SWIGGY_LAST);
    expect(cardOf(bothAgain, "sales").value).toBe(bothSales);
    expect(cardOf(bothAgain, "orders").value).toBe(bothOrders);
    expect(bothAgain.daily.map((point) => point.date)).not.toContain("2026-03-08");
  });

  it("rebuilds AOV and payout % from summed parts, not averages", async () => {
    const data = await overview();
    const now = expectedDaily(CURRENT);
    expect(cardOf(data, "aov").value).toBe(Math.round(now.sales / now.orders));
    const perOutlet = (["one", "two"] as const).map((name) => {
      let sales = 0;
      let orders = 0;
      for (const day of CURRENT) {
        for (const platform of ["zomato", "swiggy"] as const) {
          sales += daily(name, platform, day).sales;
          orders += daily(name, platform, day).orders;
        }
      }
      return sales / orders;
    });
    const averaged = Math.round((perOutlet[0]! + perOutlet[1]!) / 2);
    expect(cardOf(data, "aov").value).not.toBe(averaged);
    const net = 3 * (52_000 + 42_000);
    const gross = 3 * (100_000 + 90_000);
    expect(cardOf(data, "payout_pct").value).toBeCloseTo((net / gross) * 100, 6);
  });

  it("uses the latest paid week both apps have, names the pending week, and reads the cycle charge columns", async () => {
    const data = await overview();
    const zomato = data.platforms.find((block) => block.platform === "zomato");
    const swiggy = data.platforms.find((block) => block.platform === "swiggy");
    // Alpha alone has Zomato's 2–8 Mar week paid, so that week is not used.
    expect(zomato?.latestPaidWeek).toEqual({ from: "2026-02-23", toInclusive: "2026-03-01" });
    expect(swiggy?.latestPaidWeek).toEqual({ from: "2026-02-22", toInclusive: "2026-02-28" });
    expect(zomato?.pendingWeek).toEqual({ from: "2026-03-02", toInclusive: "2026-03-08" });
    expect(swiggy?.pendingWeek).toEqual({ from: "2026-03-01", toInclusive: "2026-03-07" });
    expect(data.payoutWeekLabel).toBe(formatOwnerDateRange("2026-02-23", "2026-03-01", "never"));
    expect(data.note).not.toContain("Payout figures");
    expect(cardOf(data, "net_payout")).toMatchObject({
      value: 3 * (52_000 + 42_000),
      previous: 3 * (51_000 + 41_000),
      waiting: true,
    });
    expect(cardOf(data, "net_payout").empty).toBeUndefined();
    const charges = 3 * 2 * (10_000 + 2_000 + 1_800 + 500 + 400);
    expect(cardOf(data, "platform_charges")).toMatchObject({ value: charges, previous: charges });
    expect(cardOf(data, "refunds").value).toBe(3 * 2 * 700);
    expect(swiggy).toMatchObject({ adsWeekly: true, adsPaise: 3 * 3_000 });
  });

  it("uses Zomato's or Swiggy's own newest paid week when that platform is selected alone", async () => {
    const swiggyOnly = await overview("platform=swiggy");
    expect(swiggyOnly.platforms.map((block) => block.platform)).toEqual(["swiggy"]);
    expect(swiggyOnly.platforms[0]?.latestPaidWeek).toEqual({
      from: "2026-02-22",
      toInclusive: "2026-02-28",
    });
    expect(swiggyOnly.asOf).toBe(SWIGGY_LAST);
    expect(cardOf(swiggyOnly, "net_payout").value).toBe(3 * 42_000);
    expect(cardOf(swiggyOnly, "net_payout").previous).toBe(3 * 41_000);

    // Pay the last Zomato week at both outlets so Zomato-only can use it; Both stays aligned to Swiggy.
    await runAsSystem("overview zomato newest week", () =>
      ownerDb.payoutCycle.updateMany({
        where: {
          restaurantId: restaurant.a,
          platform: "zomato",
          cycleStart: new Date("2026-03-02T00:00:00.000Z"),
        },
        data: { settlementStatus: "settled", paidAmountPaise: 53_000 },
      }),
    );
    try {
      const zomatoOnly = await overview("platform=zomato");
      expect(zomatoOnly.platforms.map((block) => block.platform)).toEqual(["zomato"]);
      expect(zomatoOnly.platforms[0]?.latestPaidWeek).toEqual({
        from: "2026-03-02",
        toInclusive: "2026-03-08",
      });
      expect(zomatoOnly.payoutWeekLabel).toBe(
        formatOwnerDateRange("2026-03-02", "2026-03-08", "never"),
      );
      // Swiggy's two-day lag no longer holds the Zomato-only daily range back.
      expect(zomatoOnly.asOf).toBe(ZOMATO_LAST);
      expect(cardOf(zomatoOnly, "net_payout").value).toBe(53_000 + 53_000);
      expect(cardOf(zomatoOnly, "net_payout").previous).toBe(3 * 52_000);
      expect(zomatoOnly.platforms[0]?.pendingWeek).toBeNull();

      const both = await overview();
      expect(both.platforms.find((block) => block.platform === "zomato")?.latestPaidWeek).toEqual({
        from: "2026-02-23",
        toInclusive: "2026-03-01",
      });
      expect(both.platforms.find((block) => block.platform === "swiggy")?.latestPaidWeek).toEqual({
        from: "2026-02-22",
        toInclusive: "2026-02-28",
      });
      expect(both.asOf).toBe(SWIGGY_LAST);
    } finally {
      await runAsSystem("overview zomato newest week restore", () =>
        ownerDb.payoutCycle.updateMany({
          where: {
            restaurantId: restaurant.a,
            outletId: outlet.two,
            platform: "zomato",
            cycleStart: new Date("2026-03-02T00:00:00.000Z"),
          },
          data: { settlementStatus: "pending", paidAmountPaise: null },
        }),
      );
      // Alpha's 2–8 Mar week was already paid in the fixture; leave it settled.
      await runAsSystem("overview zomato alpha week restore", async () => {
        const values = week("zomato", 3, FACTOR.one);
        await ownerDb.payoutCycle.updateMany({
          where: {
            restaurantId: restaurant.a,
            outletId: outlet.one,
            platform: "zomato",
            cycleStart: new Date("2026-03-02T00:00:00.000Z"),
          },
          data: {
            settlementStatus: "settled",
            paidAmountPaise: values.paidAmountPaise,
          },
        });
      });
    }
  });

  it("names a selected platform with no paid week and does not invent a week for it", async () => {
    const empty = await overview(`platform=swiggy&outletIds=${outlet.empty}`);
    expect(empty.platforms.every((block) => block.latestPaidWeek === null)).toBe(true);
    expect(cardOf(empty, "net_payout")).toMatchObject({ value: null, empty: "no-payout" });
    expect(empty.note).toContain("Payout figures will appear once a paid week is in.");
    expect(empty.payoutWeekLabel).toBe("");
    // An outlet that does have Zomato weeks still has none when we ask for Swiggy only
    // if that outlet was never paid on Swiggy — the empty outlet is the clear case.
    const bothEmpty = await overview(`outletIds=${outlet.empty}`);
    expect(bothEmpty.platforms.every((block) => block.latestPaidWeek === null)).toBe(true);
    expect(cardOf(bothEmpty, "net_payout").empty).toBe("no-payout");
  });

  it("counts payout for cancelled orders from non-delivered order rows only", async () => {
    const data = await overview();
    // Zomato: 1,500 cancelled + 500 rejected; Swiggy: 300 cancelled. The delivered 99,999 is left out.
    expect(cardOf(data, "cancelled_payout")).toMatchObject({ value: 2_300, previous: 800 });
  });

  it("follows a custom range with the previous equal-length block", async () => {
    const data = await overview("preset=custom&from=2026-02-01&toInclusive=2026-02-10");
    const current = days("2026-02-01", "2026-02-10");
    const previous = days("2026-01-22", "2026-01-31");
    expect(cardOf(data, "sales")).toMatchObject({
      value: expectedDaily(current).sales,
      previous: expectedDaily(previous).sales,
    });
    expect(data.daily).toHaveLength(10);
    expect(data.compareDaily[0]?.date).toBe("2026-01-22");
  });

  it("hides the previous figures with compare off", async () => {
    const data = await overview("compare=off");
    expect(cardOf(data, "sales").previous).toBeNull();
    expect(cardOf(data, "aov").previous).toBeNull();
    expect(data.compareDaily).toEqual([]);
  });

  it("shows zero orders as a real zero and AOV as no value", async () => {
    const data = await overview(`preset=custom&from=${ZERO_DAY}&toInclusive=${ZERO_DAY}`);
    expect(cardOf(data, "orders").value).toBe(0);
    expect(cardOf(data, "sales").value).toBe(0);
    expect(cardOf(data, "aov").value).toBeNull();
  });

  it("lists an outlet with no data but adds nothing for it, and has no paid week for it", async () => {
    const all = await overview();
    expect(all.outlets.map((item) => item.id)).toContain(outlet.empty);
    const empty = await overview(`outletIds=${outlet.empty}`);
    expect(cardOf(empty, "sales").value).toBeNull();
    expect(cardOf(empty, "orders").value).toBeNull();
    expect(empty.daily).toEqual([]);
    expect(empty.platforms.every((block) => block.latestDaily === null)).toBe(true);
    for (const key of [
      "net_payout",
      "platform_charges",
      "refunds",
      "cancelled_payout",
      "payout_pct",
    ]) {
      expect(cardOf(empty, key)).toMatchObject({ value: null, empty: "no-payout" });
    }
    expect(empty.note).toContain("Payout figures will appear once a paid week is in.");
    // One outlet out of three is scoped to that outlet only.
    const one = await overview(`outletIds=${outlet.one}`);
    expect(one.outletLabel).toBe("Alpha Road (1 outlet)");
    expect(cardOf(one, "sales").value).toBeLessThan(cardOf(all, "sales").value ?? 0);
  });

  it("names a feed that is more than 7 days behind instead of dropping it silently", async () => {
    const stale = "2026-02-20";
    const start = new Date(`${stale}T00:00:00.000Z`);
    const rows = ["swiggy_net_sales_paise", "delivered_orders"].map((key) => ({
      restaurantId: restaurant.a,
      spaceId: ids.a.space,
      outletId: outlet.empty,
      platform: "swiggy" as const,
      granularity: "day" as const,
      periodStart: start,
      periodEnd: new Date(start.getTime() + 86_400_000),
      key,
      value: key === "delivered_orders" ? 3 : 30_000,
      runId: "overview-stale",
      source: "fixture",
      capturedAt: new Date(),
      rowRole: "fact" as const,
    }));
    await runAsSystem("overview stale feed", () => ownerDb.metricValue.createMany({ data: rows }));
    try {
      const withoutStale = await overview(`outletIds=${outlet.one}`);
      const data = await overview(`outletIds=${outlet.one},${outlet.empty}`);
      const emptyName = data.outlets.find((item) => item.id === outlet.empty)?.name ?? "";
      expect(emptyName).not.toBe("");
      // Named, with the real last day, and the stale outlet adds nothing to the figures.
      expect(data.lagNote).toContain(
        `Swiggy figures for ${emptyName} (after 20 Feb) haven't come in yet, so that outlet is left out of Swiggy.`,
      );
      expect(withoutStale.lagNote ?? "").not.toContain("left out of Swiggy");
      expect(cardOf(data, "sales").value).toBe(cardOf(withoutStale, "sales").value);
      expect(data.asOf).toBe(withoutStale.asOf);
    } finally {
      await runAsSystem("overview stale cleanup", () =>
        ownerDb.metricValue.deleteMany({ where: { runId: "overview-stale" } }),
      );
    }
  });

  it("leaves cards with no source empty: Swiggy has no daily ad spend", async () => {
    const data = await overview("platform=swiggy");
    expect(data.platforms.map((block) => block.platform)).toEqual(["swiggy"]);
    expect(cardOf(data, "ad_spend").value).toBeNull();
    // Only Swiggy counts here, so Beta's missing Zomato day does not drop 3 Mar.
    expect(cardOf(data, "sales").value).toBe(
      expectedDaily(days("2026-03-01", "2026-03-07"), ["swiggy"]).sales,
    );
  });

  it("keeps restaurants apart: no cross-member reads and row security on the tables", async () => {
    expect((await get(restaurant.b, ids.a.user)).status).toBe(404);
    expect((await get(restaurant.a, ids.b.user)).status).toBe(404);
    expect((await get(restaurant.a, ids.a.user, `outletIds=${outlet.other}`)).status).toBe(404);
    const mine = await overview();
    expect(cardOf(mine, "sales").value).toBeLessThan(77_777_700);
    // Inside A's tenant, asking for B's rows returns nothing at all.
    const leaked = await runAsTenant({ spaceId: ids.a.space, userId: ids.a.user }, () =>
      readOverview(
        db,
        { restaurantId: restaurant.b, spaceId: ids.b.space },
        {
          platform: "all",
          preset: "last_7",
          compare: "on",
          grain: "day",
        },
        TODAY,
      ),
    );
    expect(leaked.outlets).toEqual([]);
    expect(leaked.daily).toEqual([]);
    expect(cardOf(leaked, "net_payout").value).toBeNull();
  });

  it("answers 401 without a session, 400 for a bad query, and 409 while switched off", async () => {
    expect((await routes.request(`/api/v1/restaurants/${restaurant.a}/overview`)).status).toBe(401);
    expect((await get(restaurant.a, ids.a.user, "preset=custom")).status).toBe(400);
    expect((await get(restaurant.a, ids.a.user, "preset=last_7&from=2026-01-01")).status).toBe(400);
    expect((await get(restaurant.a, ids.a.user, "grain=year")).status).toBe(400);
    expect((await get(restaurant.a, ids.a.user, "compare=maybe")).status).toBe(400);
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    const response = await off.request(`/api/v1/restaurants/${restaurant.a}/overview`, {
      headers: { authorization: `Bearer ${ids.a.user}` },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "overview_live_off" });
  });

  async function topline(query = "", restaurantId = restaurant.a, user = ids.a.user) {
    const response = await routes.request(
      `/api/v1/restaurants/${restaurantId}/topline${query ? `?${query}` : ""}`,
      { headers: { authorization: `Bearer ${user}` } },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as ToplineData;
    expect(ToplineDataSchema.parse(body)).toEqual(body);
    return body;
  }

  it("Topline pools delivered payout orders of the latest paid week; cancelled and pending gross stay out", async () => {
    const data = await topline();
    expect(data.apps).toEqual([
      expect.objectContaining({
        platform: "zomato",
        latestPaidWeek: { from: "2026-02-23", toInclusive: "2026-03-01" },
        previousPaidWeek: { from: "2026-02-16", toInclusive: "2026-02-22" },
      }),
      expect.objectContaining({
        platform: "swiggy",
        latestPaidWeek: { from: "2026-02-22", toInclusive: "2026-02-28" },
      }),
    ]);
    const now = toplineStats(data.current);
    // ord-2 is delivered with no gross (pending): left out, not a 0.
    expect(now).toMatchObject({
      govPaise: 180_000,
      orders: 4,
      aovPaise: 45_000,
      maxPaise: 60_000,
      minPaise: 30_000,
      medianPaise: 45_000,
      // One Swiggy order has no stored packaging: no partial sum.
      packagingPaise: null,
    });
    expect(toplineStats(data.previous)).toMatchObject({ govPaise: 45_000, orders: 1 });
    expect(data.history.reduce((total, point) => total + point.orders, 0)).toBe(5);
    expect(data.historyThrough).toBe("2026-03-01");
  });

  it("Topline follows one platform and one outlet, and stays behind the live switch", async () => {
    const zomato = await topline("platform=zomato");
    expect(zomato.apps.map((app) => app.platform)).toEqual(["zomato"]);
    expect(toplineStats(zomato.current)).toMatchObject({
      govPaise: 100_000,
      orders: 2,
      packagingPaise: 5_000,
      // 5,000 over the item total (100,000 - 5,000).
      packagingPct: (5_000 / 95_000) * 100,
    });
    const one = await topline(`outletIds=${outlet.one}`);
    expect(toplineStats(one.current)).toMatchObject({ govPaise: 90_000, orders: 2 });
    expect((await routes.request(`/api/v1/restaurants/${restaurant.a}/topline`)).status).toBe(401);
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    const response = await off.request(`/api/v1/restaurants/${restaurant.a}/topline`, {
      headers: { authorization: `Bearer ${ids.a.user}` },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "topline_live_off" });
  });

  it("loads weekly and monthly history from daily points", async () => {
    // Weekly: the last 8 Monday–Sunday weeks and the part week, from daily points.
    const weekly = await overview("grain=week");
    expect(weekly.historyDaily?.[0]?.date).toBe(addIsoDays(SWIGGY_LAST, -63));
    const monthly = await overview("grain=month");
    expect(monthly.historyDaily?.[0]?.date).toBe(FIRST_DAY);
    const dailyOnly = await overview();
    expect(dailyOnly.historyDaily?.[0]?.date).toBe("2026-02-22");
  });

  it("reads 25 outlets × 90 days quickly", async () => {
    await overview("preset=last_90", restaurant.c, ids.c.user);
    const started = performance.now();
    const data = await overview("preset=last_90", restaurant.c, ids.c.user);
    const elapsed = performance.now() - started;
    expect(data.outlets).toHaveLength(25);
    expect(data.daily).toHaveLength(90);
    expect(cardOf(data, "orders").value).toBe(25 * 2 * 90 * 10);
    expect(elapsed, `25 outlets × 90 days took ${Math.round(elapsed)} ms`).toBeLessThan(3_000);
  });
});
