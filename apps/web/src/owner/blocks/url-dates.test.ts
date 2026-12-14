import { describe, expect, it } from "vitest";
import {
  carriedParams,
  carriedSearch,
  isBackwardsRange,
  lastMonthParams,
  liveInitialFromUrl,
  urlDatesKey,
  withFilters,
} from "./url-dates";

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

describe("dates and app carried between pages", () => {
  it("writes a page's filters into the address and keeps the other keys", () => {
    const next = withFilters(
      new URLSearchParams("readonly=1&preset=last_7&compare=off&outlet=o1"),
      {
        preset: "custom",
        custom: { from: "2026-11-01", toInclusive: "2026-11-10" },
        platform: "swiggy",
        compare: "on",
      },
    );
    expect(Object.fromEntries(next)).toEqual({
      readonly: "1",
      outlet: "o1",
      preset: "custom",
      from: "2026-11-01",
      to: "2026-11-10",
      platform: "swiggy",
    });
  });

  it("drops dates when a preset replaces a custom range, and 'all apps' leaves no platform", () => {
    const next = withFilters(
      new URLSearchParams(
        "preset=custom&from=2026-11-01&to=2026-11-10&toInclusive=x&platform=zomato",
      ),
      {
        preset: "last_30",
        platform: "all",
        compare: "off",
      },
    );
    expect(Object.fromEntries(next)).toEqual({ preset: "last_30", compare: "off" });
  });

  it("builds a nav link search from the read-only flag plus the dates and app only", () => {
    const params = new URLSearchParams(
      "readonly=1&range=7d&preset=last_month&platform=swiggy&outlet=o1",
    );
    expect(Object.fromEntries(carriedParams(params))).toEqual({
      preset: "last_month",
      platform: "swiggy",
    });
    expect(query(carriedSearch(params, true))).toEqual({
      readonly: "1",
      preset: "last_month",
      platform: "swiggy",
    });
    expect(carriedSearch(new URLSearchParams(""), false)).toBe("");
    expect(carriedSearch(new URLSearchParams(""), true)).toBe("?readonly=1");
  });

  it("a written address reads back as the same filters", () => {
    const filters = {
      preset: "custom" as const,
      custom: { from: "2026-11-01", toInclusive: "2026-11-10" },
      platform: "zomato",
      compare: "off" as const,
    };
    expect(liveInitialFromUrl(withFilters(new URLSearchParams(), filters))).toEqual({
      preset: "custom",
      custom: filters.custom,
      platform: "zomato",
      compare: "off",
    });
  });
});

function query(search: string) {
  return Object.fromEntries(new URLSearchParams(search.replace(/^\?/, "")));
}
