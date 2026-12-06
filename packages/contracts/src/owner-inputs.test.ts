import { describe, expect, it } from "vitest";
import type { OwnerInputRow } from "./owner-inputs.js";
import { resolveOwnerInput } from "./owner-inputs.js";

const rows: OwnerInputRow[] = [
  {
    outletId: null,
    key: "rent_month",
    unit: "paise",
    valueNumeric: 5_000_000,
    valueText: null,
    effectiveFrom: "2026-01-01",
    supersededAt: null,
  },
  {
    outletId: "outlet-a",
    key: "rent_month",
    unit: "paise",
    valueNumeric: 6_000_000,
    valueText: null,
    effectiveFrom: "2026-03-01",
    supersededAt: null,
  },
  {
    outletId: null,
    key: "food_cost_pct",
    unit: "pct",
    valueNumeric: 30,
    valueText: null,
    effectiveFrom: "2026-06-01",
    supersededAt: null,
  },
];

describe("resolveOwnerInput", () => {
  it("uses the latest effectiveFrom on or before the day, and an outlet row beats a restaurant-wide one", () => {
    expect(resolveOwnerInput(rows, "rent_month", "2026-02-15")?.valueNumeric).toBe(5_000_000);
    expect(resolveOwnerInput(rows, "rent_month", "2026-03-15", "outlet-a")?.valueNumeric).toBe(
      6_000_000,
    );
    expect(resolveOwnerInput(rows, "rent_month", "2026-03-15", "outlet-b")?.valueNumeric).toBe(
      5_000_000,
    );
  });

  it("never zero-fills a day before the first effectiveFrom", () => {
    expect(resolveOwnerInput(rows, "food_cost_pct", "2026-05-31")).toBeNull();
    expect(resolveOwnerInput(rows, "ads_gst_rate", "2026-12-01")).toBeNull();
  });
});
