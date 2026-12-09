import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@rakazo/contracts";
import type { PlatformAdminStore, PrismaClient } from "@rakazo/db";
import {
  acceptSpaceInvite,
  cancelSpaceInvites,
  createDb,
  createOutlet,
  createSpaceInvite,
  createThreadEvents,
  ensureRestaurant,
  listSpaceMembers,
  removeSpaceMember,
  requireRestaurantSpaceOwner,
  runAsSystem,
  SpaceOwnerRequiredError,
} from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformAdminRoutes } from "./platform-admin-routes.js";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { handleRpcError } from "./rpc-errors.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

describePostgres("restaurant staff role and cross-tenant isolation (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const adminEmail = `admin-${suffix}@ecomnomics.test`;
  const ids = {
    ownerA: `iso-oa-${suffix}`,
    staffA: `iso-sa-${suffix}`,
    memberA: `iso-ma-${suffix}`,
    guestA: `iso-ga-${suffix}`,
    revokedA: `iso-ra-${suffix}`,
    ownerB: `iso-ob-${suffix}`,
    staffB: `iso-sb-${suffix}`,
    admin: `iso-adm-${suffix}`,
    orgA: `iso-orga-${suffix}`,
    orgB: `iso-orgb-${suffix}`,
    spaceA: `iso-spa-${suffix}`,
    spaceB: `iso-spb-${suffix}`,
    spaceGeneric: `iso-spg-${suffix}`,
  };
  const fixtureBotId = `iso-bot-${suffix}`;
  const OWN_DELIVERED_ORDERS = 41;
  const FOREIGN_DELIVERED_ORDERS = 97;
  let ownerDb: PrismaClient;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let routes: Hono;
  let rpcHandler: RPCHandler<Record<string, unknown>>;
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

    const sessions: Record<string, { userId: string; email: string; emailVerified: boolean }> = {
      [ids.ownerA]: {
        userId: ids.ownerA,
        email: `${ids.ownerA}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.staffA]: {
        userId: ids.staffA,
        email: `${ids.staffA}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.memberA]: {
        userId: ids.memberA,
        email: `${ids.memberA}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.guestA]: {
        userId: ids.guestA,
        email: `${ids.guestA}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.revokedA]: {
        userId: ids.revokedA,
        email: `${ids.revokedA}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.ownerB]: {
        userId: ids.ownerB,
        email: `${ids.ownerB}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.staffB]: {
        userId: ids.staffB,
        email: `${ids.staffB}@ecomnomics.test`,
        emailVerified: true,
      },
      [ids.admin]: { userId: ids.admin, email: adminEmail, emailVerified: true },
    };

    const ownerRoutes = restaurantOwnerRoutes({
      prisma: db,
      getSession: async (headers) => {
        const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "");
        const session = token ? sessions[token] : undefined;
        return session ? { userId: session.userId } : null;
      },
    });
    const adminStore: PlatformAdminStore = {
      async listRestaurants() {
        return [
          {
            restaurantId: "listed-from-admin",
            spaceId: "admin-space",
            name: "Admin List",
            timezone: "Asia/Kolkata",
            outlets: [],
            fetches: [],
            reports: [],
            quality: [],
            jobRuns: [],
            fetchRuns: [],
          },
        ];
      },
      async viewAsOwner(restaurantId) {
        return { restaurantId, name: "Admin View", readOnly: true as const, outlets: [] };
      },
      async readRestaurant() {
        return null;
      },
      async clearFetchHold() {
        return null;
      },
      async listLabelFindings() {
        return { findings: [] };
      },
      async readLabelFinding() {
        return null;
      },
      async approveLabelFinding() {
        return { ok: false as const, error: "not_found" };
      },
      async rejectLabelFinding() {
        return { ok: false as const, error: "not_found" };
      },
      async resolveLayoutFinding() {
        return { ok: false as const, error: "not_found" };
      },
      async listMetricLabels() {
        return { version: 1, slots: [] };
      },
      async addLabelAlias() {
        return { ok: false as const, error: "not_found" };
      },
      async retireLabelAlias() {
        return { ok: false as const, error: "not_found" };
      },
      async listUnknownLabels() {
        return { labels: [] };
      },
      async recordAudit() {
        return { ok: true as const };
      },
    };
    const adminRoutes = platformAdminRoutes({
      allowlist: [adminEmail],
      store: adminStore,
      getSession: async (headers) => {
        const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "");
        const session = token ? sessions[token] : undefined;
        return session
          ? { user: { id: session.userId, email: session.email, emailVerified: true } }
          : null;
      },
    });
    routes = new Hono();
    routes.route("/", ownerRoutes);
    routes.route("/", adminRoutes);

    await runAsSystem("staff isolation fixture", async () => {
      for (const side of [
        {
          org: ids.orgA,
          space: ids.spaceA,
          owner: ids.ownerA,
          staff: [ids.staffA, ids.revokedA],
          name: "Kitchen A",
        },
        {
          org: ids.orgB,
          space: ids.spaceB,
          owner: ids.ownerB,
          staff: [ids.staffB],
          name: "Kitchen B",
        },
      ]) {
        await ownerDb.organization.create({
          data: { id: side.org, name: side.name, slug: side.org, createdAt: new Date() },
        });
        for (const userId of [side.owner, ...side.staff]) {
          const isOwner = userId === side.owner;
          await ownerDb.user.create({
            data: {
              id: userId,
              name: userId,
              email: `${userId}@ecomnomics.test`,
              emailVerified: true,
            },
          });
          await ownerDb.member.create({
            data: {
              id: `${userId}-org`,
              organizationId: side.org,
              userId,
              role: isOwner ? "owner" : "member",
              createdAt: new Date(),
            },
          });
        }
        await ownerDb.space.create({
          data: {
            id: side.space,
            organizationId: side.org,
            name: side.name,
            createdByUserId: side.owner,
          },
        });
        for (const userId of [side.owner, ...side.staff]) {
          await ownerDb.spaceMember.create({
            data: {
              id: `${userId}-space`,
              spaceId: side.space,
              userId,
              organizationId: side.org,
              role: userId === side.owner ? "owner" : "staff",
              createdAt: new Date(),
            },
          });
        }
        const restaurant = await ensureRestaurant(ownerDb, {
          spaceId: side.space,
          name: side.name,
        });
        const outlet = await createOutlet(ownerDb, restaurant.id, {
          name: side.name,
          city: "Testcity",
        });
        if (side.org === ids.orgA) {
          restaurantA = restaurant.id;
          outletA = outlet.id;
        } else {
          restaurantB = restaurant.id;
          outletB = outlet.id;
        }
      }
      await ownerDb.user.create({
        data: { id: ids.admin, name: "Admin", email: adminEmail, emailVerified: true },
      });
      await ownerDb.metricValue.createMany({
        data: [
          {
            restaurantId: restaurantA,
            spaceId: ids.spaceA,
            outletId: outletA,
            platform: "zomato",
            granularity: "day",
            periodStart: new Date("2026-01-01T00:00:00.000Z"),
            periodEnd: new Date("2026-01-02T00:00:00.000Z"),
            key: "delivered_orders",
            value: 41,
            runId: "iso-a",
            source: "fixture",
            capturedAt: new Date(),
          },
          {
            restaurantId: restaurantB,
            spaceId: ids.spaceB,
            outletId: outletB,
            platform: "zomato",
            granularity: "day",
            periodStart: new Date("2026-01-01T00:00:00.000Z"),
            periodEnd: new Date("2026-01-02T00:00:00.000Z"),
            key: "delivered_orders",
            value: 97,
            runId: "iso-b",
            source: "fixture",
            capturedAt: new Date(),
          },
        ],
      });

      for (const [userId, role] of [
        [ids.memberA, "member"],
        [ids.guestA, "guest"],
      ] as const) {
        await ownerDb.user.create({
          data: {
            id: userId,
            name: userId,
            email: `${userId}@ecomnomics.test`,
            emailVerified: true,
          },
        });
        await ownerDb.member.create({
          data: {
            id: `${userId}-org`,
            organizationId: ids.orgA,
            userId,
            role: "member",
            createdAt: new Date(),
          },
        });
        await ownerDb.spaceMember.create({
          data: {
            id: `${userId}-space`,
            spaceId: ids.spaceA,
            userId,
            organizationId: ids.orgA,
            role,
            createdAt: new Date(),
          },
        });
      }
      await ownerDb.bot.create({
        data: {
          id: fixtureBotId,
          spaceId: ids.spaceA,
          userId: ids.ownerA,
          name: "Kitchen bot",
          color: "blue",
        },
      });
      await ownerDb.thread.create({
        data: {
          spaceId: ids.spaceA,
          userId: ids.ownerA,
          botId: fixtureBotId,
        },
      });
      await ownerDb.space.create({
        data: {
          id: ids.spaceGeneric,
          organizationId: ids.orgA,
          name: "Generic desk",
          isDefault: false,
          createdByUserId: ids.ownerA,
        },
      });
      await ownerDb.spaceMember.create({
        data: {
          id: `${ids.ownerA}-generic-space`,
          spaceId: ids.spaceGeneric,
          userId: ids.ownerA,
          organizationId: ids.orgA,
          role: "owner",
          createdAt: new Date(),
        },
      });
      await ownerDb.spaceMember.create({
        data: {
          id: `${ids.memberA}-generic-space`,
          spaceId: ids.spaceGeneric,
          userId: ids.memberA,
          organizationId: ids.orgA,
          role: "member",
          createdAt: new Date(),
        },
      });
    });

    rpcHandler = new RPCHandler(
      createRouter({
        prisma: db,
        billing: { syncSeats: async () => undefined },
        jobs: { cancel: async () => undefined, enqueue: async () => undefined },
        events: { ...createThreadEvents(db), notify: async () => undefined },
        env: {
          agentRuntime: "scripted",
          defaultProvider: "fake",
          defaultModel: "fake-model",
          webOrigin: "https://app.example.test",
          screenProxySecret: "fake-test-secret",
          sandboxProvider: "fake",
        },
        dataDir: `/tmp/rakazo-staff-isolation-${suffix}`,
      } as unknown as RouterDeps),
      {
        clientInterceptors: [
          onError((error, { path, signal }) => handleRpcError(error, path, signal)),
        ],
      },
    );
  });

  afterAll(async () => {
    await runAsSystem("staff isolation cleanup", async () => {
      await ownerDb.organization.deleteMany({ where: { id: { in: [ids.orgA, ids.orgB] } } });
      await ownerDb.user.deleteMany({
        where: {
          id: { startsWith: "iso-" },
        },
      });
    });
    await stop();
  });

  async function call(
    method: string,
    path: string,
    user: string,
    body?: unknown,
  ): Promise<{ status: number; text: string; json: unknown }> {
    const headers: Record<string, string> = { authorization: `Bearer ${user}` };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const response = await routes.request(path, init);
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, text, json };
  }

  function actorFor(userId: string, spaceId: string): Actor {
    return {
      userId,
      spaceId,
      email: `${userId}@ecomnomics.test`,
      isDeploymentOwner: false,
    };
  }

  async function rpc(userId: string, spaceId: string, path: string, input: unknown) {
    const { response } = await rpcHandler.handle(
      new Request(`http://127.0.0.1/rpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor: actorFor(userId, spaceId) } },
    );
    if (!response) throw new Error(`no response for ${path}`);
    const text = await response.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    const json =
      body && typeof body === "object" && "json" in body ? (body as { json: unknown }).json : body;
    return { status: response.status, text, json };
  }

  // Metric 41/97 must be compared as parsed values: user ids embed Date.now() and can contain those digits.
  function deliveredOrderValues(json: unknown): number[] {
    const values = (json as { values?: Array<{ key?: string; value?: unknown }> } | null)?.values;
    if (!Array.isArray(values)) return [];
    return values.filter((row) => row.key === "delivered_orders").map((row) => Number(row.value));
  }

  function expectOwnRestaurantMetrics(result: { status: number; json: unknown; text: string }) {
    expect(result.status).toBe(200);
    expect(deliveredOrderValues(result.json)).toContain(OWN_DELIVERED_ORDERS);
    expect(deliveredOrderValues(result.json)).not.toContain(FOREIGN_DELIVERED_ORDERS);
    expect(result.text).not.toContain("Kitchen B");
    expect(result.text).not.toContain(restaurantB);
  }

  function expectNoForeignRestaurant(result: { status: number; text: string }) {
    expect(result.status).toBe(200);
    expect(result.text).not.toContain("Kitchen B");
    expect(result.text).not.toContain(restaurantB);
    expect(result.text).not.toContain(outletB);
  }

  const metrics = (id: string) =>
    `/api/v1/restaurants/${id}/metrics?platform=all&from=2026-01-01&to=2026-01-02&basis=order_date&keys=delivered_orders`;
  const payments = (id: string) => `/api/v1/restaurants/${id}/payments`;
  const profile = (id: string) => `/api/v1/restaurants/${id}/profile`;
  const documents = (id: string) => `/api/v1/restaurants/${id}/documents`;
  const opsFeed = (id: string) => `/api/v1/restaurants/${id}/ops/feed`;
  const opsAlerts = (id: string) => `/api/v1/restaurants/${id}/ops/alerts`;
  const menu = (id: string) => `/api/v1/restaurants/${id}/menu`;
  const ratings = (id: string) => `/api/v1/restaurants/${id}/ratings`;
  const dismiss = (id: string) => `/api/v1/restaurants/${id}/ops/alerts/alert-1/dismiss`;
  const propose = (id: string) => `/api/v1/restaurants/${id}/ops/alerts/alert-1/propose-action`;

  function expectBlocked(result: { status: number; text: string }, allowed: number[]) {
    expect(allowed).toContain(result.status);
    expect(result.text).not.toContain("Kitchen B");
    expect(result.text).not.toContain(restaurantB);
    expect(result.text).not.toContain(outletB);
  }

  async function inspectBot(id: string) {
    return runAsSystem("staff isolation inspect bot", () =>
      ownerDb.bot.findUniqueOrThrow({ where: { id } }),
    );
  }

  async function expectViewOnlyBotMutations(userId: string) {
    const created = await rpc(userId, ids.spaceA, "bots/create", {
      name: "Staff should not create",
    });
    expect(created.status).toBe(403);
    expect(
      await runAsSystem("staff isolation count blocked bots", () =>
        ownerDb.bot.count({ where: { spaceId: ids.spaceA, name: "Staff should not create" } }),
      ),
    ).toBe(0);

    const updated = await rpc(userId, ids.spaceA, "bots/update", {
      botId: fixtureBotId,
      name: "Hijacked kitchen bot",
    });
    expect(updated.status).toBe(403);
    const afterUpdate = await inspectBot(fixtureBotId);
    expect(afterUpdate.name).toBe("Kitchen bot");
    expect(afterUpdate.archivedAt).toBeNull();

    const archived = await rpc(userId, ids.spaceA, "bots/archive", { botId: fixtureBotId });
    expect(archived.status).toBe(403);
    const afterArchive = await inspectBot(fixtureBotId);
    expect(afterArchive.archivedAt).toBeNull();
  }

  it("lets staff and owners read their restaurant and blocks every cross-tenant path", async () => {
    const staffRead = await call("GET", metrics(restaurantA), ids.staffA);
    expectOwnRestaurantMetrics(staffRead);

    const staffPayments = await call("GET", payments(restaurantA), ids.staffA);
    expect(staffPayments.status).toBe(200);

    const staffProfile = await call("GET", profile(restaurantA), ids.staffA);
    expect(staffProfile.status).toBe(200);
    expect(staffProfile.text).toContain("Kitchen A");
    expect(staffProfile.text).toContain(outletA);

    const staffDocs = await call("GET", documents(restaurantA), ids.staffA);
    expect(staffDocs.status).toBe(200);

    const ownerRead = await call("GET", metrics(restaurantA), ids.ownerA);
    expectOwnRestaurantMetrics(ownerRead);

    for (const user of [ids.ownerA, ids.staffA]) {
      for (const path of [
        metrics(restaurantB),
        payments(restaurantB),
        profile(restaurantB),
        documents(restaurantB),
        opsFeed(restaurantB),
        opsAlerts(restaurantB),
        menu(restaurantB),
        ratings(restaurantB),
      ]) {
        expectBlocked(await call("GET", path, user), [403, 404]);
      }
      expectBlocked(
        await call("PATCH", profile(restaurantB), user, { restaurantName: "Should Not Stick" }),
        [403, 404],
      );
      expectBlocked(
        await call("PATCH", documents(restaurantB), user, {
          reference: "X",
          expiresOn: null,
          gstin: null,
        }),
        [403, 404],
      );
    }

    const listA = await call("GET", "/api/v1/restaurants", ids.staffA);
    expect(listA.status).toBe(200);
    expect(listA.text).toContain(restaurantA);
    expect(listA.text).not.toContain(restaurantB);
  });

  it("stops staff from inviting, revoking, or changing settings, while owners can manage their own restaurant", async () => {
    const staffPatch = await call("PATCH", profile(restaurantA), ids.staffA, {
      restaurantName: "Staff Should Not Rename",
    });
    expect(staffPatch.status).toBe(403);
    expect(staffPatch.text).not.toContain("Staff Should Not Rename");

    const staffLicence = await call("PATCH", documents(restaurantA), ids.staffA, {
      reference: "STAFF",
      expiresOn: null,
      gstin: null,
    });
    expect(staffLicence.status).toBe(403);

    const staffSnooze = await call(
      "POST",
      `/api/v1/restaurants/${restaurantA}/ops/alerts/alert-1/snooze`,
      ids.staffA,
      {
        days: 1,
      },
    );
    expect(staffSnooze.status).toBe(403);

    const staffDismiss = await call("POST", dismiss(restaurantA), ids.staffA);
    expect(staffDismiss.status).toBe(403);
    const staffPropose = await call("POST", propose(restaurantA), ids.staffA);
    expect(staffPropose.status).toBe(403);

    await expect(
      requireRestaurantSpaceOwner(ownerDb, { userId: ids.staffA, spaceId: ids.spaceA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);
    await requireRestaurantSpaceOwner(ownerDb, { userId: ids.ownerA, spaceId: ids.spaceA });

    await expect(
      createSpaceInvite(ownerDb, { spaceId: ids.spaceA, userId: ids.staffA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);
    await expect(
      cancelSpaceInvites(ownerDb, { spaceId: ids.spaceA, userId: ids.staffA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);
    await expect(
      removeSpaceMember(ownerDb, {
        spaceId: ids.spaceA,
        userId: ids.staffA,
        memberUserId: ids.revokedA,
      }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);

    const members = await listSpaceMembers(ownerDb, { spaceId: ids.spaceA, userId: ids.staffA });
    expect(members.canManage).toBe(false);
    expect(members.members.some((row) => row.userId === ids.staffA && row.role === "staff")).toBe(
      true,
    );
    expect(members.members.some((row) => row.userId === ids.ownerA && row.role === "owner")).toBe(
      true,
    );

    const ownerPatch = await call("PATCH", profile(restaurantA), ids.ownerA, {
      restaurantName: "Kitchen A",
    });
    expect(ownerPatch.status).toBe(200);

    const invite = await createSpaceInvite(ownerDb, { spaceId: ids.spaceA, userId: ids.ownerA });
    expect(invite.token.length).toBeGreaterThan(8);
    const joiner = `iso-join-${suffix}`;
    await runAsSystem("staff invite accept fixture", async () => {
      await ownerDb.user.create({
        data: {
          id: joiner,
          name: joiner,
          email: `${joiner}@ecomnomics.test`,
          emailVerified: true,
        },
      });
    });
    await acceptSpaceInvite(ownerDb, { token: invite.token, userId: joiner });
    const afterJoin = await listSpaceMembers(ownerDb, { spaceId: ids.spaceA, userId: ids.ownerA });
    expect(afterJoin.members.some((row) => row.userId === joiner && row.role === "staff")).toBe(
      true,
    );
    await cancelSpaceInvites(ownerDb, { spaceId: ids.spaceA, userId: ids.ownerA });

    await expect(
      createSpaceInvite(ownerDb, { spaceId: ids.spaceB, userId: ids.ownerA }),
    ).rejects.toThrow();
    await expect(
      removeSpaceMember(ownerDb, {
        spaceId: ids.spaceB,
        userId: ids.ownerA,
        memberUserId: ids.staffB,
      }),
    ).rejects.toThrow();
  });

  it("forbids restaurant owners and staff from admin routes, and keeps platform admins", async () => {
    for (const user of [ids.ownerA, ids.staffA, ids.ownerB]) {
      const denied = await call("GET", "/admin/v1/restaurants", user);
      expect(denied.status).toBe(403);
      expect(denied.text).not.toContain("listed-from-admin");
      expect(denied.text).not.toContain(restaurantA);
    }
    const allowed = await call("GET", "/admin/v1/restaurants", ids.admin);
    expect(allowed.status).toBe(200);
    expect(allowed.text).toContain("listed-from-admin");
  });

  it("treats the legacy member role as view-only and blocks writes and bot archive", async () => {
    const memberMetrics = await call("GET", metrics(restaurantA), ids.memberA);
    expectOwnRestaurantMetrics(memberMetrics);
    for (const result of [
      await call("GET", payments(restaurantA), ids.memberA),
      await call("GET", profile(restaurantA), ids.memberA),
      await call("GET", documents(restaurantA), ids.memberA),
      await call("GET", opsFeed(restaurantA), ids.memberA),
      await call("GET", opsAlerts(restaurantA), ids.memberA),
      await call("GET", menu(restaurantA), ids.memberA),
      await call("GET", ratings(restaurantA), ids.memberA),
    ]) {
      expectNoForeignRestaurant(result);
    }

    const list = await call("GET", "/api/v1/restaurants", ids.memberA);
    expect(list.status).toBe(200);
    expect(list.text).toContain(restaurantA);
    expect(list.text).not.toContain(restaurantB);

    expect(
      (await call("PATCH", profile(restaurantA), ids.memberA, { restaurantName: "Member Rename" }))
        .status,
    ).toBe(403);
    expect(
      (
        await call("PATCH", documents(restaurantA), ids.memberA, {
          reference: "MEMBER",
          expiresOn: null,
          gstin: null,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          "POST",
          `/api/v1/restaurants/${restaurantA}/ops/alerts/alert-1/snooze`,
          ids.memberA,
          { days: 1 },
        )
      ).status,
    ).toBe(403);
    expect((await call("POST", dismiss(restaurantA), ids.memberA)).status).toBe(403);
    expect((await call("POST", propose(restaurantA), ids.memberA)).status).toBe(403);

    await expect(
      requireRestaurantSpaceOwner(ownerDb, { userId: ids.memberA, spaceId: ids.spaceA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);
    await expect(
      createSpaceInvite(ownerDb, { spaceId: ids.spaceA, userId: ids.memberA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);

    await expectViewOnlyBotMutations(ids.memberA);
  });

  it("rejects a guest on restaurant read routes with 403", async () => {
    for (const path of [
      metrics(restaurantA),
      payments(restaurantA),
      profile(restaurantA),
      documents(restaurantA),
      opsFeed(restaurantA),
      opsAlerts(restaurantA),
      menu(restaurantA),
      ratings(restaurantA),
    ]) {
      const result = await call("GET", path, ids.guestA);
      expect(result.status).toBe(403);
      expect(result.text).not.toContain("Kitchen A");
      expect(result.text).not.toContain(restaurantA);
    }
    const listed = await call("GET", "/api/v1/restaurants", ids.guestA);
    expect(listed.status).toBe(200);
    expect(listed.text).not.toContain(restaurantA);
    expect(listed.text).not.toContain("Kitchen A");
    await expect(
      requireRestaurantSpaceOwner(ownerDb, { userId: ids.guestA, spaceId: ids.spaceA }),
    ).rejects.toBeInstanceOf(SpaceOwnerRequiredError);
  });

  it("revokes access immediately after a member is removed", async () => {
    const before = await call("GET", metrics(restaurantA), ids.revokedA);
    expectOwnRestaurantMetrics(before);

    await removeSpaceMember(ownerDb, {
      spaceId: ids.spaceA,
      userId: ids.ownerA,
      memberUserId: ids.revokedA,
    });

    const after = await call("GET", metrics(restaurantA), ids.revokedA);
    expectBlocked(after, [403, 404]);
    const listed = await call("GET", "/api/v1/restaurants", ids.revokedA);
    expect(listed.status).toBe(200);
    expect(listed.text).not.toContain(restaurantA);
    expect(listed.text).not.toContain("Kitchen A");
  });

  it("treats staff as view-only and blocks bot create, edit, and archive", async () => {
    await expectViewOnlyBotMutations(ids.staffA);
  });

  it("lets a restaurant owner create, edit, and archive a bot", async () => {
    const created = await rpc(ids.ownerA, ids.spaceA, "bots/create", {
      name: "Owner kitchen bot",
      title: "",
      description: "",
      instructions: "Keep the kitchen running.",
      notifyOnFinish: false,
    });
    expect(created.status, created.text).toBe(200);
    const botId = (created.json as { id?: string }).id;
    const stored = await runAsSystem("staff isolation find owner bot", () =>
      ownerDb.bot.findFirst({
        where: { spaceId: ids.spaceA, name: "Owner kitchen bot" },
        include: { thread: true },
      }),
    );
    expect(stored, created.text).toBeTruthy();
    expect(botId).toBe(stored!.id);
    expect(stored!.thread).toBeTruthy();

    const updated = await rpc(ids.ownerA, ids.spaceA, "bots/update", {
      botId: stored!.id,
      name: "Owner kitchen bot renamed",
    });
    expect(updated.status, updated.text).toBe(200);
    expect((updated.json as { name: string }).name).toBe("Owner kitchen bot renamed");
    const afterUpdate = await inspectBot(stored!.id);
    expect(afterUpdate.name).toBe("Owner kitchen bot renamed");

    const archived = await rpc(ids.ownerA, ids.spaceA, "bots/archive", { botId: stored!.id });
    expect(archived.status, archived.text).toBe(200);
    const afterArchive = await inspectBot(stored!.id);
    expect(afterArchive.archivedAt).not.toBeNull();
  });

  it("still lets a member create a bot in a generic space", async () => {
    const created = await rpc(ids.memberA, ids.spaceGeneric, "bots/create", {
      name: "Generic member bot",
    });
    expect(created.status, created.text).toBe(200);
    const botId = (created.json as { id: string }).id;
    const stored = await inspectBot(botId);
    expect(stored.spaceId).toBe(ids.spaceGeneric);
    expect(stored.name).toBe("Generic member bot");
  });
});
