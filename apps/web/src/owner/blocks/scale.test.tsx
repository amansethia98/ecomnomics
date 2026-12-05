// @vitest-environment jsdom
// Scaling and multi-outlet rules for every Stage 5+ block: 1, 3 and 12 outlets or
// platforms, long made-up names and very big numbers. All fixtures are made up.
import type { OwnerMetricValue } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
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

import { TrendChart } from "./chart";
import { defaultFilter } from "./filter";
import { FilterBar } from "./filter-bar";
import { metricValue } from "./fixtures";
import { KpiGrid } from "./kpi-grid";
import { NumberCard } from "./number-card";
import { OverviewHeader } from "./overview-header";
import { PlatformCompare } from "./platform-compare";
import { platformTone, toneClass } from "./platforms";
import { OutletPicker, OutletScope, scopeSummary } from "./scope";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<MemoryRouter>{node}</MemoryRouter>));
  return host;
}
function click(element: Element | null | undefined) {
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
const buttonNamed = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === name);

const LONG = "Sample Kitchen Koramangala Fifth Block Cloud Kitchen and Takeaway Counter";
const outletsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `o${index + 1}`,
    name: `${LONG} ${index + 1}`,
  }));
const PLATFORMS_12 = [
  "zomato",
  "swiggy",
  "ondc",
  "magicpin",
  "eatsure",
  "dunzo",
  "thrive",
  "dotpe",
  "zepto_cafe",
  "blinkit_bistro",
  "swish",
  "rebel_direct",
];
const platformsOf = (count: number) => PLATFORMS_12.slice(0, count);
const asPlatform = (name: string) => name as OwnerMetricValue["platform"];

describe("outlet scope · 1, 3 and 12 outlets", () => {
  it("is hidden with one outlet and says 'All outlets', named ones or 'N of M' otherwise", () => {
    expect(scopeSummary(outletsOf(1), [])).toBeNull();
    expect(scopeSummary(outletsOf(3), [])?.kind).toBe("all");
    expect(scopeSummary(outletsOf(3), ["o2"])?.kind).toBe("named");
    expect(scopeSummary(outletsOf(12), ["o1", "o2", "o3"])).toMatchObject({
      kind: "some",
      count: 3,
      total: 12,
    });
  });

  it("the header scope drills down to every outlet, capped with 'Show all (N)' and full names on hover", () => {
    const one = render(<OutletScope outlets={outletsOf(1)} picked={[]} />);
    expect(one.querySelector("[data-testid='outlet-scope']")).toBeNull();
    act(() => root?.unmount());
    const host = render(<OutletScope outlets={outletsOf(12)} picked={[]} />);
    const scope = host.querySelector("[data-testid='outlet-scope']");
    expect(scope?.textContent).toContain("All outlets");
    const items = () => host.querySelectorAll("[data-testid='outlet-scope-list'] li");
    expect(items()).toHaveLength(8);
    expect(items()[0]?.getAttribute("title")).toBe(`${LONG} 1`);
    expect(items()[0]?.className).toContain("owner-truncate");
    click(buttonNamed(host, "Show all (12)"));
    expect(items()).toHaveLength(12);
  });

  it("the header says '3 of 12 outlets' for a pick, and nothing with one outlet", () => {
    const host = render(
      <OverviewHeader
        periodName="Weekly"
        from="2026-01-05"
        to="2026-01-19"
        outlets={outletsOf(12)}
        pickedOutlets={["o1", "o5", "o9"]}
      />,
    );
    expect(host.querySelector("[data-testid='outlet-scope']")?.textContent).toContain(
      "3 of 12 outlets",
    );
    act(() => root?.unmount());
    const single = render(
      <OverviewHeader
        periodName="Weekly"
        from="2026-01-05"
        to="2026-01-19"
        outlets={outletsOf(1)}
      />,
    );
    expect(single.querySelector("[data-testid='outlet-scope']")).toBeNull();
  });

  it("the picker has 'All outlets (N)', a search past eight outlets, and a capped list", () => {
    const onChange = vi.fn();
    const three = render(<OutletPicker outlets={outletsOf(3)} picked={[]} onChange={onChange} />);
    expect(three.querySelector("input[type='search']")).toBeNull();
    expect(three.querySelectorAll("[data-testid='outlet-picker-list'] li")).toHaveLength(3);
    act(() => root?.unmount());
    const host = render(<OutletPicker outlets={outletsOf(12)} picked={[]} onChange={onChange} />);
    expect(host.textContent).toContain("All outlets (12)");
    expect(host.querySelector("input[type='search']")).not.toBeNull();
    expect(host.querySelectorAll("[data-testid='outlet-picker-list'] li")).toHaveLength(8);
    expect(buttonNamed(host, "Show all (12)")).toBeDefined();
    // Unticking one outlet of twelve leaves the other eleven.
    const boxes = host.querySelectorAll<HTMLInputElement>(
      "[data-testid='outlet-picker-list'] input[type='checkbox']",
    );
    click(boxes[0]);
    expect(onChange).toHaveBeenLastCalledWith(
      outletsOf(12)
        .slice(1)
        .map((o) => o.id),
    );
  });
});

