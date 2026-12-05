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

  it("shows the nearest period's figures on touch or hover, and hides them on leave", () => {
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
    act(() => {
      svg.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 600 }));
    });
    expect(host.querySelector("[data-testid='chart-tip']")?.textContent).toContain("d");
    expect(host.querySelector("[data-testid='chart-tip']")?.textContent).toContain("40");
    act(() => {
      svg.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
    });
    expect(host.querySelector("[data-testid='chart-tip']")).toBeNull();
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
  it("falls back to solid surfaces without blur, and with reduced transparency or motion", () => {
    expect(css).toContain("@supports not ((backdrop-filter: blur(1px))");
    expect(css).toContain("prefers-reduced-transparency: reduce");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});
