import { describe, expect, it } from "vitest";
import type { OwnerInputRow } from "./owner-inputs.js";
import type { PnlBuildInput, PnlCell, PnlColumn } from "./owner-pnl.js";
import { buildPnl, PNL_ROW_KEYS, PNL_STORED_KEYS } from "./owner-pnl.js";
import type { PayoutEstimateBlock } from "./payout-estimate.js";

// Made-up outlets and figures only. The range is 1 Nov to 10 Nov 2026 unless a test says otherwise.
type Split = { confirmed: number; estimated: number };
const split = (confirmed: number, estimated = 0): Split => ({ confirmed, estimated });

type Figures = {
  order_value: Split;
  discounts: Split;
  refunds: Split;
  platform_charges: Split;
  commission: Split;
  fees: Split;
  taxes: Split;
  tds_tcs: Split;
  ads: Split;
  net_payout: Split;
};

function figures(scale = 1, estimated = false, extra: Partial<Figures> = {}): Figures {
  const s = (value: number): Split => (estimated ? split(0, value * scale) : split(value * scale));
  return {
    order_value: s(100_000),
    discounts: s(20_000),
    refunds: s(100),
    platform_charges: s(25_000),
    commission: s(19_000),
    fees: s(2_000),
    taxes: s(3_900),
    tds_tcs: s(100),
    ads: s(12_000),
    net_payout: s(45_000),
    ...extra,
  };
}

function parts(f: Figures): PayoutEstimateBlock["current"] {
  return {
    net_payout: f.net_payout,
    platform_charges: f.platform_charges,
    refunds: f.refunds,
    cancelled_payout: split(0),
    order_value: f.order_value,
    ads: f.ads,
    discounts: f.discounts,
    commission: f.commission,
    fees: f.fees,
    taxes: f.taxes,
    tds_tcs: f.tds_tcs,
  };
}

const ALL_PASS = {
  net_payout: true,
  platform_charges: true,
  refunds: true,
  cancelled_payout: true,
  order_value: true,
  ads: true,
  payout_pct: true,
  discounts: true,
  commission: true,
  fees: true,
  taxes: true,
  tds_tcs: true,
};
const SWIGGY_PASS = {
  ...ALL_PASS,
  net_payout: false,
  refunds: false,
  cancelled_payout: false,
  ads: false,
  payout_pct: false,
  discounts: false,
  commission: false,
  fees: false,
  tds_tcs: false,
};

function estimateBlock(over: Partial<PayoutEstimateBlock> = {}): PayoutEstimateBlock {
  return {
    lastActual: "2026-11-06",
    weeks: 4,
    days: 10,
    estimatedDays: 0,
    confirmedFrom: "2026-11-01",
    confirmedTo: "2026-11-10",
    estimatedFrom: null,
    estimatedTo: null,
    passes: ALL_PASS,
    current: parts(figures()),
    previous: parts(figures(2)),
    previousEstimatedDays: 0,
    leftOutOutlets: [],
    ...over,
  };
}

type AppIn = PnlBuildInput["platforms"][number];
const zomato = (over: Partial<PayoutEstimateBlock> = {}, last = "2026-11-10"): AppIn => ({
  platform: "zomato",
  name: "Zomato",
  lastDaily: last,
  payoutEstimate: estimateBlock(over),
});
const swiggy = (over: Partial<PayoutEstimateBlock> = {}, last = "2026-11-10"): AppIn => ({
  platform: "swiggy",
  name: "Swiggy",
  lastDaily: last,
  payoutEstimate: estimateBlock({
    current: parts(figures(0.5)),
    previous: parts(figures(1)),
    ...over,
  }),
});

function build(over: Partial<PnlBuildInput> = {}) {
  return buildPnl({
    from: "2026-11-01",
    toInclusive: "2026-11-10",
    compareFrom: "2026-10-22",
    compareToInclusive: "2026-10-31",
    compareOn: true,
    filter: "all",
    platforms: [zomato(), swiggy()],
    inputs: [],
    selectedOutletIds: ["outlet-1"],
    allOutletIds: ["outlet-1"],
    ...over,
  });
}

const col = (pnl: ReturnType<typeof build>, key: string): PnlColumn => {
  const found = pnl.columns.find((item) => item.key === key);
  if (!found) throw new Error(`no column ${key}`);
  return found;
};

let rowId = 0;
function input(
  key: string,
  valueNumeric: number,
  over: Partial<OwnerInputRow> = {},
): OwnerInputRow {
  rowId += 1;
  return {
    outletId: null,
    key,
    unit: key.endsWith("_pct") ? "pct" : "paise",
    valueNumeric,
    valueText: null,
    effectiveFrom: "2026-01-01",
    supersededAt: null,
    ...over,
    // A distinct id keeps two rows of one key apart in failures.
    ...(rowId < 0 ? { key } : {}),
  };
}
const ALL_COSTS = [
  input("food_cost_month", 3_000_000),
  input("salaries_month", 6_000_000),
  input("rent_month", 3_000_000),
  input("electricity_month", 900_000),
  input("other_month", 600_000),
  input("dinein_sales_month", 3_000_000),
];

