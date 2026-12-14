import type { OverviewData, PayoutEstimatePart } from "@rakazo/contracts";
import {
  addIsoDays,
  buildAccounting,
  buildPnl,
  comparisonRange,
  payoutCard,
} from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OverviewApp,
  OverviewAssembleInput,
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
} from "./owner-overview-assemble.js";
import {
  assembleOverview,
  assembleOverviewDetailed,
  OVERVIEW_SALES_KEY,
  overviewPoints,
} from "./owner-overview-assemble.js";
import { assembleTopline } from "./owner-topline-assemble.js";
import type { PayoutCycleSpan, PayoutDayRow } from "./payout-day-estimate.js";

// Made-up data, one outlet ("Outlet 1") on both apps. Swiggy is lagging: its daily reports stop
// on 25 Feb while Zomato's run to 9 Mar (more than 7 days behind), and its payout files stop
// earlier too. Every page must read the same payout days and the same per-app figures.
const TODAY = "2026-03-10";
const LAST: Record<OverviewApp, string> = { zomato: "2026-03-09", swiggy: "2026-02-25" };
const SETTLED_TO: Record<OverviewApp, string> = { zomato: "2026-03-01", swiggy: "2026-02-15" };
const FIRST = "2026-01-01";

function dayList(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function rows() {
  const spans: OverviewFeedSpan[] = [];
  const facts: OverviewDailyFact[] = [];
  const cycles: OverviewCycleRow[] = [];
  const payoutCycles: PayoutCycleSpan[] = [];
  const payoutOrders: PayoutDayRow[] = [];
  for (const app of ["zomato", "swiggy"] as const) {
    spans.push({ outletId: "o1", platform: app, first: FIRST, latest: LAST[app] });
    dayList(FIRST, LAST[app]).forEach((date, i) => {
      const put = (key: string, value: number) =>
        facts.push({ outletId: "o1", platform: app, key, date, value });
      put(OVERVIEW_SALES_KEY[app], (app === "zomato" ? 20_000 : 12_000) + (i % 7) * 500);
      put("delivered_orders", 10 + (i % 5));
      if (app === "zomato") put("ad_spend_paise", 900 + (i % 3) * 100);
    });
    for (
      let from = "2026-01-05";
      addIsoDays(from, 6) <= SETTLED_TO[app];
      from = addIsoDays(from, 7)
    ) {
      const toInclusive = addIsoDays(from, 6);
      const cycleId = app + "-" + from;
      cycles.push({
        outletId: "o1",
        platform: app,
        cycleId,
        from,
        toInclusive,
        paidAmountPaise: 70_000,
        grossSalesPaise: 100_000,
        commissionPaise: null,
        platformFeesPaise: null,
        taxesPaise: null,
        tdsPaise: null,
        tcsPaise: null,
        complaintsCancellationChargesPaise: null,
        adSpendPaise: 7_000,
      });
      payoutCycles.push({
        outletId: "o1",
        platform: app,
        cycleId,
        from,
        toInclusive,
        adsPaise: 7_000,
        hasOrders: true,
        paidPaise: 70_000,
        orderNetPaise: 77_000,
      });
      for (const date of dayList(from, toInclusive)) {
        payoutOrders.push({
          outletId: "o1",
          platform: app,
          date,
          cycleId,
          netPayoutPaise: 11_000,
          orderValuePaise: 18_000,
          chargesPaise: 4_000,
          refundsPaise: 100,
          cancelledPayoutPaise: 50,
        });
      }
    }
  }
  return { spans, facts, cycles, payoutCycles, payoutOrders };
}

type Range = {
  name: string;
  preset: "last_7" | "last_30" | "custom";
  custom?: { from: string; toInclusive: string };
};
const RANGES: Range[] = [
  { name: "Last 7 days (Swiggy has no figures)", preset: "last_7" },
  { name: "Last 30 days (across Swiggy's gap)", preset: "last_30" },
  {
    name: "2-22 Feb (Swiggy files, then estimates)",
    preset: "custom",
    custom: { from: "2026-02-02", toInclusive: "2026-02-22" },
  },
];

function input(range: Range, platform: "all" | OverviewApp): OverviewAssembleInput {
  const data = rows();
  return {
    request: {
      preset: range.preset,
      compare: "off",
      grain: "day",
      platform,
      ...(range.custom ? { custom: range.custom } : {}),
    },
    today: TODAY,
    outlets: [{ id: "o1", name: "Outlet 1", area: null, linked: ["zomato", "swiggy"] }],
    selectedOutletIds: ["o1"],
    spans: data.spans,
    facts: data.facts,
    cycles: data.cycles,
    cancelled: [],
    payoutCycles: data.payoutCycles,
    payoutOrders: data.payoutOrders,
  };
}

/** What each page's loader hands to the assembler (owner-overview, -payouts, -charges, -pnl, -accounting). */
function pages(range: Range, platform: "all" | OverviewApp) {
  const base = input(range, platform);
  const overview = assembleOverview({ ...base, keepLaggingFeeds: true }); // Overview and Payouts
  const charges = assembleOverviewDetailed({ ...base, charges: true }).data; // Charges and P&L
  const accounting = assembleOverviewDetailed({ ...base, charges: true, accounting: true }).data;
  return { overview, charges, accounting };
}

const PARTS: PayoutEstimatePart[] = ["order_value", "platform_charges", "net_payout"];
const total = (data: OverviewData, app: OverviewApp, part: PayoutEstimatePart) => {
  const split = data.platforms.find((block) => block.platform === app)?.payoutEstimate?.current[
    part
  ];
  return split ? split.confirmed + split.estimated : null;
};
const pendingOf = (data: OverviewData, app: OverviewApp) =>
  data.platforms.find((block) => block.platform === app)?.payoutEstimate?.pendingDays ?? [];

/** The shown days as the P&L and Accounting loaders work them out. */
function shownDays(data: OverviewData, range: Range) {
  const shown = comparisonRange({
    preset: range.preset,
    asOf: data.asOf,
    compare: "off",
    custom: range.custom,
  });
  return { from: shown.current.from, toInclusive: addIsoDays(shown.current.to, -1) };
}

function pnlOf(data: OverviewData, range: Range, platform: "all" | OverviewApp) {
  return buildPnl({
    ...shownDays(data, range),
    compareFrom: null,
    compareToInclusive: null,
    compareOn: false,
    filter: platform,
    platforms: data.platforms,
    inputs: [],
    selectedOutletIds: ["o1"],
    allOutletIds: ["o1"],
  });
}

function accountingOf(data: OverviewData, range: Range, platform: "all" | OverviewApp) {
  return buildAccounting({
    ...shownDays(data, range),
    asOf: data.asOf,
    today: TODAY,
    filter: platform,
    platforms: data.platforms,
    payments: [],
    gstins: [],
  });
}

const shows = (state: string | undefined) => state === "exact" || state === "estimated";
const rupees = (paise: number | null | undefined) =>
  paise == null ? null : Math.round(paise / 100);

describe("every payout page agrees while Swiggy is lagging (made-up Outlet 1)", () => {
  for (const range of RANGES) {
    for (const platform of ["all", "zomato", "swiggy"] as const) {
      it(range.name + ", " + platform, () => {
        const { overview, charges, accounting } = pages(range, platform);
        const apps = platform === "all" ? (["zomato", "swiggy"] as const) : [platform];
        for (const app of apps) {
          for (const part of PARTS) {
            expect(total(overview, app, part), app + " " + part).toBe(total(charges, app, part));
            expect(total(accounting, app, part), app + " " + part).toBe(total(charges, app, part));
          }
          expect(pendingOf(overview, app)).toEqual(pendingOf(charges, app));
        }
        // Overview's and Payouts' card is the card Charges would build from the same blocks.
        for (const metric of ["net_payout", "order_value", "platform_charges"] as const) {
          const fromCharges = payoutCard(metric, charges.platforms);
          const shown = overview.cards.find((card) => card.key === metric);
          if (shown) {
            expect(shown.value, metric).toBe(fromCharges.value);
            expect(shown.estimate?.state, metric).toBe(fromCharges.estimate?.state);
          }
        }
        // P&L and Accounting: the same Money to bank on every column, from the same blocks.
        const pnl = pnlOf(charges, range, platform);
        const acct = accountingOf(accounting, range, platform);
        for (const column of pnl.columns) {
          const other = acct.columns.find((item) => item.key === column.key);
          // Accounting shows whole rupees and calls a part-covered column "Not complete"; the
          // figure shown (or its absence) must still be the P&L's.
          const pnlCell = column.rows.money_to_bank;
          const acctCell = other?.rows.money_to_bank;
          expect(shows(acctCell?.state), column.key).toBe(shows(pnlCell?.state));
          if (shows(pnlCell?.state)) {
            expect(rupees(acctCell?.paise), column.key).toBe(rupees(pnlCell?.paise));
          }
          // An app column's Order value is that app's payout figure (in whole rupees, as shown).
          const order = column.rows.order_value;
          if (column.app && shows(order?.state)) {
            expect(rupees(order?.paise), column.key).toBe(
              rupees(total(charges, column.app, "order_value")),
            );
          }
        }
      });
    }
  }

  it("Last 7 days: Swiggy is Not in yet everywhere, and Zomato's own figures still show", () => {
    const all = pages(RANGES[0] as Range, "all");
    expect(pendingOf(all.overview, "swiggy").length).toBe(7);
    expect(pendingOf(all.overview, "zomato")).toEqual([]);
    const card = all.overview.cards.find((item) => item.key === "net_payout");
    expect(card?.estimate?.state).toBe("not-in-yet");
    expect(card?.estimate?.pending).toEqual([
      { app: "swiggy", from: "2026-03-03", to: "2026-03-09" },
    ]);
    const zomato = pages(RANGES[0] as Range, "zomato").overview.cards.find(
      (item) => item.key === "net_payout",
    );
    expect(zomato?.value).not.toBeNull();
    expect(zomato?.estimate?.state).not.toBe("not-in-yet");
    const pnl = pnlOf(all.charges, RANGES[0] as Range, "all");
    const both = pnl.columns.find((column) => column.key === "both");
    expect(both?.rows.money_to_bank?.state).toBe("not-in-yet");
    const zomatoColumn = pnl.columns.find((column) => column.app === "zomato");
    expect(zomatoColumn?.rows.money_to_bank?.paise).not.toBeNull();
  });

  it("2-22 Feb: Swiggy has figures (files to 15 Feb, then estimated), nothing pending", () => {
    const swiggy = pages(RANGES[2] as Range, "swiggy").overview;
    expect(pendingOf(swiggy, "swiggy")).toEqual([]);
    expect(total(swiggy, "swiggy", "order_value")).toBeGreaterThan(0);
    expect(swiggy.platforms.find((block) => block.platform === "swiggy")?.daysShown).toBe(21);
  });
});

describe("a lagging app's own days (H1, M2)", () => {
  it("Topline picked on the lagging app shows its days, not none", () => {
    const base = input(
      { name: "Feb", preset: "custom", custom: { from: "2026-02-02", toInclusive: "2026-02-22" } },
      "swiggy",
    );
    // The Topline loader reads facts only for the picked app; spans for every app.
    const topline = assembleTopline({
      ...base,
      facts: base.facts.filter((fact) => fact.platform === "swiggy"),
      cycles: [],
      orders: [],
    });
    expect(topline.daily).toHaveLength(21);
    expect(topline.daily.every((point) => point.swiggy.salesPaise > 0)).toBe(true);
  });

  it("Overview counts each app's shown days with figures", () => {
    const all = pages(RANGES[0] as Range, "all").overview;
    const days = (app: OverviewApp) =>
      all.platforms.find((block) => block.platform === app)?.daysShown;
    expect(days("zomato")).toBe(7);
    expect(days("swiggy")).toBe(0);
    const month = pages(RANGES[1] as Range, "swiggy").overview;
    expect(month.platforms.find((block) => block.platform === "swiggy")?.daysShown).toBeGreaterThan(
      0,
    );
  });

  it("marks an app with no report on a day as missing instead of ₹0", () => {
    const data = rows();
    const points = overviewPoints(
      data.facts,
      new Set(["2026-02-25", "2026-02-26"]),
      ["zomato", "swiggy"],
      ["o1"],
    );
    expect(
      points.map((point) => [
        point.date,
        point.swiggy.missing ?? false,
        point.zomato.missing ?? false,
      ]),
    ).toEqual([
      ["2026-02-25", false, false],
      ["2026-02-26", true, false],
    ]);
  });
});

describe("one comparison note on every page (compare on)", () => {
  const sentences = (note: string) =>
    note.split(/(?<=\.) /).filter((part) => /compare|counts in the changes/.test(part));
  const withCompare = (
    range: Range,
    platform: "all" | OverviewApp,
    extra: Partial<OverviewAssembleInput>,
  ) => {
    const base = input(range, platform);
    return assembleOverviewDetailed({
      ...base,
      request: { ...base.request, compare: "on" },
      ...extra,
    }).data;
  };
  for (const range of RANGES.slice(0, 2)) {
    for (const platform of ["all", "zomato", "swiggy"] as const) {
      it(
        range.name +
          ", " +
          platform +
          ": the same paired days on Overview, Charges, P&L and Accounting",
        () => {
          const overview = withCompare(range, platform, { keepLaggingFeeds: true });
          const charges = withCompare(range, platform, { charges: true });
          const accounting = withCompare(range, platform, { charges: true, accounting: true });
          expect(sentences(overview.note)).toEqual(sentences(charges.note));
          expect(sentences(accounting.note)).toEqual(sentences(charges.note));
          // One sentence per app, with its own days (the page no longer adds a second one).
          const perApp = sentences(overview.note).filter((part) =>
            part.includes("counts in the changes"),
          );
          for (const part of perApp) expect(part).toMatch(/only \(.+ with .+\)/);
        },
      );
    }
  }

  it("Last 30 days, All apps: Swiggy's paired days are named once with their spans", () => {
    const note = withCompare(RANGES[1] as Range, "all", { keepLaggingFeeds: true }).note;
    expect(note.match(/Swiggy counts in the changes/g)).toHaveLength(1);
    expect(note).toMatch(/Swiggy counts in the changes on \d+ days only \(.+ with .+\)/);
  });
});

describe("one app on its own: the note and the chip name that app's paired days", () => {
  const run = (
    range: Range,
    platform: "all" | OverviewApp,
    extra: Partial<OverviewAssembleInput>,
  ) => {
    const base = input(range, platform);
    return assembleOverviewDetailed({
      ...base,
      request: { ...base.request, compare: "on" },
      ...extra,
    }).data;
  };
  const LAST_30 = RANGES[1] as Range;
  const sentence = (note: string) =>
    /Changes compare (\d+) days only \(([^)]+) with ([^)]+)\)/.exec(note);

  for (const [name, extra] of [
    ["Overview", { keepLaggingFeeds: true }],
    ["Charges", { charges: true }],
  ] as const) {
    it(name + ": Swiggy only names its own days, and the chip shows the same earlier days", () => {
      const data = run(LAST_30, "swiggy", extra);
      const found = sentence(data.note);
      expect(found, data.note).not.toBeNull();
      const days = Number(found?.[1]);
      expect(days).toBeGreaterThan(0);
      expect(days).toBeLessThan(30);
      expect(data.compareLabel).toBe("vs " + found?.[3]);
      // The cards' change base is built from the same days.
      const sales = data.cards.find((card) => card.key === "sales");
      expect(sales?.matched).not.toBeNull();
    });
  }

  it("Both apps keep the whole-range chip, Swiggy only does not", () => {
    const both = run(LAST_30, "all", { keepLaggingFeeds: true });
    const swiggy = run(LAST_30, "swiggy", { keepLaggingFeeds: true });
    expect(both.compareLabel).not.toBe(swiggy.compareLabel);
  });
});

