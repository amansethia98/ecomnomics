import type { OwnerCostChange, OwnerCostRow, OwnerCostsData, PnlInputKey } from "@rakazo/contracts";
import { COST_INPUTS, costRowsVersion } from "@rakazo/contracts";

/**
 * Made-up costs for the dev page and tests. No real restaurant: "Outlet N" names only.
 * Today is fixed at 14 Dec 2026 so screenshots and tests don't move.
 */
export type CostsFixtureState = "empty" | "filled" | "outlets" | "future";

const TODAY = "2026-12-14";
const STAMP = "2026-12-01T06:30:00.000Z";

function keyFor(input: PnlInputKey, unit: "paise" | "pct"): string {
  const def = COST_INPUTS.find((item) => item.key === input);
  if (!def) throw new Error(input);
  const key = unit === "pct" ? def.pctKey : def.moneyKey;
  if (!key) throw new Error(`${input} has no ${unit} key`);
  return key;
}

function row(
  id: number,
  input: PnlInputKey,
  value: number,
  effectiveFrom: string,
  extra: Partial<OwnerCostRow> = {},
): OwnerCostRow {
  const unit = extra.unit ?? (input === "food_packing" ? "pct" : "paise");
  return {
    id: `fixture-${id}`,
    outletId: null,
    key: keyFor(input, unit),
    unit,
    value,
    effectiveFrom,
    createdAt: STAMP,
    supersededAt: null,
    ...extra,
  };
}

const RUPEE = 100;

export function costsFixture({
  state = "empty",
  outlets = 2,
  canEdit = true,
}: {
  state?: CostsFixtureState;
  outlets?: number;
  canEdit?: boolean;
} = {}): OwnerCostsData {
  const outletList = Array.from({ length: Math.max(1, outlets) }, (_, index) => ({
    id: `outlet-${index + 1}`,
    name: `Outlet ${index + 1}`,
  }));
  const rows: OwnerCostRow[] = [];
  if (state !== "empty") {
    rows.push(
      row(1, "food_packing", 30, "2026-08-01"),
      row(2, "salaries", 110_000 * RUPEE, "2026-08-01"),
      row(3, "rent", 48_000 * RUPEE, "2026-08-01", { supersededAt: null }),
      row(4, "rent", 50_000 * RUPEE, "2026-09-01"),
      row(5, "rent", 550_000 * RUPEE, "2026-12-01", {
        createdAt: "2026-12-05T05:00:00.000Z",
        supersededAt: "2026-12-05T05:02:00.000Z",
      }),
      row(6, "rent", 55_000 * RUPEE, "2026-12-01", { createdAt: "2026-12-05T05:02:00.000Z" }),
      row(7, "utilities", 18_000 * RUPEE, "2026-08-01"),
      row(8, "other_bills", 12_000 * RUPEE, "2026-08-01"),
      row(9, "dine_in_sales", 0, "2026-08-01"),
    );
  }
  if (state === "outlets") {
    rows.push(row(10, "rent", 30_000 * RUPEE, "2026-10-01", { outletId: "outlet-2" }));
  }
  if (state === "future") {
    rows.push(row(11, "interest_tax", 9_000 * RUPEE, "2027-01-01"));
  }
  return {
    restaurantName: "Sample Kitchen",
    outlets: outletList,
    firstReportDay: "2026-08-16",
    firstReportMonth: "2026-08-01",
    currentMonth: "2026-12-01",
    today: TODAY,
    rows,
    version: costRowsVersion(rows),
    canEdit,
  };
}

/** What the server does with a save, on the fixture: replace the same month, add the rest. */
export function applyFixtureSave(
  data: OwnerCostsData,
  changes: readonly OwnerCostChange[],
): OwnerCostsData {
  const now = new Date().toISOString();
  let next = 0;
  const rows = data.rows.map((item) => ({ ...item }));
  for (const change of changes) {
    const input = COST_INPUTS.find(
      (def) => def.moneyKey === change.key || def.pctKey === change.key,
    );
    const keys = input ? [input.moneyKey, input.pctKey].filter(Boolean) : [change.key];
    for (const item of rows) {
      if (
        item.supersededAt === null &&
        item.outletId === change.outletId &&
        keys.includes(item.key) &&
        item.effectiveFrom === change.effectiveFrom
      ) {
        item.supersededAt = now;
      }
    }
    next += 1;
    rows.push({
      id: `saved-${Date.now()}-${next}`,
      outletId: change.outletId,
      key: change.key,
      unit: change.unit,
      value: change.value,
      effectiveFrom: change.effectiveFrom,
      createdAt: now,
      supersededAt: null,
    });
  }
  return { ...data, rows, version: costRowsVersion(rows) };
}
