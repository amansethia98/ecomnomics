import { addIsoDays } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
  OverviewRequest,
} from "./owner-overview-assemble.js";
import type { ToplineCycleRow, ToplineOrderRow } from "./owner-topline-assemble.js";
import { assembleTopline } from "./owner-topline-assemble.js";

// Made-up outlets. Zomato daily runs to 9 Mar, Swiggy to 7 Mar, so asOf is 7 Mar.
const TODAY = "2026-03-10";
const FIRST = "2026-01-05";
const APPS = ["zomato", "swiggy"] as const;
const OUTLETS: OverviewOutletRow[] = [
  { id: "a", name: "Alpha Road", area: null, linked: ["zomato", "swiggy"] },
  { id: "b", name: "Beta Market", area: null, linked: ["zomato", "swiggy"] },
];
const LAST = { zomato: "2026-03-09", swiggy: "2026-03-07" } as const;
// Zomato weeks run Monday–Sunday and are settled to Sun 1 Mar; Swiggy weeks run Sunday–Saturday
// and are settled to Sat 28 Feb.
const SETTLED_TO = { zomato: "2026-03-01", swiggy: "2026-02-28" } as const;
const WEEK_ONE = { zomato: "2026-01-05", swiggy: "2026-01-04" } as const;

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

const spans: OverviewFeedSpan[] = OUTLETS.flatMap((outlet) =>
  APPS.map((platform) => ({ outletId: outlet.id, platform, first: FIRST, latest: LAST[platform] })),
);

const facts: OverviewDailyFact[] = [];
for (const outlet of OUTLETS) {
  for (const platform of APPS) {
    for (const date of days(FIRST, LAST[platform])) {
      const base = { outletId: outlet.id, platform, date };
      facts.push({
        ...base,
        key: platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise",
        value: 1_000,
      });
      facts.push({ ...base, key: "discount_paise", value: 100 });
      facts.push({ ...base, key: "delivered_orders", value: 2 });
      facts.push({
        ...base,
        key: platform === "zomato" ? "lunch_orders" : "orders_band_450_650",
        value: 2,
      });
    }
  }
}

function cyclesFor(
  skip: (outletId: string, platform: "zomato" | "swiggy") => boolean = () => false,
) {
  const out: ToplineCycleRow[] = [];
  for (const outlet of OUTLETS) {
    for (const platform of APPS) {
      if (skip(outlet.id, platform)) continue;
      for (
        let from: string = WEEK_ONE[platform];
        from <= SETTLED_TO[platform];
        from = addIsoDays(from, 7)
      ) {
        out.push({
          outletId: outlet.id,
          platform,
          from,
          toInclusive: addIsoDays(from, 6),
          rows: 14,
        });
      }
      // A newer cycle that is stored but has no rows yet is not settled.
      const next = addIsoDays(SETTLED_TO[platform], 1);
      out.push({
        outletId: outlet.id,
        platform,
        from: next,
        toInclusive: addIsoDays(next, 6),
        rows: 0,
      });
    }
  }
  return out;
}

function ordersFor(edit: (order: ToplineOrderRow) => ToplineOrderRow = (order) => order) {
  const out: ToplineOrderRow[] = [];
  for (const outlet of OUTLETS) {
    for (const platform of APPS) {
      for (const date of days(FIRST, LAST[platform])) {
        for (const valuePaise of [500, 600]) {
          const big = outlet.id === "b" && platform === "swiggy" && date === "2026-02-18";
          const value = big && valuePaise === 600 ? 900 : valuePaise;
          out.push(
            edit({
              outletId: outlet.id,
              platform,
              date,
              valuePaise: value,
              itemTotalPaise: value - 20,
              packagingPaise: 20,
            }),
          );
        }
      }
    }
  }
  return out;
}

function run(
  request: Partial<OverviewRequest>,
  extra: { cycles?: ToplineCycleRow[]; orders?: ToplineOrderRow[]; selected?: string[] } = {},
) {
  return assembleTopline({
    request: { preset: "last_7", compare: "on", grain: "day", platform: "all", ...request },
    today: TODAY,
    outlets: OUTLETS,
    selectedOutletIds: extra.selected ?? ["a", "b"],
    spans,
    facts,
    cycles: extra.cycles ?? cyclesFor(),
    orders: extra.orders ?? ordersFor(),
  });
}

function card(data: ReturnType<typeof run>, key: string) {
  const found = data.cards.find((item) => item.key === key);
  if (!found) throw new Error(`no ${key}`);
  return found;
}

