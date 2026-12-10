// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { overviewFixture } from "../overview/overview-fixture";
import { OverviewScreen } from "../overview/overview-screen";
import { payoutsFixture } from "./payouts-fixture";
import { PayoutsScreen } from "./payouts-screen";
import "../owner.css";
import "../owner-dash.css";

let root: Root | null = null;

function render(node: ReactNode) {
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
});

const NOTE = "~10%";

/** Every (i) on the page, opened one by one, plus every hover title that carries a payout tooltip. */
function rowsWithNote(host: HTMLElement): string[] {
  const found = new Set<string>();
  for (const trigger of host.querySelectorAll<HTMLElement>("[aria-label^='About ']")) {
    act(() => trigger.focus());
    const tip = document.querySelector("[role=tooltip]")?.textContent ?? "";
    if (tip.includes(NOTE)) found.add(trigger.getAttribute("aria-label")?.slice(6) ?? "");
    act(() => trigger.blur());
  }
  for (const metric of host.querySelectorAll<HTMLElement>("[data-payout-metric], .mg > [title]")) {
    const title = metric.getAttribute("title") ?? "";
    if (title.includes(NOTE)) {
      const label = metric.querySelector(".l")?.textContent?.trim() ?? "";
      const plat =
        metric
          .closest(".plat")
          ?.querySelector(".pill")
          ?.textContent?.replace(/^\s*[ZS]\s*/, "")
          .trim() ?? "";
      found.add("Platform Comparison, " + (plat || "app") + ": " + label);
    }
  }
  return [...found].sort();
}

it("shows the ~10% Swiggy ad-budget note only on Net Payout, Payout % and Total Deductions", () => {
  const payouts = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  const onPayouts = rowsWithNote(payouts);
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  const overview = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  const onOverview = rowsWithNote(overview);
  expect({ onPayouts, onOverview }).toEqual({
    onPayouts: [
      "Net Payout",
      "Payout %",
      "Platform Comparison, Swiggy: Net Payout",
      "Platform Comparison, Swiggy: Payout %",
      "Total Deductions (payout)",
    ],
    onOverview: [
      "Net Payout",
      "Payout %",
      "Platform Comparison, Swiggy: Net Payout",
      "Platform Comparison, Swiggy: Payout %",
    ],
  });
});