describe("buildPnl: the statement from the payout figures", () => {
  it("builds each row from the parts and ties to Net Payout", () => {
    const zom = col(build({ platforms: [zomato()] }), "zomato").rows;
    expect(zom.order_value?.paise).toBe(100_000);
    expect(zom.total_sales?.paise).toBe(82_000);
    expect(zom.other?.paise).toBe(2_100);
    expect(zom.platform_charges?.paise).toBe(25_000);
    expect(zom.app_costs?.paise).toBe(37_000);
    expect(zom.money_to_bank?.paise).toBe(45_000);
    // Total sales - app costs = money to your bank.
    expect((zom.total_sales?.paise ?? 0) - (zom.app_costs?.paise ?? 0)).toBe(
      zom.money_to_bank?.paise,
    );
    expect(zom.total_sales?.per100).toBe(82);
    expect(zom.money_to_bank?.per100).toBe(45);
    expect(zom.commission?.paise).toBe(19_000);
    expect(zom.order_value?.state).toBe("exact");
  });

  it("keeps a negative refund negative", () => {
    const f = figures(1, false, { refunds: split(-300) });
    const out = build({
      platforms: [zomato({ current: parts(f) })],
    });
    const zom = col(out, "zomato").rows;
    expect(zom.refunds?.paise).toBe(-300);
    // Net, charges and ads are unchanged, so the balancing line moves by the refund.
    expect(zom.total_sales?.paise).toBe(82_000);
    expect(zom.other?.paise).toBe(82_000 - (100_000 - 20_000 + 300));
  });

  it("marks a row estimated when any day is estimated and the row passes", () => {
    const out = build({
      platforms: [
        zomato({
          estimatedDays: 3,
          current: parts({ ...figures(), order_value: split(70_000, 30_000) }),
        }),
      ],
    });
    const zom = col(out, "zomato").rows;
    expect(zom.order_value?.state).toBe("estimated");
    expect(zom.order_value?.paise).toBe(100_000);
    expect(zom.order_value?.confirmedPaise).toBe(70_000);
  });

  it("reads Not in yet for a row the app fails, with the estimate and what is confirmed", () => {
    const out = build({
      platforms: [
        swiggy({
          estimatedDays: 4,
          passes: SWIGGY_PASS,
          current: parts({ ...figures(), discounts: split(8_000, 12_000) }),
        }),
      ],
      filter: "swiggy",
    });
    const sw = col(out, "swiggy").rows;
    expect(sw.discounts?.state).toBe("not-in-yet");
    expect(sw.discounts?.paise).toBe(20_000);
    expect(sw.discounts?.confirmedPaise).toBe(8_000);
    expect(sw.discounts?.per100).toBeNull();
    // Rows the app passes still show figures.
    expect(sw.order_value?.state).toBe("estimated");
    expect(sw.taxes?.state).toBe("estimated");
    // A total needs every row it is built from.
    expect(sw.total_sales?.state).toBe("not-in-yet");
    expect(sw.money_to_bank?.state).toBe("not-in-yet");
  });

  it("adds the Both column from the apps, with per ₹100 from the sums", () => {
    const out = build();
    const both = col(out, "both").rows;
    expect(both.order_value?.paise).toBe(150_000);
    expect(both.total_sales?.paise).toBe(82_000 + 41_000);
    expect(both.money_to_bank?.paise).toBe(45_000 + 22_500);
    expect(both.money_to_bank?.per100).toBe(Math.round((67_500 / 150_000) * 100 * 100) / 100);
    expect(both.money_to_bank?.state).toBe("exact");
    expect(col(out, "both").isTotal).toBe(true);
    expect(out.totalColumn).toBe("both");
  });

  it("makes Both the sum of the app figures as shown, rounding each to whole rupees first", () => {
    // Each app is ₹x.50 or more off a whole rupee, so adding before rounding would be ₹1 off.
    const odd = (scale: number) =>
      figures(scale, false, {
        order_value: split(100_050 * scale),
        net_payout: split(45_060 * scale),
        ads: split(12_070 * scale),
      });
    const out = build({
      platforms: [
        zomato({ current: parts(odd(1)) }),
        swiggy({ current: parts(odd(1)), previous: null }),
      ],
      inputs: ALL_COSTS,
    });
    const z = col(out, "zomato").rows;
    const w = col(out, "swiggy").rows;
    const both = col(out, "both").rows;
    for (const row of ["order_value", "total_sales", "app_costs", "ads", "money_to_bank"]) {
      const a = z[row]?.paise ?? Number.NaN;
      const b = w[row]?.paise ?? Number.NaN;
      expect(Math.abs(a) % 100).toBe(0);
      expect(Math.abs(b) % 100).toBe(0);
      expect(both[row]?.paise).toBe(a + b);
    }
    expect(both.order_value?.paise).toBe(100_100 + 100_100);
    // Profit adds up from the figures shown.
    const minus = ["food_packing", "salaries", "rent", "utilities", "other_bills"];
    const shownProfit =
      (both.money_to_bank?.paise ?? 0) +
      (both.dine_in_sales?.paise ?? 0) -
      minus.reduce((sum, row) => sum + (both[row]?.paise ?? 0), 0);
    expect(both.profit?.paise).toBe(shownProfit);
    for (const row of [...minus, "dine_in_sales", "profit"]) {
      expect(Math.abs(both[row]?.paise ?? 0) % 100).toBe(0);
    }
  });

  it("never adds a partial sum: Both is Not in yet when an app is, and names the app", () => {
    const out = build({
      platforms: [zomato(), swiggy({ estimatedDays: 4, passes: SWIGGY_PASS })],
    });
    const both = col(out, "both").rows;
    expect(both.money_to_bank?.state).toBe("not-in-yet");
    expect(both.money_to_bank?.blockedBy).toEqual(["swiggy"]);
    // The small "Estimated" line is the sum of the apps' figures.
    expect(both.money_to_bank?.paise).toBe(45_000 + 22_500);
    expect(both.order_value?.state).toBe("estimated");
    expect(both.order_value?.blockedBy).toBeUndefined();
    const cards = Object.fromEntries(out.cards.map((card) => [card.key, card.cell.state]));
    expect(cards.money_to_bank).toBe("not-in-yet");
    expect(cards.total_sales).toBe("not-in-yet");
  });

  it("has no figure for an app that has no payout data in the range", () => {
    const out = build({
      platforms: [zomato(), { platform: "swiggy", name: "Swiggy", payoutEstimate: null }],
    });
    expect(col(out, "swiggy").rows.order_value?.state).toBe("not-in-yet");
    expect(col(out, "swiggy").rows.order_value?.paise).toBeNull();
    expect(col(out, "both").rows.order_value?.paise).toBeNull();
    expect(col(out, "both").rows.order_value?.state).toBe("not-in-yet");
  });

  it("shows zero orders as ₹0 with no per ₹100", () => {
    const zero = figures(0);
    const out = build({ platforms: [zomato({ current: parts(zero), previous: null })] });
    const zom = col(out, "zomato").rows;
    expect(zom.order_value?.paise).toBe(0);
    expect(zom.order_value?.per100).toBeNull();
    expect(zom.money_to_bank?.previousPaise).toBeNull();
  });
});

