// @vitest-environment jsdom
// Final Sales pass on #58: tooltip never covers a figure, the vs line is visible, the
// legend rolls back on release. Every number is made up.
import { readFileSync } from "node:fs";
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

import { placeTip } from "../blocks/reason";
import { legendAnimated } from "../blocks/scrub";
import { salesFixtureSource } from "./sales-fixture";
import { SalesScreen } from "./sales-screen";

const read = (path: string) => readFileSync(path, "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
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
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

const overlaps = (
  spot: { left: number; top: number },
  size: { width: number; height: number },
  box: { left: number; right: number; top: number; bottom: number },
) =>
  !(
    spot.left + size.width <= box.left ||
    spot.left >= box.right ||
    spot.top + size.height <= box.top ||
    spot.top >= box.bottom
  );

describe("r9 · 1. a reason never covers a figure or a label, even at the foot of a phone", () => {
  const view = { width: 390, height: 844 };
  const size = { width: 192, height: 34 };
  // The Ads dash near the bottom, with Payout's figure to its right — the r8b 390 case.
  const dash = { left: 16, right: 141, top: 780, bottom: 808 };
  const payoutLabel = { left: 200, right: 250, top: 752, bottom: 772, label: true };
  const payoutFigure = { left: 200, right: 280, top: 778, bottom: 808 };
  const adsLabel = { left: 16, right: 48, top: 752, bottom: 772, label: true };

  it("stays off the payout figure and its label when opened near the bottom at 390", () => {
    const spot = placeTip(dash, size, view, [payoutLabel, payoutFigure, adsLabel]);
    expect(overlaps(spot, size, payoutFigure)).toBe(false);
    expect(overlaps(spot, size, payoutLabel)).toBe(false);
    expect(overlaps(spot, size, adsLabel)).toBe(false);
  });

  it("if every side is blocked, sits in clear space (outside the packed card)", () => {
    const card = { left: 16, right: 374, top: 620, bottom: 820 };
    const packed = [
      { left: 16, right: 374, top: 620, bottom: 720 },
      { left: 200, right: 280, top: 778, bottom: 808 },
      { left: 200, right: 250, top: 752, bottom: 772, label: true },
      { left: 16, right: 141, top: 752, bottom: 808, label: true },
    ];
    const spot = placeTip(dash, size, view, packed);
    expect(overlaps(spot, size, packed[1]!)).toBe(false);
    // Clear means not on the card's own words; typically just outside the card.
    const onCard = overlaps(spot, size, card);
    if (onCard) {
      for (const box of packed) expect(overlaps(spot, size, box)).toBe(false);
    }
  });
});

describe("r9 · 2. the comparison words on a card are visible, wrapping if they must", () => {
  it("never hides the vs line at a narrow width", () => {
    const css = strip(read("apps/web/src/owner/owner-base.css"));
    expect(css).not.toMatch(/\.owner-kpi-vs \{[^}]*display:\s*none/);
    expect(css).toMatch(/\.owner-kpi-delta \{[^}]*flex-wrap:\s*wrap/);
  });

  it("the vs words are in the delta and have a box, on the fixture screen", async () => {
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    const vs = [...host.querySelectorAll(".owner-kpi-vs")];
    expect(vs.length).toBeGreaterThan(0);
    for (const one of vs) expect(one.textContent).toMatch(/^vs /);
  });
});

describe("r9 · 3. the legend rolls back to the latest figure on release", () => {
  it("is instant while a period is held, rolls on release or reset, and is off under reduced motion", () => {
    const motion = { reduced: false, canAnimate: true };
    expect(legendAnimated(4, false, motion)).toBe(false);
    expect(legendAnimated(4, true, motion)).toBe(true);
    expect(legendAnimated(null, false, motion)).toBe(true);
    expect(legendAnimated(null, false, { reduced: true, canAnimate: true })).toBe(false);
    expect(legendAnimated(null, false, { reduced: false, canAnimate: false })).toBe(false);
  });

  it("turns the roll on before it returns the figure, so the value does not snap", () => {
    const chart = read("apps/web/src/owner/blocks/chart.tsx");
    expect(chart).toMatch(/setReleasing\(true\)/);
    expect(chart).toMatch(/animated=\{legendAnimated\(tip, releasing/);
    expect(chart).toMatch(
      /requestAnimationFrame\(\(\) => \{\s*setReleasing\(false\);\s*go\(null\);/,
    );
  });
});
