import { randomUUID } from "node:crypto";
import { isValidTimeZone } from "@rakazo/contracts";
import type { PrismaClient } from "./generated/prisma/client.js";
import type { OutletLinkSignals, SuggestedOutletLink } from "./outlet-link-suggest.js";
import { suggestOutletLinks } from "./outlet-link-suggest.js";
import { mintAgentToken, RestaurantAgentError } from "./restaurant-agent.js";
import { runAsSystem } from "./row-security.js";

const PLATFORM_ID_IN_USE = "This platform outlet id is already in use.";

export const OUTLET_STATUSES = ["live", "paused", "closed"] as const;
export type OutletStatus = (typeof OUTLET_STATUSES)[number];

export const PLATFORM_LOGIN_KINDS = ["password", "email_code"] as const;
export type PlatformLoginKind = (typeof PLATFORM_LOGIN_KINDS)[number];

export const PLATFORM_LOGIN_STATUSES = [
  "not_signed_in",
  "ok",
  "signed_out",
  "needs_code",
  "locked",
  "held",
] as const;
export type PlatformLoginStatus = (typeof PLATFORM_LOGIN_STATUSES)[number];

export type RestaurantPlatform = "zomato" | "swiggy";

export type DiscoverySignalInput = {
  platformOutletId: string;
  name?: string | null;
  area?: string | null;
  city?: string | null;
  fssai?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  online?: boolean | null;
};

function trimName(value: string, label: string): string {
  const name = value.trim();
  if (!name || name.length > 80) {
    throw new RestaurantAgentError("invalid_body", 400, `${label} must be 1 to 80 characters.`);
  }
  return name;
}

function trimId(value: string, label: string): string {
  const id = value.trim();
  if (!id || id.length > 64) {
    throw new RestaurantAgentError("invalid_body", 400, `${label} must be 1 to 64 characters.`);
  }
  return id;
}

async function requireRestaurant(db: PrismaClient, restaurantId: string) {
  const restaurant = await db.restaurant.findUnique({ where: { id: restaurantId } });
  if (!restaurant) throw new RestaurantAgentError("not_found", 404, "Restaurant not found");
  return restaurant;
}

export async function createBrand(
  db: PrismaClient,
  restaurantId: string,
  input: { name: string; sortOrder?: number },
) {
  const name = trimName(input.name, "Brand name");
  return runAsSystem("create restaurant brand", async () => {
    const restaurant = await requireRestaurant(db, restaurantId);
    return db.restaurantBrand.create({
      data: {
        restaurantId,
        spaceId: restaurant.spaceId,
        name,
        sortOrder: input.sortOrder ?? 0,
      },
    });
  });
}

export async function createPlatformLogin(
  db: PrismaClient,
  restaurantId: string,
  input: {
    platform: RestaurantPlatform;
    label: string;
    kind: PlatformLoginKind;
    credentialRef: string;
  },
) {
  if (input.platform !== "zomato" && input.platform !== "swiggy") {
    throw new RestaurantAgentError("invalid_body", 400, "Platform must be zomato or swiggy.");
  }
  if (input.kind !== "password" && input.kind !== "email_code") {
    throw new RestaurantAgentError(
      "invalid_body",
      400,
      "Login kind must be password or email_code.",
    );
  }
  const label = trimName(input.label, "Login label");
  const credentialRef = trimId(input.credentialRef, "credentialRef");
  return runAsSystem("create platform login", async () => {
    const restaurant = await requireRestaurant(db, restaurantId);
    const shared = await db.platformLogin.count({
      where: { credentialRef, platform: input.platform, restaurantId: { not: restaurantId } },
    });
    const created = await db.platformLogin.create({
      data: {
        restaurantId,
        spaceId: restaurant.spaceId,
        platform: input.platform,
        label,
        kind: input.kind,
        credentialRef,
        sharedAcrossCustomers: shared > 0,
        status: "not_signed_in",
      },
    });
    if (shared > 0) {
      await db.platformLogin.updateMany({
        where: { credentialRef, platform: input.platform },
        data: { sharedAcrossCustomers: true },
      });
    }
    return created;
  });
}

