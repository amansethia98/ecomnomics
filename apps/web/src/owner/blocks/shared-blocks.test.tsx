// @vitest-environment jsdom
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

import type { BlocksData } from "./data";
import { defaultFilter } from "./filter";
import { fixtureSource } from "./fixture-source";
import { metricValue } from "./fixtures";
import { KpiGrid } from "./kpi-grid";
import { NumberCard } from "./number-card";
import { OverviewHeader } from "./overview-header";
import { PlatformCompare } from "./platform-compare";
import { loadBlocksData } from "./source";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

async function load(): Promise<BlocksData> {
  const source = fixtureSource();
  const filter = defaultFilter(source.context.today);
  return loadBlocksData(
    filter,
    ["gross_sales_paise", "delivered_orders", "payout_pct", "ad_spend_paise"],
    source,
  );
}

const rows = [
  [
    { key: "gross_sales_paise", label: "Sales" },
    { key: "delivered_orders", label: "Orders" },
    { key: "refunds_paise", label: "Refunds" },
  ],
];

describe("shared blocks", () => {
  it("KpiGrid draws a card only for a figure that exists, with no placeholders", async () => {
    const data = await load();
    const host = render(
      <KpiGrid
        label="Headline"
        rows={rows}
        values={data.metrics.values}
        split={{ zomato: data.split.zomato?.values, swiggy: data.split.swiggy?.values }}
        platform="all"
        deltas={data.metrics.compare?.deltas ?? null}
      />,
    );
    const keys = [...host.querySelectorAll("[data-metric]")].map((card) =>
      card.getAttribute("data-metric"),
    );
    expect(keys).toEqual(["gross_sales_paise", "delivered_orders"]);
    expect(host.textContent).not.toMatch(/refunds|not available/i);
    expect(host.querySelector("[data-label]")).toBeNull();
  });

  it("a card with one platform in says so quietly, with no tag", async () => {
    const data = await load();
    const host = render(
      <NumberCard
        label="Ad spend"
        metricKey="ad_spend_paise"
        values={data.metrics.values}
        platform="all"
        deltas={null}
        split={{ zomato: data.split.zomato?.values, swiggy: [] }}
      />,
    );
    expect(host.querySelector("[data-testid='only-note']")?.textContent).toBe("Zomato only");
    expect(host.querySelector("[data-label]")).toBeNull();
  });

  it("a change that rounds to nothing reads as no change, not a green +0%", () => {
    const values = [metricValue("delivered_orders", "all", "count", "sum", 1000)];
    const host = render(
      <NumberCard
        label="Orders"
        metricKey="delivered_orders"
        values={values}
        platform="all"
        deltas={[
          {
            key: "delivered_orders",
            platform: "all",
            current: 1000,
            comparison: 1000,
            delta: 0.0001,
            deltaPct: 0.00001,
          } as never,
        ]}
      />,
    );
    const delta = host.querySelector("[data-testid='card-delta']")?.textContent ?? "";
    expect(delta).toContain("No change");
    expect(delta).not.toContain("+");
  });

  it("PlatformCompare shows each platform's own share of sales and drops metrics nobody has", async () => {
    const data = await load();
    const host = render(
      <PlatformCompare
        title="Platform comparison"
        byPlatform={{ zomato: data.split.zomato?.values, swiggy: data.split.swiggy?.values }}
        platforms={data.platforms}
        share={{ key: "gross_sales_paise", label: "Sales" }}
        metrics={[
          { key: "gross_sales_paise", label: "Sales" },
          { key: "delivered_orders", label: "Orders" },
          { key: "refunds_paise", label: "Refunds" },
        ]}
      />,
    );
    const shares = [...host.querySelectorAll("[data-testid='share']")].map((item) =>
      Number.parseInt(item.textContent ?? "", 10),
    );
    expect(shares).toHaveLength(2);
    const total = (shares[0] ?? 0) + (shares[1] ?? 0);
    expect(total).toBeGreaterThanOrEqual(99);
    expect(total).toBeLessThanOrEqual(101);
    expect(host.textContent).toContain("Orders");
    expect(host.textContent).not.toContain("Refunds");
  });

  it("PlatformCompare is absent with fewer than two platforms", async () => {
    const data = await load();
    const host = render(
      <PlatformCompare
        title="Platform comparison"
        byPlatform={{ zomato: data.split.zomato?.values }}
        platforms={["zomato"]}
        share={{ key: "gross_sales_paise", label: "Sales" }}
        metrics={[{ key: "gross_sales_paise", label: "Sales" }]}
      />,
    );
    expect(host.querySelector("[data-testid='platform-compare']")).toBeNull();
  });

  it("OverviewHeader names the data date, the period and the comparison range", () => {
    const host = render(
      <OverviewHeader
        dataUpTo="2026-01-15"
        periodName="Weekly"
        from="2026-01-05"
        to="2026-01-19"
        compare={{ name: "Compared with", from: "2025-12-22", to: "2026-01-05" }}
      />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("Data up to 15 Jan");
    expect(text).toContain("Weekly");
    expect(text).toContain("5 Jan – 18 Jan");
    expect(text).toContain("Compared with");
    expect(text).toContain("22 Dec – 4 Jan");
  });
});
