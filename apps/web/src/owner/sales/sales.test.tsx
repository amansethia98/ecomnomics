// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce(
        (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
        "",
      ),
  }),
}));

import type { OwnerProfile } from "@rakazo/contracts";
import { defaultFilter, periodFilter } from "../blocks/filter";
import { FIXTURE_TODAY } from "../blocks/fixture-source";
import { metricValue } from "../blocks/fixtures";
import type { MetricsPart, MetricsSource } from "../blocks/source";
import { ownerMetricsSource } from "./api-source";
import { salesFixtureSource } from "./sales-fixture";
import {
  comparableDeltas,
  realKeys,
  SALES_KEY,
  salesSource,
  settledReach,
  shapeSales,
} from "./sales-model";
import { SalesScreen } from "./sales-screen";
import { loadSalesData } from "./use-sales-data";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
async function renderScreen(source: MetricsSource) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<SalesScreen source={source} />);
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  return host;
}
const card = (host: HTMLElement, key: string) => host.querySelector(`[data-metric='${key}']`);

describe("Sales screen · the figures", () => {
  it("shows Sales as one total with a share bar and a note on how the two are measured", async () => {
    const host = await renderScreen(salesFixtureSource());
    const sales = card(host, SALES_KEY);
    expect(sales?.querySelectorAll("[data-platform-line]")).toHaveLength(0);
    expect(sales?.querySelector("[data-testid='card-value']")?.textContent).toMatch(/^₹/);
    expect(sales?.querySelector("[data-testid='share-bar']")).not.toBeNull();
    expect(sales?.querySelector("[data-testid='card-note']")?.textContent).toBe(
      "Zomato ops sales + Swiggy net sales",
    );
    // Orders add up too, with their own share bar.
    expect(
      card(host, "delivered_orders")?.querySelector("[data-testid='share-bar']"),
    ).not.toBeNull();
  });

  it("combines the average order value over the same days, with a note", async () => {
    const host = await renderScreen(salesFixtureSource());
    const aov = card(host, "aov_paise");
    expect(aov?.querySelectorAll("[data-platform-line]")).toHaveLength(0);
    expect(aov?.querySelector("[data-testid='card-value']")?.textContent).toMatch(/^₹/);
    expect(aov?.querySelector("[data-testid='card-note']")?.textContent).toBe(
      "Total sales ÷ orders",
    );
    expect(aov?.querySelector("[data-testid='share-bar']")).toBeNull();
  });

  it("puts two ratios side by side and never adds them up", async () => {
    const host = await renderScreen(salesFixtureSource());
    for (const key of ["charges_pct", "commission_pct", "avg_discount_per_order_paise"]) {
      const one = card(host, key);
      expect(one?.querySelectorAll("[data-platform-line]"), key).toHaveLength(2);
      expect(one?.querySelector("[data-testid='card-value']"), key).toBeNull();
      expect(one?.querySelector("[data-testid='share-bar']"), key).toBeNull();
    }
  });

  it("the two-value cards show only the arrow and the change; single-value cards say what they compare with", async () => {
    const host = await renderScreen(salesFixtureSource());
    for (const key of ["charges_pct", "commission_pct", "avg_discount_per_order_paise"]) {
      const deltas = card(host, key)?.querySelectorAll("[data-testid='card-delta']") ?? [];
      expect(deltas.length, key).toBe(2);
      for (const one of deltas) expect(one.textContent, key).not.toContain("vs ");
    }
    const sales = card(host, SALES_KEY)?.querySelector("[data-testid='card-delta']");
    expect(sales?.textContent).toContain("vs previous 28 days");
  });

  it("both values of a two-value card are one size, 24px, and stack, never shrink", () => {
    const css = readFileSync("apps/web/src/owner/owner-base.css", "utf8");
    expect(css).toMatch(/\.owner-kpi-line \{[^}]*font-size: 1\.5rem/);
    // One rule sizes both values, so they cannot differ.
    expect(css.match(/^\.ecomnomics \.owner-kpi-line \{[^}]*font-size/gm)).toHaveLength(1);
    // The pair fills the number, change and bar rows; each line carries its own change.
    expect(css).toMatch(/\.owner-kpi\[data-pair\] \.owner-kpi-hero \{[^}]*grid-row: 2 \/ 5/);
    // A narrow card never gets a smaller font: the stack keeps the same size.
    expect(css).not.toMatch(/data-pair\][^}]*font-size/);
  });

  it("Payout has no hole: with no change to show it says so quietly in the change row", async () => {
    const host = await renderScreen(salesFixtureSource());
    const payout = card(host, "net_payout_paise");
    expect(payout?.querySelector("[data-testid='card-delta']")).toBeNull();
    expect(payout?.querySelector(".owner-kpi-change")?.textContent).toBe("Still settling");
    expect(payout?.querySelector("[data-testid='share-bar']")).toBeNull();
  });

  it("Payout has no share bar (the service gives one all-platform total)", async () => {
    const host = await renderScreen(salesFixtureSource());
    const payout = card(host, "net_payout_paise");
    expect(payout?.querySelector("[data-testid='card-value']")).not.toBeNull();
    expect(payout?.querySelector("[data-testid='share-bar']")).toBeNull();
  });

  it("every card has the same five rows, in the same order, so they line up", async () => {
    const host = await renderScreen(salesFixtureSource());
    const cards = [...host.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")];
    expect(cards.length).toBeGreaterThanOrEqual(8);
    for (const one of cards) {
      expect([...one.children].map((child) => child.className.split(" ")[0])).toEqual([
        "owner-kpi-label",
        "owner-kpi-hero",
        "owner-kpi-change",
        "owner-kpi-bar",
        "owner-kpi-foot",
      ]);
    }
  });

  it("the grid is equal-size cards, four across and two on a phone, in the shared CSS", () => {
    const css = readFileSync("apps/web/src/owner/owner-base.css", "utf8");
    expect(css).toMatch(/\.owner-kpi-grid \{[^}]*grid-auto-rows: auto/);
    expect(css).toMatch(/repeat\(4, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/repeat\(2, minmax\(0, 1fr\)\)/);
    // Every row has a fixed height, the footer one line: every card is the same size at
    // every width, with no empty bottom, and every footer sits on one line.
    // Round 7: the card's rows are the grid's rows (subgrid), shared across a row of cards.
    expect(css).toMatch(/\.owner-kpi \{[^}]*grid-template-rows: subgrid/);
    expect(css).toMatch(/\.owner-kpi-foot \{[^}]*align-self: end/);
    expect(css.match(/\.owner-kpi-value \{[^}]*font-size: 1\.75rem/)).not.toBeNull();
  });

  it("the Payout card says how far settled payouts reach, per platform when they differ", async () => {
    const host = await renderScreen(salesFixtureSource());
    const note = card(host, "net_payout_paise")?.querySelector("[data-testid='card-note']");
    expect(note?.textContent).toMatch(/Zomato through .* · Swiggy through /);
  });

  it("a platform that has not settled leaves a change off, so nothing is compared with a full period", () => {
    const deltas = [
      {
        key: "net_payout_paise",
        platform: "all",
        current: 5,
        comparison: 9,
        delta: -4,
        deltaPct: -0.44,
        contribution: -4,
      },
      {
        key: "payout_pct",
        platform: "zomato",
        current: 60,
        comparison: 62,
        delta: -2,
        deltaPct: -0.03,
        contribution: null,
      },
      {
        key: "delivered_orders",
        platform: "all",
        current: 5,
        comparison: 9,
        delta: -4,
        deltaPct: -0.44,
        contribution: -4,
      },
    ] as const;
    const kept = (reach: Record<string, string | null>) =>
      comparableDeltas(deltas, reach, { to: "2026-01-19" }, ["zomato", "swiggy"])?.map(
        (d) => d.key,
      );
    // Swiggy's payouts stop at 9 Jan: the money change goes, the ratio and orders stay.
    expect(kept({ zomato: "2026-01-18", swiggy: "2026-01-09" })).toEqual([
      "payout_pct",
      "delivered_orders",
    ]);
    // Once every platform's payouts cover the last day, the change returns.
    expect(kept({ zomato: "2026-01-18", swiggy: "2026-01-18" })).toEqual([
      "net_payout_paise",
      "payout_pct",
      "delivered_orders",
    ]);
  });

  it("explains late and missing days in one page note", async () => {
    const host = await renderScreen(salesFixtureSource());
    expect(host.querySelector("[data-testid='data-note']")?.textContent).toMatch(/Swiggy/);
  });
});

