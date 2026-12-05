// @vitest-environment jsdom
// Round 6 of the #58 browser check: one test per item where it can be tested
// here; the browser-only checks (real widths, boxes, motion) are in
// e2e/owner-sales-r6.spec.ts. Every number is made up.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { OwnerMetricsSeriesPoint } from "@rakazo/contracts";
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

import { axisLabels, partLabels, TrendChart } from "../blocks/chart";
import { metricValue } from "../blocks/fixtures";
import { formatValue, periodShortLabel } from "../blocks/format";
import { forgetShownFigures } from "../blocks/motion";
import { PlatformCompare } from "../blocks/platform-compare";
import { Dash } from "../blocks/reason";
import { WeekTable } from "../blocks/week-table";
import { salesFixtureSource } from "./sales-fixture";
import { SalesScreen } from "./sales-screen";

const read = (path: string) => readFileSync(path, "utf8");
const css = () => read("apps/web/src/owner/owner-base.css");
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  forgetShownFigures();
});
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  host.className = "ecomnomics";
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<MemoryRouter>{node}</MemoryRouter>));
  return host;
}
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
const SIZES = [1, 3, 12] as const;

describe("r6 · 1. a part period is a marker off the line, never a dip", () => {
  it("leaves the part bucket out of the scale and the line, and marks it with its word and figure", () => {
    const host = render(
      <TrendChart
        title="Sales"
        kind="area"
        labels={["Oct", "Nov", "Dec"]}
        lines={[{ id: "all", values: [1_000_000, 1_200_000, 90_000_000] }]}
        unit="paise"
        missingLabel="No figure for"
        partial={[null, null, "so_far"]}
        partialWords={{ soFar: "so far", part: "part month" }}
      />,
    );
    // A huge running month does not stretch the scale (and a small one could not dip the line).
    const ticks = [...host.querySelectorAll(".owner-chart-tick:not(.owner-chart-part-label)")].map(
      (tick) => tick.textContent,
    );
    expect(ticks.join(" ")).not.toMatch(/9,00,000|10,00,000/);
    const marker = host.querySelector("[data-testid='chart-part-marker']");
    expect(marker?.getAttribute("data-part")).toBe("so_far");
    expect(host.querySelector("[data-testid='chart-part-label']")?.textContent).toBe(
      "so far · ₹9,00,000",
    );
  });
  it("with no whole period at all, the part bucket stays on the line", () => {
    const host = render(
      <TrendChart
        title="Sales"
        kind="area"
        labels={["Dec"]}
        lines={[{ id: "all", values: [90_000] }]}
        unit="paise"
        missingLabel="No figure for"
        partial={["so_far"]}
        partialWords={{ soFar: "so far", part: "part month" }}
      />,
    );
    expect(host.querySelector("[data-testid='chart-part-marker']")).toBeNull();
  });
  it("part labels drop their figures, then the older ones, before they would touch", () => {
    const measure = (text: string) => text.length * 7;
    const items = [
      { index: 0, full: "part month · 855", word: "part month" },
      { index: 3, full: "so far · 1,287", word: "so far" },
    ];
    const centre = (index: number) => 40 + index * 50;
    const roomy = partLabels(items, centre, { left: 0, right: 600 }, measure);
    expect(roomy.map((label) => label.text)).toEqual(["part month · 855", "so far · 1,287"]);
    const tight = partLabels(items, centre, { left: 36, right: 200 }, measure);
    expect(tight.map((label) => label.text)).toEqual(["part month", "so far"]);
    for (let i = 1; i < tight.length; i += 1) {
      expect((tight[i]?.left ?? 0) - (tight[i - 1]?.right ?? 0)).toBeGreaterThan(0);
    }
  });
});