describe("platforms · 1, 3 and 12", () => {
  const bar = (platforms: string[]) =>
    render(
      <FilterBar
        value={defaultFilter("2026-01-19")}
        today="2026-01-19"
        outlets={outletsOf(1)}
        platforms={platforms}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );
  it("no platform picker with one platform, buttons up to four, a list past that", () => {
    const one = bar(platformsOf(1));
    expect(buttonNamed(one, "Zomato")).toBeUndefined();
    act(() => root?.unmount());
    const three = bar(platformsOf(3));
    expect(buttonNamed(three, "ONDC")).toBeDefined();
    expect(three.querySelector("[data-testid='platform-select']")).toBeNull();
    act(() => root?.unmount());
    const twelve = bar(platformsOf(12));
    const select = twelve.querySelector("[data-testid='platform-select']");
    expect(select?.querySelectorAll("option")).toHaveLength(13);
    expect(buttonNamed(twelve, "Zomato")).toBeUndefined();
  });

  it("every platform gets a colour: Zomato and Swiggy their own, the rest from a set of tones", () => {
    const list = platformsOf(12);
    expect(platformTone("zomato", list)).toBe("zomato");
    expect(platformTone("swiggy", list)).toBe("swiggy");
    expect(platformTone("ondc", list)).toBe("p3");
    expect(toneClass("owner-dot", "ondc", list)).toContain("owner-tone-p3");
    for (const name of list) expect(toneClass("owner-dot", name, list)).toMatch(/owner-dot-/);
  });

  it("the share bar and its labels work for any number of platforms", () => {
    for (const count of [1, 3, 12]) {
      const names = platformsOf(count);
      const values = [metricValue("delivered_orders", "all", "count", "sum", 1000 * count)];
      const split = Object.fromEntries(
        names.map((name, index) => [
          name,
          [metricValue("delivered_orders", asPlatform(name), "count", "sum", 1000 - index * 10)],
        ]),
      );
      const host = render(
        <NumberCard
          label="Orders"
          metricKey="delivered_orders"
          values={values}
          split={split}
          platform="all"
          share
        />,
      );
      const share = host.querySelector("[data-testid='share-bar']");
      // One platform has nothing to share; otherwise one segment per platform.
      if (count === 1) expect(share).toBeNull();
      else expect(share?.children).toHaveLength(count);
      if (count === 12)
        expect(host.querySelector("[data-testid='share-more']")?.textContent).toBe("+9 more");
      act(() => root?.unmount());
    }
  });

  it("a ratio card shows two platform lines and lists the rest under 'Show all (N)'", () => {
    const names = platformsOf(12);
    const values = names.map((name, index) =>
      metricValue("commission_pct", asPlatform(name), "pct", "ratio", 18 + index / 10),
    );
    const host = render(
      <NumberCard label="Commission %" metricKey="commission_pct" values={values} platform="all" />,
    );
    expect(host.querySelectorAll(".owner-kpi-hero [data-platform-line]")).toHaveLength(2);
    const more = host.querySelector("[data-testid='card-more']");
    expect(more?.querySelectorAll("[data-more-line]")).toHaveLength(12);
    act(() => root?.unmount());
    const three = render(
      <NumberCard
        label="Commission %"
        metricKey="commission_pct"
        values={values.slice(0, 3)}
        platform="all"
      />,
    );
    expect(
      three.querySelector("[data-testid='card-more']")?.querySelectorAll("[data-more-line]"),
    ).toHaveLength(3);
  });

  it("platform comparison: ordered by share, four cards then 'Show all (N)', long names truncate", () => {
    for (const count of [1, 3, 12]) {
      const names = platformsOf(count);
      const byPlatform = Object.fromEntries(
        names.map((name, index) => [
          name,
          [
            metricValue(
              "sales_paise",
              asPlatform(name),
              "paise",
              "sum",
              (index + 1) * 1_23_45_67_890_00,
            ),
          ],
        ]),
      );
      const host = render(
        <PlatformCompare
          title="Platform comparison"
          byPlatform={byPlatform}
          platforms={names}
          share={{ key: "sales_paise", label: "Sales" }}
          metrics={[{ key: "sales_paise", label: "Sales" }]}
        />,
      );
      const cards = host.querySelectorAll("[data-platform-card]");
      // One platform has nothing to compare: the block is not drawn.
      expect(cards.length).toBe(count === 1 ? 0 : Math.min(count, 4));
      if (count === 1) {
        act(() => root?.unmount());
        continue;
      }
      if (count === 12) {
        // The biggest share first.
        expect(cards[0]?.getAttribute("data-platform-card")).toBe("rebel_direct");
        expect(host.querySelector("[data-testid='share-split']")?.textContent).toBe("12 platforms");
        click(buttonNamed(host, "Show all (12)"));
        expect(host.querySelectorAll("[data-platform-card]")).toHaveLength(12);
      }
      if (count === 3)
        expect(host.querySelector("[data-testid='share-split']")?.textContent).toMatch(
          /\d+ \/ \d+ \/ \d+/,
        );
      // ₹1,23,45,67,890 and more is shown short, with the full figure on hover.
      const big = [...host.querySelectorAll("[title^='₹']")];
      expect(big.length).toBeGreaterThan(0);
      act(() => root?.unmount());
    }
  });

  it("the chart legend names four series and '+N more', and the drawing is at real pixels", () => {
    const names = platformsOf(12);
    const host = render(
      <TrendChart
        title="Sales"
        labels={["1 Jan", "2 Jan", "3 Jan"]}
        lines={names.map((name, index) => ({
          id: name,
          platform: name,
          values: [index, index + 1, index + 2],
        }))}
        unit="count"
        kind="line"
        missingLabel="No figure for"
      />,
    );
    const legend = host.querySelector("[data-testid='chart-legend']");
    expect(legend?.querySelector("[data-testid='legend-more']")?.textContent).toContain("+8 more");
    const svg = host.querySelector("svg.owner-chart");
    // One drawing unit is one CSS pixel: the viewBox matches the drawn width, so text is never scaled.
    expect(svg?.getAttribute("viewBox")).toBe(
      `0 0 ${svg?.getAttribute("width")} ${svg?.getAttribute("height")}`,
    );
  });
});

