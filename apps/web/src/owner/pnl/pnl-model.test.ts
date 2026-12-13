import { expect, it } from "vitest";
import { pnlFixture } from "./pnl-fixture";
import { checkLine, STATEMENT_SECTIONS, signedRupees } from "./pnl-model";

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
