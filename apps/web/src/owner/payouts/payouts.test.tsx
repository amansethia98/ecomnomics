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

const text = (host: HTMLElement, selector: string) =>
  host.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "";

function click(element: Element | null | undefined) {
  act(() => {
    (element as HTMLElement | null)?.click();
  });
}

function pickPlatform(host: HTMLElement, label: "All" | "Zomato" | "Swiggy") {
  click(host.querySelector("[data-testid=filters-btn]"));
  const dialog = host.querySelector("[role=dialog]");
  const button = [...(dialog?.querySelectorAll("button") ?? [])].find(
    (item) => item.textContent?.trim() === label,
  );
  click(button);
}

function openTip(host: HTMLElement, label: string): string {
  const trigger = host.querySelector("[aria-label='About " + label + "']");
  act(() => {
    (trigger as HTMLElement | null)?.focus();
  });
  return document.querySelector("[role=tooltip]")?.textContent ?? "";
}

it("shows the four cards, plain Order Value, and Not in yet where Swiggy fails the backtest", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  const labels = [...host.querySelectorAll("[data-testid=payouts-cards] .card .t")].map(
    (item) => item.textContent,
  );
  expect(labels).toEqual(["Order Value", "Total Deductions", "Net Payout", "Payout %"]);
  // Both apps pass Order Value: a figure with the tag.
  expect(text(host, "[data-card=order_value] .ch")).toBe("≈ Estimated");
  // Swiggy fails Net Payout, so Net Payout and Total Deductions follow it.
  for (const key of ["net_payout", "total_deductions", "payout_pct"]) {
    expect(text(host, "[data-card=" + key + "] .v")).toBe("Not in yet");
    expect(text(host, "[data-card=" + key + "] .ch")).toMatch(/^Estimated ≈ /);
  }
  const tip = openTip(host, "Order Value");
  expect(tip).toContain("payout file");
  expect(tip).toContain("Last actual payout: Zomato 29 Nov · Swiggy 21 Nov");
  expect(tip).toMatch(
    /confirmed .* \+ .* estimated \(Zomato 30 Nov – 1 Dec · Swiggy 25 Nov – 1 Dec\)/,
  );
});

it("lists Order Value to Net Payout: passing steps with the tag, failing steps Not in yet with ≈", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  expect(text(host, "[data-step=order_value] .v")).toMatch(/^₹/);
  expect(text(host, "[data-step=order_value] .po-est")).toBe("≈ Estimated");
  expect(text(host, "[data-step=platform_charges] .v")).toMatch(/^−₹/);
  for (const key of ["discounts", "ads", "refunds", "net_payout"]) {
    expect(text(host, "[data-step=" + key + "] .v"), key).toBe("Not in yet");
    expect(text(host, "[data-step=" + key + "] .po-est"), key).toMatch(/^≈ /);
  }
  const tip = openTip(host, "Net Payout");
  expect(tip).toContain("Swiggy part can be off by up to ~10%");
});

it("an app filter slices the same answer: Zomato alone estimates every step", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  pickPlatform(host, "Zomato");
  for (const key of ["order_value", "discounts", "ads", "refunds", "other", "net_payout"]) {
    expect(text(host, "[data-step=" + key + "] .po-est"), key).toBe("≈ Estimated");
  }
  expect(host.querySelectorAll("[data-bank-row=zomato]")).toHaveLength(2);
  expect(host.querySelectorAll("[data-bank-row=swiggy]")).toHaveLength(0);
  expect(host.querySelectorAll("[data-plat]")).toHaveLength(1);
});

it("shows bank payments with the worked-out label, and a plain line when none landed", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  expect(host.querySelectorAll("[data-bank-row=zomato], [data-bank-row=swiggy]")).toHaveLength(3);
  expect(text(host, "[data-testid=payouts-bank]")).toContain("Worked out");
  expect(text(host, "[data-bank-row=total]")).toContain("3 payments");
  act(() => root?.unmount());
  root = null;
  const empty = render(<PayoutsScreen data={payoutsFixture({ noBank: true })} showSidebar />);
  expect(text(empty, "[data-testid=payouts-bank]")).toContain("No payments landed in these dates.");
});

it("is exact with no tag when every shown day is settled", () => {
  const host = render(<PayoutsScreen data={payoutsFixture({ settled: true })} showSidebar />);
  expect(host.querySelectorAll("[data-estimate=tag], [data-estimate=line]")).toHaveLength(0);
});
