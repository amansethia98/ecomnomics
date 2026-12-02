import type * as Db from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";

const readOwnerMetricsForMember = vi.hoisted(() => vi.fn());

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Db>()),
  readOwnerMetricsForMember,
}));

function appFor(userId: string | null) {
  return restaurantOwnerRoutes({
    prisma: {} as Db.PrismaClient,
    getSession: async () => (userId ? { userId } : null),
  });
}

describe("owner metrics routes", () => {
  beforeEach(() => {
    readOwnerMetricsForMember.mockReset();
  });

  it("requires a session", async () => {
    const response = await appFor(null).request(
      "/api/v1/restaurants/r1/metrics?platform=zomato&from=2026-10-08&to=2026-10-15&basis=order_date&keys=delivered_orders",
    );
    expect(response.status).toBe(401);
  });

  it("passes compare and includeOffers through to the numbers service", async () => {
    readOwnerMetricsForMember.mockResolvedValue({
      compare: { kind: "wow", from: "2026-10-01", to: "2026-10-08", values: [] },
      includeOffers: true,
      offers: [],
      values: [],
    });
    const response = await appFor("user-1").request(
      "/api/v1/restaurants/r1/metrics?platform=zomato&from=2026-10-08&to=2026-10-15&basis=order_date&keys=delivered_orders&compare=wow&includeOffers=true",
    );
    expect(response.status).toBe(200);
    expect(readOwnerMetricsForMember).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      "r1",
      expect.objectContaining({
        platform: "zomato",
        from: "2026-10-08",
        to: "2026-10-15",
        compare: "wow",
        includeOffers: true,
        keys: ["delivered_orders"],
      }),
    );
    const body = (await response.json()) as { compare?: { kind: string }; includeOffers?: boolean };
    expect(body.compare?.kind).toBe("wow");
    expect(body.includeOffers).toBe(true);
  });

  it("passes brandIds, breakdown, and a custom compare through to the numbers service", async () => {
    readOwnerMetricsForMember.mockResolvedValue({
      values: [],
      breakdown: [],
      compare: {
        kind: "custom",
        from: "2026-01-01",
        to: "2026-01-08",
        values: [],
        deltas: [],
      },
    });
    const response = await appFor("user-1").request(
      "/api/v1/restaurants/r1/metrics?platform=zomato&from=2026-01-08&to=2026-01-15&basis=order_date&keys=delivered_orders&brandIds=brand-1&outletIds=out-1&breakdown=outlet&breakdown=platform&compare=custom&compareFrom=2026-01-01&compareTo=2026-01-08",
    );
    expect(response.status).toBe(200);
    expect(readOwnerMetricsForMember).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      "r1",
      expect.objectContaining({
        brandIds: ["brand-1"],
        outletIds: ["out-1"],
        breakdown: ["outlet", "platform"],
        compare: "custom",
        compareFrom: "2026-01-01",
        compareTo: "2026-01-08",
      }),
    );
  });

  it("rejects an unknown compare value", async () => {
    const response = await appFor("user-1").request(
      "/api/v1/restaurants/r1/metrics?platform=zomato&from=2026-10-08&to=2026-10-15&basis=order_date&keys=delivered_orders&compare=year",
    );
    expect(response.status).toBe(400);
    expect(readOwnerMetricsForMember).not.toHaveBeenCalled();
  });
});
