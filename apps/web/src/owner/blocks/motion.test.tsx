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

import { botPixels, EcomBot } from "../bot-mark";
import { metricValue } from "./fixtures";
import { KpiSkeleton, OwnerLoading, SalesSkeleton, useArrival, useWakeState } from "./loader";
import { canAnimate, forgetShownFigures, useRollFrom } from "./motion";
import { NumberCard } from "./number-card";

const css = readFileSync("apps/web/src/owner/owner-motion.css", "utf8");
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  host.className = "ecomnomics";
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

/** A browser that can animate (or has asked not to), with a clock the test drives. */
function stubBrowser({ reduce = false } = {}) {
  let clock = 0;
  const queue: Array<(now: number) => void> = [];
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("reduce"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    queue.push(callback);
    return queue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  window.requestAnimationFrame = globalThis.requestAnimationFrame;
  window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  window.matchMedia = globalThis.matchMedia;
  return {
    advance(ms: number) {
      clock += ms;
      const due = queue.splice(0);
      act(() => {
        for (const callback of due) callback(clock);
      });
    },
  };
}

function Count({ target }: { target: number | null }) {
  const value = useRollFrom(target, "probe");
  return <p data-testid="n">{value == null ? "none" : value}</p>;
}

describe("motion · the CSS keeps to transform and opacity", () => {
  const body = strip(css);
  it("never uses transition: all, and only names transform or opacity in transitions", () => {
    expect(body).not.toMatch(/transition(-property)?:\s*all/);
    for (const match of body.matchAll(/transition(?:-property)?:([^;]+);/g)) {
      const names = (match[1] ?? "")
        .split(",")
        .map((part) => part.trim().split(/\s+/)[0])
        .filter((name) => name && !/^[\d.]/.test(name) && name !== "none");
      for (const name of names) expect(["transform", "opacity"], match[0]).toContain(name);
    }
  });
  it("animates only transform and opacity in every keyframe", () => {
    const frames = [...body.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)];
    expect(frames.length).toBeGreaterThanOrEqual(12);
    for (const [, name, inner] of frames) {
      for (const declaration of (inner ?? "").matchAll(/([\w-]+)\s*:/g)) {
        expect(["transform", "opacity"], `${name}: ${declaration[1]}`).toContain(declaration[1]);
      }
    }
  });
  it("never animates a layout property", () => {
    expect(body).not.toMatch(/transition[^;]*\b(width|height|top|left|margin|padding)\b/);
  });
});

describe("motion · reduced motion becomes fades, and the bot is still", () => {
  const reduced = strip(css).slice(strip(css).indexOf("@media (prefers-reduced-motion: reduce)"));
  it("has a reduced-motion block that fades arrivals and stops the rest", () => {
    expect(reduced).toContain("@media (prefers-reduced-motion: reduce)");
    expect(reduced).toMatch(/\.owner-enter[\s\S]*animation: owner-fade 200ms linear/);
    expect(reduced).toMatch(/\.owner-chart-reveal[\s\S]*animation: none/);
    expect(reduced).toMatch(/\.owner-skel::after \{[^}]*animation: none/);
    expect(reduced).toMatch(/\.owner-bot \*[\s\S]*animation: none !important/);
  });
  it("is not a blanket kill of every animation", () => {
    expect(css).not.toContain("0.01ms");
    expect(reduced).toContain("owner-fade");
  });
  it("counts do not roll and the loader shows the bot working, still", () => {
    stubBrowser({ reduce: true });
    expect(canAnimate()).toBe(false);
    forgetShownFigures();
    const host = render(<Count target={500} />);
    expect(host.querySelector("[data-testid='n']")?.textContent).toBe("500");
    // A new value is there at once: nothing rolls.
    act(() => root?.render(<Count target={800} />));
    expect(host.querySelector("[data-testid='n']")?.textContent).toBe("800");
    function Wake() {
      return <p data-testid="s">{useWakeState()}</p>;
    }
    act(() => root?.render(<Wake />));
    expect(document.querySelector("[data-testid='s']")?.textContent).toBe("working");
  });
});

describe("motion · figures roll, and the data never waits for the roll", () => {
  it("rolls from the figure it showed to the new one, never from 0", () => {
    const clock = stubBrowser();
    forgetShownFigures();
    const host = render(<Count target={1000} />);
    const read = () => Number(host.querySelector("[data-testid='n']")?.textContent);
    // First sight: the real figure at once, not a roll up from 0.
    expect(read()).toBe(1000);
    act(() => root?.render(<Count target={2000} />));
    // The roll starts where it was (NumberFlow animates between the two ends)...
    expect(read()).toBe(1000);
    clock.advance(16);
    // ...and the target is set on the next frame.
    expect(read()).toBe(2000);
    // A fresh mount (a filter change remounts the card) starts from the last shown figure.
    act(() => root?.unmount());
    root = createRoot(host);
    act(() => root?.render(<Count target={10} />));
    expect(read()).toBe(2000);
    clock.advance(16);
    expect(read()).toBe(10);
  });
  it("a missing figure stays missing, never 0", () => {
    stubBrowser();
    const host = render(<Count target={null} />);
    expect(host.querySelector("[data-testid='n']")?.textContent).toBe("none");
  });
  it("gives a screen reader the final figure at once while the shown one rolls", () => {
    stubBrowser();
    const animate = vi.fn();
    Element.prototype.animate = animate as unknown as Element["animate"];
    const host = render(
      <NumberCard
        label="Orders"
        metricKey="delivered_orders"
        platform="all"
        values={[metricValue("delivered_orders", "all", "count", "sum", 1609)]}
      />,
    );
    const figure = host.querySelector("[data-testid='card-value']");
    expect(figure?.getAttribute("data-value")).toBe("1,609");
    expect(figure?.querySelector(".sr-only")?.textContent).toBe("1,609");
    expect(figure?.querySelector(".owner-flow")?.getAttribute("aria-hidden")).toBe("true");
    delete (Element.prototype as { animate?: unknown }).animate;
  });
});

