import { describe, expect, it } from "vitest";
import {
  OVERVIEW_CARD_DEFS,
  OVERVIEW_CARD_KEYS,
  OverviewDataSchema,
  OwnerOverviewQuerySchema,
  overviewLiveEnabled,
} from "./owner-overview.js";

describe("OwnerOverviewQuerySchema", () => {
  it("defaults to the last 7 days, all apps, compare on and daily points", () => {
    expect(OwnerOverviewQuerySchema.parse({})).toEqual({
      platform: "all",
      preset: "last_7",
      compare: "on",
      grain: "day",
    });
  });

  it("needs both dates for a custom range, in order, and only then", () => {
    expect(OwnerOverviewQuerySchema.safeParse({ preset: "custom" }).success).toBe(false);
    expect(
      OwnerOverviewQuerySchema.safeParse({
        preset: "custom",
        from: "2026-02-10",
        toInclusive: "2026-02-01",
      }).success,
    ).toBe(false);
    expect(
      OwnerOverviewQuerySchema.parse({
        preset: "custom",
        from: "2026-02-01",
        toInclusive: "2026-02-10",
      }),
    ).toMatchObject({ from: "2026-02-01", toInclusive: "2026-02-10" });
    expect(OwnerOverviewQuerySchema.safeParse({ from: "2026-02-01" }).success).toBe(false);
  });

  it("rejects unknown presets, grains and fields", () => {
    expect(OwnerOverviewQuerySchema.safeParse({ preset: "last_year" }).success).toBe(false);
    expect(OwnerOverviewQuerySchema.safeParse({ grain: "year" }).success).toBe(false);
    expect(OwnerOverviewQuerySchema.safeParse({ extra: 1 }).success).toBe(false);
    expect(OwnerOverviewQuerySchema.safeParse({ outletIds: [] }).success).toBe(false);
  });
});

describe("overviewLiveEnabled", () => {
  it("is off unless the restaurant is listed or every restaurant is", () => {
    expect(overviewLiveEnabled(undefined, "r1")).toBe(false);
    expect(overviewLiveEnabled("", "r1")).toBe(false);
    expect(overviewLiveEnabled("  ", "r1")).toBe(false);
    expect(overviewLiveEnabled("r2", "r1")).toBe(false);
    expect(overviewLiveEnabled("r2, r1", "r1")).toBe(true);
    expect(overviewLiveEnabled("*", "r1")).toBe(true);
    expect(overviewLiveEnabled("r10", "r1")).toBe(false);
  });
});

describe("Overview cards", () => {
  it("defines every card once, in page order", () => {
    expect(OVERVIEW_CARD_DEFS.map((card) => card.key)).toEqual([...OVERVIEW_CARD_KEYS]);
  });

  it("rejects a response missing a field the screen reads", () => {
    expect(OverviewDataSchema.safeParse({ asOf: "2026-03-07" }).success).toBe(false);
  });
});
