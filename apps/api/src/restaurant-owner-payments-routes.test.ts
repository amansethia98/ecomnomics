import type * as Db from "@rakazo/db";
import { RestaurantAgentError } from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { restaurantOwnerRoutes } from "./restaurant-owner-routes.js";

const readPaymentsForMember = vi.hoisted(() => vi.fn());

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Db>()),
  readPaymentsForMember,
}));

function appFor(userId: string | null) {
  return restaurantOwnerRoutes({
    prisma: {} as Db.PrismaClient,
    getSession: async () => (userId ? { userId } : null),
  });
}

const paymentsBody = {
  payouts: [
    {
      id: "north:zomato:c1",
      outletId: "outlet-north",
      platform: "zomato",
      from: "2026-11-02",
      to: "2026-11-09",
      orderCount: 4,
      netPayoutPaise: 80_000,
      paidAmountPaise: 80_000,
      expectedPaise: 80_000,
      outletName: "North Hall",
      bankBasis: "paid",
      deltaPaise: 0,
      status: "matched",
      reason: null,
      utrLast4: "0201",
    },
  ],
  breakdown: [],
  selectedId: "north:zomato:c1",
  deductions: [],
  orders: [],
  adjustments: [],
  moneyWent: [{ id: "commission", label: "Commission", paise: 10_000 }],
  nextPayout: {
    isEstimate: true,
    paise: 80_000,
    nextDate: "2026-11-19",
    settledCyclesUsed: 2,
  },
  weeks: {
    from: "2026-08-24",
    to: "2026-11-17",
    rows: [],
    allReconciled: true,
    emptyReason: null,
  },
  categories: [],
  summary: {
    nextPayout: {
      isEstimate: true,
      paise: 80_000,
      nextDate: "2026-11-19",
      settledCyclesUsed: 2,
    },
    matchedCount: 1,
    shortPaidCount: 0,
    overpaidCount: 0,
    pendingSettlementCount: 0,
    cannotTellCount: 0,
  },
};

describe("owner payments routes", () => {
  beforeEach(() => {
    readPaymentsForMember.mockReset();
  });

  it("requires a session", async () => {
    const response = await appFor(null).request("/api/v1/restaurants/r1/payments");
    expect(response.status).toBe(401);
    expect(readPaymentsForMember).not.toHaveBeenCalled();
  });

  it("returns the money-check contract and passes outlet and cycle filters", async () => {
    readPaymentsForMember.mockResolvedValue(paymentsBody);
    const response = await appFor("user-1").request(
      "/api/v1/restaurants/r1/payments?outletId=outlet-north&cycle=north:zomato:c1",
    );
    expect(response.status).toBe(200);
    expect(readPaymentsForMember).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      "r1",
      "outlet-north",
      "north:zomato:c1",
    );
    const body = (await response.json()) as typeof paymentsBody;
    expect(body.payouts[0]?.status).toBe("matched");
    expect(body.payouts[0]?.deltaPaise).toBe(0);
    expect(body.payouts[0]?.utrLast4).toBe("0201");
    expect(body.moneyWent[0]?.id).toBe("commission");
    expect(body.nextPayout?.isEstimate).toBe(true);
    expect(body.summary.matchedCount).toBe(1);
    expect(JSON.stringify(body)).not.toContain("NEFTREF0000201");
  });

  it("treats outletId=all as every active outlet", async () => {
    readPaymentsForMember.mockResolvedValue(paymentsBody);
    const response = await appFor("user-1").request("/api/v1/restaurants/r1/payments?outletId=all");
    expect(response.status).toBe(200);
    expect(readPaymentsForMember).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      "r1",
      undefined,
      undefined,
    );
  });

  it("returns 422 when the outlet is not part of the restaurant", async () => {
    readPaymentsForMember.mockRejectedValue(
      new RestaurantAgentError("unknown_outlet", 422, "Outlet is not part of this restaurant."),
    );
    const response = await appFor("user-1").request(
      "/api/v1/restaurants/r1/payments?outletId=closed",
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "unknown_outlet" });
  });
});