describe("motion · the loader never holds data back", () => {
  it("the loader is just a view of 'no data yet': render it and then render the content, in one step", () => {
    const { advance } = stubBrowser();
    vi.useFakeTimers();
    function Screen({ data }: { data: object | null }) {
      return data ? (
        <p data-testid="content">content</p>
      ) : (
        <OwnerLoading skeleton={<SalesSkeleton />} />
      );
    }
    const host = render(<Screen data={null} />);
    expect(host.querySelector("[data-testid='owner-loading']")).not.toBeNull();
    expect(host.querySelector("[data-testid='content']")).toBeNull();
    // Data arrives while the bot is still asleep (no timer has run): content is there at once.
    act(() => root?.render(<Screen data={{}} />));
    expect(host.querySelector("[data-testid='content']")?.textContent).toBe("content");
    expect(host.querySelector("[data-testid='owner-loading']")).toBeNull();
    expect(host.querySelector("[data-testid='ecom-bot']")).toBeNull();
    advance(0);
  });
  it("when the data is ready from the start there is no loader at all", () => {
    stubBrowser();
    const host = render(<p data-testid="content">content</p>);
    expect(host.querySelector("[data-testid='owner-loading']")).toBeNull();
  });
  it("the bot sleeps, wakes, then works while it waits, and its first moment only shows after a pause", () => {
    stubBrowser();
    vi.useFakeTimers();
    const host = render(<OwnerLoading />);
    const state = () => host.querySelector("[data-testid='ecom-bot']")?.getAttribute("data-state");
    expect(state()).toBe("asleep");
    act(() => vi.advanceTimersByTime(750));
    expect(state()).toBe("waking");
    act(() => vi.advanceTimersByTime(1000));
    expect(state()).toBe("working");
    expect(strip(css)).toMatch(
      /\.owner-loading-well \{[^}]*animation: owner-fade 300ms[^;]* 200ms both/,
    );
  });
  it("a block keyed on arrival replays only when new data arrives", () => {
    function Probe({ data }: { data: object | null }) {
      return <p data-testid="a">{useArrival(data)}</p>;
    }
    const first = {};
    const host = render(<Probe data={null} />);
    expect(host.textContent).toBe("0");
    act(() => root?.render(<Probe data={first} />));
    expect(host.textContent).toBe("1");
    act(() => root?.render(<Probe data={first} />));
    expect(host.textContent).toBe("1");
    act(() => root?.render(<Probe data={{}} />));
    expect(host.textContent).toBe("2");
  });
});

describe("loading · skeletons have the shapes of what they stand in for", () => {
  it("the card skeleton has the same grid and the same five rows as a real card", () => {
    const host = render(<KpiSkeleton />);
    const cards = [...host.querySelectorAll(".owner-kpi")];
    expect(host.querySelector(".owner-kpi-grid")).not.toBeNull();
    expect(cards).toHaveLength(8);
    for (const card of cards) {
      expect([...card.children].map((child) => child.className.split(" ")[0])).toEqual([
        "owner-kpi-label",
        "owner-kpi-hero",
        "owner-kpi-change",
        "owner-kpi-bar",
        "owner-kpi-foot",
      ]);
    }
  });
  it("the chart skeleton has the chart's own height: 220 px on a phone, 270 px wider", () => {
    const body = strip(css);
    expect(body).toMatch(/\.owner-chart-skel-plot \{[^}]*height: 220px/);
    expect(body).toMatch(
      /min-width: 480px\) \{\s*\.ecomnomics \.owner-chart-skel-plot \{\s*height: 270px/,
    );
  });
  it("shimmer is a travelling light on transform, not a spinner", () => {
    expect(strip(css)).toMatch(
      /@keyframes owner-shimmer \{\s*to \{\s*transform: translateX\(100%\)/,
    );
  });
});

describe("the Ecomnomics bot", () => {
  it("has the four states and takes a size", () => {
    for (const state of ["asleep", "waking", "working", "idle"] as const) {
      const host = render(<EcomBot state={state} size="lg" />);
      expect(host.querySelector("svg")?.getAttribute("data-state")).toBe(state);
      expect(host.querySelector("svg")?.getAttribute("width")).toBe("64");
    }
    expect([
      botPixels("xs"),
      botPixels("sm"),
      botPixels("md"),
      botPixels("lg"),
      botPixels(33),
    ]).toEqual([20, 28, 40, 64, 33]);
  });
  it("is decorative unless it is given a label", () => {
    const plain = render(<EcomBot />);
    expect(plain.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    const named = render(<EcomBot label="Sales bot" />);
    expect(named.querySelector("svg")?.getAttribute("role")).toBe("img");
    expect(named.querySelector("svg")?.getAttribute("aria-label")).toBe("Sales bot");
  });
  it("closed eyes when asleep, open otherwise, in the stylesheet", () => {
    const body = strip(css);
    expect(body).toMatch(/\[data-state="asleep"\] \.owner-bot-eye \{\s*transform: scaleY\(0\.12\)/);
    expect(body).toMatch(/\.owner-bot-eye \{[^}]*transform: scaleY\(1\)/);
    // A blink closes the eyes for a moment.
    expect(body).toMatch(/\[data-blink\] \.owner-bot-eye \{\s*transform: scaleY\(0\.1\)/);
  });
  it("uses the theme's own accent, not the orange of the brand logo", () => {
    expect(css).toContain("var(--owner-accent)");
    expect(css.toLowerCase()).not.toContain("f18b21");
  });
});