describe("headline cards · 0, 1, 3 and 12", () => {
  const spec = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      key: `metric_${index}`,
      label: `${LONG} metric ${index}`,
    }));
  const values = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      metricValue(`metric_${index}`, "all", "count", "sum", 1_23_45_67_890 + index),
    );
  it("no figures is one quiet empty state, not a grid of holes", () => {
    const host = render(<KpiGrid label="Headline" rows={[spec(3)]} values={[]} platform="all" />);
    expect(host.querySelector("[data-testid='kpi-empty']")).not.toBeNull();
    expect(host.querySelectorAll(".owner-kpi")).toHaveLength(0);
  });
  it("1 and 3 cards show as they are; 12 show eight and 'Show all (12)'", () => {
    for (const count of [1, 3, 12]) {
      const host = render(
        <KpiGrid label="Headline" rows={[spec(count)]} values={values(count)} platform="all" />,
      );
      expect(host.querySelectorAll(".owner-kpi")).toHaveLength(Math.min(count, 8));
      // Every card has its footer row, empty or not, so footers share one baseline.
      expect(host.querySelectorAll("[data-testid='card-foot']")).toHaveLength(Math.min(count, 8));
      // Long labels are cut with the full text on hover.
      expect(host.querySelector(".owner-kpi-label")?.getAttribute("title")).toContain(LONG);
      if (count === 12) {
        click(buttonNamed(host, "Show all (12)"));
        expect(host.querySelectorAll(".owner-kpi")).toHaveLength(12);
      }
      act(() => root?.unmount());
    }
  });
});
