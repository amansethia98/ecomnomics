import { isOwnerRole } from "./billing.js";

/** View-only restaurant role. Stored on SpaceMember when a restaurant space invite is accepted. */
export const RESTAURANT_STAFF_ROLE = "staff" as const;

/** Legacy SpaceMember role; treated as staff for restaurant permissions. */
export const RESTAURANT_MEMBER_ROLE = "member" as const;

function tokens(role: string): string[] {
  return role
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

/** True when the membership includes owner (Better Auth may store a comma-separated list). */
export function isRestaurantOwnerRole(role: string): boolean {
  return isOwnerRole(role);
}

/** True for the staff role and the legacy member role. */
export function isRestaurantStaffRole(role: string): boolean {
  const values = tokens(role);
  return values.includes(RESTAURANT_STAFF_ROLE) || values.includes(RESTAURANT_MEMBER_ROLE);
}

/** Owners may invite, revoke, and change restaurant or outlet settings. */
export function canManageRestaurant(role: string): boolean {
  return isRestaurantOwnerRole(role);
}

/** Owners and staff may view that restaurant's numbers, payments, outlets, and other read surfaces. */
export function canViewRestaurant(role: string): boolean {
  return isRestaurantOwnerRole(role) || isRestaurantStaffRole(role);
}

/** Role shown on the members list. Legacy "member" stays "member". */
export function listedSpaceRole(role: string): "owner" | "staff" | "member" {
  if (isRestaurantOwnerRole(role)) return "owner";
  if (tokens(role).includes(RESTAURANT_STAFF_ROLE)) return "staff";
  return "member";
}
