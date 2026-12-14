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
  expect(labels).toEqual([
    "Order Value (payout)",
    "Total Deductions (payout)",
    "Net Payout",
    "Payout %",
  ]);
  // Both apps pass Order Value: a figure with the tag.
  expect(text(host, "[data-card=order_value] .ch")).toBe("≈ Estimated");
  // Swiggy fails Net Payout, so Net Payout and Total Deductions follow it.
  for (const key of ["net_payout", "total_deductions", "payout_pct"]) {
    expect(text(host, "[data-card=" + key + "] .v")).toBe("Not in yet");
    expect(text(host, "[data-card=" + key + "] .ch")).toMatch(/^Estimated ≈ /);
  }
  const tip = openTip(host, "Order Value (payout)");
  expect(tip).toContain("payout file");
  expect(tip).toContain("Last actual payout: Zomato 29 Nov · Swiggy 21 Nov");
  expect(tip).toMatch(
    /confirmed .* \+ .* estimated \(Zomato 30 Nov – 1 Dec · Swiggy 25 Nov – 1 Dec\)/,
  );
});

it("lists Order Value to Net Payout: passing steps with the tag, failing steps Not in yet with ≈", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  expect(text(host, "[data-step=order_value] .v")).toMatch(/^\+₹/);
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

it("marks every bank row that carries the Worked out tag, so it gets the two-line layout", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  const rows = [...host.querySelectorAll("[data-bank-row=zomato], [data-bank-row=swiggy]")];
  const worked = rows.filter((row) => (row.textContent ?? "").includes("Worked out"));
  expect(worked.length).toBeGreaterThan(0);
  for (const row of rows) {
    const tagged = (row.textContent ?? "").includes("Worked out");
    expect(row.getAttribute("data-worked-out")).toBe(tagged ? "true" : null);
  }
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

it("shows a sign on every list row, so the list visibly adds up to the total", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  pickPlatform(host, "Zomato");
  const signs = (key: string) => text(host, "[data-step=" + key + "] .v").charAt(0);
  expect(signs("order_value")).toBe("+");
  for (const key of ["discounts", "platform_charges", "ads", "refunds"]) {
    expect(signs(key), key).toBe("−");
  }
  expect(signs("other")).toMatch(/[+−]/);
  expect(text(host, "[data-step=net_payout] .v")).toMatch(/^₹/);
  // A failing step keeps the sign on its "≈" figure.
  act(() => root?.unmount());
  root = null;
  const both = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  expect(text(both, "[data-step=discounts] .po-est")).toMatch(/^≈ −₹/);
  expect(text(both, "[data-step=other] .po-est")).toMatch(/^≈ [+−]₹/);
});

it("says what the cross-cycle gap is, below the sum and outside the total", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  pickPlatform(host, "Zomato");
  const carry = host.querySelector("[data-step=carryover]");
  expect(carry?.textContent).toContain(
    "Zomato took ₹10,356 less ad charge in its 23 – 29 Nov payout",
  );
  expect(carry?.classList.contains("po-step")).toBe(false);
  expect(carry?.querySelector(".v")).toBeNull();
  const list = host.querySelector("[data-testid=payouts-steps] .po-steps");
  const rows = [...(list?.children ?? [])].map((item) => item.getAttribute("data-step"));
  expect(rows.at(-1)).toBe("carryover");
  expect(rows.at(-2)).toBe("net_payout");
});

it("names the source in every label and (i), the same as Overview", () => {
  const host = render(<PayoutsScreen data={payoutsFixture()} showSidebar />);
  const labels = [...host.querySelectorAll("[data-testid=payouts-steps] .po-step .l")].map((item) =>
    item.firstChild?.textContent?.trim(),
  );
  expect(labels).toEqual([
    "Order Value (payout)",
    "Discounts (payout)",
    "Platform Charges (payout)",
    "Ads Charged (payout)",
    "Complaint Refunds (payout)",
    "Cancelled Payout & Other",
    "Net Payout",
  ]);
  expect(openTip(host, "Discounts (payout)")).toContain("Discounts (daily report)");
});

it("shows Not in file yet for a due week whose ad line isn't in the file, not the amount before ads", () => {
  const data = payoutsFixture();
  data.bank.due = [
    {
      app: "zomato",
      cycleFrom: "2026-11-30",
      cycleTo: "2026-12-06",
      outletName: "Outlet 1",
      paise: 6_003_000,
      adLineMissing: true,
    },
    {
      app: "zomato",
      cycleFrom: "2026-11-23",
      cycleTo: "2026-11-29",
      outletName: "Outlet 1",
      paise: 4_000_000,
    },
  ];
  const host = render(<PayoutsScreen data={data} showSidebar />);
  const due = [...host.querySelectorAll("[data-bank-row=due]")].map((row) =>
    row.textContent?.replace(/\s+/g, " ").trim(),
  );
  expect(due[0]).toContain("Not in file yet");
  expect(due[0]).not.toContain("₹60,030");
  expect(due[1]).toContain("₹40,000");
  expect(host.querySelector("[data-ad-line=missing]")?.getAttribute("title")).toContain(
    "Before the ad charge: ₹60,030",
  );
});
