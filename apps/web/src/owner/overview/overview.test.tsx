// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { overviewFixture } from "./overview-fixture";
import { OverviewScreen, trendSubtitle } from "./overview-screen";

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

it("renders the Overview copy, figures, and mixed-basis note", () => {
  const host = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  expect(host.querySelector("h1")?.textContent).toBe("Overview");
  expect(host.textContent).toContain("Business performance overview · Salt Lake (1 outlet)");
  expect(host.textContent).toContain("₹1,77,713");
  expect(host.textContent).toContain("₹1,06,373");
  expect(host.textContent).toContain("₹390");
  expect(host.textContent).toContain(
    "Payout figures are for 16–22 Nov, the latest week both apps have paid (Swiggy 15–21 Nov). Swiggy's daily data runs to 1 Dec.",
  );
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  expect(host.textContent).toContain("18 – 24 Nov");
  expect(host.querySelector("[data-card=sales]")?.className).toContain("sel");
});

it("tapping a top-row card selects it and switches Trends, and so does the switcher", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const orders = host.querySelector("[data-card=orders]");
  const ordersHit = host.querySelector("[data-card=orders] .card-hit");
  expect(orders).toBeTruthy();
  act(() => {
    ordersHit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(orders?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/Orders/i);
  const aov = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "AOV",
  );
  act(() => {
    aov?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector("[data-card=aov]")?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/AOV/i);
});

it("hides every change line when comparison is off", () => {
  const host = render(<OverviewScreen data={overviewFixture()} compareDefault="off" />);
  expect(host.textContent).not.toContain("vs last period");
  expect(host.textContent).not.toContain("vs last week");
  expect(host.querySelector(".ch")).toBeNull();
});

it("omits an unlinked app and disables Outlet at one outlet", () => {
  const host = render(<OverviewScreen data={overviewFixture({ platforms: ["zomato"] })} />);
  expect(host.querySelector(".pz")?.textContent).toContain("Zomato");
  expect(host.querySelector(".ps2")).toBeNull();
  const outlet = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "Outlet",
  );
  expect(outlet).toHaveProperty("disabled", true);
  expect(outlet?.getAttribute("title")).toBe("You have 1 outlet");
});

it("rebuilds the Trends chart on the Weekly grain without throwing", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toMatch(/Weekly/i);
  expect(host.querySelector(".plot svg")).toBeTruthy();
});

it("shows the first-payout empty state", () => {
  const host = render(<OverviewScreen data={overviewFixture({ emptyPayout: true })} />);
  expect(host.textContent).toContain("First payout not in yet");
});

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("hides the Last Period chip and every change line when comparison is off", () => {
  const host = render(<OverviewScreen data={overviewFixture()} compareDefault="off" />);
  expect(host.querySelector(".ch")).toBeNull();
  expect(host.querySelector("[data-compare-chip]")).toBeNull();
  expect(host.textContent).not.toMatch(/Last Period/);
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
});

it("keeps the last applied range until both custom dates are picked", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const customBtn = [...host.querySelectorAll(".filter-choice")].find((el) =>
    (el.textContent ?? "").includes("Custom"),
  );
  act(() => {
    customBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Last 7 Days");
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  const start = host.querySelector('input[aria-label="Custom start date"]');
  expect(start).toBeTruthy();
  setInputValue(start as HTMLInputElement, "2026-11-01");
  expect(host.textContent).toContain("Last 7 Days");
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  const end = host.querySelector('input[aria-label="Custom end date"]');
  setInputValue(end as HTMLInputElement, "2026-11-10");
  expect(host.textContent).toContain("1 – 10 Nov 2026");
  expect(host.querySelector(".chipsrow")?.textContent).toMatch(/Custom/);
});

it("labels Last 90 days and marks part weeks on the Weekly grain", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Last 90 days");
  expect(host.textContent).not.toContain("Last 3 months");
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".plot")?.textContent).toMatch(/part week/);
});

it("labels Trends as AOV and follows the grain for Platform and Outlet", () => {
  expect(trendSubtitle("aov", "day")).toBe("AOV · Daily view");
  expect(trendSubtitle("aov", "week")).toBe("AOV · Weekly view");
  expect(trendSubtitle("platform", "week")).toBe("Platform · Weekly view");
  expect(trendSubtitle("platform", "month")).toBe("Platform · Monthly view");
  expect(trendSubtitle("outlet", "week")).toBe("Outlet · Weekly view");
  expect(trendSubtitle("sales", "day")).toBe("Sales · Daily view");
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const aov = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "AOV",
  );
  act(() => {
    aov?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe("AOV · Daily view");
  expect(host.querySelector(".ps")?.textContent).not.toMatch(/AOVov/);
  const platform = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "Platform",
  );
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    platform?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe("Platform · Weekly view");
});

it("lets Sales, Orders and AOV be focused, selected, and underlined", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const keys = ["sales", "orders", "aov"] as const;
  for (const key of keys) {
    const card = host.querySelector(`[data-card=${key}]`);
    const hit = host.querySelector(`[data-card=${key}] .card-hit`);
    expect(hit, key).toBeTruthy();
    expect(hit?.tagName).toBe("BUTTON");
    expect(hit?.getAttribute("aria-label")).toBeTruthy();
    act(() => {
      (hit as HTMLButtonElement | null)?.focus();
      hit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(card?.className, key).toContain("sel");
    expect(hit?.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(hit);
  }
  expect(host.querySelector(".ps")?.textContent).toMatch(/AOV/i);
});

it("does not give the seven non-trend cards a button role or selection", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const keys = [
    "net_payout",
    "ad_spend",
    "platform_charges",
    "discounts",
    "refunds",
    "cancelled_payout",
    "payout_pct",
  ];
  for (const key of keys) {
    const card = host.querySelector(`[data-card=${key}]`);
    expect(card, key).toBeTruthy();
    expect(card?.querySelector(".card-hit"), key).toBeNull();
    expect(card?.className, key).not.toContain("sel");
    expect(card?.getAttribute("role"), key).not.toBe("button");
    expect(card?.getAttribute("aria-pressed"), key).toBeNull();
    const roles = [...(card?.querySelectorAll('[role="button"], button') ?? [])].filter(
      (el) => !el.classList.contains("i"),
    );
    expect(roles, key).toEqual([]);
    act(() => {
      card?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(card?.className, key).not.toContain("sel");
  }
  expect(host.querySelector("[data-card=sales]")?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/Sales/i);
});
