import type {
  AdsData,
  ChargesData,
  DiscountsData,
  OverviewData,
  PayoutsData,
  PnlData,
  RefundsData,
} from "@rakazo/contracts";
import {
  AdsDataSchema,
  addIsoDays,
  ChargesDataSchema,
  DiscountsDataSchema,
  formatOwnerDateRange,
  OverviewDataSchema,
  PayoutsDataSchema,
  PnlDataSchema,
  payoutsView,
  RefundsDataSchema,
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

const wholeRupees = (paise: number) => Math.round(paise / 100) * 100;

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
    // Zomato's file carries a real ₹0 ad line here, so its figures stay exact. A Zomato week with
    // no ad line while the daily report shows ad spend would have its ad charge worked out instead.
    adSpendPaise: z ? 0 : 3_000 * f,
  };
}

// One delivered order's payout columns for a day. Ads come off at the week level (Swiggy only).
function dayOrder(platform: "zomato" | "swiggy", f: number) {
  const z = platform === "zomato";
  return {
    netPayoutPaise: (z ? 6_000 : 5_000) * f,
    grossSalesPaise: (z ? 9_000 : 8_000) * f,
    commissionPaise: 1_000 * f,
    platformFeesPaise: 200 * f,
    taxesPaise: 180 * f,
    tdsPaise: 50 * f,
    tcsPaise: 40 * f,
    complaintsCancellationChargesPaise: 70 * f,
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
      // One delivered order a day in every paid week (the days payout files cover), plus the
      // odd cancelled or rejected order. Unpaid weeks have no order rows yet.
      const orders: unknown[] = [
        order("one", "zomato", 2, "CANCELLED", 1_500, 1),
        order("one", "zomato", 2, "DELIVERED", 99_999, 2),
        order("two", "zomato", 2, "REJECTED", 500, 3),
        order("two", "swiggy", 2, "cancelled", 300, 4),
        order("one", "zomato", 1, "CANCELLED", 800, 5),
      ];
      let n = 100;
      for (const name of ["one", "two"] as const) {
        for (const platform of ["zomato", "swiggy"] as const) {
          const starts = platform === "zomato" ? ZOMATO_WEEKS : SWIGGY_WEEKS;
          starts.forEach((start, index) => {
            const paid = index < 3 || (platform === "zomato" && name === "one");
            if (!paid) return;
            for (const day of days(start, addIsoDays(start, 6))) {
              n += 1;
              orders.push({
                ...order(name, platform, index, "DELIVERED", 0, n),
                orderDate: new Date(`${day}T00:00:00.000Z`),
                ...dayOrder(platform, FACTOR[name]),
              });
            }
          });
        }
      }
      await ownerDb.payoutOrder.createMany({
        data: orders as NonNullable<Parameters<typeof ownerDb.payoutOrder.createMany>[0]>["data"],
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

  it("sums two outlets like-for-like, stops at the day both apps have, and shows Swiggy's lag in data-till", async () => {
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
    // Ad Spend names both apps and adds Zomato's daily ad spend to Swiggy's weekly ad charge.
    const adsOf = (app: "zomato" | "swiggy") =>
      data.platforms.find((block) => block.platform === app)?.adsPaise ?? 0;
    expect(adsOf("zomato")).toBe(now.zomatoAds);
    expect(cardOf(data, "ad_spend")).toMatchObject({
      label: "Ad Spend (daily report + payout)",
      value: now.zomatoAds + adsOf("swiggy"),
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
    // The range ends on Swiggy's day, so the shared "<" rule shows no lag line; data-till says it.
    expect(data.lagNote).toBeUndefined();
    // The check figure and the replaced row never count.
    expect(cardOf(data, "sales").value).toBeLessThan(9_999_999);
    // Every point's outlet parts add up to the point.
    for (const point of data.daily) {
      const parts = Object.values(point.outlets ?? {});
      expect(parts.reduce((sum, part) => sum + part.salesPaise, 0)).toBe(point.salesPaise);
      expect(Object.keys(point.outlets ?? {})).not.toContain(outlet.empty);
    }
  });

  it("keeps Zomato-only last 7 on the shared timeline: Zomato's days after Swiggy's last stay out, and the apps add up to Both", async () => {
    const both = await overview();
    expect(both.asOf).toBe(SWIGGY_LAST);
    expect(both.daily.map((point) => point.date)).toContain(SWIGGY_LAST);
    expect(both.daily.map((point) => point.date)).not.toContain("2026-03-08");
    const bothSales = cardOf(both, "sales").value;
    const bothOrders = cardOf(both, "orders").value;

    const data = await overview("platform=zomato");
    const swiggy = await overview("platform=swiggy");
    expect(data.asOf).toBe(SWIGGY_LAST);
    // Zomato has 8 and 9 Mar, but they stay out: same dates as Both.
    expect(data.daily.map((point) => point.date)).toEqual(both.daily.map((point) => point.date));
    expect(data.daily.map((point) => point.date)).not.toContain("2026-03-08");
    expect(data.daily.map((point) => point.date)).not.toContain("2026-03-09");
    expect(data.compareDaily.map((point) => point.date)).toEqual(
      both.compareDaily.map((point) => point.date),
    );
    expect(data.note ?? "").not.toContain("8 Mar");
    expect(data.note ?? "").not.toContain("9 Mar");
    expect(cardOf(data, "sales").value).toBe(expectedDaily(CURRENT, ["zomato"]).sales);
    expect(cardOf(data, "orders").value).toBe(expectedDaily(CURRENT, ["zomato"]).orders);
    expect(cardOf(data, "sales").previous).not.toBeNull();
    // Per-app parts add up to Both on every card.
    for (const key of [
      "sales",
      "orders",
      "discounts",
      "net_payout",
      "platform_charges",
      "refunds",
      "cancelled_payout",
      "ad_spend",
    ] as const) {
      expect((cardOf(data, key).value ?? 0) + (cardOf(swiggy, key).value ?? 0), key).toBe(
        cardOf(both, key).value ?? 0,
      );
      expect((cardOf(data, key).previous ?? 0) + (cardOf(swiggy, key).previous ?? 0), key).toBe(
        cardOf(both, key).previous ?? 0,
      );
    }
    expect(cardOf(data, "ad_spend").label).toBe("Zomato Ad Spend (daily report)");
    expect(cardOf(swiggy, "ad_spend").label).toBe("Ads Charged (payout)");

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
    const blocks = data.platforms.flatMap((block) =>
      block.payoutEstimate ? [block.payoutEstimate] : [],
    );
    const sum = (part: "net_payout" | "order_value") =>
      blocks.reduce((total, b) => total + b.current[part].confirmed + b.current[part].estimated, 0);
    expect(cardOf(data, "payout_pct").value).toBeCloseTo(
      (sum("net_payout") / sum("order_value")) * 100,
      6,
    );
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
    expect(data.note).not.toContain("Payout figures will appear");
    // 1-7 Mar (3 Mar has no sales data, so it is left out): Swiggy's week has no payout file
    // yet and Zomato's is in for Alpha only. Paid days are exact and the rest is estimated;
    // Swiggy's net payout does not pass the backtest yet, so the card reads "Not in yet".
    const net = cardOf(data, "net_payout");
    expect(net.estimate).toMatchObject({
      state: "not-in-yet",
      failing: ["swiggy"],
      confirmed: 6 * 6_000 + 2 * 6_000,
      weeks: 3,
      estimatedFrom: "2026-03-01",
      estimatedTo: "2026-03-07",
      lastActual: [
        { app: "zomato", date: "2026-03-01" },
        { app: "swiggy", date: "2026-02-28" },
      ],
    });
    expect(net.estimate?.estimated).toBeGreaterThan(0);
    expect(net.value).toBe((net.estimate?.confirmed ?? 0) + (net.estimate?.estimated ?? 0));
    // Charges pass for both apps, so that card shows the estimate with its tag.
    expect(cardOf(data, "platform_charges").estimate).toMatchObject({
      state: "estimated",
      failing: [],
      confirmed: 8 * 1_470,
    });
    expect(zomato?.payoutEstimate).toMatchObject({
      lastActual: "2026-03-01",
      days: 6,
      estimatedDays: 5,
      confirmedFrom: "2026-03-01",
      estimatedFrom: "2026-03-02",
    });
    expect(swiggy?.payoutEstimate).toMatchObject({
      lastActual: "2026-02-28",
      days: 6,
      estimatedDays: 6,
      confirmedFrom: null,
    });
    // Swiggy ads follow the per-day average of its paid weeks (90 rupees a week, rounded a day).
    expect(swiggy?.payoutEstimate?.current.ads).toEqual({ confirmed: 0, estimated: 6 * 1_286 });
    expect(swiggy?.adsPaise).toBe(6 * 1_286);
  });

  it("adds up a fully paid range exactly from order rows less ads, not the bank-paid amount", async () => {
    const data = await overview("preset=custom&from=2026-02-16&toInclusive=2026-02-21");
    // Zomato: 6 days of 60 + 120 rupees plus one 8-rupee cancelled order; Zomato ads are not in
    // these payout weeks. Swiggy: 6 days of 50 + 100 rupees less 6/7 of the weekly ads.
    const zomatoNet = 6 * 18_000 + 800;
    const swiggyNet = 6 * 15_000 - Math.round((6 * 9_000) / 7);
    expect(cardOf(data, "net_payout")).toMatchObject({
      value: zomatoNet + swiggyNet,
      previous: 6 * 18_000 + swiggyNet,
    });
    expect(cardOf(data, "net_payout").estimate).toMatchObject({ state: "exact", estimated: 0 });
    const charges = 6 * 2 * 3 * 1_470;
    expect(cardOf(data, "platform_charges")).toMatchObject({ value: charges, previous: charges });
    expect(cardOf(data, "refunds").value).toBe(6 * 2 * 3 * 70);
    expect(cardOf(data, "payout_pct").value).toBeCloseTo(
      ((zomatoNet + swiggyNet) / (6 * 3 * 17_000)) * 100,
      6,
    );
  });

  it("uses Zomato's or Swiggy's own newest paid week when that platform is selected alone", async () => {
    const swiggyOnly = await overview("platform=swiggy");
    expect(swiggyOnly.platforms.map((block) => block.platform)).toEqual(["swiggy"]);
    expect(swiggyOnly.platforms[0]?.latestPaidWeek).toEqual({
      from: "2026-02-22",
      toInclusive: "2026-02-28",
    });
    expect(swiggyOnly.asOf).toBe(SWIGGY_LAST);
    const swiggyNet = cardOf(swiggyOnly, "net_payout");
    expect(swiggyNet.estimate).toMatchObject({
      state: "not-in-yet",
      confirmed: 0,
      failing: ["swiggy"],
    });
    expect(swiggyNet.value).toBe(swiggyNet.estimate?.estimated);
    // 22-28 Feb is fully paid: 7 days of 50 + 100 rupees, a 3-rupee cancelled order, less 90 of ads.
    // The shared timeline also drops 24 Feb (the pair of Beta's missing Zomato day), so 6 days.
    expect(swiggyNet.previous).toBe(6 * 15_000 + 300 - Math.round((9_000 * 6) / 7));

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
      // An app filter is a slice of the same dates: Zomato-only ends where Both ends.
      expect(zomatoOnly.asOf).toBe(SWIGGY_LAST);
      // Marking a week paid is not enough: its days stay estimated until its order rows are in.
      expect(cardOf(zomatoOnly, "net_payout").estimate).toMatchObject({
        state: "estimated",
        failing: [],
        // Only 1 Mar (the last day of the previous, fully settled week) is confirmed on the shared days.
        confirmed: 48_000,
      });
      // A settled week whose bank payment is not its order rows less its ads shows as its own line.
      expect(cardOf(zomatoOnly, "net_payout").estimate?.carryovers).toContainEqual(
        expect.objectContaining({ app: "zomato", from: "2026-02-23", to: "2026-03-01" }),
      );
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
    expect(cardOf(empty, "net_payout")).toMatchObject({
      value: null,
      estimate: { state: "none" },
    });
    expect(empty.note).toContain("Payout figures will appear once the first payout file is in.");
    expect(empty.payoutWeekLabel).toBe("");
    // An outlet that does have Zomato weeks still has none when we ask for Swiggy only
    // if that outlet was never paid on Swiggy — the empty outlet is the clear case.
    const bothEmpty = await overview(`outletIds=${outlet.empty}`);
    expect(bothEmpty.platforms.every((block) => block.latestPaidWeek === null)).toBe(true);
    expect(cardOf(bothEmpty, "net_payout").estimate?.state).toBe("none");
  });

  it("counts payout for cancelled orders from non-delivered order rows only", async () => {
    // 22-28 Feb and the week before are fully paid, so both figures are exact.
    const data = await overview("preset=custom&from=2026-02-22&toInclusive=2026-02-28");
    // Zomato: 1,500 cancelled + 500 rejected; Swiggy: 300 cancelled. The delivered 99,999 is left out.
    expect(cardOf(data, "cancelled_payout")).toMatchObject({
      value: 2_300,
      previous: 800,
      estimate: { state: "exact" },
    });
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
      expect(cardOf(empty, key)).toMatchObject({ value: null, estimate: { state: "none" } });
    }
    expect(empty.note).toContain("Payout figures will appear once the first payout file is in.");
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
      // Named, with the real last day. Its later days are Swiggy's missing payout days (Not in
      // yet), not a silently dropped outlet; its daily figures add nothing outside its days.
      expect(data.lagNote).toContain(
        `Swiggy figures for ${emptyName} (after 20 Feb) haven't come in yet.`,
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

  it("names the Ad Spend card for Swiggy and uses Swiggy's weekly ad charge, on the shared days", async () => {
    const data = await overview("platform=swiggy");
    expect(data.platforms.map((block) => block.platform)).toEqual(["swiggy"]);
    expect(cardOf(data, "ad_spend").label).toBe("Ads Charged (payout)");
    expect(cardOf(data, "ad_spend").value).toBe(data.platforms[0]?.adsPaise);
    expect(cardOf(data, "ad_spend").value).toBeGreaterThan(0);
    // Beta's missing Zomato day drops 3 Mar here too: every filter shows the same days.
    expect(cardOf(data, "sales").value).toBe(expectedDaily(CURRENT, ["swiggy"]).sales);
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

  it("Payouts reads Overview's timeline, adds Zomato and Swiggy, and lists bank payments in the range", async () => {
    const payouts = async (query = "") => {
      const response = await routes.request(
        "/api/v1/restaurants/" + restaurant.a + "/payouts" + (query ? "?" + query : ""),
        { headers: { authorization: "Bearer " + ids.a.user } },
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as PayoutsData;
      expect(PayoutsDataSchema.parse(body)).toEqual(body);
      return body;
    };
    // Zomato's 23 Feb week landed on 4 Mar (inside Last 7 Days, 1–7 Mar) at both outlets.
    await runAsSystem("payouts paid day", () =>
      ownerDb.payoutCycle.updateMany({
        where: {
          restaurantId: restaurant.a,
          platform: "zomato",
          cycleStart: new Date("2026-02-23T00:00:00.000Z"),
        },
        data: { settlementDate: new Date("2026-03-04T00:00:00.000Z"), utrLast4: "4321" },
      }),
    );
    try {
      const data = await payouts();
      // Same answer as Overview for the same query: one date picker, one shared timeline.
      const { bank, ...rest } = data;
      expect(rest).toEqual(await overview());
      expect(bank.from).toBe("2026-03-01");
      expect(bank.toInclusive).toBe(SWIGGY_LAST);
      expect(
        bank.rows
          .map((row) => [row.date, row.app, row.cycleFrom, row.cycleTo, row.paise])
          .sort((a, b) => Number(a[4]) - Number(b[4])),
      ).toEqual([
        ["2026-03-04", "zomato", "2026-02-23", "2026-03-01", 52_000],
        ["2026-03-04", "zomato", "2026-02-23", "2026-03-01", 104_000],
      ]);
      expect(bank.rows.every((row) => row.refLast4 === "4321" && !row.workedOut)).toBe(true);
      // Settled cycles without a pay date are never "due".
      expect(bank.due).toEqual([]);
      // Both = Zomato + Swiggy on every money figure, and the list sums to Net Payout exactly.
      const both = payoutsView(data.platforms);
      const each = data.platforms.map((block) => payoutsView([block]));
      expect(each).toHaveLength(2);
      for (const [index, item] of both.steps.entries()) {
        const sum = each.reduce((total, view) => total + (view.steps[index]?.value ?? 0), 0);
        expect(item.value, item.key).toBe(sum);
      }
      const cardValue = (view: ReturnType<typeof payoutsView>, key: string) =>
        view.cards.find((card) => card.key === key)?.value ?? 0;
      for (const key of ["order_value", "total_deductions", "net_payout"]) {
        const sum = each.reduce((total, view) => total + cardValue(view, key), 0);
        expect(cardValue(both, key), key).toBe(sum);
      }
      const step = (key: string) => both.steps.find((item) => item.key === key)?.value ?? 0;
      expect(
        step("order_value") -
          step("discounts") -
          step("platform_charges") -
          step("ads") -
          step("refunds") +
          step("other"),
      ).toBe(step("net_payout"));
      // An app filter keeps the same dates; the bank rows are sliced on the page.
      const zomato = await payouts("platform=zomato");
      expect(zomato.bank.rows).toHaveLength(2);
      expect(zomato.bank.from).toBe(bank.from);
    } finally {
      await runAsSystem("payouts paid day undo", () =>
        ownerDb.payoutCycle.updateMany({
          where: { restaurantId: restaurant.a, platform: "zomato" },
          data: { settlementDate: null, utrLast4: null },
        }),
      );
    }
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    const response = await off.request("/api/v1/restaurants/" + restaurant.a + "/payouts", {
      headers: { authorization: "Bearer " + ids.a.user },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "payouts_live_off" });
    expect((await routes.request("/api/v1/restaurants/" + restaurant.a + "/payouts")).status).toBe(
      401,
    );
  });

  it("Charges checks membership before the live switch and lists cycles from their order rows", async () => {
    const charges = async (user: string, query = "", route = routes) =>
      route.request(
        "/api/v1/restaurants/" + restaurant.a + "/charges" + (query ? "?" + query : ""),
        {
          headers: { authorization: "Bearer " + user },
        },
      );
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    // A stranger learns nothing, switched on or off; a member sees the switch is off.
    expect((await charges(ids.b.user)).status).toBe(404);
    expect((await charges(ids.b.user, "", off)).status).toBe(404);
    const offResponse = await charges(ids.a.user, "", off);
    expect(offResponse.status).toBe(409);
    expect(await offResponse.json()).toMatchObject({ code: "charges_live_off" });
    expect((await charges(ids.a.user, "preset=custom")).status).toBe(400);

    const response = await charges(ids.a.user, "preset=last_30&compare=off");
    expect(response.status).toBe(200);
    const data = (await response.json()) as ChargesData;
    expect(ChargesDataSchema.parse(data)).toEqual(data);
    // Every cycle's charges are its parts, to the paisa.
    for (const cycle of data.charges.cycles) {
      expect(cycle.chargesPaise).toBe(
        cycle.commissionPaise +
          cycle.feesPaise +
          cycle.taxesPaise +
          cycle.tdsPaise +
          cycle.tcsPaise,
      );
      expect(JSON.stringify(cycle)).not.toMatch(/ord-/);
    }
    // Newest first, Zomato before Swiggy.
    const starts = data.charges.cycles.map((cycle) => cycle.from);
    expect([...starts].sort().reverse()).toEqual(starts);
    const alphaNewest = data.charges.cycles.find(
      (cycle) => cycle.app === "zomato" && cycle.from === "2026-03-02",
    );
    expect(alphaNewest).toMatchObject({
      outletName: "Alpha Road",
      toInclusive: "2026-03-08",
      status: "paid",
      orderValuePaise: 7 * 9_000,
      chargesPaise: 7 * 1_470,
      adsPaise: 0,
      netPayoutPaise: 7 * 6_000,
      delivered: 7,
      cancelled: 0,
    });
    // Swiggy takes its weekly ad charge off and counts the cancelled order apart.
    const betaSwiggy = data.charges.cycles.find(
      (cycle) =>
        cycle.app === "swiggy" && cycle.from === "2026-02-22" && cycle.outletName === "Beta Market",
    );
    expect(betaSwiggy).toMatchObject({
      status: "paid",
      adsPaise: 6_000,
      netPayoutPaise: 7 * 10_000 + 300 - 6_000,
      delivered: 7,
      cancelled: 1,
    });
    // Weeks with no order rows yet are named, not invented.
    expect(data.charges.notInYet).toEqual(
      expect.arrayContaining([
        { app: "zomato", outletName: "Beta Market", from: "2026-03-02", toInclusive: "2026-03-08" },
        { app: "swiggy", outletName: "Alpha Road", from: "2026-03-01", toInclusive: "2026-03-07" },
      ]),
    );
    expect(
      data.charges.cycles.some((cycle) => cycle.app === "swiggy" && cycle.from === "2026-03-01"),
    ).toBe(false);
    // The four parts add up to Platform Charges on every app, settled and estimated alike.
    for (const block of data.platforms) {
      const pe = block.payoutEstimate;
      if (!pe) continue;
      const total = (key: "platform_charges" | "commission" | "fees" | "taxes" | "tds_tcs") => {
        const split = pe.current[key];
        return split ? split.confirmed + split.estimated : 0;
      };
      expect(total("commission") + total("fees") + total("taxes") + total("tds_tcs")).toBe(
        total("platform_charges"),
      );
    }
    // Chart days carry order value and charges per app, never a customer or order id.
    expect(data.charges.days.length).toBeGreaterThan(0);
    expect(data.charges.days.every((day) => day.chargesPaise <= day.orderValuePaise)).toBe(true);
  });

  it("Refunds checks membership before the live switch, sums complaints per app day, and reads the same payout estimate as Charges", async () => {
    const get = async (path: string, user: string, query = "", route = routes) =>
      route.request(
        "/api/v1/restaurants/" + restaurant.a + "/" + path + (query ? "?" + query : ""),
        { headers: { authorization: "Bearer " + user } },
      );
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    expect((await get("refunds", ids.b.user)).status).toBe(404);
    expect((await get("refunds", ids.b.user, "", off)).status).toBe(404);
    const offResponse = await get("refunds", ids.a.user, "", off);
    expect(offResponse.status).toBe(409);
    expect(await offResponse.json()).toMatchObject({ code: "refunds_live_off" });
    expect((await get("refunds", ids.a.user, "preset=custom")).status).toBe(400);
    expect((await routes.request("/api/v1/restaurants/" + restaurant.a + "/refunds")).status).toBe(
      401,
    );

    // Made-up complaint rows on both outlets. Alpha has no refund split on 4 Mar.
    const rows: unknown[] = [];
    const add = (outletId: string, platform: string, day: string, key: string, value: number) => {
      const start = new Date(day + "T00:00:00.000Z");
      rows.push({
        restaurantId: restaurant.a,
        spaceId: ids.a.space,
        outletId,
        platform,
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId: "refunds-fixture",
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
        supersededAt: null,
      });
    };
    for (const name of ["one", "two"] as const) {
      for (const day of days("2026-03-01", "2026-03-07")) {
        add(outlet[name], "zomato", day, "complaints", 2);
        add(outlet[name], "zomato", day, "complaints_missing", 1);
        if (!(name === "one" && day === "2026-03-04")) {
          add(outlet[name], "zomato", day, "non_refunded_complaints", 1);
        }
        add(outlet[name], "swiggy", day, "complaints", 3);
        add(outlet[name], "swiggy", day, "refunded_complaints", 2);
      }
    }
    await runAsSystem("refunds fixture", () =>
      ownerDb.metricValue.createMany({
        data: rows as NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"],
      }),
    );
    try {
      const response = await get("refunds", ids.a.user, "preset=last_30&compare=off");
      expect(response.status).toBe(200);
      const data = (await response.json()) as RefundsData;
      expect(RefundsDataSchema.parse(data)).toEqual(data);
      const day = (app: "zomato" | "swiggy", date: string) =>
        data.refunds.days.find((row) => row.app === app && row.date === date);
      // Both outlets add up; Zomato refunded is complaints less not refunded.
      expect(day("zomato", "2026-03-02")).toMatchObject({ complaints: 4, refunded: 2, missing: 2 });
      // One outlet has no refund split: no figure, never 0.
      expect(day("zomato", "2026-03-04")?.refunded).toBeNull();
      expect(day("zomato", "2026-03-04")?.complaints).toBe(4);
      expect(day("swiggy", "2026-03-02")).toMatchObject({ complaints: 6, refunded: 4 });
      // A day with orders but no complaint rows has no figure, not zero.
      expect(day("zomato", "2026-02-20")?.complaints).toBeNull();
      expect(data.refunds.latestDaily).toEqual(
        expect.arrayContaining([
          { app: "zomato", date: ZOMATO_LAST },
          { app: "swiggy", date: SWIGGY_LAST },
        ]),
      );
      // No order or customer ids ever leave the API.
      expect(JSON.stringify(data.refunds)).not.toMatch(/ord-/);

      // Same range on Charges: the payout estimate (actual, estimated, the 21-day stop) is the same.
      for (const query of [
        "preset=last_30&compare=off",
        "preset=last_7",
        "preset=last_7&platform=zomato",
      ]) {
        const refunds = (await (await get("refunds", ids.a.user, query)).json()) as RefundsData;
        const charges = (await (await get("charges", ids.a.user, query)).json()) as ChargesData;
        const pick = (blocks: OverviewData["platforms"]) =>
          blocks.map((block) => ({
            app: block.platform,
            lastActual: block.payoutEstimate?.lastActual ?? null,
            days: block.payoutEstimate?.days ?? null,
            estimatedDays: block.payoutEstimate?.estimatedDays ?? null,
            estimatedTo: block.payoutEstimate?.estimatedTo ?? null,
            refunds: block.payoutEstimate?.current.refunds ?? null,
            orderValue: block.payoutEstimate?.current.order_value ?? null,
            cancelled: block.payoutEstimate?.current.cancelled_payout ?? null,
            passes: {
              refunds: block.payoutEstimate?.passes.refunds ?? null,
              cancelled_payout: block.payoutEstimate?.passes.cancelled_payout ?? null,
            },
          }));
        expect(pick(refunds.platforms)).toEqual(pick(charges.platforms));
      }
    } finally {
      await runAsSystem("refunds fixture undo", () =>
        ownerDb.metricValue.deleteMany({ where: { runId: "refunds-fixture" } }),
      );
    }
  });

  it("Refunds adds up a Swiggy day whose two outlets store it on UTC midnight and on India midnight", async () => {
    // Made-up complaint rows: outlet "one" on UTC midnight, outlet "two" on India midnight (the
    // older form). Outlet "two"'s Swiggy order counts are already stored on India midnight.
    const rows: unknown[] = [];
    const add = (name: "one" | "two", day: string, key: string, value: number) => {
      const start =
        name === "two" ? new Date(day + "T00:00:00.000+05:30") : new Date(day + "T00:00:00.000Z");
      rows.push({
        restaurantId: restaurant.a,
        spaceId: ids.a.space,
        outletId: outlet[name],
        platform: "swiggy",
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId: "refunds-tz-fixture",
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
        supersededAt: null,
      });
    };
    const target = "2026-03-05";
    const stored = await runAsSystem("refunds tz forms", () =>
      ownerDb.metricValue.findMany({
        where: {
          restaurantId: restaurant.a,
          platform: "swiggy",
          key: "delivered_orders",
          periodStart: {
            gte: new Date("2026-03-04T00:00:00.000Z"),
            lt: new Date("2026-03-06T00:00:00.000Z"),
          },
        },
        select: { outletId: true, periodStart: true },
      }),
    );
    const forms = new Set(
      stored
        .filter((row) => row.periodStart.toISOString().slice(0, 10) !== "")
        .map((row) => row.periodStart.toISOString().slice(11, 16)),
    );
    // The fixture really has both stored forms of this day.
    expect(forms.has("00:00")).toBe(true);
    expect(forms.has("18:30")).toBe(true);
    for (const day of days("2026-03-01", "2026-03-07")) {
      for (const name of ["one", "two"] as const) {
        add(name, day, "complaints", name === "one" ? 3 : 5);
        add(name, day, "refunded_complaints", name === "one" ? 2 : 4);
      }
    }
    await runAsSystem("refunds tz fixture", () =>
      ownerDb.metricValue.createMany({
        data: rows as NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"],
      }),
    );
    try {
      const response = await routes.request(
        "/api/v1/restaurants/" + restaurant.a + "/refunds?preset=last_30&compare=off",
        { headers: { authorization: "Bearer " + ids.a.user } },
      );
      expect(response.status).toBe(200);
      const data = (await response.json()) as RefundsData;
      expect(RefundsDataSchema.parse(data)).toEqual(data);
      const day = data.refunds.days.find((row) => row.app === "swiggy" && row.date === target);
      // Both outlets' orders (2 + 4) and complaints (3 + 5, refunded 2 + 4) add up.
      expect(day).toMatchObject({ orders: 6, complaints: 8, refunded: 6 });
    } finally {
      await runAsSystem("refunds tz fixture undo", () =>
        ownerDb.metricValue.deleteMany({ where: { runId: "refunds-tz-fixture" } }),
      );
    }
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

  it("Refunds drops a day that one of 3 outlets has no order count for, exactly as Overview does", async () => {
    const outlets = (
      await runAsSystem("refunds partial outlets", () =>
        ownerDb.outlet.findMany({
          where: { restaurantId: restaurant.c },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true },
          take: 3,
        }),
      )
    ).map((row) => row.id);
    expect(outlets).toHaveLength(3);
    const gapDay = addIsoDays(TODAY, -5);
    const gapOutlet = outlets[1] as string;
    const row = (
      outletId: string,
      platform: string,
      day: string,
      key: string,
      value: number,
      runId: string,
    ) => {
      const start = new Date(day + "T00:00:00.000Z");
      return {
        restaurantId: restaurant.c,
        spaceId: ids.c.space,
        outletId,
        platform,
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId,
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
      };
    };
    const complaints = outlets.flatMap((outletId) =>
      days(addIsoDays(TODAY, -12), addIsoDays(TODAY, -1)).flatMap((day) =>
        ["zomato", "swiggy"].map((platform) =>
          row(outletId, platform, day, "complaints", 1, "refunds-partial"),
        ),
      ),
    );
    const orderWhere = {
      restaurantId: restaurant.c,
      outletId: gapOutlet,
      platform: "zomato",
      key: "delivered_orders",
      periodStart: new Date(gapDay + "T00:00:00.000Z"),
    };
    await runAsSystem("refunds partial fixture", async () => {
      await ownerDb.metricValue.createMany({
        data: complaints as NonNullable<
          Parameters<typeof ownerDb.metricValue.createMany>[0]
        >["data"],
      });
      // One outlet has no order count for one day (its Zomato report is missing).
      await ownerDb.metricValue.deleteMany({ where: orderWhere });
    });
    try {
      const query = "preset=last_7&compare=on&outletIds=" + outlets.join(",");
      const refundsRequest = async (): Promise<RefundsData> => {
        const response = await routes.request(
          `/api/v1/restaurants/${restaurant.c}/refunds?${query}`,
          { headers: { authorization: `Bearer ${ids.c.user}` } },
        );
        expect(response.status).toBe(200);
        const body = (await response.json()) as RefundsData;
        expect(RefundsDataSchema.parse(body)).toEqual(body);
        return body;
      };
      const [ov, rf] = await Promise.all([
        overview(query, restaurant.c, ids.c.user),
        refundsRequest(),
      ]);
      // Overview leaves the day out of its range...
      const overviewDays = new Set(ov.daily.map((point) => point.date));
      expect(overviewDays.has(gapDay)).toBe(false);
      expect(overviewDays.size).toBeGreaterThan(0);
      // ...and Refunds leaves it out for both apps, so the two pages never disagree.
      const inRange = rf.refunds.days.filter(
        (item) => item.date >= rf.refunds.from && item.date <= rf.refunds.toInclusive,
      );
      expect(rf.refunds.days.some((item) => item.date === gapDay)).toBe(false);
      for (const app of ["zomato", "swiggy"] as const) {
        const dates = new Set(inRange.filter((item) => item.app === app).map((item) => item.date));
        expect([...dates].sort()).toEqual([...overviewDays].sort());
      }
      // Orders agree day by day (Zomato + Swiggy), and the neighbouring day sums all 3 outlets.
      for (const point of ov.daily) {
        const orders = inRange
          .filter((item) => item.date === point.date)
          .reduce((sum, item) => sum + item.orders, 0);
        expect(orders).toBe(point.orders);
      }
      const before = rf.refunds.days.find(
        (item) => item.app === "zomato" && item.date === addIsoDays(gapDay, -1),
      );
      expect(before?.complaints).toBe(3);
    } finally {
      await runAsSystem("refunds partial undo", async () => {
        await ownerDb.metricValue.deleteMany({ where: { runId: "refunds-partial" } });
        await ownerDb.metricValue.create({
          data: row(
            gapOutlet,
            "zomato",
            gapDay,
            "delivered_orders",
            10,
            "overview-busy",
          ) as NonNullable<Parameters<typeof ownerDb.metricValue.create>[0]>["data"],
        });
      });
    }
  });

  it("Discounts checks membership before the live switch, sums discount keys per app day, and reads offer rows by payout week", async () => {
    const get = async (path: string, user: string, query = "", route = routes) =>
      route.request(
        "/api/v1/restaurants/" + restaurant.a + "/" + path + (query ? "?" + query : ""),
        { headers: { authorization: "Bearer " + user } },
      );
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    expect((await get("discounts", ids.b.user)).status).toBe(404);
    expect((await get("discounts", ids.b.user, "", off)).status).toBe(404);
    const offResponse = await get("discounts", ids.a.user, "", off);
    expect(offResponse.status).toBe(409);
    expect(await offResponse.json()).toMatchObject({ code: "discounts_live_off" });
    expect((await get("discounts", ids.a.user, "preset=custom")).status).toBe(400);
    expect(
      (await routes.request("/api/v1/restaurants/" + restaurant.a + "/discounts")).status,
    ).toBe(401);

    // Made-up rows on both outlets on top of the shared fixture's sales and discount. Outlet
    // "one" sent no Zomato discount on 4 Mar (its row is taken out for this test).
    const rows: unknown[] = [];
    const add = (outletId: string, platform: string, day: string, key: string, value: number) => {
      const start = new Date(day + "T00:00:00.000Z");
      rows.push({
        restaurantId: restaurant.a,
        spaceId: ids.a.space,
        outletId,
        platform,
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId: "discounts-fixture",
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
        supersededAt: null,
      });
    };
    for (const name of ["one", "two"] as const) {
      for (const day of days("2026-03-01", "2026-03-07")) {
        add(outlet[name], "zomato", day, "offer_orders", 3);
        add(outlet[name], "zomato", day, "offer_gross_sales_paise", 700);
        add(outlet[name], "swiggy", day, "swiggy_gmv_paise", 1_000);
        add(outlet[name], "swiggy", day, "discounted_orders", 4);
      }
    }
    const gapWhere = {
      restaurantId: restaurant.a,
      outletId: outlet.one,
      platform: "zomato",
      key: "discount_paise",
      periodStart: new Date("2026-03-04T00:00:00.000Z"),
    };
    const gapRows = await runAsSystem("discounts gap rows", () =>
      ownerDb.metricValue.findMany({ where: gapWhere }),
    );
    expect(gapRows.length).toBeGreaterThan(0);
    const week = (from: string) => ({
      restaurantId: restaurant.a,
      spaceId: ids.a.space,
      outletId: outlet.one,
      platform: "zomato",
      periodStart: new Date(from + "T00:00:00.000Z"),
      periodEnd: new Date(addIsoDays(from, 7) + "T00:00:00.000Z"),
      source: "fixture",
    });
    await runAsSystem("discounts fixture", async () => {
      await ownerDb.metricValue.deleteMany({ where: gapWhere });
      await ownerDb.metricValue.createMany({
        data: rows as NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"],
      });
      await ownerDb.offerCampaignRow.createMany({
        data: [
          {
            ...week("2026-02-23"),
            offerName: "SmartPromos Offer A",
            ordersDelivered: 2,
            promoDiscountPaise: 100,
            otherDiscountPaise: 50,
            subtotalDeliveredPaise: 400,
          },
          {
            ...week("2026-02-23"),
            offerName: "No offer",
            isNoOffer: true,
            instance: 2,
            ordersDelivered: 1,
            promoDiscountPaise: 0,
            otherDiscountPaise: 20,
            subtotalDeliveredPaise: 300,
          },
          {
            ...week("2026-02-23"),
            offerName: "SmartPromos Offer A",
            instance: 3,
            ordersDelivered: 9,
            promoDiscountPaise: 999,
            supersededAt: new Date(),
          },
        ],
      });
      await ownerDb.offerDailyRow.create({
        data: {
          restaurantId: restaurant.a,
          spaceId: ids.a.space,
          outletId: outlet.one,
          platform: "zomato",
          date: new Date("2026-02-24T00:00:00.000Z"),
          cycleStart: new Date("2026-02-23T00:00:00.000Z"),
          cycleEnd: new Date("2026-03-02T00:00:00.000Z"),
          offerKey: "fixture",
          ordersDelivered: 2,
          promoDiscountPaise: 10,
          otherDiscountPaise: 5,
          source: "fixture",
        },
      });
    });
    try {
      const response = await get("discounts", ids.a.user, "preset=last_30&compare=off");
      expect(response.status).toBe(200);
      const data = (await response.json()) as DiscountsData;
      expect(DiscountsDataSchema.parse(data)).toEqual(data);
      const day = (app: "zomato" | "swiggy", date: string) =>
        data.discounts.days.find((row) => row.app === app && row.date === date);
      // Both outlets add up; Zomato's order value is its sales plus its discount.
      expect(day("zomato", "2026-03-02")).toMatchObject({
        discount: 900,
        sales: 30_000,
        orderValue: 30_900,
        discountedOrders: 6,
        offerSales: 1_400,
      });
      // One outlet has no discount that day: no figure (and no order value), never a half sum.
      expect(day("zomato", "2026-03-04")).toMatchObject({ discount: null, orderValue: null });
      expect(day("swiggy", "2026-03-02")).toMatchObject({
        discount: 900,
        sales: 24_000,
        orderValue: 2_000,
        discountedOrders: 8,
        offerSales: null,
      });
      // A day with orders but no offer-order rows has no figure, not zero.
      expect(day("zomato", "2026-02-20")?.discountedOrders).toBeNull();
      // Offer rows: the payout week Monday to Sunday, superseded rows left out.
      const offers = data.discounts.offers.filter((row) => row.from === "2026-02-23");
      expect(offers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            app: "zomato",
            toInclusive: "2026-03-01",
            name: "SmartPromos Offer A",
            noOffer: false,
            orders: 2,
            promoPaise: 100,
            otherPaise: 50,
            subtotalPaise: 400,
          }),
          expect.objectContaining({ name: "No offer", noOffer: true, otherPaise: 20 }),
        ]),
      );
      expect(offers).toHaveLength(2);
      expect(data.discounts.offerDays).toEqual(
        expect.arrayContaining([
          { app: "zomato", date: "2026-02-24", orders: 2, promoPaise: 10, otherPaise: 5 },
        ]),
      );
      expect(data.discounts.offerOutlets).toEqual([{ app: "zomato", outletId: outlet.one }]);
      expect(data.discounts.latestDaily).toEqual(
        expect.arrayContaining([
          { app: "zomato", date: ZOMATO_LAST },
          { app: "swiggy", date: SWIGGY_LAST },
        ]),
      );
      expect(JSON.stringify(data.discounts)).not.toMatch(/ord-/);
      // Same payout estimate as Charges on the same query.
      for (const query of ["preset=last_30&compare=off", "preset=last_7&platform=zomato"]) {
        const discounts = (await (
          await get("discounts", ids.a.user, query)
        ).json()) as DiscountsData;
        const charges = (await (await get("charges", ids.a.user, query)).json()) as ChargesData;
        const pick = (blocks: OverviewData["platforms"]) =>
          blocks.map((block) => ({
            app: block.platform,
            lastActual: block.payoutEstimate?.lastActual ?? null,
            estimatedTo: block.payoutEstimate?.estimatedTo ?? null,
            discounts: block.payoutEstimate?.current.discounts ?? null,
            orderValue: block.payoutEstimate?.current.order_value ?? null,
            passes: block.payoutEstimate?.passes.discounts ?? null,
          }));
        expect(pick(discounts.platforms)).toEqual(pick(charges.platforms));
      }
    } finally {
      await runAsSystem("discounts fixture undo", async () => {
        await ownerDb.metricValue.deleteMany({ where: { runId: "discounts-fixture" } });
        await ownerDb.metricValue.createMany({ data: gapRows });
        await ownerDb.offerCampaignRow.deleteMany({
          where: { source: "fixture", restaurantId: restaurant.a },
        });
        await ownerDb.offerDailyRow.deleteMany({
          where: { source: "fixture", restaurantId: restaurant.a },
        });
      });
    }
  });

  it("P&L checks membership before the live switch, ties to the Charges figures, and reads owner inputs for this restaurant only", async () => {
    const get = async (path: string, user: string, query = "", route = routes) =>
      route.request(
        "/api/v1/restaurants/" + restaurant.a + "/" + path + (query ? "?" + query : ""),
        { headers: { authorization: "Bearer " + user } },
      );
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    expect((await get("pnl", ids.b.user)).status).toBe(404);
    expect((await get("pnl", ids.b.user, "", off)).status).toBe(404);
    const offResponse = await get("pnl", ids.a.user, "", off);
    expect(offResponse.status).toBe(409);
    expect(await offResponse.json()).toMatchObject({ code: "pnl_live_off" });
    expect((await get("pnl", ids.a.user, "preset=custom")).status).toBe(400);
    expect((await routes.request("/api/v1/restaurants/" + restaurant.a + "/pnl")).status).toBe(401);

    const query = "preset=last_30&compare=off";
    const charges = (await (await get("charges", ids.a.user, query)).json()) as ChargesData;
    const read = async (q = query) => {
      const response = await get("pnl", ids.a.user, q);
      expect(response.status).toBe(200);
      const body = (await response.json()) as PnlData;
      expect(PnlDataSchema.parse(body)).toEqual(body);
      return body;
    };
    const data = await read();
    // No owner inputs yet: every cost reads Not added and profit is Not complete.
    const both = data.pnl.columns.find((item) => item.key === "both");
    expect(both?.isTotal).toBe(true);
    expect(data.pnl.inputs.every((item) => item.state === "not-added")).toBe(true);
    expect(both?.rows.profit?.state).toBe("not-complete");
    expect(data.pnl.cards.find((card) => card.key === "profit")?.cell.state).toBe("not-complete");
    // The Overview parts of the answer are the same as Charges on this query.
    expect(data.platforms.map((block) => block.payoutEstimate)).toEqual(
      charges.platforms.map((block) => block.payoutEstimate),
    );
    // Each app's rows are that app's Charges figures (confirmed plus estimated).
    const ROW_FROM: Record<string, string> = {
      order_value: "order_value",
      discounts: "discounts",
      refunds: "refunds",
      platform_charges: "platform_charges",
      commission: "commission",
      fees: "fees",
      taxes: "taxes",
      tds_tcs: "tds_tcs",
      ads: "ads",
      money_to_bank: "net_payout",
    };
    for (const block of charges.platforms) {
      const column = data.pnl.columns.find((item) => item.key === block.platform);
      const estimate = block.payoutEstimate;
      expect(column).toBeDefined();
      if (!column || !estimate) continue;
      for (const [row, key] of Object.entries(ROW_FROM)) {
        const parts = estimate.current[key as keyof typeof estimate.current] ?? {
          confirmed: 0,
          estimated: 0,
        };
        // Shown in whole rupees, so Both is the sum of the figures on the page. App costs and
        // its parts can move by ₹1 so that shown sales − shown costs = shown bank.
        const drift = ["platform_charges", "commission", "fees", "taxes", "tds_tcs", "ads"];
        if (drift.includes(row)) {
          expect(
            Math.abs(
              (column.rows[row]?.paise ?? 0) - wholeRupees(parts.confirmed + parts.estimated),
            ),
          ).toBeLessThanOrEqual(100);
        } else {
          expect(column.rows[row]?.paise).toBe(wholeRupees(parts.confirmed + parts.estimated));
        }
        expect(column.rows[row]?.confirmedPaise).toBe(wholeRupees(parts.confirmed));
      }
      const shownCell = (row: string) => column.rows[row];
      if (
        ["total_sales", "app_costs", "money_to_bank"].every((row) =>
          ["exact", "estimated"].includes(shownCell(row)?.state ?? ""),
        )
      ) {
        expect((shownCell("total_sales")?.paise ?? 0) - (shownCell("app_costs")?.paise ?? 0)).toBe(
          shownCell("money_to_bank")?.paise,
        );
      }
      // Total sales is money to your bank plus every app cost.
      const net = estimate.current.net_payout;
      const costs = estimate.current.platform_charges;
      const ads = estimate.current.ads;
      expect(column.rows.total_sales?.paise).toBe(
        wholeRupees(
          net.confirmed +
            net.estimated +
            costs.confirmed +
            costs.estimated +
            ads.confirmed +
            ads.estimated,
        ),
      );
      // The apps carry no restaurant-wide figures.
      expect(column.rows.rent?.state).toBe("na");
      expect(column.rows.profit?.state).toBe("na");
    }
    // Both is the apps added together, for every row that is not blocked.
    for (const row of Object.keys(ROW_FROM)) {
      const cells = data.pnl.columns
        .filter((item) => item.key !== "both")
        .map((item) => item.rows[row]);
      expect(both?.rows[row]?.paise).toBe(
        cells.every((cell) => cell?.paise != null)
          ? cells.reduce((sum, cell) => sum + (cell?.paise ?? 0), 0)
          : null,
      );
    }
    expect(JSON.stringify(data.pnl)).not.toMatch(/ord-|7777770|66666600/);

    // Owner inputs: restaurant A's costs (all outlets), plus a huge row on restaurant B that must
    // never count here. Monthly amounts are spread by the days of each month.
    const input = (
      restaurantId: string,
      spaceId: string,
      outletId: string | null,
      key: string,
      value: number,
      effectiveFrom = "2026-01-01",
    ) => ({
      restaurantId,
      spaceId,
      outletId,
      key,
      unit: "paise",
      valueNumeric: value,
      effectiveFrom: new Date(effectiveFrom + "T00:00:00.000Z"),
      createdByUserId: ids.a.user,
    });
    const costs: Record<string, number> = {
      food_cost_month: 3_100_000,
      salaries_month: 6_200_000,
      rent_month: 3_100_000,
      electricity_month: 930_000,
      other_month: 620_000,
      dinein_sales_month: 1_550_000,
    };
    await runAsSystem("pnl inputs", async () => {
      await ownerDb.ownerInput.createMany({
        data: [
          ...Object.entries(costs).map(([key, value]) =>
            input(restaurant.a, ids.a.space, null, key, value),
          ),
          input(restaurant.b, ids.b.space, null, "rent_month", 999_999_900),
        ],
      });
    });
    try {
      const priced = await read();
      const span = days(priced.pnl.from, priced.pnl.toInclusive);
      const spread = (monthly: number) =>
        Math.round(
          span.reduce((sum, day) => {
            const month = day.slice(0, 7);
            const length = new Date(
              Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
            ).getUTCDate();
            return sum + monthly / length;
          }, 0),
        );
      const wide = priced.pnl.columns.find((item) => item.key === "both");
      expect(wide?.rows.rent?.paise).toBe(wholeRupees(spread(3_100_000)));
      expect(wide?.rows.salaries?.paise).toBe(wholeRupees(spread(6_200_000)));
      expect(wide?.rows.utilities?.paise).toBe(wholeRupees(spread(930_000)));
      expect(wide?.rows.other_bills?.paise).toBe(wholeRupees(spread(620_000)));
      expect(wide?.rows.food_packing?.paise).toBe(wholeRupees(spread(3_100_000)));
      expect(wide?.rows.dine_in_sales?.paise).toBe(wholeRupees(spread(1_550_000)));
      // Every input but interest & income tax (only Net profit needs it) is entered.
      expect(
        priced.pnl.inputs
          .filter((item) => item.key !== "interest_tax")
          .every((item) => item.state === "added"),
      ).toBe(true);
      expect(wide?.rows.net_profit?.state).toBe("not-complete");
      expect(wide?.rows.net_profit?.needs).toEqual(["interest_tax"]);
      const money = wide?.rows.money_to_bank;
      if (money?.paise != null) {
        expect(wide?.rows.profit?.paise).toBe(
          money.paise +
            wholeRupees(spread(1_550_000)) -
            wholeRupees(spread(3_100_000)) -
            wholeRupees(spread(6_200_000)) -
            wholeRupees(spread(3_100_000)) -
            wholeRupees(spread(930_000)) -
            wholeRupees(spread(620_000)),
        );
      } else {
        expect(wide?.rows.profit?.state).toBe("not-in-yet");
      }
      // By outlet: restaurant A has 3 outlets (Gamma Lane has no data). The inputs above are
      // all-outlets rows, so they count in All outlets only; one outlet then gets its own row.
      const byName = [outlet.one, outlet.two, outlet.empty];
      const view = priced.pnl.byOutlet?.columns ?? [];
      expect(view.map((item) => item.key)).toEqual([
        ...byName.map((id) => "outlet:" + id),
        "outlets",
      ]);
      expect(view[0]?.rows.rent?.state).toBe("not-added");
      expect(view[3]?.rows.rent?.paise).toBe(wholeRupees(spread(3_100_000)));
      expect(view[2]?.notes).toEqual(["No orders or payouts for this outlet in this range."]);
      expect(view[2]?.rows.order_value?.state).toBe("na");
      // All outlets is the restaurant-wide column, so it equals Both and the cards.
      for (const row of ["order_value", "platform_charges", "ads", "money_to_bank"]) {
        expect(view[3]?.rows[row]).toEqual(wide?.rows[row]);
      }
      // An outlet's column is that outlet's own Charges figures, both apps added.
      for (const [index, id] of [outlet.one, outlet.two].entries()) {
        const own = (await (
          await get("charges", ids.a.user, query + "&outletIds=" + id)
        ).json()) as ChargesData;
        const sum = (key: "order_value" | "net_payout" | "ads") =>
          own.platforms.reduce((total, block) => {
            const part = block.payoutEstimate?.current[key];
            return total + (part ? wholeRupees(part.confirmed + part.estimated) : 0);
          }, 0);
        const column = view[index];
        expect(column?.outletId).toBe(id);
        if (column?.rows.order_value?.state !== "not-in-yet") {
          expect(column?.rows.order_value?.paise).toBe(sum("order_value"));
        }
        if (column?.rows.money_to_bank?.paise != null) {
          expect(column.rows.money_to_bank.paise).toBe(sum("net_payout"));
        }
      }
      await runAsSystem("pnl outlet input", async () => {
        await ownerDb.ownerInput.create({
          data: input(restaurant.a, ids.a.space, outlet.one, "rent_month", 1_800_000),
        });
      });
      const split = await read();
      const splitView = split.pnl.byOutlet?.columns ?? [];
      expect(splitView[0]?.rows.rent?.paise).toBe(wholeRupees(spread(1_800_000)));
      expect(splitView[1]?.rows.rent?.state).toBe("not-added");
      // Outlet Alpha has its own row; the all-outlets row stands for the other two.
      expect(splitView[3]?.rows.rent?.paise).toBe(
        wholeRupees(spread(1_800_000) + spread(3_100_000)),
      );
      expect(split.pnl.columns.find((item) => item.key === "both")?.rows.rent?.paise).toBe(
        wholeRupees(spread(1_800_000) + spread(3_100_000)),
      );
      // Only outlet Alpha picked: all-outlets costs can't be split by outlet, so they are not used.
      const one = await read(query + "&outletIds=" + outlet.two);
      expect(one.pnl.columns.find((item) => item.key === "both")?.rows.rent?.state).toBe(
        "not-added",
      );
    } finally {
      await runAsSystem("pnl inputs undo", async () => {
        await ownerDb.ownerInput.deleteMany({
          where: { restaurantId: { in: [restaurant.a, restaurant.b] } },
        });
      });
    }
  });

  it("Discounts drops a day that one of 3 outlets has no order count for, exactly as Overview does", async () => {
    const outlets = (
      await runAsSystem("discounts partial outlets", () =>
        ownerDb.outlet.findMany({
          where: { restaurantId: restaurant.c },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true },
          take: 3,
        }),
      )
    ).map((row) => row.id);
    expect(outlets).toHaveLength(3);
    const gapDay = addIsoDays(TODAY, -5);
    const gapOutlet = outlets[1] as string;
    const row = (
      outletId: string,
      platform: string,
      day: string,
      key: string,
      value: number,
      runId: string,
    ) => {
      const start = new Date(day + "T00:00:00.000Z");
      return {
        restaurantId: restaurant.c,
        spaceId: ids.c.space,
        outletId,
        platform,
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId,
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
      };
    };
    const orderWhere = {
      restaurantId: restaurant.c,
      outletId: gapOutlet,
      platform: "zomato",
      key: "delivered_orders",
      periodStart: new Date(gapDay + "T00:00:00.000Z"),
    };
    // The shared busy fixture already has a discount on every outlet day.
    await runAsSystem("discounts partial fixture", () =>
      ownerDb.metricValue.deleteMany({ where: orderWhere }),
    );
    try {
      const query = "preset=last_7&compare=on&outletIds=" + outlets.join(",");
      const discountsRequest = async (): Promise<DiscountsData> => {
        const response = await routes.request(
          `/api/v1/restaurants/${restaurant.c}/discounts?${query}`,
          { headers: { authorization: `Bearer ${ids.c.user}` } },
        );
        expect(response.status).toBe(200);
        const body = (await response.json()) as DiscountsData;
        expect(DiscountsDataSchema.parse(body)).toEqual(body);
        return body;
      };
      const [ov, dc] = await Promise.all([
        overview(query, restaurant.c, ids.c.user),
        discountsRequest(),
      ]);
      const overviewDays = new Set(ov.daily.map((point) => point.date));
      expect(overviewDays.has(gapDay)).toBe(false);
      expect(overviewDays.size).toBeGreaterThan(0);
      const inRange = dc.discounts.days.filter(
        (item) => item.date >= dc.discounts.from && item.date <= dc.discounts.toInclusive,
      );
      expect(dc.discounts.days.some((item) => item.date === gapDay)).toBe(false);
      for (const app of ["zomato", "swiggy"] as const) {
        const dates = new Set(inRange.filter((item) => item.app === app).map((item) => item.date));
        expect([...dates].sort()).toEqual([...overviewDays].sort());
      }
      for (const point of ov.daily) {
        const orders = inRange
          .filter((item) => item.date === point.date)
          .reduce((sum, item) => sum + item.orders, 0);
        expect(orders).toBe(point.orders);
      }
      const before = dc.discounts.days.find(
        (item) => item.app === "zomato" && item.date === addIsoDays(gapDay, -1),
      );
      expect(before?.discount).toBe(3 * 10_000);
    } finally {
      await runAsSystem("discounts partial undo", async () => {
        await ownerDb.metricValue.create({
          data: row(
            gapOutlet,
            "zomato",
            gapDay,
            "delivered_orders",
            10,
            "overview-busy",
          ) as NonNullable<Parameters<typeof ownerDb.metricValue.create>[0]>["data"],
        });
      });
    }
  });

  it("Ads checks membership before the live switch, sums ad keys per app day, and reads ad lines by payout week", async () => {
    const get = async (path: string, user: string, query = "", route = routes) =>
      route.request(
        "/api/v1/restaurants/" + restaurant.a + "/" + path + (query ? "?" + query : ""),
        { headers: { authorization: "Bearer " + user } },
      );
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: undefined });
    expect((await get("ads", ids.b.user)).status).toBe(404);
    expect((await get("ads", ids.b.user, "", off)).status).toBe(404);
    const offResponse = await get("ads", ids.a.user, "", off);
    expect(offResponse.status).toBe(409);
    expect(await offResponse.json()).toMatchObject({ code: "ads_live_off" });
    expect((await get("ads", ids.a.user, "preset=custom")).status).toBe(400);
    expect((await routes.request("/api/v1/restaurants/" + restaurant.a + "/ads")).status).toBe(401);

    // Made-up ad rows on both outlets, and ad lines on Swiggy's paid week from 22 Feb.
    const rows: unknown[] = [];
    const add = (outletId: string, platform: string, day: string, key: string, value: number) => {
      const start = new Date(day + "T00:00:00.000Z");
      rows.push({
        restaurantId: restaurant.a,
        spaceId: ids.a.space,
        outletId,
        platform,
        granularity: "day",
        periodStart: start,
        periodEnd: new Date(start.getTime() + 86_400_000),
        key,
        value,
        runId: "ads-fixture",
        source: "fixture",
        capturedAt: new Date(),
        rowRole: "fact",
        supersededAt: null,
      });
    };
    for (const name of ["one", "two"] as const) {
      for (const day of days("2026-03-01", "2026-03-07")) {
        add(outlet[name], "zomato", day, "ads_sales_paise", 5_000);
        add(outlet[name], "zomato", day, "ad_orders", 3);
        add(outlet[name], "swiggy", day, "cpc_sales_paise", 2_000);
        add(outlet[name], "swiggy", day, "cpc_orders", 1);
        add(outlet[name], "swiggy", day, "cpc_spend_paise", 99_999);
      }
    }
    const line = (name: "one" | "two", type: string, amountPaise: number) => ({
      restaurantId: restaurant.a,
      spaceId: ids.a.space,
      outletId: outlet[name],
      platform: "swiggy",
      cycleId: "swiggy-" + name + "-2-" + suffix,
      type,
      invoiceId: "fixture-" + name + "-" + type,
      periodFrom: new Date("2026-02-22T00:00:00.000Z"),
      periodTo: new Date("2026-02-28T00:00:00.000Z"),
      amountPaise,
      bookedCycle: "swiggy-" + name + "-2-" + suffix,
    });
    await runAsSystem("ads fixture", async () => {
      await ownerDb.metricValue.createMany({
        data: rows as NonNullable<Parameters<typeof ownerDb.metricValue.createMany>[0]>["data"],
      });
      await ownerDb.payoutAdjustment.createMany({
        data: [
          line("one", "CPC ads", 300),
          line("two", "CPC ads", 200),
          line("one", "Commission adjustment", 999),
        ],
      });
    });
    try {
      const response = await get("ads", ids.a.user, "preset=last_30&compare=off");
      expect(response.status).toBe(200);
      const data = (await response.json()) as AdsData;
      expect(AdsDataSchema.parse(data)).toEqual(data);
      const day = (app: "zomato" | "swiggy", date: string) =>
        data.ads.days.find((row) => row.app === app && row.date === date);
      // Both outlets add up; Swiggy's stored spend is never read.
      expect(day("zomato", "2026-03-02")).toMatchObject({ adSales: 10_000, adOrders: 6 });
      expect(day("zomato", "2026-03-02")?.spend).not.toBeNull();
      expect(day("swiggy", "2026-03-02")).toMatchObject({
        adSales: 4_000,
        adOrders: 2,
        spend: null,
      });
      // A day with orders but no ad rows has no figure, not zero.
      expect(day("zomato", "2026-02-20")?.adSales).toBeNull();
      const lines = data.ads.weeks.find(
        (week) => week.app === "swiggy" && week.from === "2026-02-22",
      );
      expect(lines).toEqual({
        app: "swiggy",
        from: "2026-02-22",
        toInclusive: "2026-02-28",
        paid: true,
        lines: [{ type: "CPC ads", amountPaise: 500 }],
      });
      expect(data.ads.latestDaily).toEqual(
        expect.arrayContaining([
          { app: "zomato", date: ZOMATO_LAST },
          { app: "swiggy", date: SWIGGY_LAST },
        ]),
      );
      expect(JSON.stringify(data.ads)).not.toMatch(/ord-/);
    } finally {
      await runAsSystem("ads fixture undo", async () => {
        await ownerDb.metricValue.deleteMany({ where: { runId: "ads-fixture" } });
        await ownerDb.payoutAdjustment.deleteMany({
          where: { restaurantId: restaurant.a, invoiceId: { startsWith: "fixture-" } },
        });
      });
    }
  });

  it("Ads drops a day that one of 3 outlets has no order count for, exactly as Overview does", async () => {
    const outlets = (
      await runAsSystem("ads partial outlets", () =>
        ownerDb.outlet.findMany({
          where: { restaurantId: restaurant.c },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true },
          take: 3,
        }),
      )
    ).map((row) => row.id);
    expect(outlets).toHaveLength(3);
    const gapDay = addIsoDays(TODAY, -5);
    const gapOutlet = outlets[1] as string;
    const orderWhere = {
      restaurantId: restaurant.c,
      outletId: gapOutlet,
      platform: "zomato",
      key: "delivered_orders",
      periodStart: new Date(gapDay + "T00:00:00.000Z"),
    };
    const saved = await runAsSystem("ads partial rows", () =>
      ownerDb.metricValue.findMany({ where: orderWhere }),
    );
    expect(saved.length).toBeGreaterThan(0);
    await runAsSystem("ads partial fixture", () =>
      ownerDb.metricValue.deleteMany({ where: orderWhere }),
    );
    try {
      const query = "preset=last_7&compare=on&outletIds=" + outlets.join(",");
      const response = await routes.request(
        "/api/v1/restaurants/" + restaurant.c + "/ads?" + query,
        { headers: { authorization: "Bearer " + ids.c.user } },
      );
      expect(response.status).toBe(200);
      const ad = (await response.json()) as AdsData;
      expect(AdsDataSchema.parse(ad)).toEqual(ad);
      const ov = await overview(query, restaurant.c, ids.c.user);
      const overviewDays = new Set(ov.daily.map((point) => point.date));
      expect(overviewDays.has(gapDay)).toBe(false);
      expect(ad.ads.days.some((item) => item.app === "zomato" && item.date === gapDay)).toBe(false);
      const inRange = ad.ads.days.filter(
        (item) => item.date >= ad.ads.from && item.date <= ad.ads.toInclusive,
      );
      for (const point of ov.daily) {
        const orders = inRange
          .filter((item) => item.date === point.date)
          .reduce((sum, item) => sum + item.orders, 0);
        expect(orders).toBe(point.orders);
      }
    } finally {
      await runAsSystem("ads partial undo", () => ownerDb.metricValue.createMany({ data: saved }));
    }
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

  it("builds the P&L for 25 outlets × 90 days, with a By-outlet column each", async () => {
    const get = () =>
      routes.request("/api/v1/restaurants/" + restaurant.c + "/pnl?preset=last_90&compare=off", {
        headers: { authorization: "Bearer " + ids.c.user },
      });
    await get();
    const started = performance.now();
    const response = await get();
    const elapsed = performance.now() - started;
    expect(response.status).toBe(200);
    const data = PnlDataSchema.parse(await response.json());
    expect(data.pnl.byOutlet?.columns).toHaveLength(26);
    expect(data.pnl.byOutlet?.columns.at(-1)?.name).toBe("All outlets");
    // This fixture has daily rows and no payout files, so every column reads "no data" here.
    expect(data.pnl.byOutlet?.columns[0]?.notes).toEqual([
      "No orders or payouts for this outlet in this range.",
    ]);
    expect(elapsed, "25 outlets x 90 days took " + Math.round(elapsed) + " ms").toBeLessThan(
      10_000,
    );
  });
});