/** Attach this restaurant to an existing credential. No second secret is created. */
export async function attachSharedLogin(
  db: PrismaClient,
  restaurantId: string,
  input: { platform: RestaurantPlatform; credentialRef: string; label?: string },
) {
  const credentialRef = trimId(input.credentialRef, "credentialRef");
  return runAsSystem("attach shared platform login", async () => {
    const existing = await db.platformLogin.findFirst({
      where: { credentialRef, platform: input.platform, restaurantId: { not: restaurantId } },
    });
    if (!existing) {
      throw new RestaurantAgentError(
        "not_found",
        404,
        "No existing login with that credential is available to share.",
      );
    }
    return createPlatformLogin(db, restaurantId, {
      platform: input.platform,
      label: input.label ?? existing.label,
      kind: existing.kind as PlatformLoginKind,
      credentialRef,
    });
  });
}

export async function assertPlatformIdAvailable(
  db: PrismaClient,
  input: {
    platform: RestaurantPlatform;
    platformOutletId: string;
    exceptOutletId?: string;
  },
): Promise<void> {
  const platformOutletId = trimId(input.platformOutletId, "Platform outlet id");
  const field = input.platform === "zomato" ? "zomatoResId" : "swiggyRid";
  const clash = await runAsSystem("assert platform outlet id is free", () =>
    db.outlet.findFirst({
      where: {
        [field]: platformOutletId,
        status: { not: "closed" },
        ...(input.exceptOutletId ? { id: { not: input.exceptOutletId } } : {}),
      },
      select: { id: true },
    }),
  );
  if (clash) {
    throw new RestaurantAgentError("conflict", 409, PLATFORM_ID_IN_USE);
  }
}

export async function upsertOutletDiscoveries(
  db: PrismaClient,
  input: {
    credentialRef: string;
    platform: RestaurantPlatform;
    outlets: DiscoverySignalInput[];
    discoveredAt?: Date;
  },
): Promise<number> {
  const credentialRef = trimId(input.credentialRef, "credentialRef");
  if (input.platform !== "zomato" && input.platform !== "swiggy") {
    throw new RestaurantAgentError("invalid_body", 400, "Platform must be zomato or swiggy.");
  }
  const discoveredAt = input.discoveredAt ?? new Date();
  return runAsSystem("upsert outlet discoveries", async () => {
    let written = 0;
    for (const row of input.outlets) {
      const platformOutletId = trimId(row.platformOutletId, "platformOutletId");
      await db.platformOutletDiscovery.upsert({
        where: {
          credentialRef_platform_platformOutletId: {
            credentialRef,
            platform: input.platform,
            platformOutletId,
          },
        },
        update: {
          name: row.name ?? null,
          area: row.area ?? null,
          city: row.city ?? null,
          fssai: row.fssai ?? null,
          pincode: row.pincode ?? null,
          latitude: row.latitude ?? null,
          longitude: row.longitude ?? null,
          phone: row.phone ?? null,
          online: row.online ?? null,
          discoveredAt,
        },
        create: {
          credentialRef,
          platform: input.platform,
          platformOutletId,
          name: row.name ?? null,
          area: row.area ?? null,
          city: row.city ?? null,
          fssai: row.fssai ?? null,
          pincode: row.pincode ?? null,
          latitude: row.latitude ?? null,
          longitude: row.longitude ?? null,
          phone: row.phone ?? null,
          online: row.online ?? null,
          discoveredAt,
        },
      });
      written += 1;
    }
    return written;
  });
}

export async function suggestLinksForDiscoveries(
  db: PrismaClient,
  input: { zomatoCredentialRef: string; swiggyCredentialRef: string },
): Promise<SuggestedOutletLink[]> {
  return runAsSystem("suggest outlet links from discoveries", async () => {
    const [zomatoRows, swiggyRows] = await Promise.all([
      db.platformOutletDiscovery.findMany({
        where: { credentialRef: input.zomatoCredentialRef, platform: "zomato" },
      }),
      db.platformOutletDiscovery.findMany({
        where: { credentialRef: input.swiggyCredentialRef, platform: "swiggy" },
      }),
    ]);
    return suggestOutletLinks(zomatoRows.map(toSignals), swiggyRows.map(toSignals));
  });
}

function toSignals(row: {
  platformOutletId: string;
  name: string | null;
  area: string | null;
  fssai: string | null;
  pincode: string | null;
  latitude: { toString(): string } | null;
  longitude: { toString(): string } | null;
  phone: string | null;
}): OutletLinkSignals {
  return {
    platformId: row.platformOutletId,
    name: row.name,
    area: row.area,
    fssai: row.fssai,
    pincode: row.pincode,
    latitude: row.latitude == null ? null : Number(row.latitude.toString()),
    longitude: row.longitude == null ? null : Number(row.longitude.toString()),
    phone: row.phone,
  };
}

