// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { ChipsRow } from "./chips-row";
import { buildDataCallout, DataCallout } from "./data-callout";

let root: Root | null = null;
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const apps = [
  { name: "Zomato", latestDaily: "2026-12-07" },
  { name: "Swiggy", latestDaily: "2026-12-01" },
];
const base = {
  apps,
  fallbackDaily: "Dec 1, 2026",
  presetLabel: "Last 7 Days",
  rangeLabel: "25 Nov – 1 Dec 2026",
};

it("names each app's daily-report day, the same dates as the callout line under it", () => {
  const host = render(<ChipsRow {...base} compareLabel={null} platformLabel={null} />);
  const chip = host.querySelector("[data-chip=daily]")?.textContent ?? "";
  expect(chip).toContain("Daily reports till");
  expect(chip).toContain("Zomato 7 Dec · Swiggy 1 Dec");
  expect(chip).not.toContain("Last updated");
  expect(buildDataCallout(apps).metricsLine).toBe(
    "All metrics: data till Zomato 7 Dec · Swiggy 1 Dec",
  );
});

it("keeps the compare and app chips in place, silent and invisible, when they are off", () => {
  const off = render(<ChipsRow {...base} compareLabel={null} platformLabel={null} />);
  expect(off.querySelectorAll(".chipsrow .c")).toHaveLength(4);
  expect(off.querySelector("[data-compare-chip]")).toBeNull();
  expect(off.querySelector("[data-platform-chip]")).toBeNull();
  const hidden = [...off.querySelectorAll(".chipsrow .c-off")];
  expect(hidden).toHaveLength(2);
  for (const chip of hidden) {
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect(chip.textContent).toBe("");
  }
  expect(off.textContent).not.toMatch(/Last Period|Swiggy only/);
});

it("shows the compare and app chips with their text when on", () => {
  const on = render(<ChipsRow {...base} compareLabel="18 – 24 Nov" platformLabel="Swiggy only" />);
  expect(on.querySelectorAll(".chipsrow .c-off")).toHaveLength(0);
  expect(on.querySelector("[data-compare-chip]")?.textContent).toContain(
    "Last Period · 18 – 24 Nov",
  );
  expect(on.querySelector("[data-platform-chip]")?.textContent).toBe("Swiggy only");
});

it("keeps the shared earlier-period width reserve on the short date string", () => {
  const off = render(<ChipsRow {...base} compareLabel={null} platformLabel={null} />);
  const offSpace = off
    .querySelector('[data-chip="compare-space"] .sized')
    ?.getAttribute("data-space");
  expect(offSpace).toBe("Last Period · 30 Mar – 30 Sep");

  const on = render(
    <ChipsRow {...base} compareLabel="No earlier data to compare" platformLabel={null} />,
  );
  // Visible text can be longer; the shared reserve stays the short date string so other
  // owner pages do not shift when this chip is off or showing short dates.
  expect(on.querySelector("[data-compare-chip] .sized")?.getAttribute("data-space")).toBe(
    "30 Mar – 30 Sep",
  );
  expect(on.querySelector("[data-compare-chip]")?.textContent).toContain(
    "Last Period · No earlier data to compare",
  );
});

it("holds a callout's space with no app yet, and says nothing until figures arrive", () => {
  const waiting = render(
    <DataCallout apps={[]} showPayoutWeek reserveLines={3} reserveLinesNarrow={8} />,
  );
  const box = waiting.querySelector("[data-testid=data-callout]") as HTMLElement | null;
  expect(box).not.toBeNull();
  // Only the link, with no bullets behind it, until the figures arrive.
  expect(box?.textContent).toBe("How these numbers work ›");
  expect(box?.querySelectorAll("li")).toHaveLength(0);
  act(() => root?.unmount());
  const none = render(<DataCallout apps={[]} showPayoutWeek />);
  expect(none.querySelector("[data-testid=data-callout]")).toBeNull();
});