describe("r6 · 2. x-axis labels never collide", () => {
  const measure = (text: string) => text.length * 6.8;
  for (const count of SIZES) {
    for (const width of [390, 1280]) {
      it(`${count} labels at ${width}px: kept labels never overlap and stay inside`, () => {
        const labels = Array.from(
          { length: count },
          (_, index) => `${index + 1} Dec–${index + 7} Dec`,
        );
        const left = 40;
        const right = (width > 600 ? 600 : 330) - 14;
        const step = count > 1 ? (right - left) / (count - 1) : 0;
        const kept = axisLabels(
          labels,
          (index) => left + index * step,
          { left: 2, right },
          measure,
        );
        expect(kept.length).toBeGreaterThan(0);
        expect(kept.at(-1)?.index).toBe(count - 1);
        for (const label of kept) {
          expect(label.left).toBeGreaterThanOrEqual(2);
          expect(label.right).toBeLessThanOrEqual(right);
        }
        for (let i = 1; i < kept.length; i += 1) {
          expect((kept[i]?.left ?? 0) - (kept[i - 1]?.right ?? 0)).toBeGreaterThanOrEqual(10);
        }
      });
    }
  }
  it("short labels: the month on a monthly chart, the first day otherwise", () => {
    expect(periodShortLabel({ from: "2026-11-01", to: "2026-12-01" }, "month")).toBe("Nov");
    expect(periodShortLabel({ from: "2026-12-01", to: "2026-12-05" }, "month")).toBe("Dec");
    expect(periodShortLabel({ from: "2026-11-23", to: "2026-11-30" }, "week")).toBe("23 Nov");
  });
});

