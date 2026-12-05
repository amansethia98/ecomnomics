// @vitest-environment jsdom
// Round 7 of the #58 check: unit tests per item; the frame-by-frame and box checks are
// in e2e/owner-sales-r7.spec.ts. Every number is made up.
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

import { moduleIn } from "../blocks/owner-motion";
import { salesFixtureSource } from "./sales-fixture";
import { endsEarly, SalesScreen } from "./sales-screen";

const read = (path: string) => readFileSync(path, "utf8");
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
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

describe("r7 · 1. Platform comparison folds in the flow, so nothing overlaps it", () => {
  it("leaves by fading and folding its height, with no pop-out layer", () => {
    expect(moduleIn.gone).toMatchObject({ opacity: 0, height: 0 });
    expect(moduleIn.shown).toMatchObject({ opacity: 1, height: "auto" });
    const screen = read("apps/web/src/owner/sales/sales-screen.tsx");
    expect(screen).not.toContain("popLayout");
    expect(read("apps/web/src/owner/owner-base.css")).toMatch(
      /\.owner-module \{\s*overflow: hidden/,
    );
  });
});

describe("r7 · 2 and 11. figures change at once, from one formatter", () => {
  it("shows the final figure on first render, with no roll from an old value", async () => {
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    const value = host.querySelector("[data-metric='sales_paise'] [data-testid='card-value']");
    expect(value?.textContent).toBe(value?.getAttribute("data-value"));
    expect(value?.textContent).toMatch(/^₹\d/);
    expect(read("apps/web/src/owner/blocks/number-card.tsx")).not.toContain("number-flow");
  });
});

describe("r7 · 4. a newest period whose data stops early is 'so far', never a dip", () => {
  it("marks the newest bucket when the data is in only up to an earlier day", () => {
    expect(endsEarly({ from: "2026-01-12", to: "2026-01-19" }, "2026-01-15")).toBe(true);
    expect(endsEarly({ from: "2026-01-12", to: "2026-01-19" }, "2026-01-18")).toBe(false);
    expect(endsEarly({ from: "2026-01-12", to: "2026-01-19" }, null)).toBe(false);
  });
  it("the chart leaves room above the plot for its part labels", () => {
    expect(read("apps/web/src/owner/blocks/chart.tsx")).toMatch(
      /top: partialWords && \(partial \?\? \[\]\)\.some\(Boolean\) \? 30 : 22/,
    );
  });
});

describe("r7 · 6. the split-bar legend runs in the bar's order", () => {
  it("names each share in the order the bar draws it", async () => {
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    for (const key of ["sales_paise", "delivered_orders"]) {
      const card = host.querySelector(`[data-metric='${key}']`);
      const bar = [...(card?.querySelectorAll("[data-testid='share-bar'] > span") ?? [])].map(
        (part) => part.className.match(/owner-share-(\w+)/)?.[1],
      );
      const dots = [...(card?.querySelectorAll(".owner-share-labels .owner-dot") ?? [])].map(
        (dot) => dot.className.match(/owner-dot-(\w+)/)?.[1],
      );
      expect(dots, key).toEqual(bar.slice(0, dots.length));
    }
  });
});

describe("r7 · 8. the header says plainly what is compared", () => {
  it("names the comparison by its length, not 'Month before'", () => {
    const screen = read("apps/web/src/owner/sales/sales-screen.tsx");
    expect(screen).toContain("t`Previous ${days} days`");
    expect(screen).toContain("t`Same ${days} days, a month earlier`");
    expect(read("apps/web/src/owner/blocks/filter-bar.tsx")).toContain(
      "t`Same days, a month earlier`",
    );
  });
});

describe("r7 · 9. one empty-cell style and no white band", () => {
  it("the settled tail is dashes and the sticky headings sit on the glass", () => {
    const table = read("apps/web/src/owner/blocks/week-table.tsx");
    expect(table).not.toContain("colSpan={series.length - gap.start}");
    expect(read("apps/web/src/owner/owner-base.css")).toMatch(
      /\.owner-table thead th \{\s*background: linear-gradient\(var\(--owner-glass-solid\)/,
    );
  });
});

describe("r7 · 10. charts are drawn at once and the page does not jump", () => {
  it("has no wipe on the chart and holds the stage height while switching", () => {
    const motion = read("apps/web/src/owner/owner-motion.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(motion).not.toMatch(/\.owner-chart-reveal \{[^}]*animation: owner-wipe/);
    expect(read("apps/web/src/owner/sales/sales-screen.tsx")).toMatch(/setStageMin\(/);
  });
});

describe("r7 · 14. the snapshot route shows the screen's own loading state", () => {
  it("renders the Sales screen loading state while the source is on its way", () => {
    const page = read("apps/web/src/owner/sales/sales-page.tsx");
    expect(page).toContain("source={source ?? pendingSource()}");
    expect(page).not.toContain("SalesSkeleton");
  });
});

describe("r7 · 7. a reason opens beside or under its dash, never over the card", () => {
  it("goes below when there is room, and above only at the foot of the window", async () => {
    const { tipGoesBelow } = await import("../blocks/reason");
    // A dash in the middle of the window: the tip opens under it, clear of title and figure.
    expect(tipGoesBelow({ top: 300, bottom: 316 }, 120, 900)).toBe(true);
    // A dash near the window's foot: no room under it, so it goes above.
    expect(tipGoesBelow({ top: 840, bottom: 856 }, 120, 900)).toBe(false);
    // No room either way: below, so the page can scroll to it.
    expect(tipGoesBelow({ top: 40, bottom: 56 }, 900, 900)).toBe(true);
  });
});

describe("r7 · 15. interface guidelines on the Sales screen", () => {
  it("keeps controls from double-tap zoom, phone fields at 16px and a 24px dash hit area", () => {
    const css = readFileSync("apps/web/src/owner/owner-base.css", "utf8");
    expect(css).toMatch(/touch-action: manipulation/);
    expect(css).toMatch(
      /@media \(max-width: 767px\) \{\s*\.ecomnomics select,\s*\.ecomnomics input \{\s*font-size: 16px/,
    );
    expect(css).toMatch(
      /\.owner-dash-reason::after \{\s*content: "";\s*position: absolute;\s*inset: -0\.375rem/,
    );
  });
});
