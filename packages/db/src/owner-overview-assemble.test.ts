import { describe, expect, it } from "vitest";
import type {
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import {
  appLagNote,
  chooseWeeks,
  likeForLikeDays,
  liveFeeds,
  overviewAsOf,
  overviewScopedWindow,
  paidWeeks,
  staleFeedNote,
  sumWeek,
} from "./owner-overview-assemble.js";

function cycle(
  partial: Partial<OverviewCycleRow> & Pick<OverviewCycleRow, "outletId" | "from">,
): OverviewCycleRow {
  return {
    platform: "zomato",
    cycleId: `${partial.outletId}-${partial.from}`,
    toInclusive: partial.from,
    paidAmountPaise: 100,
    grossSalesPaise: 200,
    commissionPaise: null,
    platformFeesPaise: null,
    taxesPaise: null,
    tdsPaise: null,
    tcsPaise: null,
    complaintsCancellationChargesPaise: null,
    adSpendPaise: null,
    ...partial,
  };
}

describe("asOf", () => {
  it("is the newest day every live outlet-app has, ignoring a feed that stopped long ago", () => {
    const spans: OverviewFeedSpan[] = [
      { outletId: "a", platform: "zomato", first: "2026-01-01", latest: "2026-03-09" },
      { outletId: "a", platform: "swiggy", first: "2026-01-01", latest: "2026-03-07" },
      { outletId: "b", platform: "zomato", first: "2026-01-01", latest: "2026-01-20" },
    ];
    expect(liveFeeds(spans)).toHaveLength(2);
    expect(overviewAsOf(spans, "2026-03-10")).toBe("2026-03-07");
    expect(overviewAsOf([], "2026-03-10")).toBe("2026-03-09");
  });
});

describe("likeForLikeDays", () => {
  it("drops a day an outlet-app missed, keeps stored zeros, and does not expect an outlet before it started", () => {
    const spans: OverviewFeedSpan[] = [
      { outletId: "a", platform: "zomato", first: "2026-03-01", latest: "2026-03-04" },
      { outletId: "b", platform: "zomato", first: "2026-03-03", latest: "2026-03-04" },
    ];
    const fact = (outletId: string, date: string, value: number | null): OverviewDailyFact => ({
      outletId,
      platform: "zomato",
      key: "delivered_orders",
      date,
      value,
    });
    const facts = [
      fact("a", "2026-03-01", 3),
      fact("a", "2026-03-02", 0),
      fact("a", "2026-03-03", 2),
      fact("b", "2026-03-03", null),
      fact("a", "2026-03-04", 1),
      fact("b", "2026-03-04", 1),
    ];
    expect(likeForLikeDays(facts, spans, "2026-03-01", "2026-03-04")).toEqual({
      available: ["2026-03-01", "2026-03-02", "2026-03-04"],
      missing: ["2026-03-03"],
    });
  });
});

describe("payout weeks", () => {
  it("skips a week one already-paid outlet has not been paid for", () => {
    const cycles = [
      cycle({ outletId: "a", from: "2026-02-16" }),
      cycle({ outletId: "b", from: "2026-02-16" }),
      cycle({ outletId: "a", from: "2026-02-23" }),
      cycle({ outletId: "b", from: "2026-02-23", paidAmountPaise: null }),
    ];
    expect(paidWeeks(cycles, "zomato").map((week) => week.from)).toEqual(["2026-02-16"]);
  });

  it("picks each app's week on or before the earliest newest-paid end, and the unpaid week after it", () => {
    const cycles = [
      cycle({ outletId: "a", from: "2026-02-16", toInclusive: "2026-02-22" }),
      cycle({ outletId: "a", from: "2026-02-23", toInclusive: "2026-03-01" }),
      cycle({ outletId: "a", platform: "swiggy", from: "2026-02-15", toInclusive: "2026-02-21" }),
      cycle({
        outletId: "a",
        platform: "swiggy",
        from: "2026-02-22",
        toInclusive: "2026-02-28",
        paidAmountPaise: null,
      }),
    ];
    const chosen = chooseWeeks(cycles, ["zomato", "swiggy"]);
    expect(chosen.get("zomato")?.chosen?.from).toBe("2026-02-16");
    expect(chosen.get("zomato")?.previous).toBeNull();
    expect(chosen.get("zomato")?.pending).toBeNull();
    expect(chosen.get("swiggy")?.chosen?.from).toBe("2026-02-15");
    expect(chosen.get("swiggy")?.pending).toEqual({
      from: "2026-02-22",
      toInclusive: "2026-02-28",
    });
  });

  it("uses only the selected platform's newest paid week, and does not let the other app hold it back", () => {
    const cycles = [
      cycle({ outletId: "a", from: "2026-02-16", toInclusive: "2026-02-22" }),
      cycle({ outletId: "a", from: "2026-02-23", toInclusive: "2026-03-01" }),
      cycle({ outletId: "a", platform: "swiggy", from: "2026-02-15", toInclusive: "2026-02-21" }),
      cycle({
        outletId: "a",
        platform: "swiggy",
        from: "2026-02-22",
        toInclusive: "2026-02-28",
        paidAmountPaise: null,
      }),
    ];
    const zomato = chooseWeeks(cycles, ["zomato"]).get("zomato");
    expect(zomato?.chosen?.from).toBe("2026-02-23");
    expect(zomato?.previous?.from).toBe("2026-02-16");
    expect(zomato?.pending).toBeNull();
    const swiggy = chooseWeeks(cycles, ["swiggy"]).get("swiggy");
    expect(swiggy?.chosen?.from).toBe("2026-02-15");
    expect(swiggy?.pending).toEqual({ from: "2026-02-22", toInclusive: "2026-02-28" });
    // Both still aligns to the earlier end, so Zomato stays on 16–22 Feb.
    const both = chooseWeeks(cycles, ["zomato", "swiggy"]);
    expect(both.get("zomato")?.chosen?.from).toBe("2026-02-16");
    expect(both.get("swiggy")?.chosen?.from).toBe("2026-02-15");
  });

  it("leaves a selected platform with no paid week empty and does not hold the other back", () => {
    const cycles = [
      cycle({ outletId: "a", from: "2026-02-23", toInclusive: "2026-03-01" }),
      cycle({
        outletId: "a",
        platform: "swiggy",
        from: "2026-02-22",
        toInclusive: "2026-02-28",
        paidAmountPaise: null,
      }),
    ];
    const both = chooseWeeks(cycles, ["zomato", "swiggy"]);
    expect(both.get("zomato")?.chosen?.from).toBe("2026-02-23");
    expect(both.get("swiggy")?.chosen).toBeNull();
    expect(both.get("swiggy")?.previous).toBeNull();
    expect(both.get("swiggy")?.pending).toEqual({
      from: "2026-02-22",
      toInclusive: "2026-02-28",
    });
    const onlySwiggy = chooseWeeks(cycles, ["swiggy"]).get("swiggy");
    expect(onlySwiggy?.chosen).toBeNull();
    expect(onlySwiggy?.pending).toEqual({
      from: "2026-02-22",
      toInclusive: "2026-02-28",
    });
    expect(chooseWeeks([], ["zomato"]).get("zomato")).toEqual({
      chosen: null,
      previous: null,
      pending: null,
    });
  });

  it("a lagging outlet on the other platform does not hold back a platform-only week", () => {
    const cycles = [
      cycle({ outletId: "a", from: "2026-02-23", toInclusive: "2026-03-01" }),
      cycle({ outletId: "b", from: "2026-02-23", toInclusive: "2026-03-01" }),
      cycle({ outletId: "a", platform: "swiggy", from: "2026-02-15", toInclusive: "2026-02-21" }),
      cycle({
        outletId: "b",
        platform: "swiggy",
        from: "2026-02-22",
        toInclusive: "2026-02-28",
        paidAmountPaise: null,
      }),
    ];
    // Swiggy cannot use 22–28 Feb because outlet b is already in the payout set and unpaid.
    expect(chooseWeeks(cycles, ["swiggy"]).get("swiggy")?.chosen?.from).toBe("2026-02-15");
    // Zomato-only is not held back by that Swiggy lag, nor by outlet b's Swiggy gap.
    expect(chooseWeeks(cycles, ["zomato"]).get("zomato")?.chosen?.from).toBe("2026-02-23");
  });

  it("gives no charges when a cycle has none of the charge columns, and sums the ones it has", () => {
    const empty = { from: "x", toInclusive: "x", cycles: [cycle({ outletId: "a", from: "x" })] };
    expect(sumWeek(empty, []).charges).toBeNull();
    const some = {
      from: "x",
      toInclusive: "x",
      cycles: [cycle({ outletId: "a", from: "x", commissionPaise: 10, tdsPaise: 2 })],
    };
    expect(sumWeek(some, []).charges).toBe(12);
    expect(sumWeek(null, []).net).toBeNull();
  });
});

describe("staleFeedNote", () => {
  const outlets = [
    { id: "a", name: "Alpha" },
    { id: "b", name: "Beta" },
    { id: "c", name: "Gamma" },
    { id: "d", name: "Delta" },
    { id: "e", name: "Epsilon" },
  ];
  const span = (
    outletId: string,
    platform: "zomato" | "swiggy",
    latest: string,
  ): OverviewFeedSpan => ({
    outletId,
    platform,
    first: "2026-01-01",
    latest,
  });

  it("says nothing when every feed is current", () => {
    const spans = [span("a", "zomato", "2026-03-09"), span("a", "swiggy", "2026-03-07")];
    expect(staleFeedNote(spans, outlets, ["zomato", "swiggy"])).toBe("");
  });

  it("names a whole app that went quiet with its real last day", () => {
    const spans = [span("a", "zomato", "2026-03-09"), span("a", "swiggy", "2026-03-01")];
    expect(staleFeedNote(spans, outlets, ["zomato", "swiggy"])).toBe(
      "Swiggy figures after 1 Mar haven't come in yet, so Swiggy is left out.",
    );
  });

  it("names a few outlets one by one, each with its own last day", () => {
    const spans = [
      span("a", "swiggy", "2026-03-09"),
      span("b", "swiggy", "2026-02-20"),
      span("c", "swiggy", "2026-02-25"),
    ];
    expect(staleFeedNote(spans, outlets, ["swiggy"])).toBe(
      "Swiggy figures for Beta (after 20 Feb), Gamma (after 25 Feb) haven't come in yet, so those outlets are left out of Swiggy.",
    );
  });

  it("groups many outlets into a count", () => {
    const spans = [
      span("a", "zomato", "2026-03-09"),
      span("b", "zomato", "2026-02-01"),
      span("c", "zomato", "2026-02-03"),
      span("d", "zomato", "2026-02-05"),
      span("e", "zomato", "2026-02-02"),
    ];
    expect(staleFeedNote(spans, outlets, ["zomato"])).toBe(
      "Zomato figures for 4 of 5 outlets haven't come in since 5 Feb or earlier, so those outlets are left out of Zomato.",
    );
  });

  it("ignores an app the page is not showing", () => {
    const spans = [span("a", "zomato", "2026-03-09"), span("a", "swiggy", "2026-01-01")];
    expect(staleFeedNote(spans, outlets, ["zomato"])).toBe("");
  });
});

describe("overviewScopedWindow", () => {
  const outlets: OverviewOutletRow[] = [
    { id: "a", name: "Alpha", area: null, linked: ["zomato", "swiggy"] },
  ];
  const spans: OverviewFeedSpan[] = [
    { outletId: "a", platform: "zomato", first: "2026-01-01", latest: "2026-03-09" },
    { outletId: "a", platform: "swiggy", first: "2026-01-01", latest: "2026-03-07" },
  ];
  const base = {
    preset: "last_7" as const,
    compare: "on" as const,
    grain: "day" as const,
    platform: "all" as const,
  };

  it("keeps the Zomato-only window on the shared timeline when Swiggy lags", () => {
    const zomato = overviewScopedWindow(
      { ...base, platform: "zomato" },
      "2026-03-10",
      outlets,
      ["a"],
      spans,
    );
    // Zomato has 8–9 Mar, but an app filter is only a slice of the same dates: the window ends
    // where Both ends, so Zomato + Swiggy always add up to Both.
    expect(zomato.asOf).toBe("2026-03-07");
    expect(zomato.apps).toEqual(["zomato"]);
    expect(zomato.allApps).toEqual(["zomato", "swiggy"]);
    expect(zomato.spans.map((span) => span.platform)).toEqual(["zomato", "swiggy"]);
    const both = overviewScopedWindow(base, "2026-03-10", outlets, ["a"], spans);
    expect(zomato.from).toBe(both.from);
  });

  it("keeps Both on the earlier live feed, so the window still ends at Swiggy", () => {
    const both = overviewScopedWindow(base, "2026-03-10", outlets, ["a"], spans);
    expect(both.asOf).toBe("2026-03-07");
    expect(both.apps).toEqual(["zomato", "swiggy"]);
    expect(both.from <= "2026-03-01").toBe(true);
  });
});

describe("appLagNote", () => {
  const latestByApp = [
    { app: "zomato" as const, latest: "2026-03-09" },
    { app: "swiggy" as const, latest: "2026-03-07" },
  ];
  const asOf = "2026-03-07";

  it("says nothing when the range ends on or before the lagging app's latest day", () => {
    expect(appLagNote({ latestByApp, rangeEnd: "2026-03-07", asOf })).toBeUndefined();
    expect(appLagNote({ latestByApp, rangeEnd: "2026-02-21", asOf })).toBeUndefined();
  });

  it("names the lagging app once the range runs past its latest day", () => {
    expect(appLagNote({ latestByApp, rangeEnd: "2026-03-08", asOf })).toBe(
      "Swiggy figures after 7 Mar haven't come in yet.",
    );
  });

  it("adds the compare wording only when given", () => {
    expect(
      appLagNote({
        latestByApp,
        rangeEnd: "2026-03-09",
        asOf,
        compare: { currentLabel: "3–9 Mar", compareLabel: "24 Feb–2 Mar" },
      }),
    ).toBe(
      "Swiggy figures after 7 Mar haven't come in yet, so changes compare 3–9 Mar with 24 Feb–2 Mar.",
    );
  });

  it("leaves a feed that went quiet long ago to the stale note, and names nobody when both match", () => {
    expect(
      appLagNote({
        latestByApp: [
          { app: "zomato", latest: "2026-03-20" },
          { app: "swiggy", latest: "2026-03-01" },
        ],
        rangeEnd: "2026-03-20",
        asOf: "2026-03-20",
      }),
    ).toBeUndefined();
    expect(
      appLagNote({
        latestByApp: [
          { app: "zomato", latest: "2026-03-07" },
          { app: "swiggy", latest: "2026-03-07" },
        ],
        rangeEnd: "2026-03-09",
        asOf,
      }),
    ).toBeUndefined();
  });
});
