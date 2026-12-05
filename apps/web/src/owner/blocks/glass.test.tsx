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

import { smoothPath, TrendChart } from "./chart";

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

// jsdom has no PointerEvent: a plain event that carries the fields the chart reads.
function pointerEvent(type: string, pointerType: string, clientX = 0): Event {
  const event = new MouseEvent(type, { bubbles: true, clientX });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  return event;
}

describe("glass look · charts", () => {
  it("draws a smooth path that never overshoots a peak", () => {
    const path = smoothPath([
      [0, 100],
      [50, 20],
      [100, 20],
      [150, 100],
    ]);
    expect(path.startsWith("M0.0,100.0 C")).toBe(true);
    const ys = [...path.matchAll(/,(-?\d+\.\d)/g)].map((match) => Number(match[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  });

  it("an area chart is a gradient fill under a smooth line, with gaps left open", () => {
    const host = render(
      <TrendChart
        title="Sales"
        kind="area"
        labels={["a", "b", "c", "d", "e"]}
        lines={[{ id: "zomato", platform: "zomato", values: [1, 2, null, 4, 5] }]}
        unit="count"
        missingLabel="No figure for"
      />,
    );
    expect(host.querySelectorAll("path.owner-chart-line")).toHaveLength(2);
    expect(host.querySelectorAll("path.owner-chart-area")).toHaveLength(2);
    expect(host.querySelector("linearGradient")).not.toBeNull();
    expect(host.querySelector("polyline")).toBeNull();
    expect(host.querySelector("[data-testid='chart-missing']")?.textContent).toContain("c");
  });

  // Round 7: every chart scrubs. A crosshair follows the pointer, dots and the period's name
  // snap to the nearest period, and the legend's figures follow; letting go shows the latest.
  const scrubChart = () => {
    const host = render(
      <TrendChart
        title="Orders"
        kind="line"
        labels={["a", "b", "c", "d"]}
        lines={[{ id: "all", values: [10, 20, 30, 40] }]}
        unit="count"
        missingLabel="No figure for"
      />,
    );
    const svg = host.querySelector("svg.owner-chart") as SVGSVGElement;
    svg.getBoundingClientRect = () => ({ left: 0, width: 640, top: 0, height: 270 }) as DOMRect;
    const value = () => host.querySelector("[data-testid='scrub-value']")?.textContent ?? "";
    const label = () =>
      host.querySelector("[data-testid='chart-scrub-label']")?.textContent ?? null;
    return { host, svg, value, label };
  };
  const now = (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  };

  it("scrubs on hover: the crosshair follows, the legend shows the period, and leaving resets it", () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(now);
    const { host, svg, value, label } = scrubChart();
    expect(value()).toBe("40");
    act(() => {
      svg.dispatchEvent(pointerEvent("pointermove", "mouse", 200));
    });
    expect(label()).toBe("b");
    expect(value()).toBe("20");
    expect(host.querySelectorAll("[data-testid='chart-scrub-dot']")).toHaveLength(1);
    // The dot rides the crosshair and sits where it crosses the line.
    const dot = host.querySelector("[data-testid='chart-scrub-dot']")
      ?.parentElement as unknown as SVGGElement;
    expect(dot.style.transform).toMatch(/^translateY\(\d+(\.\d+)?px\)$/);
    const cross = host.querySelector("[data-testid='chart-crosshair']") as SVGGElement;
    expect(cross.getAttribute("data-on")).toBe("true");
    expect(cross.style.transform).toMatch(/^translateX\(200(\.00)?px\)$/);
    expect(host.querySelector("[data-testid='chart-live']")?.textContent).toContain("b: Total 20");
    act(() => {
      svg.dispatchEvent(pointerEvent("pointerout", "mouse"));
    });
    expect(label()).toBeNull();
    expect(value()).toBe("40");
    expect(cross.getAttribute("data-on")).toBe("false");
    frame.mockRestore();
  });

  it("lets go when a finger lifts or the browser takes the drag for a page scroll", () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(now);
    const { svg, value } = scrubChart();
    act(() => {
      svg.dispatchEvent(pointerEvent("pointerdown", "touch", 100));
    });
    expect(value()).toBe("10");
    act(() => {
      svg.dispatchEvent(pointerEvent("pointerup", "touch", 100));
    });
    expect(value()).toBe("40");
    act(() => {
      svg.dispatchEvent(pointerEvent("pointerdown", "touch", 300));
    });
    expect(value()).toBe("20");
    act(() => {
      svg.dispatchEvent(pointerEvent("pointercancel", "touch"));
    });
    expect(value()).toBe("40");
    frame.mockRestore();
  });

  it("steps with the keyboard: arrows, Home and End, and Escape resets", () => {
    const { host, value, label } = scrubChart();
    const box = host.querySelector("[data-testid='chart-scrub']") as HTMLElement;
    expect(box.tabIndex).toBe(0);
    expect(box.getAttribute("role")).toBe("slider");
    const key = (name: string) =>
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
      });
    // The first key lands on the latest period, the next steps back.
    key("ArrowLeft");
    expect(label()).toBe("d");
    key("ArrowLeft");
    expect(label()).toBe("c");
    expect(value()).toBe("30");
    key("Home");
    expect(value()).toBe("10");
    key("ArrowRight");
    expect(value()).toBe("20");
    key("End");
    expect(label()).toBe("d");
    key("Escape");
    expect(label()).toBeNull();
    expect(value()).toBe("40");
  });
});

describe("glass look · one place for the theme", () => {
  const css = readFileSync("apps/web/src/owner/owner-glass.css", "utf8");
  it("holds no literal brand or text colours: they all come from the shared tokens", () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // Only white/black translucents for the glass sheen and the chart dot are written here.
    const hex = body.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hex.filter((value) => !/^#(fff|ffffff)$/i.test(value))).toEqual([]);
    expect(body).toContain("var(--owner-ink)");
    expect(body).toContain("var(--owner-zomato-ink)");
  });
  it("falls back to solid surfaces without blur, and with reduced transparency", () => {
    expect(css).toContain("@supports not ((backdrop-filter: blur(1px))");
    expect(css).toContain("prefers-reduced-transparency: reduce");
    // Reduced motion is handled in owner-motion.css, as fades, not as a blanket kill.
    expect(css).not.toContain("0.01ms");
  });
});
