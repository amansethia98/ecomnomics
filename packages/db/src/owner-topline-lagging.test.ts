import { addIsoDays } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
  OverviewRequest,
} from "./owner-overview-assemble.js";
import { assembleTopline } from "./owner-topline-assemble.js";

// Made-up outlet. Zomato's daily feed runs to Thu 12 Mar; Swiggy's stopped on Tue 3 Mar (stale),
// so Swiggy picked on its own has only 2 and 3 Mar inside the chosen week (Mon 2 – Sun 8 Mar).
const TODAY = "2026-03-13";
const FIRST = "2026-01-05";
const LAST = { zomato: "2026-03-12", swiggy: "2026-03-03" } as const;
const APPS = ["zomato", "swiggy"] as const;
const OUTLETS: OverviewOutletRow[] = [
  { id: "a", name: "Outlet 1", area: null, linked: ["zomato", "swiggy"] },
];

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

const spans: OverviewFeedSpan[] = APPS.map((platform) => ({
  outletId: "a",
  platform,
  first: FIRST,
  latest: LAST[platform],
}));
const facts: OverviewDailyFact[] = [];
for (const platform of APPS) {
  for (const date of days(FIRST, LAST[platform])) {
    const base = { outletId: "a", platform, date };
    facts.push({
      ...base,
      key: platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise",
      value: 1_000,
    });
    facts.push({ ...base, key: "discount_paise", value: 100 });
    facts.push({ ...base, key: "delivered_orders", value: 2 });
  }
}

function run(request: Partial<OverviewRequest>) {
  return assembleTopline({
    request: { preset: "last_week", compare: "on", grain: "day", platform: "swiggy", ...request },
    today: TODAY,
    outlets: OUTLETS,
    selectedOutletIds: ["a"],
    spans,
    // The loader sends only the picked apps' facts.
    facts: facts.filter((fact) => fact.platform === (request.platform ?? "swiggy")),
    cycles: [],
    orders: [],
  });
}

const figures = (data: ReturnType<typeof run>) =>
  data.cards.map((card) => [card.key, card.value, card.state]);

describe("Topline, a lagging app picked on its own", () => {
  for (const preset of ["last_week", "last_month", "last_30"] as const) {
    it(preset + ": Compare on and off give the same cards and the same days", () => {
      const off = run({ preset, compare: "off" });
      const on = run({ preset, compare: "on" });
      expect(figures(on)).toEqual(figures(off));
      expect(on.daily.map((point) => point.date)).toEqual(off.daily.map((point) => point.date));
    });
  }

  it("Last week keeps the chosen week (2 and 3 Mar), not the last complete week", () => {
    const on = run({ compare: "on" });
    expect(on.daily.map((point) => point.date)).toEqual(["2026-03-02", "2026-03-03"]);
    expect(on.cards.find((card) => card.key === "gov")?.value).toBe(2 * 1_100);
    expect(on.cards.find((card) => card.key === "orders")?.value).toBe(2 * 2);
  });
});
