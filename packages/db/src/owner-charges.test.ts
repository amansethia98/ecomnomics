import { addIsoDays, STARTING_PASS_TABLE, staticPassList } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { ChargesCycleInput } from "./owner-charges.js";
import { assembleChargeCycles, missingChargeCycles } from "./owner-charges.js";
import type { PayoutBaseFact, PayoutCycleSpan, PayoutDayRow } from "./payout-day-estimate.js";
import { estimatePayouts, PAYOUT_ESTIMATE_MAX_LAG_DAYS } from "./payout-day-estimate.js";

// Made-up figures only (paise). Weeks start Monday 5 Oct 2026; nothing is paid from 9 Nov.
const WEEKS = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"];
const days = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) => addIsoDays(from, i));

function run(app: "zomato" | "swiggy", current: readonly string[], chargeParts = true) {
  const cycles: PayoutCycleSpan[] = WEEKS.map((from) => ({
    outletId: "o1",
    platform: app,
    cycleId: "c-" + from,
    from,
    toInclusive: addIsoDays(from, 6),
    adsPaise: 0,
    hasOrders: true,
  }));
  // Odd part sizes and uneven sales so the estimate has to round.
  const orders: PayoutDayRow[] = WEEKS.flatMap((week, w) =>
    days(week, 7).map((date, d) => ({
      outletId: "o1",
      platform: app,
      date,
      cycleId: "c-" + week,
      netPayoutPaise: 6_007 + d,
      orderValuePaise: 9_013 + 17 * w,
      chargesPaise: 1_101 + 151 + 229 + 23 + w,
      commissionPaise: 1_101 + w,
      feesPaise: 151,
      taxesPaise: 229,
      tdsTcsPaise: 23,
      refundsPaise: 70,
      cancelledPayoutPaise: 20,
    })),
  );
  const base: PayoutBaseFact[] = days(WEEKS[0] ?? "", 80).map((date, i) => ({
    outletId: "o1",
    platform: app,
    date,
    // One day with no daily report: the chart leaves a gap there.
    salesPaise: date === "2026-11-12" ? null : 10_003 + 7 * (i % 5),
    adSpendPaise: null,
  }));
  return estimatePayouts({
    apps: [app],
    outlets: [{ id: "o1", name: "Outlet 1" }],
    spans: [{ outletId: "o1", platform: app, first: WEEKS[0] ?? "", latest: "2026-12-31" }],
    base,
    cycles,
    orders,
    current,
    compare: null,
    passList: staticPassList(new Map(), STARTING_PASS_TABLE),
    chargeParts,
    chartDays: current,
  });
}

const total = (split: { confirmed: number; estimated: number } | undefined) =>
  split ? split.confirmed + split.estimated : Number.NaN;

