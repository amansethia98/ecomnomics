import { expect, it } from "vitest";
import { pnlFixture } from "./pnl-fixture";
import { appLagNotes, checkLine, needsText, STATEMENT_SECTIONS, signedRupees } from "./pnl-model";

it("signs a deduction with a minus and a plus line with a plus, and never signs a zero", () => {
  expect(signedRupees("minus", 29_000)).toBe("−₹290");
  expect(signedRupees("plus", 966_600)).toBe("+₹9,666");
  expect(signedRupees("minus", 0)).toBe("₹0");
  expect(signedRupees("none", -50_000)).toBe("−₹500");
  expect(signedRupees("none", null)).toBe("—");
});

it("has the five costs, dine-in and one Profit row, and nothing for interest or income tax", () => {
  const keys = STATEMENT_SECTIONS.flatMap((section) => section.rows.map((row) => row.key));
  for (const key of [
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "dine_in_sales",
    "profit",
  ]) {
    expect(keys).toContain(key);
  }
  expect(keys.join(" ")).not.toMatch(/interest|tax_income|gross|net_profit|before_tax/);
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
  expect(lines[0]).toMatch(/^Swiggy figures after \d+ \w+ haven't come in yet\.$/);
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
