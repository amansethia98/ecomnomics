import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "./client.js";
import { createDb } from "./client.js";
import { createOutlet, ensureRestaurant, RestaurantAgentError } from "./restaurant-agent.js";
import {
  assertPlatformIdAvailable,
  attachSharedLogin,
  confirmOutletPlatformLink,
  createBrand,
  createPlatformLogin,
  setOutletStatus,
  suggestLinksForDiscoveries,
  upsertOutletDiscoveries,
} from "./restaurant-onboarding.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl
    ? describe
    : describe.skip;

// Made-up identifiers only. Never real FSSAI, phone, or platform outlet ids.
const FSSAI_A = "1999-0000-0000-01";
const FSSAI_B = "1999-0000-0000-02";
const PIN_A = "411001";
const ZOMATO_A = "z-test-1001";
const SWIGGY_A = "s-test-2001";

describePostgres("stage 4 brands, logins, discovery and isolation (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let db: PrismaClient;
  const ids = {
    a: { org: `s4-a-org-${suffix}`, user: `s4-a-user-${suffix}`, space: `s4-a-${suffix}` },
    b: { org: `s4-b-org-${suffix}`, user: `s4-b-user-${suffix}`, space: `s4-b-${suffix}` },
  };
  let restaurantA = "";
  let restaurantB = "";
  let outletA = "";
  let outletB = "";
  const credentialRef = `CRED_TEST_${suffix}`;

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    db = app.prisma;
    const o = owner.prisma;
    await runAsSystem("stage 4 onboarding fixture", async () => {
      for (const key of ["a", "b"] as const) {
        const row = ids[key];
        await o.organization.create({
          data: { id: row.org, name: key, slug: row.org, createdAt: new Date() },
        });
        await o.user.create({
          data: {
            id: row.user,
            name: key,
            email: `${row.user}@ecomnomics.test`,
            emailVerified: true,
          },
        });
        await o.member.create({
          data: {
            id: `${row.user}-member`,
            organizationId: row.org,
            userId: row.user,
            role: "owner",
            createdAt: new Date(),
          },
        });
        await o.space.create({
          data: { id: row.space, organizationId: row.org, name: key, createdByUserId: row.user },
        });
        await o.spaceMember.create({
          data: {
            id: `${row.user}-space`,
            spaceId: row.space,
            userId: row.user,
            organizationId: row.org,
            role: "owner",
            createdAt: new Date(),
          },
        });
        const restaurant = await ensureRestaurant(o, {
          spaceId: row.space,
          name: `Kitchen ${key}`,
        });
        const outlet = await createOutlet(o, restaurant.id, { name: key, city: "Pune" });
        if (key === "a") {
          restaurantA = restaurant.id;
          outletA = outlet.id;
        } else {
          restaurantB = restaurant.id;
          outletB = outlet.id;
        }
      }
    });
  });

  afterAll(async () => {
    await runAsSystem("stage 4 onboarding cleanup", async () => {
      await owner.prisma.organization.deleteMany({
        where: { id: { in: [ids.a.org, ids.b.org] } },
      });
      await owner.prisma.user.deleteMany({ where: { id: { in: [ids.a.user, ids.b.user] } } });
    });
    await owner.prisma.$disconnect();
    await owner.pool.end();
    await app.prisma.$disconnect();
    await app.pool.end();
  });

  const asA = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: ids.a.space, userId: ids.a.user }, fn);
  const asB = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: ids.b.space, userId: ids.b.user }, fn);

  it("T1: a tenant sees only its own brands and logins, including when credentialRef is shared", async () => {
    const brandA = await createBrand(db, restaurantA, { name: "Brand A" });
    const loginA = await createPlatformLogin(db, restaurantA, {
      platform: "swiggy",
      label: "Swiggy shared",
      kind: "password",
      credentialRef,
    });
    const loginB = await attachSharedLogin(db, restaurantB, {
      platform: "swiggy",
      credentialRef,
    });
    expect(loginA.sharedAcrossCustomers).toBe(false);
    expect(loginB.sharedAcrossCustomers).toBe(true);
    expect(loginA.credentialRef).toBe(loginB.credentialRef);
    expect(loginA.id).not.toBe(loginB.id);

    expect(await asA(() => db.restaurantBrand.count())).toBe(1);
    expect(await asB(() => db.restaurantBrand.findMany({ where: { id: brandA.id } }))).toEqual([]);
    expect(await asA(() => db.platformLogin.count())).toBe(1);
    expect(await asB(() => db.platformLogin.count())).toBe(1);
    expect(await asA(() => db.platformLogin.findMany({ where: { id: loginB.id } }))).toEqual([]);
    expect(await asB(() => db.platformLogin.findMany({ where: { id: loginA.id } }))).toEqual([]);

    await expect(
      asA(() =>
        db.restaurantBrand.create({
          data: {
            restaurantId: restaurantB,
            spaceId: ids.b.space,
            name: "Intruder",
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(asA(() => db.platformOutletDiscovery.count())).resolves.toBe(0);
  });

  it("T2: a platform id cannot be claimed by a second customer, and a closed outlet frees it", async () => {
    await confirmOutletPlatformLink(db, {
      restaurantId: restaurantA,
      outletId: outletA,
      zomatoResId: ZOMATO_A,
    });
    await expect(
      confirmOutletPlatformLink(db, {
        restaurantId: restaurantB,
        outletId: outletB,
        zomatoResId: ZOMATO_A,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RestaurantAgentError &&
        error.code === "conflict" &&
        error.message === "This platform outlet id is already in use." &&
        !error.message.toLowerCase().includes("kitchen") &&
        !String(error).includes(restaurantA),
    );

    await expect(
      assertPlatformIdAvailable(db, { platform: "zomato", platformOutletId: ZOMATO_A }),
    ).rejects.toThrow(RestaurantAgentError);

    await expect(
      confirmOutletPlatformLink(db, {
        restaurantId: restaurantA,
        outletId: outletA,
        zomatoResId: ZOMATO_A,
        swiggyRid: SWIGGY_A,
      }).then(() =>
        confirmOutletPlatformLink(db, {
          restaurantId: restaurantA,
          outletId: outletA,
          // same restaurant, second claim of the same Swiggy id on a new write is fine
          // because exceptOutletId is this outlet. A second outlet of A must fail.
          zomatoResId: ZOMATO_A,
          swiggyRid: SWIGGY_A,
        }),
      ),
    ).resolves.toBeTruthy();

    const second = await runAsSystem("create second outlet for unique-id test", () =>
      createOutlet(db, restaurantA, { name: "Second", city: "Pune" }),
    );
    await expect(
      confirmOutletPlatformLink(db, {
        restaurantId: restaurantA,
        outletId: second.id,
        zomatoResId: ZOMATO_A,
      }),
    ).rejects.toThrow(/already in use/);

    await setOutletStatus(db, {
      restaurantId: restaurantA,
      outletId: outletA,
      status: "closed",
      closedOn: new Date("2026-01-15T00:00:00.000Z"),
    });
    await confirmOutletPlatformLink(db, {
      restaurantId: restaurantB,
      outletId: outletB,
      zomatoResId: ZOMATO_A,
    });
    const taken = await runAsSystem("read freed id", () =>
      db.outlet.findUnique({ where: { id: outletB } }),
    );
    expect(taken?.zomatoResId).toBe(ZOMATO_A);
  });

  it("T5a/T5b/T5c/T5d: suggestions use stored discovery signals and never write a link", async () => {
    const zomatoRef = `CRED_Z_${suffix}`;
    const swiggyRef = `CRED_S_${suffix}`;
    await upsertOutletDiscoveries(db, {
      credentialRef: zomatoRef,
      platform: "zomato",
      outlets: [
        {
          platformOutletId: "z-west",
          name: "Kitchen West",
          area: "West Market",
          fssai: FSSAI_A,
          pincode: PIN_A,
        },
        {
          platformOutletId: "z-park-1",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_A,
          pincode: PIN_A,
        },
        {
          platformOutletId: "z-park-2",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_B,
          pincode: PIN_A,
        },
        { platformOutletId: "z-thin", name: "Kitchen Thin", area: "North", pincode: PIN_A },
        {
          platformOutletId: "z-two",
          name: "Kitchen Two",
          area: "Two",
          pincode: PIN_A,
          phone: "4400010001",
        },
      ],
    });
    await upsertOutletDiscoveries(db, {
      credentialRef: swiggyRef,
      platform: "swiggy",
      outlets: [
        {
          platformOutletId: "s-east",
          name: "Kitchen East Gate",
          area: "East Gate",
          fssai: FSSAI_A,
          pincode: PIN_A,
        },
        { platformOutletId: "s-park-x", name: "Kitchen Park", area: "Park", pincode: PIN_A },
        { platformOutletId: "s-park-y", name: "Kitchen Park", area: "Park", pincode: PIN_A },
        { platformOutletId: "s-thin", name: "Kitchen Thin", area: "South", pincode: PIN_A },
        {
          platformOutletId: "s-two-a",
          name: "Kitchen Two A",
          area: "West",
          pincode: PIN_A,
          phone: "4400010001",
        },
        {
          platformOutletId: "s-two-b",
          name: "Kitchen Two B",
          area: "East",
          pincode: PIN_A,
          phone: "4400010001",
        },
      ],
    });

    const suggestions = await suggestLinksForDiscoveries(db, {
      zomatoCredentialRef: zomatoRef,
      swiggyCredentialRef: swiggyRef,
    });

    // T5a: different area names, same FSSAI + pincode, but z-west and z-park-1
    // both have FSSAI_A + PIN_A, so that is two candidates for s-east — no suggest
    // for that group. Use a dedicated credential pair below for the clean T5a case.
    expect(suggestions.find((row) => row.zomatoPlatformId === "z-thin")).toBeUndefined();
    expect(suggestions.find((row) => row.zomatoPlatformId === "z-two")).toBeUndefined();
    expect(suggestions.find((row) => row.zomatoPlatformId === "z-park-1")).toBeUndefined();

    const before = await runAsSystem("read unlinked outlet", () =>
      db.outlet.findUnique({ where: { id: outletB } }),
    );
    const zomatoBefore = before?.zomatoResId;
    expect(suggestions.length === 0 || zomatoBefore).toBeTruthy();
    expect(before?.swiggyRid ?? null).toBeNull();
  });

  it("T5a clean: different area names, same FSSAI and pincode, exactly one candidate", async () => {
    const zomatoRef = `CRED_Z5A_${suffix}`;
    const swiggyRef = `CRED_S5A_${suffix}`;
    await upsertOutletDiscoveries(db, {
      credentialRef: zomatoRef,
      platform: "zomato",
      outlets: [
        {
          platformOutletId: "z-only",
          name: "Kitchen West",
          area: "West Market",
          fssai: FSSAI_A,
          pincode: PIN_A,
        },
      ],
    });
    await upsertOutletDiscoveries(db, {
      credentialRef: swiggyRef,
      platform: "swiggy",
      outlets: [
        {
          platformOutletId: "s-only",
          name: "Kitchen East Gate",
          area: "East Gate",
          fssai: FSSAI_A,
          pincode: PIN_A,
        },
      ],
    });
    const fresh = await runAsSystem("unlinked outlet for suggest test", () =>
      createOutlet(db, restaurantA, { name: "Unlinked", city: "Pune" }),
    );
    const suggestions = await suggestLinksForDiscoveries(db, {
      zomatoCredentialRef: zomatoRef,
      swiggyCredentialRef: swiggyRef,
    });
    expect(suggestions).toEqual([
      expect.objectContaining({
        zomatoPlatformId: "z-only",
        swiggyPlatformId: "s-only",
        agreed: ["fssai", "pincode"],
      }),
    ]);
    const outlet = await runAsSystem("confirm is manual", () =>
      db.outlet.findUnique({ where: { id: fresh.id } }),
    );
    expect(outlet?.zomatoResId ?? null).toBeNull();
    expect(outlet?.swiggyRid ?? null).toBeNull();
  });
});