describe("Sales screen · derived figures from #56", () => {
  const derived = ["charges_pct", "commission_pct", "avg_discount_per_order_paise"];
  it("shows Charges, Commission % and Discount per order when the service returns them", async () => {
    const host = await renderScreen(salesFixtureSource({ derived: true }));
    for (const key of derived) expect(card(host, key), key).not.toBeNull();
  });

  it("hides them, and only them, when the service does not know the keys", async () => {
    const host = await renderScreen(salesFixtureSource({ derived: false }));
    for (const key of derived) expect(card(host, key), key).toBeNull();
    expect(host.querySelector("[data-line='charges_pct']")).toBeNull();
    for (const key of [SALES_KEY, "delivered_orders", "aov_paise", "net_payout_paise"]) {
      expect(card(host, key), key).not.toBeNull();
    }
    expect(host.querySelector("[role='alert']")).toBeNull();
  });
});

describe("Sales screen · edge cases", () => {
  const part = (values: MetricsPart["values"]): MetricsPart => ({
    platform: "all",
    from: "2026-01-12",
    to: "2026-01-19",
    grain: "week_mon_sun",
    lagBanner: false,
    lastCompleteDay: "2026-01-17",
    note: null,
    values,
    series: [],
    compare: null,
  });
  const sourceOf = (values: MetricsPart["values"]): MetricsSource => ({
    context: salesFixtureSource().context,
    read: async () => part(values),
  });

  it("zero orders: Orders reads 0, the average order value is left out, nothing is NaN", async () => {
    const host = await renderScreen(
      sourceOf([
        metricValue("delivered_orders", "all", "count", "sum", 0),
        metricValue("aov_paise", "zomato", "paise", "ratio", null, {
          status: "not_available",
          health: "empty",
        }),
        metricValue("aov_paise", "swiggy", "paise", "ratio", null, {
          status: "not_available",
          health: "empty",
        }),
      ]),
    );
    expect(card(host, "delivered_orders")?.textContent).toContain("0");
    expect(card(host, "aov_paise")).toBeNull();
    expect(host.textContent).not.toMatch(/NaN|Infinity/);
  });

  it("empty outlet list: no reads, a first-numbers message", async () => {
    const read = vi.fn();
    const host = await renderScreen({
      context: { ...salesFixtureSource().context, outlets: [] },
      read,
    });
    expect(host.querySelector("[data-testid='sales-empty']")).not.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("multi-outlet: the outlet pick goes to the service, and the figures follow", async () => {
    const asked: URLSearchParams[] = [];
    const inner = salesFixtureSource();
    const spy: MetricsSource = {
      context: inner.context,
      read: async (params) => {
        asked.push(params);
        return inner.read(params);
      },
    };
    const all = await loadSalesData(defaultFilter(FIXTURE_TODAY), spy);
    const one = await loadSalesData(
      { ...defaultFilter(FIXTURE_TODAY), outletIds: ["outlet-a"] },
      spy,
    );
    expect(asked.some((params) => params.get("outletIds") === "outlet-a")).toBe(true);
    const orders = (data: typeof all) =>
      data.metrics.values.find((value) => value.key === "delivered_orders")?.value ?? 0;
    expect(orders(one)).toBeGreaterThan(0);
    expect(orders(one)).toBeLessThan(orders(all));
  });

  it("custom range: read by day over exactly the dates chosen", async () => {
    const asked: URLSearchParams[] = [];
    const inner = salesFixtureSource();
    const filter = {
      ...periodFilter("daily", FIXTURE_TODAY, {
        outletIds: [],
        platform: "all" as const,
        compare: "none" as const,
      }),
      period: "custom" as const,
      from: "2026-01-02",
      to: "2026-01-09",
    };
    const data = await loadSalesData(filter, {
      context: inner.context,
      read: async (params) => {
        asked.push(params);
        return inner.read(params);
      },
    });
    expect(asked.every((params) => params.get("grain") === "day")).toBe(true);
    expect(
      asked.every(
        (params) => params.get("from") === "2026-01-02" && params.get("to") === "2026-01-09",
      ),
    ).toBe(true);
    expect(data.metrics.series).toHaveLength(7);
  });
});

describe("Sales model", () => {
  it("asks each platform for its own sales key behind the one display key", async () => {
    expect(realKeys([SALES_KEY, "aov_paise"], "all")).toEqual([
      "ops_sales_paise",
      "swiggy_net_sales_paise",
      "aov_paise",
    ]);
    expect(realKeys([SALES_KEY], "zomato")).toEqual(["ops_sales_paise"]);
    expect(realKeys([SALES_KEY], "swiggy")).toEqual(["swiggy_net_sales_paise"]);
    const seen: string[] = [];
    const inner = salesFixtureSource();
    await salesSource({
      context: inner.context,
      read: async (params) => {
        seen.push(params.get("keys") ?? "");
        return inner.read(params);
      },
    }).read(
      new URLSearchParams({
        platform: "swiggy",
        from: "2026-01-05",
        to: "2026-01-12",
        grain: "day",
        keys: SALES_KEY,
      }),
    );
    expect(seen).toEqual(["swiggy_net_sales_paise"]);
  });

  it("per_platform is the one-line switch back; total_with_note sums sales and works out one combined average order value", async () => {
    const inner = salesFixtureSource();
    const raw = await inner.read(
      new URLSearchParams({
        platform: "all",
        from: "2026-01-05",
        to: "2026-01-12",
        grain: "day",
        compare: "previous_period",
      }),
    );
    const per = shapeSales(raw, "per_platform");
    expect(
      per.values
        .filter((value) => value.key === SALES_KEY)
        .map((value) => value.platform)
        .sort(),
    ).toEqual(["swiggy", "zomato"]);
    const total = shapeSales(raw, "total_with_note");
    const sum = total.values.find((value) => value.key === SALES_KEY && value.platform === "all");
    const parts = total.values.filter(
      (value) => value.key === SALES_KEY && value.platform !== "all",
    );
    expect(sum?.value).toBe(parts.reduce((s, value) => s + (value.value ?? 0), 0));
    // Ratios never get a combined figure by adding; the one exception is total sales over total orders.
    expect(
      total.values.some((value) => value.key === "aov_paise" && value.platform === "all"),
    ).toBe(true);
    for (const key of ["payout_pct", "charges_pct", "effective_discount_pct"]) {
      expect(
        total.values.some((value) => value.key === key && value.platform === "all"),
        key,
      ).toBe(false);
    }
    expect(
      total.compare?.deltas.some((delta) => delta.key === SALES_KEY && delta.platform === "all"),
    ).toBe(true);
  });

  it("reads how far settled payouts reach per platform", async () => {
    const data = await loadSalesData(defaultFilter(FIXTURE_TODAY), salesFixtureSource());
    const split = {
      zomato: data.split.zomato?.series ?? undefined,
      swiggy: data.split.swiggy?.series ?? undefined,
    };
    const reach = settledReach(data.metrics.series ?? [], ["zomato", "swiggy"], split);
    expect(reach.zomato).toBe("2026-01-14");
    expect(reach.swiggy).toBe("2026-01-09");
  });
});

describe("Sales screen · real source", () => {
  const profile = {
    restaurant: { id: "r1", name: "Sample Kitchen", timezone: "Asia/Kolkata" },
    owner: { name: "Owner", locale: "en" },
    outlets: [
      {
        id: "o1",
        name: "Outlet 1",
        city: "Pune",
        connections: [
          { platform: "zomato", status: "connected" },
          { platform: "swiggy", status: "not_connected" },
        ],
      },
    ],
  } as unknown as OwnerProfile;

  it("reads the metrics endpoint with the same query and the read-only header", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ values: [] }), { status: 200 }),
    );
    const source = ownerMetricsSource("r1", profile, {
      readOnly: true,
      fetcher: fetcher as never,
      now: new Date("2026-12-05T08:00:00Z"),
    });
    expect(source.context.platforms).toEqual(["zomato"]);
    expect(source.context.today).toBe("2026-12-05");
    await source.read(new URLSearchParams({ platform: "all", keys: "aov_paise" }));
    const calls = fetcher.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0]?.[0]).toBe("/api/v1/restaurants/r1/metrics?platform=all&keys=aov_paise");
    expect(new Headers(calls[0]?.[1]?.headers).get("x-owner-view")).toBe("readonly");
  });
});
