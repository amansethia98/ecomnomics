import { describe, expect, it } from "vitest";
import {
  clampedDays,
  dayHealth,
  healthForWindow,
  lagBannerForRead,
  swiggyFirstUnclosedDay,
  valueForHealth,
} from "./data-health.js";

const AS_OF = "2026-11-29";

describe("data-health record (item J)", () => {
  it("treats a first stored day as fresh", () => {
    const row = dayHealth(
      {
        date: "2026-11-27",
        platform: "swiggy",
        stores: [{ fetchId: "f1", storedAt: `${AS_OF}T00:00:00+05:30` }],
      },
      AS_OF,
    );
    expect(row).toMatchObject({ status: "fresh", lagBanner: false });
  });

  it("marks a day restated when a later file replaces the numbers", () => {
    const row = dayHealth(
      {
        date: "2026-11-22",
        platform: "zomato",
        stores: [
          { fetchId: "f1", storedAt: "2026-11-23T05:30:00+05:30" },
          { fetchId: "f2", storedAt: "2026-11-29T05:30:00+05:30" },
        ],
      },
      AS_OF,
    );
    expect(row.status).toBe("restated");
  });

  it("describes the 22-27 Nov Swiggy clamp (effectivePeriodEnd 28 Nov) as late, not zero", () => {
    // Requested 22 Nov inclusive through 29 Nov exclusive; page only went to 27 Nov
    // so effectivePeriodEnd is 2026-11-28. 28 Nov is late.
    expect(clampedDays("2026-11-22", "2026-11-29", "2026-11-28")).toEqual(["2026-11-28"]);
    expect(swiggyFirstUnclosedDay(AS_OF)).toBe("2026-11-28");
    const late = dayHealth(
      { date: "2026-11-28", platform: "swiggy", stores: [], clampedOff: true },
      AS_OF,
    );
    expect(late).toMatchObject({ status: "late", lagBanner: true });
    expect(valueForHealth(late.status, undefined)).toBeNull();
    expect(valueForHealth(late.status, 0)).toBe(0); // a real stored zero may stand; unstored is null
    expect(valueForHealth("missing", undefined)).toBeNull();
    expect(valueForHealth("missing", null)).toBeNull();
  });

  it("records an older unstored day as missing, never as zero", () => {
    const missing = dayHealth({ date: "2026-11-10", platform: "zomato", stores: [] }, AS_OF);
    expect(missing).toMatchObject({ status: "missing", lagBanner: false });
    expect(valueForHealth(missing.status, undefined)).toBeNull();
  });

  it("sets the Swiggy lag banner on a read that includes a late day, and not on Zomato", () => {
    const days = healthForWindow(
      [
        { date: "2026-11-27", platform: "swiggy", stores: [{ fetchId: "f1", storedAt: "t" }] },
        { date: "2026-11-28", platform: "swiggy", stores: [], clampedOff: true },
        { date: "2026-11-10", platform: "swiggy", stores: [] },
      ],
      AS_OF,
    );
    expect(days.map((d) => d.status)).toEqual(["fresh", "late", "missing"]);
    expect(lagBannerForRead("swiggy", days)).toBe(true);
    expect(lagBannerForRead("all", days)).toBe(true);
    expect(lagBannerForRead("zomato", days)).toBeNull();
  });
});
