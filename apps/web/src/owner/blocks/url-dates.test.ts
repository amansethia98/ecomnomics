import { describe, expect, it } from "vitest";
import { isBackwardsRange, lastMonthParams, liveInitialFromUrl, urlDatesKey } from "./url-dates";

const read = (query: string) => liveInitialFromUrl(new URLSearchParams(query));

describe("dates typed in the address", () => {
  it("opens on custom dates from from/to alone", () => {
    expect(read("from=2026-11-01&to=2026-11-30")).toEqual({
      preset: "custom",
      custom: { from: "2026-11-01", toInclusive: "2026-11-30" },
    });
  });

  it("reads a preset, an app and compare", () => {
    expect(read("preset=last_month&platform=swiggy&compare=off")).toEqual({
      preset: "last_month",
      platform: "swiggy",
      compare: "off",
    });
  });

  it("ignores an unknown preset, a bad day or a half range", () => {
    expect(read("preset=forever")).toEqual({});
    expect(read("from=2026-11-01&to=30-11-2026")).toEqual({});
    expect(read("preset=custom&from=2026-11-01")).toEqual({});
  });

  it("keeps backwards dates so the page can say so, and fixes them to last month", () => {
    const initial = read("from=2026-11-30&to=2026-11-01&readonly=1");
    expect(isBackwardsRange(initial)).toBe(true);
    expect(isBackwardsRange(read("from=2026-11-01&to=2026-11-01"))).toBe(false);
    const fixed = lastMonthParams(new URLSearchParams("from=2026-11-30&to=2026-11-01&readonly=1"));
    expect(fixed.get("preset")).toBe("last_month");
    expect(fixed.get("from")).toBeNull();
    expect(fixed.get("to")).toBeNull();
    expect(fixed.get("readonly")).toBe("1");
  });

  it("changes its key only when the dates change", () => {
    const a = urlDatesKey(new URLSearchParams("from=2026-11-01&to=2026-11-30&card=orders"));
    const b = urlDatesKey(new URLSearchParams("from=2026-11-01&to=2026-11-30&card=sales"));
    const c = urlDatesKey(new URLSearchParams("from=2026-11-02&to=2026-11-30"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