describe("the comparison note shows only for a short comparison or a left-out app", () => {
  const run = (
    range: Range,
    platform: "all" | OverviewApp,
    extra: Partial<OverviewAssembleInput>,
  ) => {
    const base = input(range, platform);
    return assembleOverviewDetailed({
      ...base,
      request: { ...base.request, compare: "on" },
      ...extra,
    }).data;
  };
  const shows = (data: OverviewData) =>
    data.cards.some((card) => card.value != null && card.previous != null);
  const platforms = ["all", "zomato", "swiggy"] as const;
  const pages = [
    ["Overview", { keepLaggingFeeds: true }],
    ["Charges", { charges: true }],
  ] as const;
  /** The short form: fewer compared days than the chosen period. */
  const SHORT = /Changes compare \d+ days? only \(.+ with .+\)/;
  /** The full form the chip already covers: no count, no "only". */
  const FULL = /Changes compare [^()]+ with [^()]+\./;

  for (const range of RANGES) {
    for (const platform of platforms) {
      for (const [page, extra] of pages) {
        it(range.name + ", " + platform + ", " + page + ": never the full-comparison line", () => {
          const data = run(range, platform, extra);
          expect(data.note).not.toMatch(FULL);
          if (/Changes compare/.test(data.note)) expect(data.note).toMatch(SHORT);
        });
      }
    }
  }

  it("a full comparison shows a % and no Changes compare line (the chip names the days)", () => {
    const data = run(RANGES[0] as Range, "zomato", { keepLaggingFeeds: true });
    expect(shows(data)).toBe(true);
    expect(data.compareLabel).toMatch(/^vs /);
    expect(data.note).not.toContain("Changes compare");
  });

  it("a short comparison still names its days", () => {
    const notes = RANGES.flatMap((range) =>
      platforms.map((platform) => run(range, platform, { keepLaggingFeeds: true }).note),
    );
    expect(notes.some((note) => SHORT.test(note))).toBe(true);
  });

  it("Topline follows the same rule", () => {
    let short = 0;
    for (const range of RANGES) {
      for (const platform of platforms) {
        const base = input(range, platform);
        const data = assembleTopline({
          ...base,
          request: { ...base.request, compare: "on" },
          cycles: [],
          orders: [],
        });
        expect(data.note, range.name + " " + platform).not.toMatch(FULL);
        short += SHORT.test(data.note) ? 1 : 0;
      }
    }
    expect(short).toBeGreaterThan(0);
  });

  it("puts a stopped app's last day inside the one bracket", () => {
    const notes = RANGES.map((range) => run(range, "all", { keepLaggingFeeds: true }).note);
    const joined = notes.join(" ");
    expect(joined).toMatch(
      /counts in the changes on \d+ days only \([^;()]+ with [^;()]+; its figures stop on [^)]+\)/,
    );
    expect(joined).not.toMatch(/\) \(its figures stop on/);
  });
});