/** Manual confirm only. A suggestion never calls this on its own. */
export async function confirmOutletPlatformLink(
  db: PrismaClient,
  input: {
    restaurantId: string;
    outletId: string;
    zomatoResId?: string | null;
    swiggyRid?: string | null;
  },
) {
  return runAsSystem("confirm outlet platform link", async () => {
    const outlet = await db.outlet.findFirst({
      where: { id: input.outletId, restaurantId: input.restaurantId },
    });
    if (!outlet) throw new RestaurantAgentError("not_found", 404, "Outlet not found");
    const zomatoResId =
      input.zomatoResId == null || input.zomatoResId === ""
        ? null
        : trimId(input.zomatoResId, "Zomato restaurant id");
    const swiggyRid =
      input.swiggyRid == null || input.swiggyRid === ""
        ? null
        : trimId(input.swiggyRid, "Swiggy restaurant id");
    if (zomatoResId) {
      await assertPlatformIdAvailable(db, {
        platform: "zomato",
        platformOutletId: zomatoResId,
        exceptOutletId: outlet.id,
      });
    }
    if (swiggyRid) {
      await assertPlatformIdAvailable(db, {
        platform: "swiggy",
        platformOutletId: swiggyRid,
        exceptOutletId: outlet.id,
      });
    }
    try {
      return await db.outlet.update({
        where: { id: outlet.id },
        data: { zomatoResId, swiggyRid },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RestaurantAgentError("conflict", 409, PLATFORM_ID_IN_USE);
      }
      throw error;
    }
  });
}

export async function setOutletStatus(
  db: PrismaClient,
  input: { restaurantId: string; outletId: string; status: OutletStatus; closedOn?: Date },
) {
  if (!OUTLET_STATUSES.includes(input.status)) {
    throw new RestaurantAgentError(
      "invalid_body",
      400,
      "Outlet status must be live, paused, or closed.",
    );
  }
  return runAsSystem("set outlet status", async () => {
    const outlet = await db.outlet.findFirst({
      where: { id: input.outletId, restaurantId: input.restaurantId },
    });
    if (!outlet) throw new RestaurantAgentError("not_found", 404, "Outlet not found");
    const closedOn = input.status === "closed" ? (input.closedOn ?? new Date()) : null;
    const active = input.status !== "closed";
    return db.outlet.update({
      where: { id: outlet.id },
      data: { status: input.status, closedOn, active },
    });
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error != null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

export async function createCustomerRestaurant(
  db: PrismaClient,
  input: {
    name: string;
    timezone?: string;
    ownerEmail?: string;
    createdByUserId: string;
  },
) {
  const name = trimName(input.name, "Customer name");
  if (name.length > 60) {
    throw new RestaurantAgentError(
      "invalid_body",
      400,
      "Customer name must be 1 to 60 characters.",
    );
  }
  const timezone = input.timezone?.trim() || "Asia/Kolkata";
  if (!isValidTimeZone(timezone)) {
    throw new RestaurantAgentError("invalid_body", 400, "Unknown timezone.");
  }
  const ownerEmail = input.ownerEmail?.trim().toLowerCase() || null;
  return runAsSystem("create customer restaurant", async () => {
    const creator = await db.user.findUnique({
      where: { id: input.createdByUserId },
      select: { id: true },
    });
    if (!creator) throw new RestaurantAgentError("not_found", 404, "Admin user not found");
    const owner = ownerEmail
      ? await db.user.findFirst({
          where: { email: ownerEmail },
          select: { id: true, email: true },
        })
      : null;
    const orgId = randomUUID();
    await db.organization.create({
      data: { id: orgId, name, slug: `org-${orgId}`, createdAt: new Date() },
    });
    await db.space.create({
      data: {
        id: orgId,
        organizationId: orgId,
        name,
        isDefault: true,
        createdByUserId: input.createdByUserId,
        createdAt: new Date(),
      },
    });
    if (owner) {
      await addOwnerMembership(db, { organizationId: orgId, spaceId: orgId, userId: owner.id });
    }
    const restaurant = await db.restaurant.create({
      data: {
        organizationId: orgId,
        spaceId: orgId,
        name,
        timezone,
      },
    });
    const token = await mintAgentToken(db, restaurant.id);
    return {
      restaurant,
      token,
      ownerLinked: owner != null,
      ownerEmail,
    };
  });
}

export async function linkRestaurantOwner(
  db: PrismaClient,
  input: { restaurantId: string; email: string },
) {
  const email = input.email.trim().toLowerCase();
  return runAsSystem("link restaurant owner", async () => {
    const restaurant = await requireRestaurant(db, input.restaurantId);
    const user = await db.user.findFirst({ where: { email }, select: { id: true, email: true } });
    if (!user) {
      throw new RestaurantAgentError(
        "not_found",
        404,
        "No user with that email exists yet. Ask them to sign up, then link again.",
      );
    }
    await addOwnerMembership(db, {
      organizationId: restaurant.organizationId,
      spaceId: restaurant.spaceId,
      userId: user.id,
    });
    return { restaurantId: restaurant.id, ownerUserId: user.id, ownerEmail: user.email };
  });
}

async function addOwnerMembership(
  db: PrismaClient,
  input: { organizationId: string; spaceId: string; userId: string },
) {
  const member = await db.member.findFirst({
    where: { organizationId: input.organizationId, userId: input.userId },
    select: { id: true },
  });
  if (!member) {
    await db.member.create({
      data: {
        id: randomUUID(),
        organizationId: input.organizationId,
        userId: input.userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
  }
  const spaceMember = await db.spaceMember.findFirst({
    where: { spaceId: input.spaceId, userId: input.userId },
    select: { id: true },
  });
  if (!spaceMember) {
    await db.spaceMember.create({
      data: {
        id: randomUUID(),
        spaceId: input.spaceId,
        organizationId: input.organizationId,
        userId: input.userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
  }
}

export async function requireLoginOnRestaurant(
  db: PrismaClient,
  input: { restaurantId: string; credentialRef: string; platform: RestaurantPlatform },
) {
  const credentialRef = trimId(input.credentialRef, "credentialRef");
  const login = await runAsSystem("require platform login on restaurant", () =>
    db.platformLogin.findFirst({
      where: {
        restaurantId: input.restaurantId,
        credentialRef,
        platform: input.platform,
      },
    }),
  );
  if (!login) {
    throw new RestaurantAgentError(
      "not_found",
      404,
      "No login with that credential on this restaurant.",
    );
  }
  return login;
}

export async function listMappedOutletsForLogin(
  db: PrismaClient,
  input: { restaurantId: string; credentialRef: string; platform: RestaurantPlatform },
) {
  const login = await requireLoginOnRestaurant(db, input);
  const field = input.platform === "zomato" ? "zomatoResId" : "swiggyRid";
  const loginField = input.platform === "zomato" ? "zomatoLoginId" : "swiggyLoginId";
  const outlets = await runAsSystem("list mapped outlets for login", () =>
    db.outlet.findMany({
      where: {
        restaurantId: input.restaurantId,
        [loginField]: login.id,
        [field]: { not: null },
      },
      select: {
        id: true,
        status: true,
        zomatoResId: true,
        swiggyRid: true,
      },
      orderBy: { id: "asc" },
    }),
  );
  return {
    credentialRef: login.credentialRef,
    platform: input.platform,
    customers: [
      {
        restaurantId: input.restaurantId,
        outlets: outlets.flatMap((outlet) => {
          const platformOutletId =
            input.platform === "zomato" ? outlet.zomatoResId : outlet.swiggyRid;
          if (!platformOutletId) return [];
          const status = OUTLET_STATUSES.includes(outlet.status as OutletStatus)
            ? (outlet.status as OutletStatus)
            : "live";
          return [{ outletId: outlet.id, platformOutletId, status }];
        }),
      },
    ],
  };
}

export async function assignDiscoveredOutlet(
  db: PrismaClient,
  input: {
    restaurantId: string;
    credentialRef: string;
    platform: RestaurantPlatform;
    platformOutletId: string;
    outletId?: string;
    brandId?: string;
    name?: string;
    city?: string;
    area?: string;
  },
) {
  const platformOutletId = trimId(input.platformOutletId, "platformOutletId");
  const login = await requireLoginOnRestaurant(db, {
    restaurantId: input.restaurantId,
    credentialRef: input.credentialRef,
    platform: input.platform,
  });
  return runAsSystem("assign discovered outlet", async () => {
    const restaurant = await requireRestaurant(db, input.restaurantId);
    const discovery = await db.platformOutletDiscovery.findUnique({
      where: {
        credentialRef_platform_platformOutletId: {
          credentialRef: login.credentialRef,
          platform: input.platform,
          platformOutletId,
        },
      },
    });
    if (!discovery) throw new RestaurantAgentError("not_found", 404, "Discovery not found");
    if (input.brandId) {
      const brand = await db.restaurantBrand.findFirst({
        where: { id: input.brandId, restaurantId: input.restaurantId },
        select: { id: true },
      });
      if (!brand) throw new RestaurantAgentError("not_found", 404, "Brand not found");
    }
    await assertPlatformIdAvailable(db, {
      platform: input.platform,
      platformOutletId,
      exceptOutletId: input.outletId,
    });
    const name = trimName(
      input.name?.trim() || discovery.name || `Outlet ${platformOutletId.slice(-6)}`,
      "Outlet name",
    );
    const city = (input.city?.trim() || discovery.city || "").trim();
    if (!city) {
      throw new RestaurantAgentError("invalid_body", 400, "Add a city for this outlet.");
    }
    if (city.length > 80) {
      throw new RestaurantAgentError("invalid_body", 400, "City must be at most 80 characters.");
    }
    const area = (input.area?.trim() || discovery.area || "").trim() || null;
    const platformData =
      input.platform === "zomato"
        ? { zomatoResId: platformOutletId, zomatoLoginId: login.id }
        : { swiggyRid: platformOutletId, swiggyLoginId: login.id };
    if (input.outletId) {
      const outlet = await db.outlet.findFirst({
        where: { id: input.outletId, restaurantId: input.restaurantId },
      });
      if (!outlet) throw new RestaurantAgentError("not_found", 404, "Outlet not found");
      try {
        return await db.outlet.update({
          where: { id: outlet.id },
          data: {
            ...platformData,
            ...(input.brandId ? { brandId: input.brandId } : {}),
            ...(area && !outlet.area ? { area } : {}),
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new RestaurantAgentError("conflict", 409, PLATFORM_ID_IN_USE);
        }
        throw error;
      }
    }
    try {
      return await db.outlet.create({
        data: {
          restaurantId: restaurant.id,
          spaceId: restaurant.spaceId,
          name,
          city,
          area,
          brandId: input.brandId ?? null,
          status: "live",
          active: true,
          ...platformData,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RestaurantAgentError("conflict", 409, PLATFORM_ID_IN_USE);
      }
      throw error;
    }
  });
}

export type DiscoveryGroupRow = {
  platformOutletId: string;
  name: string | null;
  area: string | null;
  city: string | null;
  online: boolean | null;
  discoveredAt: Date;
  restaurantId?: string;
  restaurantName?: string;
  outletId?: string;
  suggestedPartnerId?: string;
};

export async function listDiscoveriesForAdmin(
  db: PrismaClient,
  input: { restaurantId: string; credentialRef: string; platform: RestaurantPlatform },
) {
  const login = await requireLoginOnRestaurant(db, input);
  return runAsSystem("list outlet discoveries for admin", async () => {
    const restaurant = await requireRestaurant(db, input.restaurantId);
    const rows = await db.platformOutletDiscovery.findMany({
      where: { credentialRef: login.credentialRef, platform: input.platform },
      orderBy: { platformOutletId: "asc" },
    });
    const field = input.platform === "zomato" ? "zomatoResId" : "swiggyRid";
    const otherPlatform: RestaurantPlatform = input.platform === "zomato" ? "swiggy" : "zomato";
    const otherField = otherPlatform === "zomato" ? "zomatoResId" : "swiggyRid";
    const mapped = await db.outlet.findMany({
      where: {
        [field]: { in: rows.map((row) => row.platformOutletId) },
        status: { not: "closed" },
      },
      select: {
        id: true,
        restaurantId: true,
        zomatoResId: true,
        swiggyRid: true,
        restaurant: { select: { name: true } },
      },
    });
    const mappedById = new Map(
      mapped.map((outlet) => [
        (input.platform === "zomato" ? outlet.zomatoResId : outlet.swiggyRid) ?? "",
        outlet,
      ]),
    );
    const here: DiscoveryGroupRow[] = [];
    const other: DiscoveryGroupRow[] = [];
    const unmatched = [];
    for (const row of rows) {
      const base = {
        platformOutletId: row.platformOutletId,
        name: row.name,
        area: row.area,
        city: row.city,
        online: row.online,
        discoveredAt: row.discoveredAt,
      };
      const hit = mappedById.get(row.platformOutletId);
      if (hit && hit.restaurantId === restaurant.id) {
        here.push({ ...base, restaurantId: hit.restaurantId, outletId: hit.id });
      } else if (hit) {
        other.push({
          ...base,
          restaurantId: hit.restaurantId,
          restaurantName: hit.restaurant.name,
        });
      } else {
        unmatched.push(row);
      }
    }
    const assignedOther = await db.outlet.findMany({
      where: {
        restaurantId: restaurant.id,
        [otherField]: { not: null },
        status: { not: "closed" },
      },
      select: { id: true, zomatoResId: true, swiggyRid: true },
    });
    const otherIds = assignedOther
      .map((outlet) => (otherPlatform === "zomato" ? outlet.zomatoResId : outlet.swiggyRid))
      .filter((id): id is string => id != null);
    const otherSignals = otherIds.length
      ? await db.platformOutletDiscovery.findMany({
          where: { platform: otherPlatform, platformOutletId: { in: otherIds } },
        })
      : [];
    const suggestions =
      unmatched.length > 0 && otherSignals.length > 0
        ? input.platform === "zomato"
          ? suggestOutletLinks(unmatched.map(toSignals), otherSignals.map(toSignals))
          : suggestOutletLinks(otherSignals.map(toSignals), unmatched.map(toSignals))
        : [];
    const suggestedById = new Map<string, string>();
    for (const suggestion of suggestions) {
      const selfId =
        input.platform === "zomato" ? suggestion.zomatoPlatformId : suggestion.swiggyPlatformId;
      const partnerId =
        input.platform === "zomato" ? suggestion.swiggyPlatformId : suggestion.zomatoPlatformId;
      suggestedById.set(selfId, partnerId);
    }
    const suggested: DiscoveryGroupRow[] = [];
    const unmapped: DiscoveryGroupRow[] = [];
    for (const row of unmatched) {
      const base = {
        platformOutletId: row.platformOutletId,
        name: row.name,
        area: row.area,
        city: row.city,
        online: row.online,
        discoveredAt: row.discoveredAt,
      };
      const partner = suggestedById.get(row.platformOutletId);
      if (partner) suggested.push({ ...base, suggestedPartnerId: partner });
      else unmapped.push(base);
    }
    return {
      credentialRef: login.credentialRef,
      platform: input.platform,
      mappedHere: here,
      mappedOther: other,
      suggested,
      unmapped,
    };
  });
}

export async function listLoginsForAdmin(db: PrismaClient, restaurantId: string) {
  return runAsSystem("list platform logins for admin", async () => {
    await requireRestaurant(db, restaurantId);
    const logins = await db.platformLogin.findMany({
      where: { restaurantId },
      orderBy: [{ platform: "asc" }, { label: "asc" }],
    });
    const refs = [
      ...new Set(logins.filter((row) => row.sharedAcrossCustomers).map((row) => row.credentialRef)),
    ];
    const peers =
      refs.length === 0
        ? []
        : await db.platformLogin.findMany({
            where: { credentialRef: { in: refs }, restaurantId: { not: restaurantId } },
            select: {
              credentialRef: true,
              restaurantId: true,
              restaurant: { select: { name: true } },
            },
          });
    const byRef = new Map<string, Array<{ restaurantId: string; restaurantName: string }>>();
    for (const peer of peers) {
      const list = byRef.get(peer.credentialRef) ?? [];
      list.push({ restaurantId: peer.restaurantId, restaurantName: peer.restaurant.name });
      byRef.set(peer.credentialRef, list);
    }
    return logins.map((login) => ({
      id: login.id,
      platform: login.platform,
      label: login.label,
      kind: login.kind,
      credentialRef: login.credentialRef,
      sharedAcrossCustomers: login.sharedAcrossCustomers,
      status: login.status,
      lastOkAt: login.lastOkAt,
      lastFailAt: login.lastFailAt,
      sharedWith: byRef.get(login.credentialRef) ?? [],
    }));
  });
}
