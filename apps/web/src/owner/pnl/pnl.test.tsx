// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

const tag = (msg: string | TemplateStringsArray, ...values: unknown[]) =>
  typeof msg === "string"
    ? msg
    : msg.reduce((text, part, index) => text + (index ? String(values[index - 1]) : "") + part, "");
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: tag }) }));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ t: tag }) }));

import type { PnlFixtureOptions } from "./pnl-fixture";
import { pnlFixture } from "./pnl-fixture";
import { PnlFailedView, PnlLoadingView } from "./pnl-live";
import type { PnlInitial } from "./pnl-screen";
import { PnlFixtureScreen } from "./pnl-screen";
import "../owner.css";
import "../owner-dash.css";

const bul = (h: HTMLElement) =>
  [...h.querySelectorAll("[data-callout=bullets] li")].map((l) => l.textContent);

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

function screen(fixture: PnlFixtureOptions, initial?: PnlInitial) {
  return render(<PnlFixtureScreen fixture={fixture} initial={initial} />);
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function row(host: HTMLElement, id: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[data-row="${id}"]`);
  if (!found) throw new Error(`no row ${id}`);
  return found;
}

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ");
const button = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll("button")).find((item) => text(item).trim() === label);
const click = (el: Element | undefined) => {
  if (!el) throw new Error("no button");
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

it("shows Not added for every cost, a plain-text Add in Settings without a costs address, and no profit before the costs are in", () => {
  const host = screen({});
  for (const id of [
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "dine_in_sales_input",
  ]) {
    expect(text(row(host, id))).toContain("Not added");
  }
  expect(row(host, "profit").querySelector("[data-state]")).not.toBeNull();
  expect(text(row(host, "profit"))).toContain("Not complete");
  expect(text(row(host, "profit"))).toContain("Needs 6 of your 6 costs");
  expect(host.textContent).toContain("Add in Settings ›");
  // Plain text: no link and no button wraps it.
  for (const el of Array.from(host.querySelectorAll("a, button"))) {
    expect(text(el)).not.toContain("Add in Settings");
  }
});

it("links Add in Settings and Add your costs to Settings > Your costs when it has the address", () => {
  const host = render(<PnlFixtureScreen fixture={{}} costsLink="/restaurants/r1/settings/costs" />);
  const links = Array.from(host.querySelectorAll("a")).filter(
    (el) => el.getAttribute("href") === "/restaurants/r1/settings/costs",
  );
  const texts = links.map((el) => text(el));
  expect(texts).toContain("Add in Settings ›");
  expect(texts).toContain("Add your costs ›");
});

it("makes every Not added cell a link to that cost's row in Settings", () => {
  const host = render(
    <PnlFixtureScreen fixture={{}} costsLink="/restaurants/r1/settings/costs?readonly=1" />,
  );
  for (const key of [
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "interest_tax",
  ]) {
    const link = row(host, key).querySelector("a.st-add");
    expect(link?.getAttribute("href")).toBe(
      `/restaurants/r1/settings/costs?readonly=1&focus=${key}`,
    );
    expect(text(link)).toBe("Not added");
  }
  expect(
    row(host, "dine_in_sales_input").querySelector("a.st-add")?.getAttribute("href"),
  ).toContain("focus=dine_in_sales");
  // Without the address it stays plain text.
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const plain = screen({});
  expect(plain.querySelector("a.st-add")).toBeNull();
});

it("says how many missing costs start inside the dates, with the right singular and plural", () => {
  const host = screen({ costs: "partial" });
  expect(text(host.querySelector('[data-card="profit"]'))).toContain(
    "1 cost starts inside these dates",
  );
  expect(text(row(host, "profit"))).toContain("1 cost starts inside these dates");
  expect(text(row(host, "net_profit"))).toContain("1 cost starts inside these dates");
  // Gross profit doesn't need rent.
  expect(text(row(host, "gross_profit"))).not.toContain("starts inside");
});

it("has the interest & income tax input and the three profit rows, each saying what it needs", () => {
  const host = screen({ costs: "all" });
  expect(text(row(host, "interest_tax"))).toContain("Not added");
  expect(text(row(host, "gross_profit"))).toContain("Gross profit");
  expect(text(row(host, "gross_profit"))).not.toContain("Not complete");
  expect(text(row(host, "profit"))).toContain("Profit before interest and tax");
  expect(text(row(host, "net_profit"))).toContain("Net profit");
  expect(text(row(host, "net_profit"))).toContain("Not complete");
  expect(text(row(host, "net_profit"))).toContain("Needs 1 cost");
  // Nothing entered: each row says how many it still needs.
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const empty = screen({});
  expect(text(row(empty, "gross_profit"))).toContain("Needs 2 costs");
  expect(text(row(empty, "profit"))).toContain("Needs 6 of your 6 costs");
  expect(text(row(empty, "net_profit"))).toContain("Needs 7 costs");
  expect(text(empty.querySelector('[data-card="profit"]'))).toContain("Add your costs ›");
});

it("writes In plain words from the figures, and the paid-view line only when every day is paid", () => {
  const paid = screen({ settled: true });
  const words = text(paid.querySelector('[data-testid="pnl-plain-words"]'));
  expect(words).toMatch(
    /^In plain words: On .+, every day is paid on both apps, so nothing here is estimated\. Customers ordered ₹[\d,]+; .+ reached your bank: ₹\d+ of every ₹100\./,
  );
  expect(words).toContain("Your profit needs your own costs, which are not added yet.");
  expect(bul(paid)).toContain("Every day from 25 Nov – 1 Dec is in a payout file for both apps");
  expect(bul(paid)).toContain("Every figure is exact");
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const open = screen({ costs: "all" });
  expect(open.textContent).not.toContain("is in a payout file for both apps");
  expect(text(open.querySelector('[data-testid="pnl-plain-words"]'))).not.toContain(
    "nothing here is estimated",
  );
});

it("shows Not complete with the start day when a cost starts inside the range", () => {
  const host = screen({ costs: "partial" });
  expect(text(row(host, "rent"))).toContain("Not complete");
  expect(text(row(host, "rent"))).toContain("From 28 Nov only");
  expect(text(row(host, "salaries"))).toContain("₹");
  expect(text(row(host, "profit"))).toContain("Not complete");
});

it("shows ≈ estimated figures and Not in yet with the paid amount or the app that is behind", () => {
  const host = screen({ costs: "all" });
  expect(text(row(host, "order_value"))).toContain("≈");
  expect(text(row(host, "commission"))).toContain("Not in yet");
  expect(text(row(host, "commission"))).toContain("Swiggy not in yet");
  expect(host.querySelector('[data-testid="pnl-statement"] .st-key')?.textContent).toContain(
    "Not in yet",
  );
});

it("shows exact figures, a profit, and no Not in yet when every day is paid", () => {
  const host = screen({ settled: true, costs: "all" });
  const profit = text(row(host, "profit"));
  expect(profit).toMatch(/₹/);
  expect(profit).not.toContain("Not");
  expect(
    host.querySelector('[data-testid="pnl-statement"] .st-key')?.textContent ?? "",
  ).not.toContain("Not in yet");
});

it("shows a loss as a negative figure in the loss colour", () => {
  const host = screen({ settled: true, costs: "all", negative: true });
  const cell = row(host, "profit").querySelector(".m");
  expect(cell?.className).toContain("neg");
  expect(text(cell)).toContain("−₹");
});

it("shows ₹0 as a real zero, not as missing", () => {
  const host = screen({ settled: true, zero: true, costs: "all" });
  expect(text(row(host, "money_to_bank"))).toContain("₹0");
  expect(text(row(host, "money_to_bank"))).not.toContain("Not in yet");
});

it("shows the empty state and every Not in yet before the first payout file", () => {
  const host = screen({ emptyPayout: true });
  expect(text(row(host, "money_to_bank"))).toContain("Not in yet");
  expect(text(row(host, "money_to_bank"))).toContain("Zomato and Swiggy not in yet");
  expect(bul(host)).toContain("Payout figures will appear once the first payout file is in");
});

it("shows the lag line when Swiggy's daily reports stop early, and no comparison", () => {
  const host = screen({ lag: true, costs: "all" });
  // One line: the missing days and no comparison together.
  // One bullet each: the missing days, and no comparison.
  expect(bul(host)).toContain("Swiggy: nothing after 27 Nov yet");
  expect(bul(host)).toContain("There's no comparison");
  expect(host.textContent).not.toContain("Swiggy data is behind");
});

it("shows #85's ad-estimate line in the callout", () => {
  const estimated = screen({ ads: "estimated" });
  expect(bul(estimated)).toContain(
    "Zomato's ad charge for 28 Nov – 1 Dec isn't in its payout file yet; worked out as ad spend × 1.18",
  );
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const missing = screen({ ads: "missing" });
  expect(missing.textContent).toContain(
    "there aren't enough earlier payouts with an ad charge to work it out",
  );
});

it("shows By app / By outlet only when the restaurant has more than one outlet", () => {
  const one = screen({ costs: "all" });
  expect(one.querySelector('[data-testid="pnl-view"]')).toBeNull();
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const many = screen({ outlets: 3, costs: "outlets" });
  expect(many.querySelector('[data-testid="pnl-view"]')).not.toBeNull();
  const heads = () => text(many.querySelector(".st-hd"));
  expect(heads()).toContain("Zomato");
  click(button(many, "By outlet"));
  expect(heads()).toContain("Outlet 1");
  expect(heads()).toContain("Outlet 2");
  expect(heads()).toContain("Outlet 3");
  expect(heads()).toContain("All outlets");
  click(button(many, "By app"));
  expect(heads()).toContain("Zomato");
});

it("keeps costs, dine-in and profit in the whole-restaurant column only (By app)", () => {
  const host = screen({ settled: true, costs: "all" });
  const cost = row(host, "rent");
  expect(cost.querySelectorAll(".c").length).toBe(1);
  expect(cost.querySelector(".c")?.className).toContain("span");
  expect(row(host, "profit").querySelectorAll(".c").length).toBe(1);
});

it("counts an outlet's own cost for that outlet only", () => {
  const host = screen({ outlets: 3, settled: true, costs: "outlets" }, { view: "outlet" });
  const cells = Array.from(row(host, "rent").querySelectorAll(".c")).map((item) => text(item));
  // Outlet 1, 2, 3 each have their own rent (₹15,000 a month and up); the columns differ.
  expect(new Set(cells).size).toBeGreaterThan(1);
});

it("shows one app's column only when the app filter is on, with no whole-restaurant costs", () => {
  const host = screen({ settled: true, costs: "all" }, { platform: "zomato" });
  const heads = text(host.querySelector(".st-hd"));
  expect(heads).toContain("Zomato");
  expect(heads).not.toContain("Swiggy");
  expect(host.querySelector('[data-testid="pnl-cards"]')?.children.length).toBe(4);
});

it("shows the loading and failed views", () => {
  const loading = render(<PnlLoadingView />);
  expect(loading.querySelector('[data-testid="pnl-loading"]')).not.toBeNull();
  act(() => root?.unmount());
  document.body.innerHTML = "";
  const failed = render(<PnlFailedView onRetry={() => {}} busy={false} />);
  expect(failed.querySelector('[data-testid="pnl-failed"]')).not.toBeNull();
  expect(failed.textContent).toContain("Try again");
});

it("builds the same answer the screen shows (fixture and contracts agree)", () => {
  const data = pnlFixture({ settled: true, costs: "all" });
  expect(data.pnl.cards.map((card) => card.key)).toEqual([
    "total_sales",
    "app_costs",
    "money_to_bank",
    "profit",
  ]);
});

it("says Not added for this outlet, the same words in every outlet column, when an outlet has none of its own", () => {
  const host = screen({ outlets: 3, settled: true, costs: "outlets" }, { view: "outlet" });
  const cells = Array.from(row(host, "food_packing").querySelectorAll(".c")).map((item) =>
    text(item.querySelector(".m")).trim(),
  );
  // Outlet 1, 2, 3, then All outlets (which counts the restaurant-wide entry).
  expect(cells.slice(0, 3)).toEqual([
    "Not added for this outlet",
    "Not added for this outlet",
    "Not added for this outlet",
  ]);
  expect(cells[3]).toContain("₹");
});

it("says Needs N costs in full, with the list behind an (i), and never cuts the line off", () => {
  const host = screen({ costs: "partial" });
  const sub = row(host, "profit").querySelector(".c .s");
  expect(text(sub)).toContain("Needs 5 of your 6 costs");
  expect(sub?.querySelector("button")).not.toBeNull();
  expect(getComputedStyle(sub as Element).textOverflow).not.toBe("ellipsis");
});
