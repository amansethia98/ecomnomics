// @vitest-environment jsdom
// The per-app figure card on a phone: short names, one source line, a payout note whose dates stay
// together. Above 700 px nothing changes. Every figure is made up.
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { keepGapTogether, MetricLabel, MgSource, sourceLine, splitLabel } from "./metric-label";

let root: Root | null = null;

function phone(on: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: on && query === "(max-width: 700px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const OVERVIEW_ZOMATO = [
  "Sales (daily report)",
  "Total Orders (daily report)",
  "Zomato Ad Spend (daily report)",
  "Platform Charges (payout)",
  "Discounts (daily report)",
  "Complaint Refunds (payout)",
  "Net Payout",
  "Payout %",
];
const OVERVIEW_SWIGGY = [
  "Sales (daily report)",
  "Total Orders (daily report)",
  "Ads Charged (payout)",
  "Platform Charges (payout)",
  "Discounts (daily report)",
  "Complaint Refunds (payout)",
  "Net Payout",
  "Payout %",
];

it("splits a name from the source it says", () => {
  expect(splitLabel("Sales (daily report)")).toEqual({ name: "Sales", source: "daily report" });
  expect(splitLabel("Ads Charged (payout)")).toEqual({ name: "Ads Charged", source: "payout" });
  expect(splitLabel("Ad Spend (daily report + payout)")).toEqual({
    name: "Ad Spend",
    source: "daily report + payout",
  });
  expect(splitLabel("Net Payout")).toEqual({ name: "Net Payout", source: null });
  // Only the three source tails are taken off; any other bracket stays.
  expect(splitLabel("Orders (made up)")).toEqual({ name: "Orders (made up)", source: null });
});

it("says in one line which figures come from the daily reports and which from the payout files", () => {
  expect(sourceLine(OVERVIEW_SWIGGY)).toBe(
    "Sales, orders and discounts from daily reports · ads, charges, refunds and payout from payout files",
  );
  expect(sourceLine(OVERVIEW_ZOMATO)).toBe(
    "Sales, orders, ad spend and discounts from daily reports · charges, refunds and payout from payout files",
  );
  expect(sourceLine(["Order Value (payout)", "Net Payout", "Payout %"])).toBe(
    "All figures are from the apps' payout files",
  );
  // Topline names no source, so it gets no line.
  expect(sourceLine(["GOV ≈", "Orders", "AOV ≈"])).toBeNull();
});

it("keeps the dates of a missing stretch together", () => {
  const host = render(<p>{keepGapTogether("₹46,001 so far · missing 2 – 12 Dec")}</p>);
  expect(host.querySelector(".nw")?.textContent).toBe("missing 2 – 12 Dec");
  expect(host.textContent).toBe("₹46,001 so far · missing 2 – 12 Dec");
  const named = render(<p>{keepGapTogether("₹1 so far · Swiggy missing 2 – 12 Dec")}</p>);
  expect(named.querySelector(".nw")?.textContent).toBe("missing 2 – 12 Dec");
  const plain = render(<p>{keepGapTogether("Estimated ≈ ₹16,506")}</p>);
  expect(plain.querySelector(".nw")).toBeNull();
});

it("shows the short name and the source line on a phone only", () => {
  phone(true);
  const host = render(
    <div>
      <MgSource labels={OVERVIEW_SWIGGY} />
      <div className="l">
        <MetricLabel label="Sales (daily report)" />
      </div>
      <div className="l">
        <MetricLabel label="Net Payout" />
      </div>
    </div>,
  );
  expect([...host.querySelectorAll(".l")].map((item) => item.textContent)).toEqual([
    "Sales",
    "Net Payout",
  ]);
  expect(host.querySelector("[data-testid=mg-source]")?.textContent).toContain(
    "from daily reports",
  );
});

it("keeps the full name and no source line above 700 px", () => {
  phone(false);
  const host = render(
    <div>
      <MgSource labels={OVERVIEW_SWIGGY} />
      <div className="l">
        <MetricLabel label="Sales (daily report)" />
      </div>
    </div>,
  );
  expect(host.querySelector(".l")?.textContent).toBe("Sales (daily report)");
  expect(host.querySelector("[data-testid=mg-source]")).toBeNull();
});
