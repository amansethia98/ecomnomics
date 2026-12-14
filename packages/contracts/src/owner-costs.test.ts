import { describe, expect, it } from "vitest";
import type { OwnerCostRow } from "./owner-costs.js";
import {
  addMonths,
  andList,
  COST_INPUTS,
  COST_MONEY_MAX_PAISE,
  costChangesProblem,
  costInputStatus,
  costMonthChoices,
  costProgress,
  costRowsAsInputs,
  costRowsVersion,
  costSoftQuestions,
  indianNumber,
  monthLabel,
  OwnerCostsSaveSchema,
  parseCostText,
  pastedCostProblem,
  perDayRupees,
  typedCostText,
} from "./owner-costs.js";
import type { OwnerInputRow } from "./owner-inputs.js";
import { ownerInputDayValue } from "./owner-inputs.js";
import type { PnlInputKey } from "./owner-pnl.js";
import { buildPnl, PNL_INPUT_KEYS } from "./owner-pnl.js";

// Made-up outlets and amounts only.
let id = 0;
function row(key: string, value: number, over: Partial<OwnerCostRow> = {}): OwnerCostRow {
  id += 1;
  return {
    id: `row-${id}`,
    outletId: null,
    key,
    unit: key.endsWith("_pct") ? "pct" : "paise",
    value,
    effectiveFrom: "2026-08-01",
    createdAt: "2026-12-14T04:00:00.000Z",
    supersededAt: null,
    ...over,
  };
}

const ALL = ["outlet-1"];
function statuses(rows: OwnerInputRow[], today = "2026-12-14", selected = ALL, all = ALL) {
  return Object.fromEntries(
    PNL_INPUT_KEYS.map((key) => [key, costInputStatus(rows, key, today, selected, all)]),
  ) as Record<PnlInputKey, ReturnType<typeof costInputStatus>>;
}

