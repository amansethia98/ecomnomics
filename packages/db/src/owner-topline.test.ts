import { describe, expect, it } from "vitest";
import type { OverviewCycleRow } from "./owner-overview-assemble.js";
import type { ToplineOrderRow } from "./owner-topline.js";
import { assembleTopline } from "./owner-topline.js";

const cycle = (
  platform: "zomato" | "swiggy",
  from: string,
  toInclusive: string,
  paid: boolean,
  outletId = "o1",
): OverviewCycleRow => ({
  outletId,
  platform,
  cycleId: `${platform}-${from}`,
  from,
  toInclusive,
  paidAmountPaise: paid ? 1 : null,
  grossSalesPaise: null,
  commissionPaise: null,
  platformFeesPaise: null,
  taxesPaise: null,
  tdsPaise: null,
  tcsPaise: null,
  complaintsCancellationChargesPaise: null,
  adSpendPaise: null,
});

const row = (
  platform: "zomato" | "swiggy",
  cycleFrom: string,
  orderDate: string,
  valuePaise: number,
): ToplineOrderRow => ({
  outletId: "o1",
  platform,
  cycleFrom,
  orderDate,
  valuePaise,
  packagingPaise: 100,
});

const base = {
  today: "2026-11-30",
  platform: "all" as const,
  outlets: [
    { id: "o1", name: "Made-up Kitchen", area: null, linked: ["zomato", "swiggy"] as const },
  ],
  selectedOutletIds: ["o1"],
};

describe("assembleTopline", () => {
  const cycles = [
    cycle("zomato", "2026-11-09", "2026-11-15", true),
    cycle("zomato", "2026-11-16", "2026-11-22", true),
    cycle("zomato", "2026-11-23", "2026-11-29", false),
    cycle("swiggy", "2026-11-08", "2026-11-14", true),
    cycle("swiggy", "2026-11-15", "2026-11-21", true),
  ];
  const orders = [
    row("zomato", "2026-11-16", "2026-11-17", 50_000),
    row("zomato", "2026-11-09", "2026-11-10", 40_000),
    row("zomato", "2026-11-23", "2026-11-24", 99_000),
    row("swiggy", "2026-11-15", "2026-11-21", 30_000),
  ];

  it("takes the latest week both apps have paid, and the week before it", () => {
    const data = assembleTopline({ ...base, spans: [], cycles, orders, facts: [] });
    expect(data.apps.find((app) => app.platform === "zomato")).toMatchObject({
      latestPaidWeek: { from: "2026-11-16", toInclusive: "2026-11-22" },
      previousPaidWeek: { from: "2026-11-09", toInclusive: "2026-11-15" },
      pendingWeek: { from: "2026-11-23", toInclusive: "2026-11-29" },
    });
    expect(data.current.map((order) => order.valuePaise).sort()).toEqual([30_000, 50_000]);
    expect(data.previous.map((order) => order.valuePaise)).toEqual([40_000]);
  });

  it("draws the trend from paid weeks only, each app through its own latest paid week", () => {
    const data = assembleTopline({ ...base, spans: [], cycles, orders, facts: [] });
    expect(data.historyThrough).toBe("2026-11-22");
    expect(data.history.map((point) => point.date)).toEqual([
      "2026-11-10",
      "2026-11-17",
      "2026-11-21",
    ]);
    expect(data.history[1]?.outlets?.o1?.zomato).toEqual({ salesPaise: 50_000, orders: 1 });
  });

  it("sums the last 7 daily-report days per outlet; a missing key stays null, a real 0 stays 0", () => {
    const spans = [
      { outletId: "o1", platform: "zomato" as const, first: "2026-10-01", latest: "2026-11-29" },
      { outletId: "o1", platform: "swiggy" as const, first: "2026-10-01", latest: "2026-11-28" },
    ];
    const facts = [
      {
        outletId: "o1",
        platform: "zomato" as const,
        key: "lunch_orders",
        date: "2026-11-22",
        value: 4,
      },
      {
        outletId: "o1",
        platform: "zomato" as const,
        key: "lunch_orders",
        date: "2026-11-28",
        value: 6,
      },
      {
        outletId: "o1",
        platform: "zomato" as const,
        key: "breakfast_orders",
        date: "2026-11-28",
        value: 0,
      },
      {
        outletId: "o1",
        platform: "zomato" as const,
        key: "lunch_orders",
        date: "2026-11-21",
        value: 99,
      },
    ];
    const data = assembleTopline({ ...base, spans, cycles, orders, facts });
    expect(data.mealtime).toMatchObject({ from: "2026-11-22", toInclusive: "2026-11-28" });
    expect(data.mealtime?.byOutlet.o1).toMatchObject({
      lunch_orders: 10,
      breakfast_orders: 0,
      dinner_orders: null,
    });
    expect(data.billSize?.platform).toBe("swiggy");
  });

  it("shows no panels and no weeks when nothing is linked or paid", () => {
    const data = assembleTopline({ ...base, spans: [], cycles: [], orders: [], facts: [] });
    expect(data.current).toEqual([]);
    expect(data.historyThrough).toBeNull();
    expect(data.mealtime).toBeNull();
  });
});
