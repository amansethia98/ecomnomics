import { describe, expect, it } from "vitest";
import {
  COMPARE_APPS_FIXED_KEYS,
  COMPARE_LIVE_OFF_CODE,
  CompareDataSchema,
  compareMetricsStorageKey,
  OwnerCompareQuerySchema,
} from "./owner-compare.js";

describe("owner-compare contracts", () => {
  it("round-trips a minimal Compare payload and keeps storage / live codes stable", () => {
    expect(COMPARE_LIVE_OFF_CODE).toBe("compare_live_off");
    expect(compareMetricsStorageKey("rest_1", "apps")).toBe(
      "ecomnomics.compare.metrics.rest_1.apps",
    );
    expect(COMPARE_APPS_FIXED_KEYS).toContain("sales");

    const query = OwnerCompareQuerySchema.parse({
      preset: "last_7",
      platform: "all",
      compare: "on",
    });
    expect(query.preset).toBe("last_7");

    const parsed = CompareDataSchema.safeParse({
      asOf: "2026-12-01",
      lastUpdatedLabel: "",
      outletLabel: "1 outlets",
      outlets: [{ id: "o1", name: "Outlet 1" }],
      note: "",
      platforms: [],
      payoutWeekLabel: "",
      rangeFrom: "2026-11-25",
      rangeToInclusive: "2026-12-01",
      compareFrom: "2026-11-18",
      compareToInclusive: "2026-11-24",
      apps: ["zomato", "swiggy"],
      defaultView: "apps",
      appsBlock: {
        kind: "same",
        apps: ["zomato", "swiggy"],
        sharedDays: ["2026-11-25"],
        missingDays: [],
        rangeFrom: "2026-11-25",
        rangeToInclusive: "2026-12-01",
        compareFrom: "2026-11-18",
        compareToInclusive: "2026-11-24",
        notInYet: null,
        dayRows: [],
        per100: {
          zomato: null,
          swiggy: null,
          previousZomato: null,
          previousSwiggy: null,
        },
        partialCompare: false,
      },
      outletsBlock: {
        rows: [],
        total: null,
        rangeFrom: "2026-11-25",
        rangeToInclusive: "2026-12-01",
      },
      menu: null,
    });
    expect(parsed.success).toBe(true);
  });
});