describe("assembleTopline", () => {
  it("estimates Gross Order Value as net sales + discounts and hides per-order cards in a partly settled range", () => {
    const data = run({});
    expect(data.asOf).toBe("2026-03-07");
    // 1–7 Mar, 2 outlets × 2 apps × (1,000 + 100).
    expect(card(data, "gov")).toMatchObject({
      value: 7 * 4 * 1_100,
      previous: 7 * 4 * 1_100,
      state: "shown",
    });
    expect(card(data, "orders").value).toBe(7 * 4 * 2);
    expect(card(data, "aov").value).toBe(550);
    for (const key of ["max", "min", "median", "packaging", "packaging_pct"]) {
      expect(card(data, key)).toMatchObject({ state: "hidden", value: null, previous: null });
    }
    expect(data.gate).toMatchObject({
      covered: false,
      compareCovered: false,
      settledThrough: "2026-02-28",
      settledView: { from: "2026-02-22", toInclusive: "2026-02-28" },
      outletsWithoutPayout: [],
    });
    expect(data.platforms.map((block) => block.medianPaise)).toEqual([null, null]);
    // Per-app cutoff for "Payout files cover": Zomato to Sun 1 Mar, Swiggy to Sat 28 Feb.
    expect(data.platforms.map((block) => block.settledThrough)).toEqual([
      "2026-03-01",
      "2026-02-28",
    ]);
    expect(data.platforms.map((block) => block.govPaise)).toEqual([7 * 2 * 1_100, 7 * 2 * 1_100]);
    expect(data.daily).toHaveLength(7);
    expect(data.daily[0]?.salesPaise).toBe(4 * 1_100);
  });

  it("shows max, min, median and packaging when the range and the previous period are settled", () => {
    const data = run({
      preset: "custom",
      custom: { from: "2026-02-16", toInclusive: "2026-02-22" },
    });
    expect(data.gate.covered).toBe(true);
    expect(data.gate.compareCovered).toBe(true);
    expect(card(data, "max")).toMatchObject({ state: "shown", value: 900, previous: 600 });
    expect(card(data, "min").value).toBe(500);
    expect(card(data, "median").value).toBe(550);
    const count = 7 * 4 * 2;
    expect(card(data, "packaging").value).toBe(count * 20);
    // Packaging ÷ item total (gross − packaging), pooled.
    const itemTotal = 7 * 4 * (480 + 580) + (880 - 580);
    expect(card(data, "packaging_pct").value).toBeCloseTo(((count * 20) / itemTotal) * 100, 6);
    const swiggy = data.platforms.find((block) => block.platform === "swiggy");
    expect(swiggy).toMatchObject({ maxPaise: 900, minPaise: 500, medianPaise: 550 });
    expect(data.mealtime?.counts).toEqual([null, 7 * 2 * 2, null, null, null]);
    expect(data.billSize?.counts).toEqual([null, null, 7 * 2 * 2, null, null]);
  });

  it("keeps per-order cards but drops their change when the previous period is not settled", () => {
    const data = run({
      preset: "custom",
      custom: { from: "2026-01-05", toInclusive: "2026-01-11" },
    });
    expect(data.gate.covered).toBe(true);
    expect(data.gate.compareCovered).toBe(false);
    expect(card(data, "median")).toMatchObject({ state: "shown", value: 550, previous: null });
  });

  it("keeps every chosen day when earlier days have no data, and shortens only the comparison", () => {
    const custom = { from: "2026-01-09", toInclusive: "2026-01-15" };
    const on = run({ preset: "custom", custom });
    const off = run({ preset: "custom", custom, compare: "off" });
    // 2–4 Jan are before the first data day: 5–8 Jan pair with 12–15 Jan only.
    expect(card(on, "gov").value).toBe(7 * 4 * 1_100);
    expect(card(on, "gov").value).toBe(card(off, "gov").value);
    expect(card(on, "gov")).toMatchObject({ previous: 4 * 4 * 1_100, matched: 4 * 4 * 1_100 });
    expect(card(on, "orders")).toMatchObject({ value: 7 * 4 * 2, matched: 4 * 4 * 2 });
    expect(on.note).toContain("Changes compare 4 days only (12 – 15 Jan with 5 – 8 Jan)");
    expect(on.compareLabel).toBe("vs 5 – 8 Jan");
  });

  it("covers a range once only Zomato is chosen", () => {
    const range = {
      preset: "custom" as const,
      custom: { from: "2026-02-23", toInclusive: "2026-03-01" },
    };
    expect(run(range).gate.covered).toBe(false);
    const zomato = run({ ...range, platform: "zomato" });
    expect(zomato.gate.covered).toBe(true);
    expect(zomato.billSize).toBeNull();
    expect(zomato.platforms.map((block) => block.platform)).toEqual(["zomato"]);
  });

  it("says packaging is not in yet when any pooled order lacks it", () => {
    const orders = ordersFor((order) =>
      order.date === "2026-02-17" && order.outletId === "a"
        ? { ...order, packagingPaise: null }
        : order,
    );
    const data = run(
      { preset: "custom", custom: { from: "2026-02-16", toInclusive: "2026-02-22" } },
      { orders },
    );
    expect(card(data, "packaging")).toMatchObject({ state: "not-in", value: null });
    expect(card(data, "packaging_pct")).toMatchObject({ state: "not-in", value: null });
    expect(card(data, "median").state).toBe("shown");
  });

  it("leaves out and names an outlet with no payout files", () => {
    const data = run(
      { preset: "custom", custom: { from: "2026-02-16", toInclusive: "2026-02-22" } },
      { cycles: cyclesFor((outletId) => outletId === "b") },
    );
    expect(data.gate.covered).toBe(true);
    expect(data.gate.outletsWithoutPayout).toEqual(["Beta Market"]);
    expect(card(data, "max").value).toBe(600);
    expect(data.note).toContain("No payout files yet for Beta Market");
    // With no payout files anywhere, nothing is settled.
    const none = run({}, { cycles: [] });
    expect(none.gate).toMatchObject({ covered: false, settledThrough: null, settledView: null });
  });
});

describe("lag note", () => {
  it("only shows when the chosen range runs past a lagging app's latest daily day", () => {
    // Swiggy daily runs to 7 Mar, Zomato to 9 Mar: last 7 ends on 7 Mar, not past it.
    expect(run({ preset: "last_7" }).lagNote).toBeUndefined();
    // A past range ends before both apps' latest days.
    expect(
      run({ preset: "custom", custom: { from: "2026-02-10", toInclusive: "2026-02-20" } }).lagNote,
    ).toBeUndefined();
    // A range ending on Swiggy's latest daily day (7 Mar) does not run past it.
    expect(
      run({ preset: "custom", custom: { from: "2026-03-01", toInclusive: "2026-03-07" } }).lagNote,
    ).toBeUndefined();
  });
});
