import { describe, expect, it } from "vitest";
import {
  canManageRestaurant,
  canViewRestaurant,
  isRestaurantOwnerRole,
  isRestaurantStaffRole,
  listedSpaceRole,
} from "./restaurant-roles.js";

describe("restaurant roles", () => {
  it("lets owners manage and view", () => {
    expect(isRestaurantOwnerRole("owner")).toBe(true);
    expect(isRestaurantOwnerRole("admin, owner")).toBe(true);
    expect(canManageRestaurant("owner")).toBe(true);
    expect(canViewRestaurant("owner")).toBe(true);
    expect(listedSpaceRole("owner")).toBe("owner");
    expect(listedSpaceRole("admin,owner")).toBe("owner");
  });

  it("lets staff view but not manage, including the legacy member role", () => {
    for (const role of ["staff", "member", "staff,guest"]) {
      expect(isRestaurantStaffRole(role)).toBe(true);
      expect(isRestaurantOwnerRole(role)).toBe(false);
      expect(canManageRestaurant(role)).toBe(false);
      expect(canViewRestaurant(role)).toBe(true);
    }
    expect(listedSpaceRole("staff")).toBe("staff");
    expect(listedSpaceRole("member")).toBe("member");
    expect(canViewRestaurant("guest")).toBe(false);
    expect(canManageRestaurant("guest")).toBe(false);
  });
});
