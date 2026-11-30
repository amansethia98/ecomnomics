import type { PrismaClient } from "./client.js";
import { RestaurantAgentError } from "./restaurant-agent.js";
import { canManageRestaurant } from "./restaurant-roles.js";
import { runAsSystem } from "./row-security.js";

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
