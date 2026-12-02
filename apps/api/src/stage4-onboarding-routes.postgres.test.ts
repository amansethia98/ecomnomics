import type { PrismaClient } from "@rakazo/db";
import {
  createBrand,
  createDb,
  createOutlet,
  createPlatformLogin,
  ensureRestaurant,
  mintAgentToken,
  runAsSystem,
  upsertOutletDiscoveries,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformAdminRoutes } from "./platform-admin-routes.js";
import { restaurantAgentRoutes } from "./restaurant-agent-routes.js";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

describePostgres("Stage 4 onboarding routes and owner-metric scopes (PostgreSQL)", () => {
  if (!runtimeUrl || !migrationUrl) return;
  const suffix = `${process.pid}-${Date.now()}`;
  const ids = {
    a: { org: `s4-a-org-${suffix}`, user: `s4-a-user-${suffix}`, space: `s4-a-space-${suffix}` },
    b: { org: `s4-b-org-${suffix}`, user: `s4-b-user-${suffix}`, space: `s4-b-space-${suffix}` },
    admin: { user: `s4-admin-${suffix}` },
  };
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let restaurantA = "";
  let restaurantB = "";
  let brandPark = "";
  let brandLake = "";
  let brandB = "";
  let outletPark = "";
  let outletLake = "";
  let outletClosed = "";
  let outletB = "";
  let tokenA = "";
  let tokenB = "";
  let adminRoutes: ReturnType<typeof platformAdminRoutes>;
  let ownerRoutes: ReturnType<typeof restaurantOwnerRoutes>;
  let agentRoutes: ReturnType<typeof restaurantAgentRoutes>;

  beforeAll(async () => {
    const owner = createDb(migrationUrl!);
    const app = createDb(runtimeUrl!, { poolMax: 4 });
    ownerDb = owner.prisma;
    db = app.prisma;
    stop = async () => {
      await app.prisma.$disconnect().catch(() => undefined);
      await app.pool.end().catch(() => undefined);
      await owner.prisma.$disconnect().catch(() => undefined);
      await owner.pool.end().catch(() => undefined);
    };
    adminRoutes = platformAdminRoutes({
      allowlist: ["auditor@example.com"],
      store: { recordAudit: async () => ({ ok: true as const }) } as never,
      prisma: db,
      getSession: async () => ({
        user: { id: ids.admin.user, email: "auditor@example.com", emailVerified: true },
      }),
    });
    ownerRoutes = restaurantOwnerRoutes({
      prisma: db,
      getSession: async (headers) => {
        const token = /Bearer\s+(\S+)/i.exec(headers.get("authorization") ?? "")?.[1] ?? "";
        if (token === ids.a.user || token === ids.b.user) return { userId: token };
        return null;
      },
    });
    agentRoutes = restaurantAgentRoutes({
      prisma: db,
      uploadSecret: "test-upload-secret",
      publicBaseUrl: "http://127.0.0.1:3100",
      objectStorage: {
        put: async () => undefined,
        async *get() {},
        async *list() {},
        delete: async () => undefined,
      },
    });

    await runAsSystem("stage 4 route fixture", async () => {
      await ownerDb.user.create({
        data: {
          id: ids.admin.user,
          name: "Auditor",
          email: `auditor-${suffix}@example.com`,
          emailVerified: true,
        },
      });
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
          name: key === "a" ? "Park Kitchen" : "Other Kitchen",
        });
        if (key === "a") restaurantA = restaurant.id;
        else restaurantB = restaurant.id;
      }
      brandPark = (await createBrand(ownerDb, restaurantA, { name: "Park Brand", sortOrder: 1 }))
        .id;
      brandLake = (await createBrand(ownerDb, restaurantA, { name: "Lake Brand", sortOrder: 2 }))
        .id;
      brandB = (await createBrand(ownerDb, restaurantB, { name: "Other Brand" })).id;
      const park = await createOutlet(ownerDb, restaurantA, {
        name: "Park",
        city: "Testcity",
        zomatoResId: "Z-TEST-9101",
        swiggyRid: "S-TEST-9101",
      });
      const lake = await createOutlet(ownerDb, restaurantA, {
        name: "Lake",
        city: "Testcity",
        zomatoResId: "Z-TEST-9102",
        swiggyRid: "S-TEST-9102",
      });
      const shut = await createOutlet(ownerDb, restaurantA, {
        name: "Shut",
        city: "Testcity",
        zomatoResId: "Z-TEST-9103",
      });
      const other = await createOutlet(ownerDb, restaurantB, {
        name: "Other",
        city: "Testcity",
        zomatoResId: "Z-TEST-9199",
        swiggyRid: "S-TEST-9199",
      });
      outletPark = park.id;
      outletLake = lake.id;
      outletClosed = shut.id;
      outletB = other.id;
      await ownerDb.outlet.update({
        where: { id: park.id },
        data: { brandId: brandPark },
      });
      await ownerDb.outlet.update({
        where: { id: lake.id },
        data: { brandId: brandLake },
      });
      await ownerDb.outlet.update({
        where: { id: shut.id },
        data: {
          brandId: brandPark,
          status: "closed",
          closedOn: new Date("2020-01-01T00:00:00.000Z"),
          active: false,
        },
      });
      await ownerDb.outlet.update({
        where: { id: other.id },
        data: { brandId: brandB },
      });
      const loginA = await createPlatformLogin(ownerDb, restaurantA, {
        platform: "zomato",
        label: "Shared Zomato",
        kind: "password",
        credentialRef: "cred-shared-z",
      });
      const loginB = await createPlatformLogin(ownerDb, restaurantB, {
        platform: "zomato",
        label: "Shared Zomato",
        kind: "password",
        credentialRef: "cred-shared-z",
      });
      await ownerDb.outlet.update({
        where: { id: park.id },
        data: { zomatoLoginId: loginA.id },
      });
      await ownerDb.outlet.update({
        where: { id: other.id },
        data: { zomatoLoginId: loginB.id },
      });
      await upsertOutletDiscoveries(ownerDb, {
        credentialRef: "cred-shared-z",
        platform: "zomato",
        outlets: [
          {
            platformOutletId: "Z-TEST-9101",
            name: "Park",
            city: "Testcity",
            fssai: "1999-0000-0000-01",
            pincode: "411001",
            phone: "4400010001",
          },
          {
            platformOutletId: "Z-TEST-9199",
            name: "Other",
            city: "Testcity",
            fssai: "1999-0000-0000-99",
            pincode: "411099",
            phone: "4400010099",
          },
        ],
      });
      tokenA = await mintAgentToken(ownerDb, restaurantA);
      tokenB = await mintAgentToken(ownerDb, restaurantB);
      const periodStart = new Date("2026-01-08T00:00:00.000Z");
      const periodEnd = new Date("2026-01-09T00:00:00.000Z");
      await ownerDb.metricValue.createMany({
        data: [
          metricRow(
            restaurantA,
            ids.a.space,
            outletPark,
            "delivered_orders",
            10,
            periodStart,
            periodEnd,
          ),
          metricRow(
            restaurantA,
            ids.a.space,
            outletLake,
            "delivered_orders",
            5,
            periodStart,
            periodEnd,
          ),
          metricRow(
            restaurantA,
            ids.a.space,
            outletClosed,
            "delivered_orders",
            2,
            periodStart,
            periodEnd,
          ),
          metricRow(
            restaurantB,
            ids.b.space,
            outletB,
            "delivered_orders",
            99,
            periodStart,
            periodEnd,
          ),
        ],
      });
    });
  });

  afterAll(async () => {
    await runAsSystem("stage 4 route cleanup", async () => {
      await ownerDb.organization.deleteMany({
        where: { id: { in: [ids.a.org, ids.b.org] } },
      });
      await ownerDb.user.deleteMany({
        where: { id: { in: [ids.a.user, ids.b.user, ids.admin.user] } },
      });
    }).catch(() => undefined);
    await stop();
  });

  it("lets an admin add a customer, brand, login, and assign a discovered outlet", async () => {
    const created = await adminRoutes.request("/admin/v1/restaurants", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "New Group", ownerEmail: `${ids.a.user}@example.com` }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      restaurant: { id: string };
      token: string;
      ownerLinked: boolean;
    };
    expect(body.token.startsWith("ecom_")).toBe(true);
    expect(body.ownerLinked).toBe(true);
    const brands = await adminRoutes.request(`/admin/v1/restaurants/${body.restaurant.id}/brands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Demo Brand" }),
    });
    expect(brands.status).toBe(201);
    await runAsSystem("drop extra customer", async () => {
      const row = await ownerDb.restaurant.findUnique({
        where: { id: body.restaurant.id },
        select: { organizationId: true },
      });
      if (row) await ownerDb.organization.delete({ where: { id: row.organizationId } });
    });
  });

  it("keeps shared-login discoveries and mapped outlets isolated per customer token", async () => {
    const listedA = await agentRoutes.request(
      "/agent/v1/login-outlets?credentialRef=cred-shared-z&platform=zomato",
      { headers: { authorization: `Bearer ${tokenA}` } },
    );
    expect(listedA.status).toBe(200);
    const bodyA = (await listedA.json()) as {
      customers: Array<{ restaurantId: string; outlets: Array<{ outletId: string }> }>;
    };
    expect(bodyA.customers).toHaveLength(1);
    expect(bodyA.customers[0]?.restaurantId).toBe(restaurantA);
    const idsA = bodyA.customers[0]?.outlets.map((outlet) => outlet.outletId) ?? [];
    expect(idsA).toContain(outletPark);
    expect(idsA).not.toContain(outletB);

    const listedB = await agentRoutes.request(
      "/agent/v1/login-outlets?credentialRef=cred-shared-z&platform=zomato",
      { headers: { authorization: `Bearer ${tokenB}` } },
    );
    const bodyB = (await listedB.json()) as {
      customers: Array<{ outlets: Array<{ outletId: string }> }>;
    };
    const idsB = bodyB.customers[0]?.outlets.map((outlet) => outlet.outletId) ?? [];
    expect(idsB).toContain(outletB);
    expect(idsB).not.toContain(outletPark);

    const denied = await agentRoutes.request("/agent/v1/outlet-discoveries", {
      method: "POST",
      headers: { authorization: `Bearer ${tokenA}`, "content-type": "application/json" },
      body: JSON.stringify({
        credentialRef: "cred-not-on-a",
        platform: "swiggy",
        outlets: [{ platformOutletId: "S-TEST-0000" }],
      }),
    });
    expect(denied.status).toBe(404);
    expect(JSON.stringify(await denied.json())).not.toContain("S-TEST-9199");
  });

  it("does not let customer A read, scope, or infer customer B through owner metrics or admin lists as A", async () => {
    const foreignRestaurant = await metrics(restaurantB, ids.a.user);
    expect(foreignRestaurant.status).toBe(404);
    const foreignBody = await foreignRestaurant.json();
    expect(foreignBody).toMatchObject({ error: "Restaurant not found.", code: "not_found" });
    expect(JSON.stringify(foreignBody)).not.toContain(outletB);

    const foreignOutlet = await metrics(restaurantA, ids.a.user, `&outletIds=${outletB}`);
    expect(foreignOutlet.status).toBe(404);
    expect(await foreignOutlet.json()).toMatchObject({
      error: "Restaurant not found.",
      code: "not_found",
    });

    const foreignBrand = await metrics(restaurantA, ids.a.user, `&brandIds=${brandB}`);
    expect(foreignBrand.status).toBe(404);
    expect(JSON.stringify(await foreignBrand.json())).not.toContain(brandB);

    const discoveries = await ownerRoutes.request(
      `/api/v1/restaurants/${restaurantA}/discoveries?credentialRef=cred-shared-z&platform=zomato`,
      { headers: { authorization: `Bearer ${ids.a.user}` } },
    );
    expect(discoveries.status).toBe(404);
  });

  it("serves single-outlet, cross-brand, brand, mixed, customer-wide, empty, and closed scopes", async () => {
    const single = await metrics(
      restaurantA,
      ids.a.user,
      `&outletIds=${outletPark}&breakdown=outlet`,
    );
    expect(single.status).toBe(200);
    const singleBody = (await single.json()) as {
      values: Array<{ key: string; value: number | null }>;
      breakdown: Array<{ outletId: string }>;
    };
    expect(singleBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(10);
    expect(singleBody.breakdown?.map((row) => row.outletId)).toEqual([outletPark]);

    const crossBrand = await metrics(
      restaurantA,
      ids.a.user,
      `&outletIds=${outletPark}&outletIds=${outletLake}&breakdown=outlet`,
    );
    expect(crossBrand.status).toBe(200);
    const crossBody = (await crossBrand.json()) as {
      values: Array<{ key: string; value: number | null }>;
    };
    expect(crossBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(15);

    const brand = await metrics(restaurantA, ids.a.user, `&brandIds=${brandPark}`);
    expect(brand.status).toBe(200);
    const brandBody = (await brand.json()) as {
      outlets: Array<{ id: string }>;
      values: Array<{ key: string; value: number | null }>;
    };
    const brandIds = brandBody.outlets.map((outlet) => outlet.id);
    expect(brandIds).toContain(outletPark);
    expect(brandIds).toContain(outletClosed);
    expect(brandIds).not.toContain(outletLake);
    expect(brandBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(12);

    const mixed = await metrics(
      restaurantA,
      ids.a.user,
      `&brandIds=${brandPark}&outletIds=${outletLake}`,
    );
    expect(mixed.status).toBe(200);
    const mixedBody = (await mixed.json()) as {
      values: Array<{ key: string; value: number | null }>;
    };
    expect(mixedBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(17);

    const all = await metrics(restaurantA, ids.a.user);
    expect(all.status).toBe(200);
    const allBody = (await all.json()) as {
      outlets: Array<{ id: string }>;
      values: Array<{ key: string; value: number | null }>;
    };
    expect(allBody.outlets.map((outlet) => outlet.id).sort()).toEqual(
      [outletLake, outletPark].sort(),
    );
    expect(allBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(15);

    const closed = await metrics(
      restaurantA,
      ids.a.user,
      `&outletIds=${outletClosed}&breakdown=outlet`,
    );
    expect(closed.status).toBe(200);
    const closedBody = (await closed.json()) as {
      values: Array<{ key: string; value: number | null }>;
    };
    expect(closedBody.values.find((value) => value.key === "delivered_orders")?.value).toBe(2);

    const emptyBrand = await adminRoutes.request(`/admin/v1/restaurants/${restaurantA}/brands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Empty Brand" }),
    });
    expect(emptyBrand.status).toBe(201);
    const emptyId = ((await emptyBrand.json()) as { brand: { id: string } }).brand.id;
    const empty = await metrics(restaurantA, ids.a.user, `&brandIds=${emptyId}`);
    expect(empty.status).toBe(200);
    const emptyBody = (await empty.json()) as {
      outlets: unknown[];
      values: Array<{ key: string; value: number | null }>;
    };
    expect(emptyBody.outlets).toEqual([]);
    const emptyValue = emptyBody.values.find((value) => value.key === "delivered_orders");
    expect(emptyValue?.value == null || emptyValue.value === 0).toBe(true);
  });

  async function metrics(restaurantId: string, user: string, extra = "") {
    return ownerRoutes.request(
      `/api/v1/restaurants/${restaurantId}/metrics?platform=zomato&from=2026-01-08&to=2026-01-09&basis=order_date&likeForLike=false&keys=delivered_orders${extra}`,
      { headers: { authorization: `Bearer ${user}` } },
    );
  }
});

function metricRow(
  restaurantId: string,
  spaceId: string,
  outletId: string,
  key: string,
  value: number,
  periodStart: Date,
  periodEnd: Date,
) {
  return {
    restaurantId,
    spaceId,
    outletId,
    platform: "zomato",
    granularity: "day",
    periodStart,
    periodEnd,
    key,
    value,
    runId: `s4-${outletId}-${key}`,
    source: "test",
    capturedAt: periodEnd,
    rowRole: "fact",
  };
}
