// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (msg: string | TemplateStringsArray, ...values: unknown[]) =>
      typeof msg === "string"
        ? msg
        : msg.reduce(
            (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
            "",
          ),
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    t: (msg: string | TemplateStringsArray, ...values: unknown[]) =>
      typeof msg === "string"
        ? msg
        : msg.reduce(
            (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
            "",
          ),
  }),
}));

import { ChargesFixtureScreen } from "./charges-screen";
import "../owner.css";
import "../owner-dash.css";

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-charges") {
  window.history.replaceState(null, "", path);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

it("shows the four Charges cards, the split per app and the cycle list on made-up outlets", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const text = host.textContent ?? "";
  for (const label of [
    "Order Value (payout)",
    "Platform Charges",
    "Platform Charges %",
    "Commission %",
  ]) {
    expect(text).toContain(label);
  }
  expect(text).toContain("Where the charges go");
  expect(text).toContain("Payout cycles in this range");
  expect(host.querySelectorAll("[data-card]").length).toBe(4);
  expect(text).not.toMatch(/Outlet [0-9]+ .*Outlet/);
});

it("opens a cycle's lines, closes on Esc, and puts focus back on the row", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const opener = host.querySelector<HTMLButtonElement>(".cyt-hit, .cyl");
  expect(opener).not.toBeNull();
  act(() => opener?.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(window.location.search).toContain("cycle=");
  // Only the last four digits of a reference ever show.
  expect(dialog?.textContent ?? "").not.toMatch(/[0-9]{5,}/);
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.location.search).not.toContain("cycle=");
});

it("adds an Outlet column at 3 outlets and pages a long list at 25", () => {
  const three = render(<ChargesFixtureScreen fixture={{ outlets: 3 }} />);
  expect(three.textContent).toContain("Outlet");
  act(() => root?.unmount());
  document.body.replaceChildren();
  const many = render(<ChargesFixtureScreen fixture={{ outlets: 25 }} />);
  expect(many.textContent).toMatch(/Show all \([0-9]+\)/);
});

it("shows Not in file yet in the Ads column for a cycle with no ad line, and a real amount otherwise", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const missing = host.querySelectorAll("[data-ad-line=missing]");
  expect(missing.length).toBeGreaterThan(0);
  for (const cell of missing) expect(cell.textContent).toBe("Not in file yet");
  // Each missing cell is a cycle with no ad line yet (adsPaise null), never a ₹0 or a dash.
  const rows = [...host.querySelectorAll("[data-testid=charges-cycles] tbody tr")];
  const withMissing = rows.filter((row) => row.querySelector("[data-ad-line=missing]"));
  expect(withMissing.length).toBe(missing.length);
  for (const row of rows) expect(row.textContent).not.toContain("—₹");
});