describe("buildPnl: a cycle with no ad line (the Payouts fix, option A)", () => {
  // The cycle's ad charge is worked out: ads +, net payout - on the estimated side.
  const worked = figures(1, false, {
    ads: split(8_000, 4_000),
    net_payout: split(49_000, -4_000),
  });

  it("marks Ads, App costs and Money to your bank estimated and leaves Total sales exact", () => {
    const out = build({
      platforms: [
        zomato({
          current: parts(worked),
          adsEstimatedCycles: [{ from: "2026-11-04", to: "2026-11-10", ratio: 1.18 }],
        }),
      ],
    });
    const zom = col(out, "zomato").rows;
    expect(zom.ads?.state).toBe("estimated");
    expect(zom.ads?.paise).toBe(12_000);
    expect(zom.ads?.confirmedPaise).toBe(8_000);
    expect(zom.app_costs?.state).toBe("estimated");
    expect(zom.money_to_bank?.state).toBe("estimated");
    expect(zom.money_to_bank?.paise).toBe(45_000);
    expect(zom.total_sales?.state).toBe("exact");
    expect(zom.total_sales?.paise).toBe(82_000);
    expect(zom.order_value?.state).toBe("exact");
  });

  it("shows Ads, App costs and Money to your bank as Not in yet with no figure when no ratio exists", () => {
    const out = build({
      platforms: [
        zomato({
          current: parts(figures(1, false, { ads: split(0), net_payout: split(57_000) })),
          adsMissingCycles: [{ from: "2026-11-04", to: "2026-11-10" }],
        }),
      ],
    });
    const zom = col(out, "zomato").rows;
    for (const row of ["ads", "app_costs", "money_to_bank"]) {
      expect(zom[row]?.state).toBe("not-in-yet");
      expect(zom[row]?.paise).toBeNull();
    }
    expect(zom.total_sales?.state).toBe("exact");
    expect(zom.platform_charges?.state).toBe("exact");
    // Profit can't be worked out either, even with every cost added.
    const full = build({
      platforms: [
        zomato({
          current: parts(figures(1, false, { ads: split(0), net_payout: split(57_000) })),
          adsMissingCycles: [{ from: "2026-11-04", to: "2026-11-10" }],
        }),
      ],
      inputs: ALL_COSTS,
    });
    expect(col(full, "zomato").rows.profit?.state).toBe("not-in-yet");
    expect(col(full, "zomato").rows.profit?.paise).toBeNull();
  });

  it("hides the earlier period's ad rows when that period has a missing ad charge", () => {
    const out = build({
      platforms: [zomato({ previousAdsMissing: true })],
    });
    const zom = col(out, "zomato").rows;
    expect(zom.ads?.previousPaise).toBeNull();
    expect(zom.money_to_bank?.previousPaise).toBeNull();
    expect(zom.order_value?.previousPaise).toBe(200_000);
  });
});

describe("buildPnl: a lagging app has no comparison", () => {
  it("hides that app's earlier figures and the Both earlier figures, with a data-built line", () => {
    const out = build({
      platforms: [zomato(), swiggy({}, "2026-12-01")].map((item, i) =>
        i === 1 ? { ...item, lastDaily: "2026-11-05" } : item,
      ),
    });
    expect(out.lagging).toEqual([
      {
        app: "swiggy",
        name: "Swiggy",
        lastDay: "2026-11-05",
        line: "Swiggy data is behind (last day 5 Nov), so there's no comparison",
      },
    ]);
    expect(col(out, "swiggy").lagging).toBe(true);
    expect(col(out, "swiggy").rows.order_value?.previousPaise).toBeNull();
    expect(col(out, "both").rows.order_value?.previousPaise).toBeNull();
    // The app that isn't behind keeps its comparison.
    expect(col(out, "zomato").rows.order_value?.previousPaise).toBe(200_000);
  });

  it("names no lag when compare is off", () => {
    const out = build({
      compareOn: false,
      platforms: [zomato(), { ...swiggy(), lastDaily: "2026-11-05" }],
    });
    expect(out.lagging).toEqual([]);
    expect(col(out, "zomato").rows.order_value?.previousPaise).toBeNull();
  });
});

