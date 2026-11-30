import type { PrismaClient } from "./client.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { canManageRestaurant, canViewRestaurant } from "./restaurant-roles.js";
import { runAsSystem } from "./row-security.js";
import { SpaceOwnerRequiredError } from "./space-members.js";

export interface RestaurantMembership {
  restaurantId: string;
  spaceId: string;
  role: string;
}

export async function restaurantMembership(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
): Promise<RestaurantMembership | null> {
  const restaurant = await runAsSystem("restaurant membership", () =>
    db.restaurant.findFirst({
      where: {
        id: restaurantId,
        space: { deletingAt: null, memberships: { some: { userId } } },
      },
      select: {
        id: true,
        spaceId: true,
        space: {
          select: { memberships: { where: { userId }, select: { role: true }, take: 1 } },
        },
      },
    }),
  );
  const role = restaurant?.space.memberships[0]?.role;
  if (!restaurant || !role) return null;
  return { restaurantId: restaurant.id, spaceId: restaurant.spaceId, role };
}

export async function requireRestaurantMembership(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
): Promise<RestaurantMembership> {
  const membership = await restaurantMembership(db, userId, restaurantId);
  if (!membership) throw new RestaurantAgentError("not_found", 404, "Restaurant not found.");
  return membership;
}

export async function requireRestaurantOwner(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
): Promise<RestaurantMembership> {
  const membership = await requireRestaurantMembership(db, userId, restaurantId);
  if (!canManageRestaurant(membership.role)) {
    throw new RestaurantAgentError("forbidden", 403, "Only an owner can change this restaurant.");
  }
  return membership;
}

export async function requireRestaurantViewer(
  db: PrismaClient,
  userId: string,
  restaurantId: string,
): Promise<RestaurantMembership> {
  const membership = await requireRestaurantMembership(db, userId, restaurantId);
  if (!canViewRestaurant(membership.role)) {
    throw new RestaurantAgentError(
      "forbidden",
      403,
      "Only an owner or staff member can view this restaurant.",
    );
  }
  return membership;
}

/**
 * In a restaurant space, only an owner may archive or mutate bots and other
 * space-level settings. Generic spaces are left to their existing rules.
 */
export async function requireRestaurantSpaceOwner(
  db: PrismaClient,
  actor: { userId: string; spaceId: string },
): Promise<void> {
  // A client without the restaurant model is not a restaurant space.
  if (typeof db.restaurant?.findFirst !== "function") return;
  const restaurant = await runAsSystem("restaurant space mutation", () =>
    db.restaurant.findFirst({
      where: { spaceId: actor.spaceId, space: { deletingAt: null } },
      select: { id: true },
    }),
  );
  if (!restaurant) return;
  const membership = await runAsSystem("restaurant space owner", () =>
    db.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
      select: { role: true },
    }),
  );
  if (!membership || !canManageRestaurant(membership.role)) {
    throw new SpaceOwnerRequiredError();
  }
}
