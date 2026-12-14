import type { OverviewData } from "@rakazo/contracts";
import { addIsoDays } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OverviewApp,
  OverviewCycleRow,
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
} from "./owner-overview-assemble.js";
import { assembleOverview, OVERVIEW_SALES_KEY } from "./owner-overview-assemble.js";
import type { PayoutCycleSpan, PayoutDayRow } from "./payout-day-estimate.js";

// Made-up data (one outlet, "Outlet 1"). The chosen period's cards must cover the whole period;
// only the comparison side may be shortened, and an app missing from one side is never mixed in.
const TODAY = "2026-03-10";
const OUTLETS: OverviewOutletRow[] = [
  { id: "o1", name: "Outlet 1", area: null, linked: ["zomato", "swiggy"] },
];

function dayList(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

type Feed = { first: string; last: string; filesFrom: string; settledTo: string };

function build(feeds: Partial<Record<OverviewApp, Feed>>) {
  const spans: OverviewFeedSpan[] = [];
  const facts: OverviewDailyFact[] = [];
  const cycles: OverviewCycleRow[] = [];
  const payoutCycles: PayoutCycleSpan[] = [];
  const payoutOrders: PayoutDayRow[] = [];
  for (const app of ["zomato", "swiggy"] as const) {
    const feed = feeds[app];
    if (!feed) continue;
    spans.push({ outletId: "o1", platform: app, first: feed.first, latest: feed.last });
    dayList(feed.first, feed.last).forEach((date, i) => {
      const put = (key: string, value: number) =>
        facts.push({ outletId: "o1", platform: app, key, date, value });
      put(OVERVIEW_SALES_KEY[app], (app === "zomato" ? 20_000 : 12_000) + (i % 7) * 500 + i * 10);
      put("delivered_orders", 10 + (i % 5));
      if (app === "zomato") put("ad_spend_paise", 900 + (i % 3) * 100);
    });
    for (
      let from = feed.filesFrom;
      addIsoDays(from, 6) <= feed.settledTo;
      from = addIsoDays(from, 7)
    ) {
      const toInclusive = addIsoDays(from, 6);
      const cycleId = `${app}-${from}`;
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
      dayList(from, toInclusive).forEach((date, i) => {
        payoutOrders.push({
          outletId: "o1",
          platform: app,
          date,
          cycleId,
          netPayoutPaise: 11_000 + i * 100,
          orderValuePaise: 18_000 + i * 100,
          chargesPaise: 4_000,
          refundsPaise: 100,
          cancelledPayoutPaise: 50,
        });
      });
    }
  }
  return { spans, facts, cycles, payoutCycles, payoutOrders };
}

function assemble(
  feeds: Partial<Record<OverviewApp, Feed>>,
  preset: "last_7" | "last_30" | "last_month" | "last_90",
  platform: "all" | OverviewApp,
  compare: "on" | "off",
): OverviewData {
  const data = build(feeds);
  return assembleOverview({
    request: { preset, compare, grain: "day", platform },
    today: TODAY,
    outlets: OUTLETS,
    selectedOutletIds: ["o1"],
    spans: data.spans,
    facts: data.facts,
    cycles: data.cycles,
    cancelled: [],
    payoutCycles: data.payoutCycles,
    payoutOrders: data.payoutOrders,
  });
}

const card = (data: OverviewData, key: string) => data.cards.find((item) => item.key === key);

// Daily reports from 20 Jan, payout files from Mon 26 Jan, settled to 1 Mar.
const ZOMATO: Feed = {
  first: "2026-01-20",
  last: "2026-03-09",
  filesFrom: "2026-01-26",
  settledTo: "2026-03-01",
};

describe("compare on never cuts the chosen period", () => {
  it("Last 30 days: the cards equal compare off; only the earlier side is shortened and said so", () => {
    const on = assemble({ zomato: ZOMATO }, "last_30", "all", "on");
    const off = assemble({ zomato: ZOMATO }, "last_30", "all", "off");
    for (const key of ["sales", "orders", "aov", "discounts", "net_payout", "platform_charges"]) {
      expect(card(on, key)?.value, key).toBe(card(off, key)?.value);
    }
    expect(on.daily.map((point) => point.date)).toEqual(off.daily.map((point) => point.date));
    expect(on.daily).toHaveLength(30);
    // 8 Feb – 9 Mar vs 9 Jan – 7 Feb: the earlier side has data from 20 Jan only.
    const sales = card(on, "sales");
    expect(sales?.previous).not.toBeNull();
    expect(sales?.matched).not.toBeNull();
    expect(sales?.matched ?? 0).toBeLessThan(sales?.value ?? 0);
    expect(on.compareLabel).toBe("vs 20 Jan – 7 Feb");
    expect(on.note).toContain("Changes compare 19 days only (19 Feb – 9 Mar with 20 Jan – 7 Feb)");
    expect(on.note).toContain("The cards cover all the chosen dates.");
    expect(on.note).not.toContain("matching earlier days");
  });

  it("Last month: Net Payout covers the whole month; the payout comparison starts at the first file", () => {
    const on = assemble({ zomato: ZOMATO }, "last_month", "all", "on");
    const off = assemble({ zomato: ZOMATO }, "last_month", "all", "off");
    expect(card(on, "net_payout")?.value).toBe(card(off, "net_payout")?.value);
    expect(card(on, "net_payout")?.value).toBeGreaterThan(0);
    const net = card(on, "net_payout");
    expect(net?.previous).not.toBeNull();
    expect(net?.matched ?? 0).toBeLessThan(net?.value ?? 0);
    expect(on.note).toContain("Payout changes compare");
    expect(on.note).toContain("as there are no payout files for the earlier days");
    expect(on.note).not.toContain("Payout cards leave out");
  });

  it("Last 90 days: Sales covers all 90 days and is more than Last 30 days", () => {
    const ninety = assemble({ zomato: ZOMATO }, "last_90", "all", "on");
    const thirty = assemble({ zomato: ZOMATO }, "last_30", "all", "on");
    expect(card(ninety, "sales")?.value ?? 0).toBeGreaterThan(card(thirty, "sales")?.value ?? 0);
    expect(card(ninety, "sales")?.value).toBe(
      card(assemble({ zomato: ZOMATO }, "last_90", "all", "off"), "sales")?.value,
    );
  });
});

describe("an app missing from one side is left out of the change, never mixed in", () => {
  // Swiggy's daily reports stop on 25 Feb (more than a week behind), Zomato's run to 9 Mar.
  const feeds = {
    zomato: ZOMATO,
    swiggy: {
      first: "2026-01-20",
      last: "2026-02-25",
      filesFrom: "2026-01-26",
      settledTo: "2026-02-22",
    },
  };
  it("Last 7 days: All apps compares like Zomato only", () => {
    const all = assemble(feeds, "last_7", "all", "on");
    const zomato = assemble(feeds, "last_7", "zomato", "on");
    for (const key of ["sales", "orders", "aov"]) {
      expect(card(all, key)?.previous, key).toBe(card(zomato, key)?.previous);
      expect(card(all, key)?.matched, key).toBe(card(zomato, key)?.matched);
    }
    expect(all.note).toContain("Swiggy is left out of the changes (its figures stop on 25 Feb)");
  });

  it("Last 30 days: Swiggy counts only on the days it has on both sides", () => {
    const all = assemble(feeds, "last_30", "all", "on");
    const swiggy = all.platforms.find((item) => item.platform === "swiggy");
    expect(swiggy?.matched?.salesPaise ?? 0).toBeLessThanOrEqual(swiggy?.salesPaise ?? 0);
    expect(all.note).toMatch(/Swiggy counts in the changes on \d+ days only/);
  });
});
