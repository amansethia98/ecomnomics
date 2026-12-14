// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OwnerDatePreset } from "@rakazo/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { BACKWARDS_REASON, OwnerFilters } from "./owner-filters";

let root: Root | null = null;
const loaded: Array<{ from: string; toInclusive: string }> = [];

function Harness({ startCustom }: { startCustom?: { from: string; toInclusive: string } }) {
  const [open, setOpen] = useState(true);
  const [preset, setPreset] = useState<OwnerDatePreset>(startCustom ? "custom" : "last_7");
  const [custom, setCustom] = useState(startCustom);
  return (
    <OwnerFilters
      id="t-filters"
      asOf="2026-12-01"
      showPlatform={false}
      preset={preset}
      custom={custom}
      compare="on"
      platform="all"
      open={open}
      onOpenChange={setOpen}
      onPreset={setPreset}
      onCustom={(next) => {
        loaded.push(next);
        setCustom(next);
        setPreset("custom");
      }}
      onCompare={() => {}}
      onPlatform={() => {}}
    />
  );
}

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  loaded.length = 0;
  document.body.replaceChildren();
});

function click(el: Element | null | undefined) {
  act(() => el?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}
function type(input: Element | null, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const choice = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll(".filter-choice")].find((el) => (el.textContent ?? "").includes(text));
const start = (host: HTMLElement) => host.querySelector('input[aria-label="Custom start date"]');
const end = (host: HTMLElement) => host.querySelector('input[aria-label="Custom end date"]');
const apply = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-testid='filters-apply']");

it("typing a start date loads nothing and keeps Filters open, even with a range already applied", () => {
  const host = render(<Harness startCustom={{ from: "2026-11-01", toInclusive: "2026-11-10" }} />);
  click(choice(host, "Custom"));
  // The draft starts from the range in use; a new Start alone is not applied.
  expect((start(host) as HTMLInputElement).value).toBe("2026-11-01");
  expect((end(host) as HTMLInputElement).value).toBe("2026-11-10");
  type(start(host), "2026-11-05");
  expect(loaded).toEqual([]);
  expect(host.querySelector("[role=dialog]")).not.toBeNull();
  expect(apply(host)?.disabled).toBe(false);
});

it("Apply loads the range once and closes the panel", () => {
  const host = render(<Harness />);
  click(choice(host, "Custom"));
  expect(apply(host)?.disabled).toBe(true);
  type(start(host), "2026-11-01");
  expect(apply(host)?.disabled).toBe(true);
  type(end(host), "2026-11-10");
  expect(loaded).toEqual([]);
  expect(apply(host)?.disabled).toBe(false);
  click(apply(host));
  expect(loaded).toEqual([{ from: "2026-11-01", toInclusive: "2026-11-10" }]);
  expect(host.querySelector("[role=dialog]")).toBeNull();
});

it("blocks a backwards range with a one-line reason", () => {
  const host = render(<Harness />);
  click(choice(host, "Custom"));
  type(start(host), "2026-11-20");
  type(end(host), "2026-11-10");
  expect(apply(host)?.disabled).toBe(true);
  expect(host.querySelector("[role=status]")?.textContent).toBe(BACKWARDS_REASON);
  click(apply(host));
  expect(loaded).toEqual([]);
  // Fixing the end date clears the reason and allows Apply.
  type(end(host), "2026-11-25");
  expect(host.querySelector("[role=status]")).toBeNull();
  expect(apply(host)?.disabled).toBe(false);
});

it("while Custom is being picked only Custom is pressed", () => {
  const host = render(<Harness />);
  const pressed = () =>
    [...host.querySelectorAll(".filter-choice")]
      .filter((el) => el.getAttribute("aria-pressed") === "true")
      .map((el) => el.textContent ?? "");
  expect(pressed()).toHaveLength(1);
  expect(pressed()[0]).toContain("Last 7");
  click(choice(host, "Custom"));
  expect(pressed()).toHaveLength(1);
  expect(pressed()[0]).toContain("Custom");
  // Choosing a preset again ends the picking: only that preset is pressed.
  click(choice(host, "Last 30"));
  expect(host.querySelector("[role=dialog]")).toBeNull();
});

it("Escape closes Filters and drops an unapplied draft", () => {
  const host = render(<Harness />);
  click(choice(host, "Custom"));
  type(start(host), "2026-11-01");
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(host.querySelector("[role=dialog]")).toBeNull();
  expect(loaded).toEqual([]);
  click(host.querySelector("[data-testid='filters-btn']"));
  expect(start(host)).toBeNull();
  expect(choice(host, "Last 7")?.getAttribute("aria-pressed")).toBe("true");
});

it("all nine pages use this one panel and none keeps its own date inputs", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
  for (const file of [
    "overview/overview-screen.tsx",
    "topline/topline-screen.tsx",
    "payouts/payouts-screen.tsx",
    "ads/ads-screen.tsx",
    "discounts/discounts-screen.tsx",
    "charges/charges-screen.tsx",
    "refunds/refunds-screen.tsx",
    "pnl/pnl-screen.tsx",
    "accounting/accounting-screen.tsx",
  ]) {
    const source = readFileSync(join(dir, file), "utf8");
    expect(source, file).toContain("<OwnerFilters");
    expect(source, file).not.toContain("Custom start date");
  }
});
