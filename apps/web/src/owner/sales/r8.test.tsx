// @vitest-environment jsdom
// Round 8 of the #58 check: one test per item that can be told without a browser; the box and
// frame checks are in e2e/owner-sales-r8.spec.ts. Every number is made up.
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

import { BOOT_INNER } from "../../components/boot-markup";
import { OwnerBoot } from "../../components/OwnerBoot";
import { windowDays } from "../blocks/compare-words";
import { formatNumber } from "../blocks/format";
import { placeTip } from "../blocks/reason";
import { pointerKind, scrubFeedback } from "../blocks/scrub";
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

describe("r8 · 1+2. the boot is one markup, painted the same before and after React", () => {
  it("index.html carries exactly the markup React's boot renders, glass bot included", () => {
    const html = read("apps/web/index.html");
    expect(html).toContain(BOOT_INNER);
    const host = render(<OwnerBoot />);
    expect(host.querySelector(".boot")?.innerHTML).toBe(BOOT_INNER);
    expect(BOOT_INNER).toContain("boot-bot-");
    expect(BOOT_INNER).toContain("<svg");
  });
  it("the boot has the stat grid and the bot panel, in the order the loaded page has", () => {
    const host = render(<OwnerBoot />);
    const cards = host.querySelectorAll(".boot-grid .boot-card");
    expect(cards.length).toBe(8);
    const grid = host.querySelector(".boot-grid");
    const panel = host.querySelector(".boot-panel");
    expect(grid && panel && grid.compareDocumentPosition(panel)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  it("each boot card carries the skeleton card's six bones, and the first screen has no fade-in", () => {
    const host = render(<OwnerBoot />);
    expect(host.querySelectorAll(".boot-grid .boot-card:first-child .boot-k").length).toBe(6);
    const loader = read("apps/web/src/owner/blocks/loader.tsx");
    const skeleton = loader.slice(loader.indexOf("export function KpiSkeleton"));
    expect(
      skeleton.slice(0, skeleton.indexOf("export function ChartSkeleton")).match(/<Bone /g),
    ).toHaveLength(6);
    // The frame fades a screen in only after the first: the boot behind it is the same shape.
    expect(read("apps/web/src/owner/frame.tsx")).toMatch(
      /moved\.current \? "owner-enter" : undefined/,
    );
  });
  it("nothing slides on first load: the block and card entrances are opacity only", () => {
    const motion = read("apps/web/src/owner/blocks/owner-motion.tsx");
    expect(motion).not.toMatch(/\by: -?\d/);
    const css = strip(read("apps/web/src/owner/owner-motion.css"));
    for (const name of ["owner-rise", "owner-settle"]) {
      const body = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
      expect(body, name).not.toMatch(/transform|translate/);
    }
    expect(css).not.toMatch(/\.owner-loading-well \{[^}]*animation:/);
  });
});

describe("r8 · 3. the scrub legend follows the finger in the same frame", () => {
  it("sets the figure at once while scrubbing and rolls only on release", () => {
    expect(read("apps/web/src/owner/blocks/chart.tsx")).toMatch(/animated=\{tip == null\}/);
  });
});

describe("r8 · 4. a mouse gets the dot pulse even where navigator.vibrate exists", () => {
  it("treats touch as a finger and everything else as a fine pointer", () => {
    expect(pointerKind("touch")).toBe("touch");
    for (const kind of ["mouse", "pen", undefined, ""]) expect(pointerKind(kind)).toBe("fine");
  });
  it("only the touch path reads the haptic; the fine path pulses", () => {
    const chart = read("apps/web/src/owner/blocks/chart.tsx");
    expect(chart).toMatch(/pointer === "touch" \? scrubHaptic\(\) : null/);
    const awake = { canVibrate: false, reducedMotion: false };
    expect(scrubFeedback(1, 2, awake)).toBe("pulse");
    expect(scrubFeedback(1, 2, { canVibrate: true, reducedMotion: false })).toBe("vibrate");
    expect(scrubFeedback(1, 2, { canVibrate: false, reducedMotion: true })).toBeNull();
  });
});

describe("r8 · 5. the dropdown, the header and the card deltas say the same words", () => {
  it("windowDays counts the range", () => {
    expect(windowDays("2026-10-01", "2026-10-29")).toBe(28);
  });
  it("reads the three places from one hook and keeps the old phrases out", () => {
    const words = read("apps/web/src/owner/blocks/compare-words.ts");
    expect(words).toContain("t`Same dates, a month earlier`");
    expect(words).toContain("t`vs same dates, a month earlier`");
    for (const file of ["blocks/filter-bar.tsx", "sales/sales-screen.tsx"]) {
      const source = read(`apps/web/src/owner/${file}`);
      expect(source, file).toContain("useCompareWords");
      expect(source, file).not.toMatch(/Same days, a month earlier|vs month before/);
    }
  });
  it("the loaded screen's deltas carry the same sentence as the header", async () => {
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    const delta = host.querySelector("[data-testid='card-delta']")?.textContent ?? "";
    expect(delta).toMatch(/vs previous 28 days/);
    expect(host.textContent).toContain("Previous 28 days");
  });
});

describe("r8 · 6. one rupee format, no K or L", () => {
  it("writes full Indian grouping", () => {
    expect(formatNumber(12_072_200, "paise")).toBe("₹1,20,722");
    expect(formatNumber(100_000_000, "paise")).toBe("₹10,00,000");
  });
  it("has no compact formatter left, and nothing on the screen ends in K or L", async () => {
    const format = read("apps/web/src/owner/blocks/format.ts");
    expect(format).not.toMatch(/formatCompactValue|compact/i);
    expect(read("apps/web/src/owner/blocks/chart.tsx")).not.toContain("formatShort");
    const host = render(<SalesScreen source={salesFixtureSource()} />);
    await settle();
    expect(host.textContent).not.toMatch(/₹\s?[\d.,]+\s?[KkLl]\b/);
  });
});

describe("r8 · 7. the table starts at its left edge with nothing hidden", () => {
  it("fits the date columns in a 950px box", () => {
    const css = strip(read("apps/web/src/owner/owner-base.css"));
    const rem = (selector: string, prop: string) =>
      Number(
        css.match(new RegExp(`${selector} \\{[^}]*${prop}: ([\\d.]+)rem`))?.[1]?.toString() ??
          Number.NaN,
      );
    expect(rem("\\.owner-col-metric", "width")).toBe(8);
    expect(rem("\\.owner-col-trend", "width")).toBe(6);
    expect(rem("\\.owner-col-trend", "left")).toBe(8);
  });
});

describe("r8 · 8. a reason never covers the card's own text", () => {
  const view = { width: 1280, height: 800 };
  const size = { width: 220, height: 60 };
  const dash = { left: 400, right: 416, top: 750, bottom: 766 };
  it("goes under the dash when it fits", () => {
    expect(placeTip({ ...dash, top: 300, bottom: 316 }, size, view, []).side).toBe("below");
  });
  it("skips above when the labels sit there, and opens beside", () => {
    const label = { left: 300, right: 410, top: 690, bottom: 735 };
    const spot = placeTip(dash, size, view, [label]);
    expect(spot.side).toBe("right");
    const covers = !(
      spot.left + size.width <= label.left ||
      spot.left >= label.right ||
      spot.top + size.height <= label.top ||
      spot.top >= label.bottom
    );
    expect(covers).toBe(false);
  });
});

describe("r8 · 8b. a label is covered last", () => {
  const view = { width: 390, height: 844 };
  const size = { width: 192, height: 34 };
  const dash = { left: 53, right: 135, top: 782, bottom: 810 };
  it("opens beside over a figure rather than above over a label", () => {
    const label = { left: 53, right: 78, top: 760, bottom: 776, label: true };
    const figure = { left: 203, right: 275, top: 790, bottom: 808 };
    const above = { left: 0, right: 390, top: 400, bottom: 770, label: true };
    const spot = placeTip(dash, size, view, [label, figure, above]);
    expect(spot.side).toBe("right");
  });
  it("stands off from the dash to clear space when every side lands on words", () => {
    const rows = [
      { left: 0, right: 390, top: 740, bottom: 780 },
      { left: 0, right: 390, top: 790, bottom: 810, label: true },
    ];
    const wide = placeTip(dash, { width: 380, height: 34 }, view, rows);
    expect(wide.top).toBeLessThan(740 - 34);
  });
});

describe("r8 · 9. Charts and Table never overlap their text", () => {
  it("waits for one view to leave before the other enters, keyed on the view alone", () => {
    expect(read("apps/web/src/owner/sales/sales-screen.tsx")).toMatch(
      /mode="wait"[\s\S]{0,80}key=\{view\}/,
    );
  });
  it("fades out quickly and in after", () => {
    const motion = read("apps/web/src/owner/blocks/owner-motion.tsx");
    expect(motion).toMatch(/blockIn/);
    expect(motion).not.toMatch(/mode="popLayout"/);
  });
});

describe("r8 · 10. every card's footer sits on the row's bottom", () => {
  it("pins the footer to the end of its subgrid row", () => {
    const css = strip(read("apps/web/src/owner/owner-base.css"));
    expect(css).toMatch(/\.owner-kpi-foot \{[^}]*align-self: end/);
  });
  it("the skeleton card has the loaded card's two footer lines", () => {
    const loader = read("apps/web/src/owner/blocks/loader.tsx");
    expect(loader).toMatch(/owner-kpi-foot[\s\S]{0,200}<Bone[\s\S]{0,120}<Bone/);
  });
});
