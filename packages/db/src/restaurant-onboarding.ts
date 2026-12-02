import type { PrismaClient } from "./generated/prisma/client.js";
import type { OutletLinkSignals, SuggestedOutletLink } from "./outlet-link-suggest.js";
import { suggestOutletLinks } from "./outlet-link-suggest.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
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
