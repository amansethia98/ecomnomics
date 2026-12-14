import type { PnlCell, PnlColumn } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { pnlFixture } from "./pnl-fixture";
import {
  adsSplit,
  appLagNotes,
  cellFace,
  checkLine,
  needsText,
  paidViewNote,
  plainWords,
  STATEMENT_SECTIONS,
  signedRupees,
} from "./pnl-model";

it("signs a deduction with a minus and a plus line with a plus, and never signs a zero", () => {
  expect(signedRupees("minus", 29_000)).toBe("−₹290");
  expect(signedRupees("plus", 966_600)).toBe("+₹9,666");
  expect(signedRupees("minus", 0)).toBe("₹0");
  expect(signedRupees("none", -50_000)).toBe("−₹500");
  expect(signedRupees("none", null)).toBe("—");
});

it("has the five costs, dine-in, interest & income tax and the three profit rows", () => {
  const keys = STATEMENT_SECTIONS.flatMap((section) => section.rows.map((row) => row.key));
  for (const key of [
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "dine_in_sales",
    "interest_tax",
    "gross_profit",
    "profit",
    "net_profit",
  ]) {
    expect(keys).toContain(key);
  }
});

it("writes the Check line from the returned cells, or nothing when a figure is missing", () => {
  const exact = pnlFixture({ settled: true, costs: "all" }).pnl.columns;
  const line = checkLine(exact);
  expect(line === null || line.length > 0).toBe(true);
  const missing = pnlFixture({ emptyPayout: true }).pnl.columns;
  expect(checkLine(missing)).toBeNull();
});

it("shortens the profit line to Needs N costs and lists them all for the tooltip", () => {
  expect(needsText(["rent"])?.short).toBe("Needs 1 cost");
  const both = needsText(["food_packing", "dine_in_sales"]);
  expect(both?.short).toBe("Needs 2 costs");
  expect(both?.tip).toBe(
    "Profit needs these in Settings: Food & packing cost, Dine-in & takeaway sales.",
  );
  expect(needsText([])).toBeNull();
});

it("names the total on the profit line and the costs that start inside the dates", () => {
  expect(needsText(["rent"], { ofAll: 6 })?.short).toBe("Needs 1 of your 6 costs");
  expect(needsText(["rent", "salaries"], { ofAll: 6 })?.short).toBe("Needs 2 of your 6 costs");
  expect(needsText(["rent"], { startsInside: ["rent"] })?.starts).toBe(
    "1 cost starts inside these dates",
  );
  expect(
    needsText(["rent", "salaries", "utilities"], { startsInside: ["rent", "salaries"] })?.starts,
  ).toBe("2 costs start inside these dates");
  // A cost that starts inside the range but isn't missing doesn't count; none gives no line.
  expect(needsText(["rent"], { startsInside: ["salaries"] })?.starts).toBeNull();
  expect(needsText(["rent"])?.starts).toBeNull();
});

it("gives the reason, not 'From … only', when a cost changes inside the range", () => {
  const column = pnlFixture({ costs: "all" }).pnl.columns[0] as PnlColumn;
  const cell: PnlCell = {
    state: "not-complete",
    paise: null,
    confirmedPaise: null,
    per100: null,
    previousPaise: null,
    coveredFrom: "2026-11-28",
    reason: "Food is a % in Nov and ₹ in Dec. Pick dates inside one month.",
  };
  const face = cellFace({
    cell,
    row: { key: "food_packing", label: "Food", help: "", sign: "minus" },
    column,
    rangeDays: 7,
    showPrevious: false,
  });
  expect(face.main).toBe("Not complete");
  expect(face.sub).toBe("Food is a % in Nov and ₹ in Dec. Pick dates inside one month.");
});

it("shows each app figure and Both in whole rupees that add up exactly", () => {
  const pnl = pnlFixture({ settled: true, costs: "all" }).pnl;
  const [zomato, swiggy, both] = ["zomato", "swiggy", "both"].map((key) =>
    pnl.columns.find((column) => column.key === key),
  );
  for (const key of ["order_value", "total_sales", "app_costs", "ads", "money_to_bank"]) {
    const a = zomato?.rows[key]?.paise ?? Number.NaN;
    const b = swiggy?.rows[key]?.paise ?? Number.NaN;
    expect(both?.rows[key]?.paise).toBe(a + b);
    expect(Math.abs(a) % 100).toBe(0);
  }
});