describe("buildPnl: owner inputs", () => {
  it("reads Not added everywhere and profit Not complete when nothing is entered", () => {
    const out = build();
    expect(out.inputs.map((item) => item.state)).toEqual([
      "not-added",
      "not-added",
      "not-added",
      "not-added",
      "not-added",
      "not-added",
      "not-added",
    ]);
    const both = col(out, "both").rows;
    expect(both.rent?.state).toBe("not-added");
    expect(both.interest_tax?.state).toBe("not-added");
    expect(both.gross_profit?.needs).toEqual(["dine_in_sales", "food_packing"]);
    expect(both.net_profit?.needs).toHaveLength(7);
    expect(both.dine_in_sales?.state).toBe("not-added");
    expect(both.profit?.state).toBe("not-complete");
    expect(both.profit?.needs).toEqual([
      "dine_in_sales",
      "food_packing",
      "salaries",
      "rent",
      "utilities",
      "other_bills",
    ]);
    // The Profit card says the same.
    expect(out.cards.find((card) => card.key === "profit")?.cell.state).toBe("not-complete");
  });

  it("keeps dine-in sales and every cost out of the app columns", () => {
    const out = build({ inputs: ALL_COSTS });
    for (const key of ["zomato", "swiggy"]) {
      const rows = col(out, key).rows;
      for (const row of ["dine_in_sales", "food_packing", "rent", "profit"]) {
        expect(rows[row]?.state).toBe("na");
        expect(rows[row]?.paise).toBeNull();
      }
    }
    expect(col(out, "both").rows.dine_in_sales?.state).toBe("exact");
  });

  it("counts ₹0 as added", () => {
    const out = build({
      inputs: [
        ...ALL_COSTS.filter((row) => row.key !== "dinein_sales_month"),
        input("dinein_sales_month", 0),
      ],
    });
    const status = out.inputs.find((item) => item.key === "dine_in_sales");
    expect(status?.state).toBe("added");
    expect(col(out, "both").rows.dine_in_sales?.paise).toBe(0);
    expect(col(out, "both").rows.dine_in_sales?.state).toBe("exact");
  });

  it("adds dine-in and takeaway sales together", () => {
    const out = build({
      inputs: [input("dinein_sales_month", 3_000_000), input("takeaway_sales_month", 1_500_000)],
    });
    // 10 days of November (30 days): (3,000,000 + 1,500,000) / 30 * 10.
    expect(col(out, "both").rows.dine_in_sales?.paise).toBe(1_500_000);
  });

  it("computes profit from Money to your bank, dine-in sales and the costs", () => {
    const out = build({ inputs: ALL_COSTS });
    const both = col(out, "both").rows;
    // Over 10 of 30 days: food 1,000,000; salaries 2,000,000; rent 1,000,000; utilities 300,000;
    // other bills 200,000; dine-in sales 1,000,000.
    expect(both.food_packing?.paise).toBe(1_000_000);
    expect(both.salaries?.paise).toBe(2_000_000);
    expect(both.rent?.paise).toBe(1_000_000);
    expect(both.utilities?.paise).toBe(300_000);
    expect(both.other_bills?.paise).toBe(200_000);
    expect(both.dine_in_sales?.paise).toBe(1_000_000);
    const money = both.money_to_bank?.paise ?? 0;
    expect(both.profit?.paise).toBe(
      money + 1_000_000 - 1_000_000 - 2_000_000 - 1_000_000 - 300_000 - 200_000,
    );
    expect(both.profit?.state).toBe("exact");
  });

  it("builds Gross profit, Profit before interest and tax and Net profit from the figures shown", () => {
    const partial = build({ inputs: ALL_COSTS.slice(0, 1).concat(ALL_COSTS.slice(5)) });
    const half = col(partial, "both").rows;
    // Food & packing and dine-in are in: Gross profit is complete, the other two still need costs.
    expect(half.gross_profit?.state).toBe("exact");
    expect(half.profit?.state).toBe("not-complete");
    expect(half.profit?.needs).toEqual(["salaries", "rent", "utilities", "other_bills"]);
    expect(half.net_profit?.needs).toEqual([
      "salaries",
      "rent",
      "utilities",
      "other_bills",
      "interest_tax",
    ]);

    const out = build({ inputs: [...ALL_COSTS, input("interest_tax_month", 450_000)] });
    const both = col(out, "both").rows;
    const sales = both.total_sales?.paise ?? 0;
    const money = both.money_to_bank?.paise ?? 0;
    expect(both.gross_profit?.paise).toBe(sales + 1_000_000 - 1_000_000);
    const pbit = money + 1_000_000 - 1_000_000 - 2_000_000 - 1_000_000 - 300_000 - 200_000;
    expect(both.profit?.paise).toBe(pbit);
    // 10 of 30 days of ₹4,500 a month.
    expect(both.interest_tax?.paise).toBe(150_000);
    expect(both.net_profit?.paise).toBe(pbit - 150_000);
    expect(both.net_profit?.state).toBe("exact");
    // The Profit card is profit before interest and tax.
    expect(out.cards.find((card) => card.key === "profit")?.cell).toEqual(both.profit);
    // ₹0 interest and tax counts as added.
    const zero = col(build({ inputs: [...ALL_COSTS, input("interest_tax_month", 0)] }), "both");
    expect(zero.rows.net_profit?.paise).toBe(zero.rows.profit?.paise);
    // Never in an app column.
    for (const row of ["interest_tax", "gross_profit", "net_profit"]) {
      expect(col(out, "zomato").rows[row]?.state).toBe("na");
    }
  });

  it("spreads a monthly amount by the days of each month across a month boundary", () => {
    const out = build({
      from: "2026-10-29",
      toInclusive: "2026-11-03",
      inputs: [
        input("rent_month", 3_100_000, { effectiveFrom: "2026-10-01" }),
        input("rent_month", 3_000_000, { effectiveFrom: "2026-11-01" }),
      ],
    });
    // 3 days of October at 3,100,000 / 31 and 3 days of November at 3,000,000 / 30.
    expect(col(out, "both").rows.rent?.paise).toBe(300_000 + 300_000);
  });

  it("reads Not complete, with the first covered day, when an input covers part of the range", () => {
    const out = build({
      inputs: [input("rent_month", 3_000_000, { effectiveFrom: "2026-11-06" })],
    });
    const rent = col(out, "both").rows.rent;
    expect(rent?.state).toBe("not-complete");
    expect(rent?.paise).toBeNull();
    expect(rent?.coveredFrom).toBe("2026-11-06");
    expect(out.inputs.find((item) => item.key === "rent")?.state).toBe("not-complete");
  });

  it("lists the missing inputs that start inside the range, for the profit rows", () => {
    const base = [
      input("food_cost_pct", 30),
      input("salaries_month", 1_000_000),
      input("rent_month", 3_000_000),
      input("electricity_month", 500_000),
      input("dinein_sales_month", 0),
    ];
    // Other bills start on 6 Nov, inside the range: it is added today, but not for the first days.
    const out = build({
      inputs: [...base, input("other_month", 200_000, { effectiveFrom: "2026-11-06" })],
    });
    const profit = col(out, "both").rows.profit;
    expect(profit?.state).toBe("not-complete");
    expect(profit?.needs).toEqual(["other_bills"]);
    expect(profit?.startsInside).toEqual(["other_bills"]);
    // Nothing added at all is missing, not "starting inside".
    const none = build({ inputs: base });
    expect(col(none, "both").rows.profit?.needs).toEqual(["other_bills"]);
    expect(col(none, "both").rows.profit?.startsInside).toBeUndefined();
  });

  it("ignores a superseded row", () => {
    const out = build({
      inputs: [input("rent_month", 3_000_000, { supersededAt: "2026-11-02T00:00:00.000Z" })],
    });
    expect(col(out, "both").rows.rent?.state).toBe("not-added");
  });

  it("uses a percentage of Total sales for food and packing", () => {
    const out = build({ inputs: [input("food_cost_pct", 30)] });
    const both = col(out, "both").rows;
    expect(both.food_packing?.paise).toBe(Math.round(((82_000 + 41_000) * 30) / 100));
    const changing = build({
      inputs: [
        input("food_cost_pct", 30),
        input("food_cost_pct", 35, { effectiveFrom: "2026-11-05" }),
      ],
    });
    expect(col(changing, "both").rows.food_packing?.state).toBe("not-complete");
    expect(col(changing, "both").rows.food_packing?.reason).toMatch(/percentage changes/);
  });

  it("reads food & packing as one input: the newest row across % and ₹ wins", () => {
    // % from January, then ₹ a month from 1 Nov: the range 1–10 Nov uses only the ₹ row.
    const switched = build({
      inputs: [
        input("food_cost_pct", 30),
        input("food_cost_month", 3_000_000, { effectiveFrom: "2026-11-01" }),
      ],
    });
    const food = col(switched, "both").rows.food_packing;
    expect(food?.state).toBe("exact");
    expect(food?.paise).toBe(1_000_000);
    // Back to % from 1 Nov: the % row wins again.
    const back = build({
      inputs: [
        input("food_cost_month", 3_000_000),
        input("food_cost_pct", 30, { effectiveFrom: "2026-11-01" }),
      ],
    });
    expect(col(back, "both").rows.food_packing?.paise).toBe(
      Math.round(((82_000 + 41_000) * 30) / 100),
    );
    // A switch inside the range still can't be added up (Total sales isn't split by day).
    const inside = build({
      inputs: [
        input("food_cost_pct", 30),
        input("food_cost_month", 3_000_000, { effectiveFrom: "2026-11-05" }),
      ],
    });
    expect(col(inside, "both").rows.food_packing?.state).toBe("not-complete");
    expect(col(inside, "both").rows.food_packing?.reason).toMatch(/Food changes between % and ₹/);
    // A switch on a month boundary names the months from the data.
    const months = build({
      from: "2026-11-28",
      toInclusive: "2026-12-04",
      inputs: [
        input("food_cost_pct", 30),
        input("food_cost_month", 3_000_000, { effectiveFrom: "2026-12-01" }),
      ],
    });
    const mixed = col(months, "both").rows.food_packing;
    expect(mixed?.state).toBe("not-complete");
    expect(mixed?.reason).toBe("Food is a % in Nov and ₹ in Dec. Pick dates inside one month.");
    // An outlet's own % beats an All-outlets ₹ row that starts later.
    const own = build({
      inputs: [
        input("food_cost_pct", 30, { outletId: "outlet-1" }),
        input("food_cost_month", 3_000_000, { effectiveFrom: "2026-11-01" }),
      ],
    });
    expect(col(own, "both").rows.food_packing?.paise).toBe(
      Math.round(((82_000 + 41_000) * 30) / 100),
    );
  });

  it("lets an outlet's own row beat the all-outlets row, and counts the all-outlets row once", () => {
    const two = {
      selectedOutletIds: ["outlet-1", "outlet-2"],
      allOutletIds: ["outlet-1", "outlet-2"],
    };
    // Outlet 1 has its own rent; the all-outlets row stands for outlet 2.
    const out = build({
      ...two,
      inputs: [
        input("rent_month", 3_000_000),
        input("rent_month", 1_800_000, { outletId: "outlet-1" }),
      ],
    });
    expect(col(out, "both").rows.rent?.paise).toBe(Math.round(((3_000_000 + 1_800_000) / 30) * 10));
    // Only outlet 1 picked: outlet 1's own row is the whole answer.
    const one = build({
      selectedOutletIds: ["outlet-1"],
      allOutletIds: ["outlet-1", "outlet-2"],
      inputs: [
        input("rent_month", 3_000_000),
        input("rent_month", 1_800_000, { outletId: "outlet-1" }),
      ],
    });
    expect(col(one, "both").rows.rent?.paise).toBe(600_000);
    // Only outlet 2 picked: the all-outlets row can't be split by outlet, so it isn't used.
    const other = build({
      selectedOutletIds: ["outlet-2"],
      allOutletIds: ["outlet-1", "outlet-2"],
      inputs: [input("rent_month", 3_000_000)],
    });
    expect(col(other, "both").rows.rent?.state).toBe("not-added");
  });

  it("only reads the stored keys it lists", () => {
    expect(PNL_STORED_KEYS).toContain("dinein_sales_month");
    expect(PNL_STORED_KEYS).toContain("takeaway_sales_month");
    expect(PNL_STORED_KEYS).not.toContain("packaging_pct");
  });
});

