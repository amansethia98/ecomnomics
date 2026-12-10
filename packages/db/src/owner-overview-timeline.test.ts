import type { OverviewData, PayoutEstimatePart } from "@rakazo/contracts";
import { addIsoDays, OWNER_DATE_PRESETS, PAYOUT_ESTIMATE_PARTS } from "@rakazo/contracts";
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

// Made-up data. Zomato's daily reports run two days longer than Swiggy's (to 9 Mar vs 7 Mar), and
// Zomato's payouts are settled two weeks further than Swiggy's. Weeks start on Monday 5 Jan 2026.
const TODAY = "2026-03-10";
const OUTLETS: OverviewOutletRow[] = [
  { id: "a", name: "Alpha Road", area: null, linked: ["zomato", "swiggy"] },
];
const LAST: Record<OverviewApp, string> = { zomato: "2026-03-09", swiggy: "2026-03-07" };
const SETTLED_TO: Record<OverviewApp, string> = { zomato: "2026-02-22", swiggy: "2026-02-08" };
const FIRST = "2026-01-01";

function dayList(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function build() {
  const spans: OverviewFeedSpan[] = [];
  const facts: OverviewDailyFact[] = [];
  const cycles: OverviewCycleRow[] = [];
  const payoutCycles: PayoutCycleSpan[] = [];
  const payoutOrders: PayoutDayRow[] = [];
  for (const app of ["zomato", "swiggy"] as const) {
    spans.push({ outletId: "a", platform: app, first: FIRST, latest: LAST[app] });
    dayList(FIRST, LAST[app]).forEach((date, i) => {
      const sales = (app === "zomato" ? 20_000 : 12_000) + (i % 7) * 500;
      const put = (key: string, value: number) =>
        facts.push({ outletId: "a", platform: app, key, date, value });
      put(OVERVIEW_SALES_KEY[app], sales);
      put("delivered_orders", 10 + (i % 5));
      if (app === "zomato") put("ad_spend_paise", 900 + (i % 3) * 100);
    });
    for (
      let from = "2026-01-05";
      addIsoDays(from, 6) <= SETTLED_TO[app];
      from = addIsoDays(from, 7)
    ) {
      const toInclusive = addIsoDays(from, 6);
      const cycleId = `${app}-${from}`;
      cycles.push({
        outletId: "a",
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
        outletId: "a",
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
          outletId: "a",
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

function assemble(
  preset: (typeof OWNER_DATE_PRESETS)[number],
  platform: "all" | OverviewApp,
  compare: "on" | "off",
): OverviewData {
  const data = build();
  return assembleOverview({
    request: {
      preset,
      compare,
      grain: "day",
      platform,
      ...(preset === "custom" ? { custom: { from: "2026-02-02", toInclusive: "2026-02-15" } } : {}),
    },
    today: TODAY,
    outlets: OUTLETS,
    selectedOutletIds: ["a"],
    spans: data.spans,
    facts: data.facts,
    cycles: data.cycles,
    cancelled: [],
    payoutCycles: data.payoutCycles,
    payoutOrders: data.payoutOrders,
  });
}

const card = (data: OverviewData, key: string) => data.cards.find((item) => item.key === key);
const block = (data: OverviewData, app: OverviewApp) =>
  data.platforms.find((item) => item.platform === app);

describe("one shared timeline across app filters", () => {
  for (const compare of ["on", "off"] as const) {
    for (const preset of OWNER_DATE_PRESETS) {
      it(`Zomato + Swiggy add up to Both for ${preset}, compare ${compare}`, () => {
        const both = assemble(preset, "all", compare);
        const zomato = assemble(preset, "zomato", compare);
        const swiggy = assemble(preset, "swiggy", compare);
        // The same dates, whatever the filter says.
        expect(zomato.asOf).toBe(both.asOf);
        expect(swiggy.asOf).toBe(both.asOf);
        expect(both.asOf).toBe(LAST.swiggy);
        const dates = (data: OverviewData) => data.daily.map((point) => point.date);
        expect(dates(zomato)).toEqual(dates(both));
        expect(dates(swiggy)).toEqual(dates(both));
        expect(zomato.compareDaily.map((p) => p.date)).toEqual(
          both.compareDaily.map((p) => p.date),
        );
        // Daily sales and orders.
        both.daily.forEach((point, i) => {
          expect((zomato.daily[i]?.salesPaise ?? 0) + (swiggy.daily[i]?.salesPaise ?? 0)).toBe(
            point.salesPaise,
          );
          expect((zomato.daily[i]?.orders ?? 0) + (swiggy.daily[i]?.orders ?? 0)).toBe(
            point.orders,
          );
        });
        for (const key of ["sales", "orders", "discounts"]) {
          const sum = (card(zomato, key)?.value ?? 0) + (card(swiggy, key)?.value ?? 0);
          expect(sum, key).toBe(card(both, key)?.value ?? 0);
        }
        // Every payout part, confirmed and estimated, current and comparison days.
        const z = block(zomato, "zomato")?.payoutEstimate;
        const s = block(swiggy, "swiggy")?.payoutEstimate;
        const b = {
          zomato: block(both, "zomato")?.payoutEstimate,
          swiggy: block(both, "swiggy")?.payoutEstimate,
        };
        expect(z?.days).toBe(b.zomato?.days);
        expect(s?.days).toBe(b.swiggy?.days);
        for (const part of PAYOUT_ESTIMATE_PARTS as readonly PayoutEstimatePart[]) {
          expect(z?.current[part], part).toEqual(b.zomato?.current[part]);
          expect(s?.current[part], part).toEqual(b.swiggy?.current[part]);
          expect(z?.previous?.[part], part).toEqual(b.zomato?.previous?.[part]);
        }
        for (const key of ["net_payout", "platform_charges", "refunds", "cancelled_payout"]) {
          const parts = [card(zomato, key), card(swiggy, key)];
          const total = parts.reduce((sum, item) => sum + (item?.value ?? 0), 0);
          // Cards of a single app carry that app's days only, so they add up to the both-apps card.
          expect(total, key).toBe(card(both, key)?.value ?? 0);
        }
      });
    }
  }

  it("keeps Zomato's 8–9 Mar days out of the Zomato-only Last 7 Days", () => {
    const zomato = assemble("last_7", "zomato", "on");
    expect(zomato.daily.map((point) => point.date)).toEqual(dayList("2026-03-01", "2026-03-07"));
  });
});

describe("the Ad Spend card follows the filter", () => {
  it("is labelled and valued for the apps shown", () => {
    const zomato = assemble("last_7", "zomato", "on");
    const swiggy = assemble("last_7", "swiggy", "on");
    const both = assemble("last_7", "all", "on");
    expect(card(zomato, "ad_spend")?.label).toBe("Zomato Ad Spend (daily report)");
    expect(card(swiggy, "ad_spend")?.label).toBe("Ads Charged (payout)");
    expect(card(both, "ad_spend")?.label).toBe("Ad Spend (daily report + payout)");
    const zomatoAds = block(zomato, "zomato")?.adsPaise ?? 0;
    const swiggyAds = block(swiggy, "swiggy")?.adsPaise ?? 0;
    expect(card(zomato, "ad_spend")?.value).toBe(zomatoAds);
    expect(card(swiggy, "ad_spend")?.value).toBe(swiggyAds);
    expect(swiggyAds).toBeGreaterThan(0);
    expect(card(both, "ad_spend")?.value).toBe(zomatoAds + swiggyAds);
  });
});

describe("notes for days the payout cards leave out", () => {
  it("says there are no payout files for days before the first file, and keeps 'yet' for pending ones", () => {
    const both = assemble("last_90", "all", "off");
    expect(both.note).toContain(
      "Payout cards leave out 4 days (1 – 4 Jan), as there are no payout files for these days.",
    );
    expect(both.note).not.toContain("no payout data yet");
  });
});
