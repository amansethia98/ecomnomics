// @vitest-environment jsdom
// The fixes from the #58 browser check (round 5), one test per item where it can
// be tested here; the browser-only checks are in e2e/owner-sales-r5.spec.ts.
// Every number is made up.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type {
  OwnerMetricDelta,
  OwnerMetricsSeriesPoint,
  OwnerMetricValue,
} from "@rakazo/contracts";
import { ownerLooks } from "@rakazo/ui-tokens";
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

import { TrendChart } from "../blocks/chart";
import { metricValue } from "../blocks/fixtures";
import { partialKind } from "../blocks/format";
import { forgetWake } from "../blocks/loader";
import { forgetShownFigures, roundForUnit, useCountUp } from "../blocks/motion";
import type { MetricsSource } from "../blocks/source";
import { WeekTable } from "../blocks/week-table";
import { EcomBot, nextBlink } from "../bot-mark";
import { salesFixtureSource } from "./sales-fixture";
import { FAIR_COVERAGE, fairDeltas, unevenCoverage } from "./sales-model";
import { SalesScreen, SKELETON_EXIT_MS } from "./sales-screen";

const read = (path: string) => readFileSync(path, "utf8");
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetShownFigures();
  forgetWake();
});
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  host.className = "ecomnomics";
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<MemoryRouter>{node}</MemoryRouter>));
  return host;
}
function media({ reduce = false, phone = false } = {}) {
  const fake = (query: string) => ({
    matches: (reduce && query.includes("reduce")) || (phone && query.includes("max-width")),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  vi.stubGlobal("matchMedia", fake);
  window.matchMedia = fake as unknown as typeof window.matchMedia;
}
/** A clock the test drives, for the frame-by-frame roll. */
function frames() {
  let clock = 0;
  const queue: Array<(now: number) => void> = [];
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    queue.push(callback);
    return queue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  window.requestAnimationFrame = globalThis.requestAnimationFrame;
  window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  return (ms: number) => {
    clock += ms;
    const due = queue.splice(0);
    act(() => {
      for (const callback of due) callback(clock);
    });
  };
}

describe("1 · first paint is the Aurora backdrop and a skeleton, before any script", () => {
  const html = read("apps/web/index.html");
  it("index.html paints the same backdrop as the Aurora token, on the owner shell", () => {
    const aurora = ownerLooks.aurora;
    expect(html).toContain(`background-image: ${aurora.backdrop};`);
    expect(html).toContain(`background-color: ${aurora.bg};`);
    expect(html).toMatch(/html\[data-shell="owner"\] \.boot \{/);
    // A still skeleton in the screen's shape is in the page itself.
    expect(html).toMatch(/<div id="root"><div class="boot"[^>]*>/);
    expect((html.match(/class="boot-card"/g) ?? []).length).toBe(8);
  });
  it("theme.js (which runs before first paint) marks owner paths, and only those", () => {
    const script = read("apps/web/public/theme.js");
    const shellFor = (pathname: string) => {
      const dataset: Record<string, string> = {};
      runInNewContext(script, {
        localStorage: { getItem: () => "light" },
        matchMedia: () => ({ matches: true }),
        location: { pathname },
        navigator: { platform: "Linux", maxTouchPoints: 0 },
        document: {
          documentElement: { dataset, style: {} },
          querySelector: () => ({ setAttribute: () => undefined }),
        },
      });
      return dataset.shell;
    };
    expect(shellFor("/owner-sales")).toBe("owner");
    expect(shellFor("/restaurants/r1/sales")).toBe("owner");
    expect(shellFor("/restaurants")).toBeUndefined();
    expect(shellFor("/settings")).toBeUndefined();
  });
});

describe("2 · skeleton to data is a crossfade, and the data never waits for it", () => {
  it("the figures are in the page at once while the skeleton fades off over them", async () => {
    media();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = salesFixtureSource();
    const source: MetricsSource = {
      context: inner.context,
      read: (params) => gate.then(() => inner.read(params)),
    };
    const host = render(<SalesScreen source={source} />);
    expect(host.querySelector("[data-testid='owner-loading']")).not.toBeNull();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    // Both at once: the cards with their figures, and the fading skeleton above them.
    expect(
      host.querySelector("[data-metric='sales_paise'] [data-testid='card-value']"),
    ).not.toBeNull();
    expect(host.querySelector("[data-testid='skeleton-exit']")).not.toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SKELETON_EXIT_MS + 40));
    });
    expect(host.querySelector("[data-testid='skeleton-exit']")).toBeNull();
  });
  it("the fade and the card entrance animate only opacity and transform, and stagger", () => {
    const css = read("apps/web/src/owner/owner-motion.css");
    const frame = (name: string) =>
      css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
    for (const name of ["owner-skel-out", "owner-settle"]) {
      const body = frame(name);
      expect(body).not.toBe("");
      const props = [...body.matchAll(/([a-z-]+):/g)].map((match) => match[1]);
      expect(props.every((prop) => prop === "opacity" || prop === "transform")).toBe(true);
    }
    expect(css).toMatch(/\.owner-skel-exit \{[^}]*animation: owner-skel-out 300ms/);
    expect(css).toMatch(
      /\.owner-kpi-grid > \.owner-kpi:not\(\.owner-kpi-skel\) \{\s*animation: owner-settle/,
    );
    expect(css).toMatch(/\.owner-kpi-grid > \.owner-kpi:nth-child\(2\) \{\s*animation-delay: 30ms/);
  });
});

describe("3 · a module that comes or goes on a filter change moves, it does not jump", () => {
  it("Platform comparison and the period block are FLIP targets; a coming module fades in", async () => {
    media();
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    const compare = host.querySelector("[data-flip='platforms']");
    expect(compare?.className).toContain("owner-module-in");
    expect(compare?.querySelector("[data-testid='platform-compare']")).not.toBeNull();
    expect(host.querySelector("[data-flip='period']")).not.toBeNull();
    expect(host.querySelector("[data-flip='kpis']")).not.toBeNull();
    const source = read("apps/web/src/owner/sales/sales-screen.tsx");
    // Offsets are read once per change and only transform is written: no height animation.
    expect(source).toMatch(/element\.animate\(\[\{ transform: `translateY/);
    expect(source).not.toMatch(/style\.height/);
  });
});

describe("4 · the roll is rounded to the metric's format and goes old → new, never from 0", () => {
  it("rounds every frame: counts whole, rupees whole, percentages to one decimal", () => {
    expect(roundForUnit(839.8, "count")).toBe(840);
    expect(roundForUnit(160_320.4, "paise")).toBe(160_300);
    expect(roundForUnit(23.456, "pct")).toBe(23.5);
  });
  function Probe({ target }: { target: number }) {
    const { value } = useCountUp(target, 400, { unit: "count", memo: "orders:all" });
    return <p data-testid="n">{value}</p>;
  }
  it("a redrawn card rolls from the figure it showed to the new one, with whole numbers only", () => {
    media();
    const tick = frames();
    const host = render(<Probe target={1603} />);
    for (let step = 0; step < 30; step += 1) tick(20);
    expect(host.textContent).toBe("1603");
    act(() => root?.unmount());
    // The filter changes: the card is drawn again with a smaller figure.
    const again = render(<Probe target={840} />);
    const seen: number[] = [Number(again.textContent)];
    for (let step = 0; step < 30; step += 1) {
      tick(20);
      seen.push(Number(again.textContent));
    }
    expect(seen[0]).toBe(1603);
    expect(seen.at(-1)).toBe(840);
    for (const value of seen) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(840);
      expect(value).toBeLessThanOrEqual(1603);
    }
  });
});

describe("5 · the bot: glass, glowing eyes, natural blinks, still under reduced motion", () => {
  it("is one SVG with a glass shell, inner shade, highlights, eye glow and a ground shadow", () => {
    media();
    const host = render(<EcomBot state="working" size="xl" />);
    const svg = host.querySelector("svg");
    expect(svg?.getAttribute("width")).toBe("96");
    for (const part of [
      "shell",
      "rim",
      "highlight",
      "spec",
      "face",
      "reflect",
      "eye-glow",
      "lamp-glow",
      "shadow",
    ]) {
      expect(svg?.querySelector(`.owner-bot-${part}`), part).not.toBeNull();
    }
    expect(svg?.querySelector("image, foreignObject, filter")).toBeNull();
  });
  it("blinks every 2 to 6 seconds, now and then twice", () => {
    expect(nextBlink(() => 0)).toEqual({ wait: 2000, double: true });
    expect(nextBlink(() => 0.999)).toEqual({ wait: 5996, double: false });
    for (let i = 0; i < 200; i += 1) {
      const { wait } = nextBlink();
      expect(wait).toBeGreaterThanOrEqual(2000);
      expect(wait).toBeLessThanOrEqual(6000);
    }
  });
  it("the eyes close for a moment on the rhythm, and never under reduced motion", () => {
    media();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const host = render(<EcomBot state="idle" />);
    const svg = () => host.querySelector("svg");
    expect(svg()?.hasAttribute("data-blink")).toBe(false);
    act(() => vi.advanceTimersByTime(4000));
    expect(svg()?.hasAttribute("data-blink")).toBe(true);
    act(() => vi.advanceTimersByTime(130));
    expect(svg()?.hasAttribute("data-blink")).toBe(false);
    act(() => root?.unmount());
    media({ reduce: true });
    const still = render(<EcomBot state="idle" />);
    act(() => vi.advanceTimersByTime(20_000));
    expect(still.querySelector("svg")?.hasAttribute("data-blink")).toBe(false);
  });
  it("sits in a frosted well inside the skeleton's top panel", async () => {
    media();
    const host = render(
      <SalesScreen
        source={{ context: salesFixtureSource().context, read: () => new Promise(() => undefined) }}
      />,
    );
    const well = host.querySelector(
      "[data-testid='loading-panel'] [data-testid='owner-loading-bot']",
    );
    expect(
      well?.querySelector(".owner-loading-well-glass [data-testid='ecom-bot']"),
    ).not.toBeNull();
    const css = read("apps/web/src/owner/owner-motion.css");
    expect(css).toMatch(/\.owner-loading-well-glass \{[^}]*backdrop-filter: blur/);
  });
});

describe("6 · the phone header has the logo and the wordmark", () => {
  it("the dev page and the real frame both use the phone brand row", () => {
    expect(read("apps/web/src/owner/sales/sales-page.tsx")).toMatch(/<PhoneBrand \/>/);
    expect(read("apps/web/src/owner/frame.tsx")).toMatch(/<PhoneBrand \/>/);
  });
});

describe("7 · chart text is at real pixels", () => {
  it("the tick style is 12px and the drawing is never scaled down", () => {
    expect(read("apps/web/src/owner/owner-glass.css")).toMatch(
      /\.owner-chart-tick \{[^}]*font-size: 12px/,
    );
    media();
    const host = render(
      <TrendChart
        title="Sales"
        labels={["a", "b"]}
        lines={[{ id: "all", values: [1, 2] }]}
        unit="count"
        missingLabel="No figure for"
      />,
    );
    const svg = host.querySelector("svg.owner-chart");
    expect(svg?.getAttribute("viewBox")).toBe(
      `0 0 ${svg?.getAttribute("width")} ${svg?.getAttribute("height")}`,
    );
  });
});

const point = (from: string, to: string, value: number): OwnerMetricsSeriesPoint => ({
  from,
  to,
  restated: false,
  provisional: false,
  values: [metricValue("delivered_orders", "all", "count", "sum", value)],
  adjustments: { amountPaise: 0, byDate: [] },
});

describe("8 · phone table cards give the sparkline its own column", () => {
  it("the trend row is a grid with the sparkline in its own cell, apart from the figures", () => {
    media({ phone: true });
    const series = [
      point("2025-12-15", "2025-12-22", 52_310),
      point("2025-12-22", "2025-12-29", 61_904),
      point("2025-12-29", "2026-01-05", 58_012),
      point("2026-01-05", "2026-01-12", 44_778),
      point("2026-01-12", "2026-01-19", 1_43_720),
    ];
    const host = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={series}
        platform="all"
        today="2026-01-19"
      />,
    );
    const trend = host.querySelector("[data-testid='card-trend']");
    expect(trend?.className).toContain("owner-card-trend");
    expect(trend?.querySelector(".owner-card-spark svg")).not.toBeNull();
    // The figures live in their own rows, never in the sparkline's cell.
    expect(trend?.textContent).not.toMatch(/\d/);
    expect(read("apps/web/src/owner/owner-base.css")).toMatch(
      /\.owner-card-trend \{[^}]*grid-template-columns/,
    );
  });
});

describe("9 · 'pts' always shows on a percentage-point change", () => {
  it("no rule hides it at any width", () => {
    const css = read("apps/web/src/owner/owner-base.css");
    const rules = [...css.matchAll(/([^{}]*owner-kpi-pts[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body] of rules)
      expect(body).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });
});

describe("10 · a change between windows with very different days of data is left out", () => {
  const value = (
    key: string,
    coverageDays: number,
    amount = 1000,
    platform: OwnerMetricValue["platform"] = "all",
  ) =>
    metricValue(
      key,
      platform,
      key.endsWith("pct") ? "pct" : "count",
      key.endsWith("pct") ? "ratio" : "sum",
      amount,
      {
        coverageDays,
        expectedDays: 91,
      },
    );
  const delta = (key: string): OwnerMetricDelta => ({
    key,
    platform: "all",
    current: 2,
    comparison: 1,
    delta: 1,
    deltaPct: 1,
    contribution: 1,
  });
  it("Month before on Monthly (63 days now, 36 before) is not like for like; a week back (63 vs 59) is", () => {
    const now = [value("delivered_orders", 63), value("charges_pct", 63, 23)];
    const monthBefore = [value("delivered_orders", 36), value("charges_pct", 36, 22)];
    const weekBefore = [value("delivered_orders", 59), value("charges_pct", 59, 22)];
    const uneven = unevenCoverage(now, monthBefore);
    expect(uneven).toEqual([{ key: "delivered_orders", platform: "all", now: 63, before: 36 }]);
    expect(unevenCoverage(now, weekBefore)).toEqual([]);
    // Ratios stay fair across uneven days; only the summed figure loses its change.
    expect(
      fairDeltas([delta("delivered_orders"), delta("charges_pct")], uneven)?.map((d) => d.key),
    ).toEqual(["charges_pct"]);
    expect(36 / 63).toBeLessThan(FAIR_COVERAGE);
    expect(59 / 63).toBeGreaterThan(FAIR_COVERAGE);
  });
  it("settled payouts keep their own 'Still settling' rule", () => {
    expect(
      unevenCoverage([value("net_payout_paise", 60)], [value("net_payout_paise", 20)]),
    ).toEqual([]);
  });
});

describe("11 · the running month is marked 'so far', not drawn as a dip", () => {
  it("the newest month is 'so far', a month the range cuts is a part", () => {
    expect(
      partialKind({ from: "2026-12-01", to: "2026-12-05" }, "month", {
        newest: true,
        today: "2026-12-05",
      }),
    ).toBe("so_far");
    expect(
      partialKind({ from: "2026-09-06", to: "2026-10-01" }, "month", {
        newest: false,
        today: "2026-12-05",
      }),
    ).toBe("part");
    expect(
      partialKind({ from: "2026-10-01", to: "2026-11-01" }, "month", {
        newest: false,
        today: "2026-12-05",
      }),
    ).toBeNull();
  });
  it("the chart joins a part bucket with a faded dashed segment and labels it", () => {
    media();
    const host = render(
      <TrendChart
        title="Sales"
        kind="area"
        labels={["Oct", "Nov", "1 Dec–4 Dec"]}
        lines={[{ id: "all", values: [1_200_000, 1_000_000, 70_000] }]}
        unit="paise"
        missingLabel="No figure for"
        partial={[null, null, "so_far"]}
        partialWords={{ soFar: "so far", part: "part month" }}
      />,
    );
    expect(host.querySelector(".owner-chart-line-part")).not.toBeNull();
    expect(host.querySelector("[data-testid='chart-part-label']")?.textContent).toBe("so far");
    expect(read("apps/web/src/owner/owner-glass.css")).toMatch(
      /\.owner-chart-line-part \{[^}]*stroke-dasharray/,
    );
  });
});

describe("multi-outlet and multi-platform Sales screen (made-up fixtures)", () => {
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
  it("1 outlet: no scope and no outlet picker", async () => {
    media();
    const host = render(<SalesScreen source={salesFixtureSource({ outlets: 1 })} />);
    await settle();
    expect(host.querySelector("[data-testid='outlet-scope']")).toBeNull();
    expect(host.querySelector("[data-testid='outlet-picker']")).toBeNull();
  });
  it("3 outlets and 3 platforms: the scope, the picker, and a three-way share bar", async () => {
    media();
    const host = render(
      <SalesScreen
        source={salesFixtureSource({ outlets: 3, platforms: ["zomato", "swiggy", "ondc"] })}
      />,
    );
    await settle();
    expect(host.querySelector("[data-testid='outlet-scope']")?.textContent).toContain(
      "All outlets",
    );
    expect(host.querySelectorAll("[data-testid='outlet-picker-list'] li")).toHaveLength(3);
    const share = host.querySelector("[data-metric='sales_paise'] [data-testid='share-bar']");
    expect(share?.children).toHaveLength(3);
    expect(host.querySelectorAll("[data-platform-card]")).toHaveLength(3);
  });
  it("12 outlets with long names and big numbers: capped lists and no broken figures", async () => {
    media({ reduce: true });
    const host = render(
      <SalesScreen source={salesFixtureSource({ outlets: 12, scale: 20_000 })} />,
    );
    await settle();
    expect(host.querySelectorAll("[data-testid='outlet-scope-list'] li")).toHaveLength(8);
    const value =
      host.querySelector("[data-metric='sales_paise'] [data-testid='card-value']")?.textContent ??
      "";
    // Very big money is a whole, Indian-grouped figure; the card measures it and
    // switches to the short (crore) form when it does not fit (checked in the browser).
    expect(value).toMatch(/^₹\d{1,2}(,\d{2})*,\d{3}$/);
    expect(host.querySelector("[data-metric='sales_paise'] .owner-kpi-ruler")).not.toBeNull();
  });
});