describe("buildPnl: filters and the cards", () => {
  it("makes the only app of a one-app restaurant the restaurant-wide column", () => {
    const out = build({ platforms: [zomato()], inputs: ALL_COSTS });
    expect(out.totalColumn).toBe("zomato");
    expect(col(out, "zomato").isTotal).toBe(true);
    expect(col(out, "zomato").rows.profit?.state).toBe("exact");
    expect(out.columns.map((item) => item.key)).toEqual(["zomato"]);
  });

  it("has no profit for one app of a two-app restaurant", () => {
    const out = build({ platforms: [zomato()], filter: "zomato", inputs: ALL_COSTS });
    // The block list is the filter's; a two-app restaurant sees only that app.
    const profit = out.cards.find((card) => card.key === "profit")?.cell;
    expect(out.totalColumn).toBeNull();
    expect(profit?.state).toBe("na");
    expect(profit?.reason).toMatch(/both apps together/);
    expect(col(out, "zomato").rows.rent?.state).toBe("na");
  });

  it("fills the four cards from the restaurant-wide column", () => {
    const out = build({ inputs: ALL_COSTS });
    expect(out.cards.map((card) => card.key)).toEqual([
      "total_sales",
      "app_costs",
      "money_to_bank",
      "profit",
    ]);
    expect(out.cards[0]?.cell.paise).toBe(123_000);
    expect(out.cards[3]?.cell.state).toBe("exact");
  });
});