describe("Charges parts in the kind H estimate", () => {
  it("adds the four parts up to Platform Charges to the paisa, settled and estimated", () => {
    const block = run("zomato", days("2026-10-26", 24)).blocks.get("zomato");
    if (!block) throw new Error("no block");
    expect(block.estimatedDays).toBeGreaterThan(0);
    const c = block.current;
    expect(total(c.commission) + total(c.fees) + total(c.taxes) + total(c.tds_tcs)).toBe(
      total(c.platform_charges),
    );
    expect(
      (c.commission?.estimated ?? 0) +
        (c.fees?.estimated ?? 0) +
        (c.taxes?.estimated ?? 0) +
        (c.tds_tcs?.estimated ?? 0),
    ).toBe(c.platform_charges.estimated);
    // Settled days are exact.
    expect(c.fees?.confirmed).toBe(14 * 151);
  });

  it("gives verdicts per app: Zomato passes every part, Swiggy only tax on fees", () => {
    const zomato = run("zomato", days("2026-11-09", 7)).blocks.get("zomato");
    const swiggy = run("swiggy", days("2026-11-09", 7)).blocks.get("swiggy");
    expect(zomato?.passes).toMatchObject({
      commission: true,
      fees: true,
      taxes: true,
      tds_tcs: true,
    });
    expect(swiggy?.passes).toMatchObject({
      commission: false,
      fees: false,
      taxes: true,
      tds_tcs: false,
      platform_charges: true,
    });
  });

  it("leaves charge verdicts out when a page does not ask for the parts", () => {
    const block = run("zomato", days("2026-11-09", 7), false).blocks.get("zomato");
    expect(block?.passes).not.toHaveProperty("commission");
  });

  it("stops estimating 21 days after the last actual", () => {
    // Last actual is 8 Nov; 30 Nov is past the 21-day limit.
    const result = run("zomato", ["2026-11-29", "2026-11-30"]);
    expect(result.droppedDays).toEqual(["2026-11-30"]);
  });

  it("gives Refunds (no charge parts) the same money and the same 21-day stop as Charges", () => {
    expect(PAYOUT_ESTIMATE_MAX_LAG_DAYS).toBe(21);
    const current = days("2026-11-09", 22);
    for (const app of ["zomato", "swiggy"] as const) {
      const charges = run(app, current, true);
      const refunds = run(app, current, false);
      expect(refunds.droppedDays).toEqual(charges.droppedDays);
      // 8 Nov + 21 days = 29 Nov is the last estimated day on both pages (12 Nov has no report).
      expect(charges.droppedDays).toContain("2026-11-30");
      expect(charges.droppedDays).not.toContain("2026-11-29");
      const a = charges.blocks.get(app);
      const b = refunds.blocks.get(app);
      for (const key of ["refunds", "cancelled_payout", "order_value", "net_payout"] as const) {
        expect(b?.current[key]).toEqual(a?.current[key]);
        expect(b?.passes[key]).toBe(a?.passes[key]);
      }
      expect(b?.estimatedTo).toBe(a?.estimatedTo);
      expect(b?.lastActual).toBe(a?.lastActual);
    }
  });

  it("returns chart days per app, actual then estimate, with a gap where no daily report came in", () => {
    const result = run("zomato", days("2026-11-06", 10));
    const kinds = new Map(result.chartDays.map((day) => [day.date, day.kind]));
    expect(kinds.get("2026-11-07")).toBe("actual");
    expect(kinds.get("2026-11-10")).toBe("estimate");
    expect(kinds.has("2026-11-12")).toBe(false);
    for (const day of result.chartDays) expect(day.chargesPaise).toBeLessThan(day.orderValuePaise);
  });
});

const sums = (over: Partial<NonNullable<ChargesCycleInput["orders"]>> = {}) => ({
  orderValue: 100_000,
  discounts: 5_000,
  commission: 18_000,
  fees: 1_600,
  taxes: 3_500,
  tds: 60,
  tcs: 40,
  gstCollected: 5_000,
  refunds: 300,
  net: 60_000,
  delivered: 40,
  cancelled: 2,
  ...over,
});

function cycle(over: Partial<ChargesCycleInput>): ChargesCycleInput {
  return {
    outletId: "o1",
    platform: "zomato",
    cycleId: "c1",
    from: "2026-11-23",
    toInclusive: "2026-11-29",
    settlementDate: "2026-12-01",
    settled: true,
    paidPaise: 50_000,
    adsPaise: 10_000,
    adLines: [{ label: "Ads", paise: 10_000 }],
    refLast4: "00001234",
    orders: sums(),
    ...over,
  };
}