it("says an app's figures haven't come in, so its column and the totals show Not in yet, built from the answer", () => {
  const data = pnlFixture({ settled: true, costs: "all" });
  const columns = data.pnl.columns.map((column) =>
    column.app === "swiggy"
      ? {
          ...column,
          rows: Object.fromEntries(
            Object.entries(column.rows).map(([key, cell]) => [
              key,
              { ...cell, state: "not-in-yet" as const, paise: null },
            ]),
          ),
        }
      : column,
  );
  const lines = appLagNotes(data.platforms, columns, data.pnl.toInclusive);
  expect(lines).toEqual([
    "Swiggy's figures for these days haven't come in yet, so its column and the totals show Not in yet.",
  ]);
  expect(lines.join(" ")).not.toContain("left out");
});

it("names the last day for an app that stops part way, and nothing when it is complete", () => {
  const lagging = pnlFixture({ settled: true, lag: true });
  const lines = appLagNotes(lagging.platforms, lagging.pnl.columns, lagging.pnl.toInclusive);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^Swiggy's figures after \d+ \w+ haven't come in yet\.$/);
  // With compare on, the no-comparison part joins the same line.
  const merged = appLagNotes(lagging.platforms, lagging.pnl.columns, lagging.pnl.toInclusive, [
    { app: "swiggy", lastDay: "2026-12-01" },
  ]);
  expect(merged).toEqual([
    "Swiggy's figures after 1 Dec haven't come in yet, so there's no comparison.",
  ]);
  const whole = pnlFixture({ settled: true });
  expect(appLagNotes(whole.platforms, whole.pnl.columns, whole.pnl.toInclusive)).toEqual([]);
});

it("merges the missing-figures line and the no-comparison line into one, built from the data", () => {
  const data = pnlFixture({ settled: true, costs: "all" });
  const columns = data.pnl.columns.map((column) =>
    column.app === "swiggy"
      ? {
          ...column,
          rows: Object.fromEntries(
            Object.entries(column.rows).map(([key, cell]) => [
              key,
              { ...cell, state: "not-in-yet" as const, paise: null },
            ]),
          ),
        }
      : column,
  );
  const lines = appLagNotes(data.platforms, columns, data.pnl.toInclusive, [
    { app: "swiggy", lastDay: "2026-12-01" },
  ]);
  expect(lines).toEqual([
    "Swiggy's figures after 1 Dec haven't come in yet, so its column and the totals show Not in yet, and there's no comparison.",
  ]);
});

// Made-up figures in whole rupees (paise), shaped like the API's columns.
const cellOf = (
  paise: number,
  per100: number | null,
  state: PnlCell["state"] = "exact",
): PnlCell => ({
  state,
  paise,
  confirmedPaise: paise,
  per100,
  previousPaise: null,
});
const columnOf = (over: Partial<PnlColumn>): PnlColumn => ({
  key: "zomato",
  outletId: null,
  app: "zomato",
  isTotal: false,
  name: "Zomato",
  estimatedDays: 0,
  confirmedFrom: "2026-11-12",
  confirmedTo: "2026-11-21",
  estimatedFrom: null,
  estimatedTo: null,
  lastDaily: null,
  lagging: false,
  notes: [],
  rows: {},
  ...over,
});

it("splits the Ads cell into confirmed and estimated, naming the ad-spend × ratio cycle", () => {
  const ads: PnlCell = { ...cellOf(7_037_100, 12.91, "estimated"), confirmedPaise: 4_914_800 };
  const column = columnOf({
    estimatedDays: 5,
    confirmedTo: "2026-12-06",
    estimatedFrom: "2026-12-07",
    estimatedTo: "2026-12-11",
    adsEstimated: [{ app: "zomato", from: "2026-11-30", to: "2026-12-06", ratio: 1.18 }],
  });
  expect(adsSplit(ads, column)).toBe(
    "₹49,148 confirmed to 29 Nov, plus ≈\u00a0₹21,223 estimated: 30 Nov – 6 Dec as ad spend × 1.18, 7 – 11 Dec from the last 4 paid weeks.",
  );
  expect(adsSplit(cellOf(100_000, 1), column)).toBeNull();
});

it("says In plain words per app when the both-apps total isn't ready", () => {
  const zomato = columnOf({
    estimatedDays: 5,
    rows: {
      order_value: cellOf(54_512_600, null, "estimated"),
      money_to_bank: cellOf(24_908_600, 45.69, "estimated"),
    },
  });
  const swiggy = columnOf({
    key: "swiggy",
    app: "swiggy",
    name: "Swiggy",
    rows: { money_to_bank: { ...cellOf(0, null, "not-in-yet"), paise: null } },
  });
  const both = columnOf({
    key: "both",
    app: null,
    isTotal: true,
    name: "Both apps",
    rows: { money_to_bank: { ...cellOf(0, null, "not-in-yet"), paise: null } },
  });
  const words = plainWords({
    columns: [zomato, swiggy, both],
    from: "2026-11-12",
    toInclusive: "2026-12-11",
    profit: { ...cellOf(0, null, "not-complete"), paise: null, needs: ["rent"] },
  });
  expect(words).toBe(
    "On Zomato, about ₹46 of every ₹100 customers ordered reached your bank before your own costs (≈\u00a0₹2,49,086 of ≈\u00a0₹5,45,126). Swiggy's payouts after 21 Nov are not in, so its figure and the both-apps total are not ready. Your profit needs 1 more entry in Settings.",
  );
  expect(paidViewNote([zomato, swiggy, both], "2026-11-12", "2026-12-11")).toBeNull();
});