describe("typing and checking a cost", () => {
  it("formats money with Indian grouping while typing, and keeps a minus or letters as typed", () => {
    expect(typedCostText("110000", "paise")).toBe("1,10,000");
    expect(typedCostText("₹ 1,20,000", "paise")).toBe("1,20,000");
    expect(typedCostText("1200.567", "paise")).toBe("1,200.56");
    expect(typedCostText("-5", "paise")).toBe("-5");
    expect(typedCostText("1.5 lakh", "paise")).toBe("1.5 lakh");
    expect(typedCostText("abc", "pct")).toBe("abc");
    expect(typedCostText("28.5", "pct")).toBe("28.5");
    expect(typedCostText("0", "paise")).toBe("0");
    expect(typedCostText("007", "paise")).toBe("7");
    expect(indianNumber(12345678)).toBe("1,23,45,678");
  });

  it("tells blank from 0 and gives the exact messages", () => {
    expect(parseCostText("", "paise")).toEqual({ kind: "blank" });
    expect(parseCostText("   ", "pct")).toEqual({ kind: "blank" });
    expect(parseCostText("0", "paise")).toEqual({ kind: "ok", value: 0 });
    expect(parseCostText("0", "pct")).toEqual({ kind: "ok", value: 0 });
    expect(parseCostText("₹ 1,20,000", "paise")).toEqual({ kind: "ok", value: 12_000_000 });
    expect(parseCostText("1,20,000.50", "paise")).toEqual({ kind: "ok", value: 12_000_050 });
    expect(parseCostText("-5", "paise")).toEqual({ kind: "error", message: "Use 0 or more." });
    expect(parseCostText("1.5 lakh", "paise")).toEqual({
      kind: "error",
      message: "Type the number in full, like 150000.",
    });
    expect(parseCostText("−5", "pct")).toEqual({ kind: "error", message: "Use 0 or more." });
    expect(parseCostText("5k", "paise")).toEqual({
      kind: "error",
      message: "Type the number in full, like 150000.",
    });
    expect(parseCostText("abc", "paise")).toEqual({
      kind: "error",
      message: "Type the number in full, like 150000.",
    });
    expect(parseCostText("rs 5,000", "paise")).toEqual({ kind: "ok", value: 500_000 });
    expect(parseCostText("101", "pct")).toEqual({
      kind: "error",
      message: "A share can't be more than 100%.",
    });
    expect(parseCostText("100", "pct")).toEqual({ kind: "ok", value: 100 });
    expect(parseCostText("1000000001", "paise").kind).toBe("error");
    expect(parseCostText("100000000", "paise")).toEqual({
      kind: "ok",
      value: COST_MONEY_MAX_PAISE,
    });
    expect(pastedCostProblem("120000")).toBeNull();
    expect(pastedCostProblem("-1")).toBe("Use 0 or more.");
    expect(pastedCostProblem("2 crore")).toBe("Type the number in full, like 150000.");
  });

  it("asks soft questions over 60% and on a 5 times jump", () => {
    expect(costSoftQuestions({ unit: "pct", value: 60, last: null })).toEqual([]);
    expect(costSoftQuestions({ unit: "pct", value: 60.5, last: null })).toEqual(["pct_high"]);
    const last = { unit: "paise", value: 5_500_000 };
    expect(costSoftQuestions({ unit: "paise", value: 27_500_000, last })).toEqual(["jump"]);
    expect(costSoftQuestions({ unit: "paise", value: 1_100_000, last })).toEqual(["jump"]);
    expect(costSoftQuestions({ unit: "paise", value: 6_000_000, last })).toEqual([]);
    // From 0 there is no jump question.
    expect(
      costSoftQuestions({ unit: "paise", value: 1, last: { unit: "paise", value: 0 } }),
    ).toEqual([]);
  });

  it("spreads a month over its days in whole rupees", () => {
    expect(perDayRupees(6_000_000, "2027-01-01")).toBe(1_935);
    expect(perDayRupees(2_800_000, "2026-02-01")).toBe(1_000);
    expect(perDayRupees(2_900_000, "2028-02-01")).toBe(1_000);
    expect(perDayRupees(3_000_000, "2026-11-01")).toBe(1_000);
  });

  it("offers months from the first report to 12 months ahead", () => {
    const months = costMonthChoices("2026-08-01", "2026-12-01");
    expect(months[0]).toBe("2026-08-01");
    expect(months.at(-1)).toBe("2027-12-01");
    expect(months).toHaveLength(17);
    expect(addMonths("2026-12-01", 1)).toBe("2027-01-01");
    expect(monthLabel("2027-01-01")).toBe("Jan 2027");
    expect(andList(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("the server's check of a save", () => {
  const context = { firstReportMonth: "2026-08-01", currentMonth: "2026-12-01", outletIds: ALL };
  const ok = {
    outletId: null,
    key: "rent_month" as const,
    unit: "paise" as const,
    value: 5_500_000,
    effectiveFrom: "2026-08-01",
  };
  it("accepts what the screen accepts", () => {
    expect(costChangesProblem([ok], context)).toBeNull();
    expect(
      costChangesProblem([{ ...ok, key: "food_cost_pct", unit: "pct", value: 28.5 }], context),
    ).toBeNull();
    expect(costChangesProblem([{ ...ok, value: 0 }], context)).toBeNull();
  });
  it("refuses what the screen refuses", () => {
    expect(costChangesProblem([{ ...ok, value: -1 }], context)).toBe("Use 0 or more.");
    expect(costChangesProblem([{ ...ok, unit: "pct" }], context)).toMatch(/wrong unit/);
    expect(
      costChangesProblem([{ ...ok, key: "food_cost_pct", unit: "pct", value: 101 }], context),
    ).toMatch(/100%/);
    expect(costChangesProblem([{ ...ok, value: COST_MONEY_MAX_PAISE + 1 }], context)).toMatch(
      /Check the zeros/,
    );
    expect(costChangesProblem([{ ...ok, value: 10.5 }], context)).toMatch(/2 digits/);
    expect(costChangesProblem([{ ...ok, effectiveFrom: "2026-07-01" }], context)).toMatch(
      /first report/,
    );
    expect(costChangesProblem([{ ...ok, effectiveFrom: "2028-01-01" }], context)).toMatch(
      /12 months/,
    );
    expect(costChangesProblem([{ ...ok, outletId: "elsewhere" }], context)).toMatch(/Outlet/);
    expect(costChangesProblem([ok, { ...ok, value: 1 }], context)).toMatch(/twice/);
    // Food as % and as ₹ for the same outlet and month is one cost twice.
    expect(
      costChangesProblem(
        [
          { ...ok, key: "food_cost_month" },
          { ...ok, key: "food_cost_pct", unit: "pct", value: 30 },
        ],
        context,
      ),
    ).toMatch(/twice/);
    expect(
      OwnerCostsSaveSchema.safeParse({
        version: "0:",
        changes: [{ ...ok, key: "takeaway_sales_month" }],
      }).success,
    ).toBe(false);
    expect(OwnerCostsSaveSchema.safeParse({ version: "0:", changes: [] }).success).toBe(false);
    // Text where a number belongs (the screen never sends it) is refused by the schema.
    for (const value of ["1.5 lakh", "-5", null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        OwnerCostsSaveSchema.safeParse({ version: "0:", changes: [{ ...ok, value }] }).success,
      ).toBe(false);
    }
  });
  it("changes the version when a row is added or replaced", () => {
    const a = [row("rent_month", 1)];
    const b = [...a, row("rent_month", 2, { createdAt: "2026-12-14T05:00:00.000Z" })];
    expect(costRowsVersion(a)).not.toBe(costRowsVersion(b));
    expect(costRowsVersion([])).toBe("0:");
  });
});

describe("counting what is added (in step with the P&L)", () => {
  it("counts 0, 2, 6 and 7 inputs, and ₹0 counts as added", () => {
    expect(costProgress(statuses([])).added).toBe(0);
    const two = costRowsAsInputs([row("food_cost_pct", 30), row("dinein_sales_month", 0)]);
    const p2 = costProgress(statuses(two));
    expect(p2.added).toBe(2);
    expect(p2.milestones.map((m) => [m.have, m.need])).toEqual([
      [2, 2],
      [2, 6],
      [2, 7],
    ]);
    const six = costRowsAsInputs([
      row("food_cost_month", 3_000_000),
      row("salaries_month", 0),
      row("rent_month", 0),
      row("electricity_month", 0),
      row("other_month", 0),
      row("dinein_sales_month", 0),
    ]);
    const p6 = costProgress(statuses(six));
    expect(p6.added).toBe(6);
    expect(p6.milestones[2]?.missing).toEqual(["interest_tax"]);
    const seven = [...six, ...costRowsAsInputs([row("interest_tax_month", 0)])];
    expect(costProgress(statuses(seven)).added).toBe(7);
    expect(COST_INPUTS).toHaveLength(7);
  });

  it("names missing inputs in the Next order", () => {
    const p = costProgress(statuses(costRowsAsInputs([row("rent_month", 1)])));
    expect(p.milestones[0]?.missing).toEqual(["food_packing", "dine_in_sales"]);
    expect(p.milestones[1]?.missing).toEqual([
      "food_packing",
      "dine_in_sales",
      "salaries",
      "utilities",
      "other_bills",
    ]);
  });

  it("does not count a cost whose only row starts in a future month", () => {
    const rows = costRowsAsInputs([row("rent_month", 1, { effectiveFrom: "2027-01-01" })]);
    const status = costInputStatus(rows, "rent", "2026-12-14", ALL, ALL);
    expect(status).toEqual({ key: "rent", state: "starts", startsFrom: "2027-01-01" });
    expect(costProgress(statuses(rows)).added).toBe(0);
    // From that month on it counts.
    expect(costInputStatus(rows, "rent", "2027-01-01", ALL, ALL).state).toBe("added");
  });

  it("ignores replaced rows", () => {
    const rows = costRowsAsInputs([
      row("rent_month", 1, { supersededAt: "2026-12-14T05:00:00.000Z" }),
    ]);
    expect(costInputStatus(rows, "rent", "2026-12-14", ALL, ALL).state).toBe("not-added");
  });

  it("uses an outlet's own number instead of All outlets for that outlet", () => {
    const two = ["outlet-1", "outlet-2"];
    const rows = costRowsAsInputs([row("rent_month", 1, { outletId: "outlet-1" })]);
    // Only outlet 1 has rent: All outlets is not covered, outlet 1 alone is.
    expect(costInputStatus(rows, "rent", "2026-12-14", two, two).state).toBe("not-added");
    expect(costInputStatus(rows, "rent", "2026-12-14", ["outlet-1"], two).state).toBe("added");
    const both = [...rows, ...costRowsAsInputs([row("rent_month", 2)])];
    expect(costInputStatus(both, "rent", "2026-12-14", two, two).state).toBe("added");
    // Food as % for one outlet and ₹ for the rest can't be added into one figure.
    const mixed = costRowsAsInputs([
      row("food_cost_pct", 30, { outletId: "outlet-1" }),
      row("food_cost_month", 100),
    ]);
    expect(costInputStatus(mixed, "food_packing", "2026-12-14", two, two).state).toBe("mixed");
  });

  it("an outlet's own number replaces All outlets for that outlet, and only for it", () => {
    const two = ["outlet-1", "outlet-2"];
    const rows = costRowsAsInputs([
      row("rent_month", 5_500_000),
      row("rent_month", 3_000_000, { outletId: "outlet-2", effectiveFrom: "2026-10-01" }),
    ]);
    const rent = ["rent_month"];
    // Outlet 2 uses its own ₹30,000, Outlet 1 still uses All outlets' ₹55,000.
    expect(ownerInputDayValue(rows, rent, "2026-12-14", ["outlet-2"], two)).toMatchObject({
      unit: "paise",
      value: 3_000_000,
    });
    expect(ownerInputDayValue(rows, rent, "2026-12-14", ["outlet-1"], two)).toMatchObject({
      unit: "paise",
      value: 5_500_000,
    });
    // Before its own number starts, All outlets covers both outlets again.
    expect(ownerInputDayValue(rows, rent, "2026-09-30", two, two)).toMatchObject({
      value: 5_500_000,
    });
    expect(ownerInputDayValue(rows, rent, "2026-09-30", ["outlet-2"], two)).toBeNull();
    // A newer own number replaces the older own number; All outlets stays out of it.
    const newer = [
      ...rows,
      ...costRowsAsInputs([
        row("rent_month", 3_500_000, { outletId: "outlet-2", effectiveFrom: "2026-12-01" }),
      ]),
    ];
    expect(ownerInputDayValue(newer, rent, "2026-12-14", ["outlet-2"], two)).toMatchObject({
      value: 3_500_000,
    });
    expect(ownerInputDayValue(newer, rent, "2026-11-30", ["outlet-2"], two)).toMatchObject({
      value: 3_000_000,
    });
  });

  it("gives the same missing list as the P&L's Needs for a covered range", () => {
    const cases: OwnerCostRow[][] = [
      [],
      [row("food_cost_pct", 30), row("dinein_sales_month", 0)],
      [row("food_cost_month", 100), row("rent_month", 0), row("takeaway_sales_month", 5)],
      [
        row("food_cost_pct", 30),
        row("salaries_month", 1),
        row("rent_month", 1),
        row("electricity_month", 1),
        row("other_month", 1),
        row("dinein_sales_month", 1),
      ],
      [
        row("food_cost_pct", 30),
        row("food_cost_month", 3_000_000, { effectiveFrom: "2026-09-01" }),
        row("salaries_month", 1),
        row("rent_month", 1),
        row("electricity_month", 1),
        row("other_month", 1),
        row("dinein_sales_month", 0),
        row("interest_tax_month", 0),
      ],
    ];
    for (const rows of cases) {
      const inputs = costRowsAsInputs(rows);
      const progress = costProgress(statuses(inputs, "2026-11-10"));
      const pnl = buildPnl({
        from: "2026-11-01",
        toInclusive: "2026-11-10",
        compareFrom: null,
        compareToInclusive: null,
        compareOn: false,
        filter: "all",
        platforms: [{ platform: "zomato", name: "Zomato" }],
        inputs,
        selectedOutletIds: ALL,
        allOutletIds: ALL,
      });
      const column = pnl.columns.find((item) => item.isTotal);
      for (const milestone of progress.milestones) {
        const cell = column?.rows[milestone.key];
        const needs = cell?.state === "not-complete" ? (cell.needs ?? []) : [];
        expect([...needs].sort()).toEqual([...milestone.missing].sort());
      }
    }
  });
});