describe("Charges cycle list", () => {
  const outlets = [
    { id: "o1", name: "Outlet 1" },
    { id: "o2", name: "Outlet 2" },
  ];

  it("sorts newest first, Zomato before Swiggy, and adds the parts to the paisa", () => {
    const list = assembleChargeCycles({
      outlets,
      cycles: [
        cycle({ cycleId: "a", from: "2026-11-16", toInclusive: "2026-11-22" }),
        cycle({ cycleId: "b", platform: "swiggy", from: "2026-11-23" }),
        cycle({ cycleId: "c", outletId: "o2" }),
        cycle({ cycleId: "d" }),
        cycle({ cycleId: "e", from: "2026-11-30", orders: null }),
      ],
    });
    expect(list.map((row) => [row.id, row.app, row.outletName])).toEqual([
      ["zomato-2026-11-23", "zomato", "Outlet 1"],
      ["zomato-2026-11-23-2", "zomato", "Outlet 2"],
      ["swiggy-2026-11-23", "swiggy", "Outlet 1"],
      ["zomato-2026-11-16", "zomato", "Outlet 1"],
    ]);
    expect(list[0]).toMatchObject({
      chargesPaise: 18_000 + 1_600 + 3_500 + 60 + 40,
      netPayoutPaise: 50_000,
      status: "paid",
      paidPaise: 50_000,
      duePaise: null,
      refLast4: "1234",
    });
  });

  it("marks pending cycles as due and settled ones with no amount apart", () => {
    const [pending, noAmount] = assembleChargeCycles({
      outlets,
      cycles: [
        cycle({
          cycleId: "p",
          from: "2026-11-30",
          settled: false,
          settlementDate: null,
          paidPaise: null,
          adsPaise: null,
        }),
        cycle({ cycleId: "n", from: "2026-11-23", paidPaise: null }),
      ],
    });
    expect(pending).toMatchObject({
      status: "pending",
      duePaise: 60_000,
      paidPaise: null,
      adsPaise: null,
    });
    expect(noAmount).toMatchObject({
      status: "settled_no_amount",
      paidPaise: null,
      settlementDate: null,
    });
  });

  it("names weeks not in yet only up to the newest daily report and the range end", () => {
    const missing = missingChargeCycles({
      from: "2026-11-11",
      toInclusive: "2026-12-10",
      newest: [
        { outletId: "o1", platform: "zomato", toInclusive: "2026-12-06" },
        { outletId: "o1", platform: "swiggy", toInclusive: "2026-11-21" },
      ],
      spans: [
        { outletId: "o1", platform: "zomato", latest: "2026-12-10" },
        { outletId: "o1", platform: "swiggy", latest: "2026-12-01" },
      ],
      outlets,
    });
    expect(missing.map((row) => [row.app, row.from, row.toInclusive])).toEqual([
      ["zomato", "2026-12-07", "2026-12-13"],
      ["swiggy", "2026-11-29", "2026-12-05"],
      ["swiggy", "2026-11-22", "2026-11-28"],
    ]);
  });
});

describe("Charges cycle with no ad line yet", () => {
  const outlets = [{ id: "o1", name: "Outlet 1" }];
  const pending = (over: Partial<ChargesCycleInput> = {}) =>
    cycle({
      cycleId: "p",
      from: "2026-11-30",
      settled: false,
      settlementDate: null,
      paidPaise: null,
      adsPaise: null,
      ...over,
    });

  it("carries the worked-out ad charge from the payout estimate", () => {
    const [row] = assembleChargeCycles({
      outlets,
      cycles: [pending()],
      cycleAdCharges: new Map([["o1|zomato|p", 15_866_00]]),
    });
    expect(row).toMatchObject({
      status: "pending",
      adLineMissing: true,
      estimatedAdsPaise: 15_866_00,
    });
    expect((row?.netPayoutPaise ?? 0) - (row?.estimatedAdsPaise ?? 0)).toBe(60_000 - 15_866_00);
  });

  it("says the estimate is missing when too few earlier cycles have an ad line", () => {
    const [row] = assembleChargeCycles({
      outlets,
      cycles: [pending()],
      cycleAdCharges: new Map([["o1|zomato|p", null]]),
    });
    expect(row).toMatchObject({ adLineMissing: true, estimatedAdsPaise: null });
  });

  it("takes nothing off when the daily report shows no ad spend, and leaves a cycle with a line alone", () => {
    const [noSpend] = assembleChargeCycles({
      outlets,
      cycles: [pending()],
      cycleAdCharges: new Map(),
    });
    expect(noSpend).toMatchObject({ adLineMissing: true, estimatedAdsPaise: 0 });
    const [lined] = assembleChargeCycles({ outlets, cycles: [cycle({ cycleId: "a" })] });
    expect(lined?.adLineMissing).toBeUndefined();
    expect(lined?.estimatedAdsPaise).toBeUndefined();
  });
});