describe("buildPnl: the latest days both apps are paid", () => {
  it("names the overlap of the apps' confirmed days when part of the range is estimated", () => {
    const out = build({
      platforms: [
        zomato({
          estimatedDays: 5,
          confirmedFrom: "2026-11-01",
          confirmedTo: "2026-11-06",
          estimatedFrom: "2026-11-07",
          estimatedTo: "2026-11-10",
        }),
        swiggy({
          estimatedDays: 8,
          passes: SWIGGY_PASS,
          confirmedFrom: "2026-11-02",
          confirmedTo: "2026-11-03",
          estimatedFrom: "2026-11-04",
          estimatedTo: "2026-11-10",
        }),
      ],
    });
    expect(out.paidDays).toEqual({ from: "2026-11-02", toInclusive: "2026-11-03" });
  });

  it("is empty when every day is paid", () => {
    expect(build().paidDays).toBeNull();
  });

  it("points at the lagging app's newest paid days when the apps share no paid day", () => {
    const out = build({
      platforms: [
        zomato({ estimatedDays: 2, confirmedFrom: "2026-11-01", confirmedTo: "2026-11-02" }),
        {
          ...swiggy({ days: 0, confirmedFrom: null, confirmedTo: null }, "2026-11-05"),
          latestPaidWeek: { from: "2026-11-15", toInclusive: "2026-11-21" },
        },
      ],
    });
    expect(out.paidDays).toEqual({
      from: "2026-11-15",
      toInclusive: "2026-11-21",
      app: "swiggy",
      name: "Swiggy",
    });
  });

  it("leaves the link out when the lagging app has no paid days at all", () => {
    const out = build({
      platforms: [
        zomato({ estimatedDays: 2, confirmedFrom: "2026-11-01", confirmedTo: "2026-11-02" }),
        {
          ...swiggy({ days: 0, confirmedFrom: null, confirmedTo: null }, "2026-11-05"),
          latestPaidWeek: null,
        },
      ],
    });
    expect(out.paidDays).toBeNull();
  });

  it("is empty when the apps share no paid day", () => {
    const out = build({
      platforms: [
        zomato({ estimatedDays: 2, confirmedFrom: "2026-11-01", confirmedTo: "2026-11-02" }),
        swiggy({ estimatedDays: 2, confirmedFrom: "2026-11-05", confirmedTo: "2026-11-08" }),
      ],
    });
    expect(out.paidDays).toBeNull();
  });
});