describe("r6 · 3. the reason tooltip is solid, wide enough and inside the screen", () => {
  it("is drawn at the page root with a real minimum width, and clamped to the screen", () => {
    vi.stubGlobal("innerWidth", 390);
    const host = render(
      <Dash reason="The earlier period has figures for 36 days" label="Not like for like" />,
    );
    const dash = host.querySelector("button.owner-dash-reason") as HTMLElement;
    dash.getBoundingClientRect = () =>
      ({ left: 380, width: 8, top: 10, bottom: 26, height: 16, right: 388 }) as DOMRect;
    act(() => dash.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const tip = document.querySelector("[data-testid='owner-tooltip']") as HTMLElement;
    expect(tip.getAttribute("role")).toBe("tooltip");
    expect(Number.parseFloat(tip.style.left)).toBeLessThanOrEqual(390 - 8);
    // No room above the anchor: it opens below.
    expect(tip.getAttribute("data-side")).toBe("below");
    const rule = css().match(/\.ecomnomics \.owner-tooltip \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/min-width: min\(12rem/);
    expect(rule).toMatch(/width: max-content/);
    expect(read("apps/web/src/owner/owner-glass.css")).toMatch(
      /background: rgb\(from var\(--owner-tooltip\) r g b \/ 1\)/,
    );
  });
});

describe("r6 · 4. every card is one size with one footer, at any width", () => {
  for (const outlets of SIZES) {
    it(`${outlets} outlet(s): every card has the same five rows and one footer line`, async () => {
      const host = render(<SalesScreen source={salesFixtureSource({ outlets })} />);
      await settle();
      const cards = [...host.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")];
      expect(cards.length).toBeGreaterThanOrEqual(8);
      for (const card of cards) {
        expect(card.querySelectorAll(":scope > [data-testid='card-foot']")).toHaveLength(1);
        expect(card.lastElementChild?.getAttribute("data-testid")).toBe("card-foot");
      }
    });
  }
  it("shared rows (subgrid), a footer that wraps and is never cut, and spaced two-value lines", () => {
    const body = css();
    expect(body).toMatch(/\.owner-kpi \{[^}]*grid-row: span 5;[^}]*grid-template-rows: subgrid/);
    const foot = body.match(/\.ecomnomics \.owner-kpi-foot \{[^}]*\}/)?.[0] ?? "";
    expect(foot).not.toMatch(/nowrap|ellipsis|[^-]height:/);
    expect(body).toMatch(/\.owner-kpi-foot-text \{[^}]*white-space: normal/);
    expect(body).toMatch(
      /@container \(max-width: 11\.5rem\) \{[\s\S]*?\.owner-kpi-line-change \{\s*grid-column: 2/,
    );
  });
});

const point = (from: string, to: string, value: number): OwnerMetricsSeriesPoint => ({
  from,
  to,
  provisional: false,
  restated: false,
  values: [metricValue("aov_paise", "all", "paise", "ratio", value)],
  adjustments: { amountPaise: 0, byDate: [] },
});

describe("r6 · 5 and 11. the table fills its card and shows whole labels", () => {
  it("a period heading is two set lines, range then qualifier, and the table is full width", () => {
    const host = render(
      <WeekTable
        rows={[{ key: "aov_paise", label: "Average order value" }]}
        series={[
          point("2026-09-06", "2026-10-01", 54_600),
          point("2026-10-01", "2026-11-01", 49_100),
          point("2026-12-01", "2026-12-05", 51_900),
        ]}
        platform="all"
        today="2026-12-05"
        grain="month"
      />,
    );
    const ranges = [...host.querySelectorAll("[data-testid='period-range']")].map(
      (n) => n.textContent,
    );
    const qualifiers = [...host.querySelectorAll("[data-testid='period-qualifier']")].map(
      (n) => n.textContent,
    );
    expect(ranges).toHaveLength(3);
    expect(qualifiers).toHaveLength(3);
    expect(qualifiers[0]).toBe("part month");
    expect(qualifiers[1]).toBe("");
    expect(qualifiers.at(-1)).toBe("so far");
    const body = css();
    expect(body).toMatch(
      /\.owner-period-range,\s*\.ecomnomics \.owner-period-qualifier \{[^}]*display: block/,
    );
    expect(body).toMatch(/\.owner-col-metric \{[^}]*width: 11rem;[^}]*white-space: nowrap/);
    expect(body).toMatch(/\.owner-table\[data-few="true"\] \{\s*width: 100%/);
    expect(body).toMatch(/\.owner-table td\.owner-col-trend,[^{]*\{[^}]*padding-left: 1rem/);
  });
});

describe("r6 · 6. platform comparison rows line up across platforms", () => {
  it("every metric is one cell of two fixed rows, whether it has a figure or not", () => {
    const host = render(
      <PlatformCompare
        title="Platform comparison"
        byPlatform={{
          zomato: [
            metricValue("gross_sales_paise", "zomato", "paise", "sum", 500_000),
            metricValue("ad_spend_paise", "zomato", "paise", "sum", 10_000),
          ],
          swiggy: [
            metricValue("gross_sales_paise", "swiggy", "paise", "sum", 300_000),
            metricValue("ad_spend_paise", "swiggy", "paise", "sum", null, {
              status: "not_available",
            }),
          ],
        }}
        platforms={["zomato", "swiggy"]}
        share={{ key: "gross_sales_paise", label: "Sales" }}
        metrics={[
          { key: "gross_sales_paise", label: "Sales" },
          { key: "ad_spend_paise", label: "Ads" },
        ]}
      />,
    );
    const cards = [...host.querySelectorAll("[data-platform-card]")];
    expect(cards).toHaveLength(2);
    const shape = (card: Element) =>
      [...card.querySelectorAll(".owner-platform-cell")].map((cell) =>
        [...cell.children].map((child) => child.tagName).join(","),
      );
    expect(shape(cards[0] as Element)).toEqual(shape(cards[1] as Element));
    expect(shape(cards[0] as Element)).toEqual(["DT,DD", "DT,DD"]);
    expect(css()).toMatch(/\.owner-platform-cell \{[^}]*grid-template-rows: 1\.25rem 1\.75rem/);
  });
});

describe("r6 · 7 / r7 · 11. one formatter for every figure, ₹ with no space", () => {
  it("prints rupees the same way everywhere, short or full", () => {
    const money = (value: number) => metricValue("x", "all", "paise", "sum", value);
    expect(formatValue(money(28_00))).toBe("₹28");
    expect(formatValue(money(6_17_205_00))).toBe("₹6,17,205");
    expect(formatValue(money(10_90_000_00))).toBe("₹10,90,000");
    for (const text of [formatValue(money(28_00)), formatValue(money(10_90_000_00))]) {
      expect(text).not.toMatch(/₹\s/);
    }
  });
});

describe("r6 · 8. motion: Motion layout, crossfade and stagger, and the data never waits", () => {
  it("wraps the screen in MotionConfig reducedMotion=user and loads its features lazily", () => {
    const source = read("apps/web/src/owner/blocks/owner-motion.tsx");
    expect(source).toMatch(/<MotionConfig reducedMotion="user"/);
    expect(source).toMatch(
      /<LazyMotion features=\{loadFeatures\} strict>|LazyMotion[\s\S]*import\("\.\/motion-features"\)/,
    );
    const screen = read("apps/web/src/owner/sales/sales-screen.tsx");
    expect(screen).toContain('data-testid="skeleton-exit"');
    expect(screen).toMatch(/mode="wait"[\s\S]{0,80}key=\{view\}/);
  });
  it("the figures are in the page the moment the data is, under the fading skeleton", async () => {
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    expect(
      host.querySelector("[data-metric='sales_paise'] [data-testid='card-value']"),
    ).not.toBeNull();
    expect(host.querySelector("[data-testid='sales-screen']")?.getAttribute("data-state")).toBe(
      "ready",
    );
  });
});

describe("r6 · 9. the skeleton reserves the loaded page's boxes", () => {
  it("loading and ready share the header lines, the note slot and the filter bar", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = salesFixtureSource({ outlets: 3 });
    const source = {
      ...inner,
      read: (params: Parameters<typeof inner.read>[0]) => gate.then(() => inner.read(params)),
    };
    const host = render(<SalesScreen source={source} />);
    const shape = () => ({
      lines: host.querySelectorAll("[data-testid='overview-header'] li").length,
      note: host.querySelectorAll("[data-testid='data-note-slot']").length,
      filter: host.querySelectorAll("[data-testid='platform-select']").length,
    });
    expect(host.querySelector("[data-testid='sales-screen']")?.getAttribute("data-state")).toBe(
      "loading",
    );
    expect(host.querySelector("[data-testid='sales-skeleton']")).not.toBeNull();
    const loading = shape();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(host.querySelector("[data-testid='sales-screen']")?.getAttribute("data-state")).toBe(
      "ready",
    );
    expect(shape()).toEqual(loading);
    expect(loading.note).toBe(1);
    const body = css();
    expect(body).toMatch(/\.owner-overview-line > li \{[^}]*min-height: 1\.25rem/);
    expect(body).toMatch(/\.owner-overview-line \.owner-header-bone \{[^}]*display: inline-block/);
  });
});

describe("r6 · 10. Figtree is fetched early on the owner screens only", () => {
  it("theme.js preloads the one woff2 on owner paths and nowhere else", () => {
    const script = read("apps/web/public/theme.js");
    const preloadsFor = (pathname: string) => {
      const links: Array<Record<string, string>> = [];
      runInNewContext(script, {
        localStorage: { getItem: () => "light" },
        matchMedia: () => ({ matches: true }),
        location: { pathname },
        navigator: { platform: "Linux", maxTouchPoints: 0 },
        document: {
          documentElement: { dataset: {}, style: {} },
          querySelector: () => null,
          head: { appendChild: (link: Record<string, string>) => links.push(link) },
          createElement: () => ({}),
        },
      });
      return links;
    };
    const owner = preloadsFor("/restaurants/r1/sales");
    expect(owner).toHaveLength(1);
    expect(owner[0]).toMatchObject({
      rel: "preload",
      as: "font",
      type: "font/woff2",
      crossOrigin: "anonymous",
      href: "/fonts/figtree-latin-wght.woff2",
    });
    expect(preloadsFor("/settings")).toHaveLength(0);
  });
});