it("says which app left more of every ₹100, and why only when discounts explain it", () => {
  const app = (key: "zomato" | "swiggy", money: number, per: number, disc: number) =>
    columnOf({
      key,
      app: key,
      name: key === "zomato" ? "Zomato" : "Swiggy",
      rows: { money_to_bank: cellOf(money, per), discounts: cellOf(1, disc) },
    });
  const both = columnOf({
    key: "both",
    app: null,
    isTotal: true,
    name: "Both apps",
    rows: { order_value: cellOf(39_408_000, null), money_to_bank: cellOf(16_003_200, 40.61) },
  });
  const columns = [
    app("zomato", 9_693_900, 45.16, 17.79),
    app("swiggy", 6_309_300, 35.17, 27.31),
    both,
  ];
  const words = plainWords({
    columns,
    from: "2026-11-12",
    toInclusive: "2026-11-21",
    profit: null,
  });
  expect(words).toBe(
    "On 12 – 21 Nov, every day is paid on both apps, so nothing here is estimated. Customers ordered ₹3,94,080; after discounts, refunds, app charges and ads, ₹1,60,032 reached your bank: ₹41 of every ₹100. Zomato left you ₹45 of every ₹100 and Swiggy ₹35, mostly because your Swiggy discounts were ₹27 of every ₹100 against ₹18 on Zomato.",
  );
  expect(paidViewNote(columns, "2026-11-12", "2026-11-21")).toBe(
    "Every day from 12 – 21 Nov is in a payout file for both apps, so every figure is exact.",
  );
  // Discounts equal: no "mostly because".
  const flat = [app("zomato", 9_693_900, 45.16, 20), app("swiggy", 6_309_300, 35.17, 20), both];
  expect(
    plainWords({ columns: flat, from: "2026-11-12", toInclusive: "2026-11-21", profit: null }),
  ).not.toContain("mostly because");
});

it("writes the Check line for every column that has a figure", () => {
  const mk = (
    key: string,
    name: string,
    values: [number, number, number] | null,
    app: PnlColumn["app"],
  ) =>
    columnOf({
      key,
      name,
      app,
      isTotal: app == null,
      rows: values
        ? {
            total_sales: cellOf(values[0], null),
            app_costs: cellOf(values[1], null),
            money_to_bank: cellOf(values[2], null),
          }
        : { total_sales: { ...cellOf(0, null, "not-in-yet"), paise: null } },
    });
  const line = checkLine([
    mk("zomato", "Zomato", [17_689_900, 7_996_100, 9_693_900], "zomato"),
    mk("swiggy", "Swiggy", [12_989_000, 6_679_700, 6_309_300], "swiggy"),
    mk("both", "Both apps", [30_678_900, 14_675_700, 16_003_200], null),
  ]);
  expect(line).toBe(
    "Zomato: total sales ₹1,76,899 − app costs ₹79,961 = ₹96,939; Swiggy: total sales ₹1,29,890 − app costs ₹66,797 = ₹63,093; Both apps: total sales ₹3,06,789 − app costs ₹1,46,757 = ₹1,60,032. This is the same as Net Payout on the Payouts page. Money to your bank is not profit: food, staff and rent still come out of it.",
  );
  // A column that is Not in yet is left out; the others still show.
  const partial = checkLine([
    mk("zomato", "Zomato", [17_689_900, 7_996_100, 9_693_900], "zomato"),
    mk("swiggy", "Swiggy", null, "swiggy"),
  ]);
  expect(partial?.startsWith("Zomato:")).toBe(true);
  expect(partial).not.toContain("Swiggy:");
});

it("names Dine-in & takeaway sales in the (i) list whenever it is missing", () => {
  expect(needsText(["dine_in_sales", "food_packing"])?.tip).toContain("Dine-in & takeaway sales");
  expect(
    needsText(["dine_in_sales", "food_packing", "salaries", "rent", "utilities", "other_bills"])
      ?.tip,
  ).toContain("Dine-in & takeaway sales");
  expect(
    needsText([
      "food_packing",
      "salaries",
      "rent",
      "utilities",
      "other_bills",
      "interest_tax",
      "dine_in_sales",
    ])?.tip,
  ).toContain("Dine-in & takeaway sales");
});