describe("buildPnl: the By-outlet view", () => {
  const TWO = ["outlet-1", "outlet-2"];
  const withOutlets = (over: Partial<PnlBuildInput> = {}) =>
    build({
      selectedOutletIds: TWO,
      allOutletIds: TWO,
      outlets: [
        { id: "outlet-1", name: "Outlet 1", platforms: [zomato(), swiggy()] },
        {
          id: "outlet-2",
          name: "Outlet 2",
          platforms: [zomato({ current: parts(figures(2)), previous: parts(figures(3)) })],
        },
      ],
      ...over,
    });

  it("keeps All outlets equal to Both and the cards when 2 outlets cover different days", () => {
    const TWO = ["outlet-1", "outlet-2"];
    const out = build({
      selectedOutletIds: TWO,
      allOutletIds: TWO,
      platforms: [
        zomato({ estimatedDays: 3, estimatedFrom: "2026-11-08", estimatedTo: "2026-11-10" }),
        swiggy(),
      ],
      outlets: [
        { id: "outlet-1", name: "Outlet 1", platforms: [zomato(), swiggy()] },
        // Outlet 2 has figures for only 6 of the 10 days.
        {
          id: "outlet-2",
          name: "Outlet 2",
          platforms: [zomato({ days: 6, current: parts(figures(2)) })],
        },
      ],
      inputs: ALL_COSTS,
    });
    const both = col(out, "both");
    const all = out.byOutlet?.columns.find((item) => item.key === "outlets");
    expect(all).toBeDefined();
    for (const row of PNL_ROW_KEYS) {
      expect(all?.rows[row]).toEqual(both.rows[row]);
    }
    for (const card of out.cards) {
      expect(all?.rows[card.key]).toEqual(card.cell);
    }
    // The outlet that is behind reads Not in yet on its payout rows, the way a lagging app does.
    const two = out.byOutlet?.columns.find((item) => item.key === "outlet:outlet-2");
    expect(two?.rows.order_value?.state).toBe("not-in-yet");
    expect(two?.rows.money_to_bank?.state).toBe("not-in-yet");
    expect(two?.notes[0]).toBe("Outlet 2 has figures for 6 of 10 days.");
  });

  it("has no By-outlet view for a one-outlet restaurant", () => {
    expect(build().byOutlet).toBeNull();
    expect(
      build({ outlets: [{ id: "outlet-1", name: "Outlet 1", platforms: [zomato()] }] }).byOutlet,
    ).toBeNull();
  });

  it("gives each outlet its own column from its own payout figures, then All outlets", () => {
    const view = withOutlets().byOutlet;
    expect(view?.columns.map((item) => item.key)).toEqual([
      "outlet:outlet-1",
      "outlet:outlet-2",
      "outlets",
    ]);
    expect(view?.columns.map((item) => item.name)).toEqual(["Outlet 1", "Outlet 2", "All outlets"]);
    const [one, two, all] = view?.columns ?? [];
    // Outlet 1 has both apps: Zomato 100,000 + Swiggy 50,000 of order value.
    expect(one?.outletId).toBe("outlet-1");
    expect(one?.rows.order_value?.paise).toBe(150_000);
    expect(one?.isTotal).toBe(true);
    // Outlet 2 has Zomato only, at twice the figures; that one app is its restaurant-wide column.
    expect(two?.rows.order_value?.paise).toBe(200_000);
    expect(two?.rows.money_to_bank?.paise).toBe(90_000);
    // The All outlets column is the Both column.
    expect(all?.outletId).toBeNull();
    expect(all?.rows.order_value).toEqual(col(withOutlets(), "both").rows.order_value);
  });

  it("counts an outlet's own inputs only in that outlet, and the all-outlets row only in All outlets", () => {
    const out = withOutlets({
      inputs: [
        input("rent_month", 3_000_000),
        input("rent_month", 1_800_000, { outletId: "outlet-1" }),
        input("rent_month", 900_000, { outletId: "outlet-2" }),
      ],
    });
    const [one, two, all] = out.byOutlet?.columns ?? [];
    expect(one?.rows.rent?.paise).toBe(600_000);
    expect(two?.rows.rent?.paise).toBe(300_000);
    // Both outlets have their own row, so the all-outlets row stands for no outlet.
    expect(all?.rows.rent?.paise).toBe(900_000);
    // An all-outlets row alone never shows in an outlet's column.
    const wide = withOutlets({ inputs: [input("rent_month", 3_000_000)] });
    const [first, , total] = wide.byOutlet?.columns ?? [];
    expect(first?.rows.rent?.state).toBe("not-added");
    expect(total?.rows.rent?.paise).toBe(1_000_000);
  });

  it("works out profit per outlet from that outlet's own inputs", () => {
    const own = (outletId: string) => [
      input("food_cost_month", 3_000_000, { outletId }),
      input("salaries_month", 6_000_000, { outletId }),
      input("rent_month", 3_000_000, { outletId }),
      input("electricity_month", 900_000, { outletId }),
      input("other_month", 600_000, { outletId }),
      input("dinein_sales_month", 0, { outletId }),
    ];
    const out = withOutlets({ inputs: own("outlet-1") });
    const [one, two] = out.byOutlet?.columns ?? [];
    // Outlet 1: money 45,000 + 22,500 less 1,000,000 + 2,000,000 + 1,000,000 + 300,000 + 200,000.
    expect(one?.rows.profit?.paise).toBe(67_500 - 4_500_000);
    expect(one?.rows.profit?.state).toBe("exact");
    // Outlet 2 entered nothing: its profit is Not complete, whatever outlet 1 did.
    expect(two?.rows.profit?.state).toBe("not-complete");
    expect(two?.rows.profit?.needs).toHaveLength(6);
  });

  it("says so for an outlet with no data, and when it has fewer days than the range", () => {
    const out = withOutlets({
      outlets: [
        { id: "outlet-1", name: "Outlet 1", platforms: [zomato({ days: 6 })] },
        { id: "outlet-2", name: "Outlet 2", platforms: [] },
      ],
    });
    const [one, two] = out.byOutlet?.columns ?? [];
    expect(one?.notes).toEqual(["Outlet 1 has figures for 6 of 10 days."]);
    expect(two?.notes).toEqual(["No orders or payouts for this outlet in this range."]);
    expect(two?.rows.order_value?.state).toBe("na");
    expect(two?.rows.profit?.state).toBe("na");
  });

  it("names a lagging app on an outlet's column and hides its earlier figures", () => {
    const out = withOutlets({
      outlets: [
        {
          id: "outlet-1",
          name: "Outlet 1",
          platforms: [zomato(), { ...swiggy(), lastDaily: "2026-11-05" }],
        },
        { id: "outlet-2", name: "Outlet 2", platforms: [zomato()] },
      ],
    });
    const [one, two] = out.byOutlet?.columns ?? [];
    expect(one?.notes).toEqual([
      "Swiggy data is behind (last day 5 Nov), so there's no comparison",
    ]);
    expect(one?.rows.order_value?.previousPaise).toBeNull();
    expect(two?.rows.order_value?.previousPaise).toBe(200_000);
  });

  it("shows only the picked outlets, with All outlets only when two or more are picked", () => {
    const out = build({
      selectedOutletIds: ["outlet-2"],
      allOutletIds: TWO,
      outlets: [{ id: "outlet-2", name: "Outlet 2", platforms: [zomato()] }],
    });
    expect(out.byOutlet?.columns.map((item) => item.key)).toEqual(["outlet:outlet-2"]);
  });

  it("leaves profit out of an outlet column when one app of a two-app outlet is picked", () => {
    const out = withOutlets({
      filter: "zomato",
      platforms: [zomato()],
      outlets: [
        { id: "outlet-1", name: "Outlet 1", platforms: [zomato()] },
        { id: "outlet-2", name: "Outlet 2", platforms: [zomato()] },
      ],
      inputs: [input("rent_month", 3_000_000, { outletId: "outlet-1" })],
    });
    const [one] = out.byOutlet?.columns ?? [];
    expect(one?.rows.rent?.state).toBe("na");
    expect(one?.rows.profit?.state).toBe("na");
    expect(one?.rows.order_value?.paise).toBe(100_000);
  });
});

