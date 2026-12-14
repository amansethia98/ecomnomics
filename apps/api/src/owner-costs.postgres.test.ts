import type { OwnerCostsData } from "@rakazo/contracts";
import { OwnerCostsDataSchema } from "@rakazo/contracts";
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

// Made-up restaurants, outlets and amounts only. "Today" is pinned.
const TODAY = "2026-12-14";

describePostgres("Settings > Your costs (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let live = "";
  const ids = {
    a: { org: `co-a-org-${suffix}`, user: `co-a-user-${suffix}`, space: `co-a-${suffix}` },
    b: { org: `co-b-org-${suffix}`, user: `co-b-user-${suffix}`, space: `co-b-${suffix}` },
  };
  const staff = `co-staff-${suffix}`;
  const restaurant = { a: "", b: "" };
  const outlet = { one: "", other: "" };
  const options: RestaurantOwnerRouteOptions = {
    prisma: undefined as unknown as PrismaClient,
    getSession: async (headers) => {
      const token = headers.get("authorization")?.replace("Bearer ", "");
      const known = [ids.a.user, ids.b.user, staff];
      return token && known.includes(token) ? { userId: token } : null;
    },
    overviewToday: () => TODAY,
  };
  let routes: ReturnType<typeof restaurantOwnerRoutes>;

  const path = (id = restaurant.a) => `/api/v1/restaurants/${id}/owner-inputs`;
  const get = (user: string, headers: Record<string, string> = {}, id = restaurant.a) =>
    routes.request(path(id), { headers: { authorization: `Bearer ${user}`, ...headers } });
  const put = (user: string, body: unknown, headers: Record<string, string> = {}) =>
    routes.request(path(), {
      method: "PUT",
      headers: {
        authorization: `Bearer ${user}`,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const read = async (user = ids.a.user): Promise<OwnerCostsData> =>
    OwnerCostsDataSchema.parse(await (await get(user)).json());
  const change = (over: Record<string, unknown> = {}) => ({
    outletId: null,
    key: "rent_month",
    unit: "paise",
    value: 5_500_000,
    effectiveFrom: "2026-12-01",
    ...over,
  });

  beforeAll(async () => {
    const owner = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = owner.prisma;
    db = app.prisma;
    options.prisma = db;
    options.overviewLiveRestaurants = "";
    stop = async () => {
      await owner.prisma.$disconnect();
      await owner.pool.end();
      await app.prisma.$disconnect();
      await app.pool.end();
    };
    await runAsSystem("costs fixture", async () => {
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
          name: key === "a" ? "Sample Costs Kitchen" : "Other Sample Kitchen",
        });
        restaurant[key] = made.id;
      }
      await ownerDb.user.create({
        data: { id: staff, name: "staff", email: `${staff}@example.com`, emailVerified: true },
      });
      await ownerDb.member.create({
        data: {
          id: `${staff}-m`,
          organizationId: ids.a.org,
          userId: staff,
          role: "member",
          createdAt: new Date(),
        },
      });
      await ownerDb.spaceMember.create({
        data: {
          id: `${staff}-s`,
          spaceId: ids.a.space,
          userId: staff,
          organizationId: ids.a.org,
          role: "staff",
          createdAt: new Date(),
        },
      });
      outlet.one = (
        await createOutlet(ownerDb, restaurant.a, { name: "Outlet 1", city: "Testcity" })
      ).id;
      outlet.other = (
        await createOutlet(ownerDb, restaurant.b, { name: "Outlet 2", city: "Testcity" })
      ).id;
    });
    live = restaurant.a;
    options.overviewLiveRestaurants = live;
    routes = restaurantOwnerRoutes(options);
  });

  afterAll(async () => {
    await runAsSystem("costs cleanup", async () => {
      for (const key of ["a", "b"] as const) {
        await ownerDb.space.deleteMany({ where: { id: ids[key].space } });
        await ownerDb.organization.deleteMany({ where: { id: ids[key].org } });
      }
      await ownerDb.user.deleteMany({ where: { id: { in: [ids.a.user, ids.b.user, staff] } } });
    });
    await stop?.();
  });

  it("checks membership before the live switch", async () => {
    expect((await routes.request(path())).status).toBe(401);
    expect((await get(ids.b.user)).status).toBe(404);
    const off = restaurantOwnerRoutes({ ...options, overviewLiveRestaurants: "" });
    const stranger = await off.request(path(), {
      headers: { authorization: `Bearer ${ids.b.user}` },
    });
    expect(stranger.status).toBe(404);
    const member = await off.request(path(), {
      headers: { authorization: `Bearer ${ids.a.user}` },
    });
    expect(member.status).toBe(409);
    expect(await member.json()).toMatchObject({ code: "costs_live_off" });
  });

  it("reads nothing saved yet, and only the owner can edit", async () => {
    const data = await read();
    expect(data.rows).toEqual([]);
    expect(data.version).toBe("0:");
    expect(data.canEdit).toBe(true);
    expect(data.currentMonth).toBe("2026-12-01");
    expect(data.outlets.map((item) => item.name)).toEqual(["Outlet 1"]);
    expect((await read(staff)).canEdit).toBe(false);
    const readOnly = OwnerCostsDataSchema.parse(
      await (await get(ids.a.user, { "x-owner-view": "readonly" })).json(),
    );
    expect(readOnly.canEdit).toBe(false);
  });

  it("refuses a save from staff, a read-only view, a stranger and a bad body", async () => {
    const body = { version: "0:", changes: [change()] };
    const byStaff = await put(staff, body);
    expect(byStaff.status).toBe(403);
    const readOnly = await put(ids.a.user, body, { "x-owner-view": "readonly" });
    expect(readOnly.status).toBe(403);
    expect(await readOnly.json()).toMatchObject({ code: "read_only" });
    expect((await put(ids.b.user, body)).status).toBe(404);
    expect((await put(ids.a.user, { version: "0:", changes: [] })).status).toBe(400);
    expect(
      (await put(ids.a.user, { version: "0:", changes: [change({ key: "takeaway_sales_month" })] }))
        .status,
    ).toBe(400);
    expect((await read()).rows).toEqual([]);
  });

  it("writes nothing when one change is wrong (all or nothing)", async () => {
    for (const bad of [
      change({ key: "salaries_month", value: -1 }),
      change({ key: "food_cost_pct", unit: "pct", value: 101 }),
      change({ key: "salaries_month", effectiveFrom: "2026-11-01" }),
      change({ key: "salaries_month", effectiveFrom: "2028-01-01" }),
      change({ key: "salaries_month", outletId: outlet.other }),
    ]) {
      const response = await put(ids.a.user, { version: "0:", changes: [change(), bad] });
      expect(response.status).toBe(400);
    }
    expect((await read()).rows).toEqual([]);
  });

  it("refuses a minus number and text where a number belongs, and writes nothing", async () => {
    // Typed text never reaches the server as a number: the screen blocks it. If it is sent anyway
    // the server refuses it too, as a negative number or as a value that isn't a number.
    for (const value of [-5, -0.01, "-5", "1.5 lakh", "abc", null, "150000"]) {
      const response = await put(ids.a.user, {
        version: "0:",
        changes: [change({ value: value as unknown as number })],
      });
      expect(response.status, JSON.stringify(value)).toBe(400);
    }
    expect((await read()).rows).toEqual([]);
  });

  it("adds rows, keeps the old row for a later month, and replaces a same-month mistake", async () => {
    let data = await read();
    let response = await put(ids.a.user, {
      version: data.version,
      changes: [
        change(),
        change({ key: "dinein_sales_month", value: 0 }),
        change({ key: "food_cost_pct", unit: "pct", value: 28.5 }),
      ],
    });
    expect(response.status).toBe(200);
    data = OwnerCostsDataSchema.parse(await response.json());
    expect(data.rows).toHaveLength(3);
    expect(data.rows.find((row) => row.key === "dinein_sales_month")?.value).toBe(0);
    expect(data.rows.find((row) => row.key === "food_cost_pct")?.value).toBe(28.5);

    // Rent from a later month: one more row, the December row stays current.
    response = await put(ids.a.user, {
      version: data.version,
      changes: [change({ value: 6_000_000, effectiveFrom: "2027-01-01" })],
    });
    data = OwnerCostsDataSchema.parse(await response.json());
    const rent = data.rows.filter((row) => row.key === "rent_month");
    expect(rent).toHaveLength(2);
    expect(rent.every((row) => row.supersededAt === null)).toBe(true);

    // A same-month fix replaces the December row, which stays in the table.
    response = await put(ids.a.user, {
      version: data.version,
      changes: [change({ value: 5_000_000 })],
    });
    data = OwnerCostsDataSchema.parse(await response.json());
    const december = data.rows.filter(
      (row) => row.key === "rent_month" && row.effectiveFrom === "2026-12-01",
    );
    expect(december).toHaveLength(2);
    expect(december.filter((row) => row.supersededAt === null).map((row) => row.value)).toEqual([
      5_000_000,
    ]);

    // Food switched from % to ₹ in the same month: the % row is replaced, never both current.
    response = await put(ids.a.user, {
      version: data.version,
      changes: [change({ key: "food_cost_month", value: 3_000_000 })],
    });
    data = OwnerCostsDataSchema.parse(await response.json());
    const food = data.rows.filter(
      (row) => row.key.startsWith("food_cost") && row.supersededAt === null,
    );
    expect(food.map((row) => row.key)).toEqual(["food_cost_month"]);
  });

  it("refuses a stale save and lets only one of two quick saves through", async () => {
    const data = await read();
    const stale = await put(ids.a.user, {
      version: "0:",
      changes: [change({ key: "other_month", value: 1 })],
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "costs_changed" });
    const body = (value: number) => ({
      version: data.version,
      changes: [change({ key: "other_month", value })],
    });
    const [first, second] = await Promise.all([put(ids.a.user, body(1)), put(ids.a.user, body(2))]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const after = await read();
    expect(
      after.rows.filter((row) => row.key === "other_month" && row.supersededAt === null),
    ).toHaveLength(1);
  });

  it("saves an outlet's own number beside the All-outlets one", async () => {
    const data = await read();
    const response = await put(ids.a.user, {
      version: data.version,
      changes: [change({ key: "salaries_month", outletId: outlet.one, value: 1_000_000 })],
    });
    expect(response.status).toBe(200);
    const after = OwnerCostsDataSchema.parse(await response.json());
    expect(after.rows.find((row) => row.key === "salaries_month")?.outletId).toBe(outlet.one);
  });
});