describe("buildPnl: shown sales − shown costs = shown bank", () => {
  const shownRows = ["total_sales", "app_costs", "money_to_bank"] as const;
  const isFigure = (cell: PnlCell | undefined) =>
    cell != null && (cell.state === "exact" || cell.state === "estimated") && cell.paise != null;
  let checked = 0;
  const checkColumn = (column: PnlColumn, label: string) => {
    const rows = column.rows;
    if (!shownRows.every((row) => isFigure(rows[row]))) return;
    checked += 1;
    const sales = rows.total_sales?.paise ?? 0;
    const costs = rows.app_costs?.paise ?? 0;
    const bank = rows.money_to_bank?.paise ?? 0;
    expect(sales - costs, label + " " + column.key).toBe(bank);
    // Money to your bank is the rounded payout figure, unchanged.
    expect(Math.abs(bank) % 100, label).toBe(0);
    if (isFigure(rows.platform_charges) && isFigure(rows.ads)) {
      expect((rows.platform_charges?.paise ?? 0) + (rows.ads?.paise ?? 0), label + " parts").toBe(
        costs,
      );
      const parts = ["commission", "fees", "taxes", "tds_tcs"];
      if (parts.every((row) => isFigure(rows[row]))) {
        expect(
          parts.reduce((sum, row) => sum + (rows[row]?.paise ?? 0), 0),
          label + " charge parts",
        ).toBe(rows.platform_charges?.paise);
      }
    }
  };
  const half = (value: number) => split(value);
  // Figures with ₹x.50 remainders, so rounding each row on its own drifts by ₹1.
  const odd = (scale: number): Partial<Figures> => ({
    order_value: half(10_000_050 * scale),
    discounts: half(2_000_050 * scale),
    refunds: half(10_050 * scale),
    platform_charges: half(2_500_050 * scale),
    commission: half(1_900_050 * scale),
    fees: half(200_000 * scale),
    taxes: half(390_000 * scale),
    tds_tcs: half(10_000 * scale),
    ads: half(1_200_050 * scale),
    net_payout: half(4_500_050 * scale),
  });
  const ranges = [
    { from: "2026-11-01", toInclusive: "2026-11-10" },
    { from: "2026-11-12", toInclusive: "2026-11-21" },
    { from: "2026-10-29", toInclusive: "2026-11-03" },
    { from: "2026-11-05", toInclusive: "2026-12-11" },
  ];
  const variants: Array<[string, Partial<PayoutEstimateBlock>]> = [
    ["exact", {}],
    ["estimated", { estimatedDays: 3, estimatedFrom: "2026-11-08", estimatedTo: "2026-11-10" }],
    ["odd exact", { current: parts(figures(1, false, odd(1))) }],
    ["odd estimated", { estimatedDays: 2, current: parts(figures(1, true, odd(1))) }],
  ];

  it("holds for apps, Both, outlets and All outlets over several ranges, with ₹x.50 cases", () => {
    const THREE = ["outlet-1", "outlet-2", "outlet-3"];
    for (const range of ranges) {
      for (const [name, over] of variants) {
        for (const filter of ["all", "zomato", "swiggy"] as const) {
          const platforms =
            filter === "all"
              ? [zomato(over), swiggy(over)]
              : filter === "zomato"
                ? [zomato(over)]
                : [swiggy(over)];
          const out = build({
            ...range,
            filter,
            platforms,
            selectedOutletIds: THREE,
            allOutletIds: THREE,
            outlets: THREE.map((id, index) => ({
              id,
              name: `Outlet ${index + 1}`,
              platforms: [zomato(over), ...(index === 0 ? [swiggy(over)] : [])],
            })),
            inputs: ALL_COSTS,
          });
          const label = `${range.from} ${name} ${filter}`;
          for (const column of out.columns) checkColumn(column, label);
          for (const column of out.byOutlet?.columns ?? []) checkColumn(column, label + " outlet");
          // Cards read the restaurant-wide column.
          const total = out.columns.find((column) => column.isTotal);
          if (total && filter === "all") {
            for (const card of out.cards.slice(0, 3)) {
              if (isFigure(card.cell) && isFigure(total.rows[card.key])) {
                expect(card.cell.paise, label + " card " + card.key).toBe(
                  total.rows[card.key]?.paise,
                );
              }
            }
            // Both is the sum of the shown app figures; All outlets is Both.
            const both = out.columns.find((column) => column.key === "both");
            const apps = out.columns.filter((column) => column.app != null);
            for (const row of [
              "total_sales",
              "app_costs",
              "money_to_bank",
              "platform_charges",
              "ads",
            ]) {
              if (
                both &&
                isFigure(both.rows[row]) &&
                apps.every((column) => isFigure(column.rows[row]))
              ) {
                expect(both.rows[row]?.paise, label + " both " + row).toBe(
                  apps.reduce((sum, column) => sum + (column.rows[row]?.paise ?? 0), 0),
                );
              }
            }
            const all = out.byOutlet?.columns.find((column) => column.key === "outlets");
            if (all && both) expect(all.rows.app_costs).toEqual(both.rows.app_costs);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  it("puts the ₹1 on App costs and keeps Money to your bank, as in the 12 – 21 Nov view", () => {
    // Made-up figures that round the way the paid view did: costs one rupee too high.
    const z = figures(1, false, {
      net_payout: split(9_693_850),
      platform_charges: split(5_001_650),
      ads: split(2_994_550),
    });
    const w = figures(1, false, {
      net_payout: split(6_309_300),
      platform_charges: split(4_188_500),
      ads: split(2_491_100),
    });
    const out = build({
      from: "2026-11-12",
      toInclusive: "2026-11-21",
      platforms: [
        zomato({ current: parts(z), previous: null }),
        swiggy({ current: parts(w), previous: null }),
      ],
    });
    const zom = col(out, "zomato").rows;
    expect(zom.money_to_bank?.paise).toBe(9_693_900);
    expect(zom.app_costs?.paise).toBe((zom.total_sales?.paise ?? 0) - 9_693_900);
    const both = col(out, "both").rows;
    expect(both.money_to_bank?.paise).toBe(9_693_900 + 6_309_300);
    expect((both.total_sales?.paise ?? 0) - (both.app_costs?.paise ?? 0)).toBe(
      both.money_to_bank?.paise,
    );
  });
});
