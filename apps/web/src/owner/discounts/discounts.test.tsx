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

import { discountsFixture } from "./discounts-fixture";
import { DiscountsFixtureScreen, discountsChartPoints, offerKind } from "./discounts-screen";
import "../owner.css";
import "../owner-dash.css";

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-discounts") {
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

it("shows the four cards with a second line, the by-app panel and where the discounts go", () => {
  const host = render(
    <DiscountsFixtureScreen
      fixture={{ outlets: 1, swiggyLag: 0 }}
      initial={{ preset: "last_30" }}
    />,
  );
  const text = host.textContent ?? "";
  for (const label of [
    "Total Discounts",
    "Discounts per ₹100 of order value",
    "Orders with a Discount",
    "Avg Discount / Order",
    "Discounts by app",
    "Where the discounts go",
  ]) {
    expect(text).toContain(label);
  }
  expect(host.querySelectorAll("[data-card]").length).toBe(4);
  expect(host.querySelector("[data-card='discounts'] .sub")?.textContent).toMatch(
    /^on ₹[0-9,]+ of Sales$/,
  );
  expect(host.querySelector("[data-card='per100'] .sub")?.textContent).toMatch(
    /^Zomato ₹[0-9]+\.[0-9]{2} · Swiggy ₹[0-9]+\.[0-9]{2}$/,
  );
  expect(host.querySelector("[data-card='orders'] .sub")?.textContent).toMatch(
    /^[0-9,]+ of [0-9,]+ orders$/,
  );
  expect(host.querySelector("[data-card='per100'] .v")?.textContent).toMatch(/^₹[0-9]+\.[0-9]{2}$/);
  // Swiggy's offers are not available; Zomato names its offers.
  expect(host.querySelector("[data-offers='none']")?.textContent).toContain("Not available");
  expect(host.querySelector("[data-offers='weeks'] [data-kind='smart']")).not.toBeNull();
  expect(text).toContain("In plain words:");
  expect(text).not.toMatch(/not a discount %|crore|lakh/i);
});

it("works out card 2 from the summed parts (discounts over order value before discounts)", () => {
  const data = discountsFixture({ outlets: 1, swiggyLag: 0 });
  const host = render(<DiscountsFixtureScreen fixture={{ outlets: 1, swiggyLag: 0 }} />);
  const from = data.discounts.from;
  const to = data.discounts.toInclusive;
  let disc = 0;
  let base = 0;
  for (const day of data.discounts.days) {
    if (day.date < from || day.date > to || day.discount == null || day.orderValue == null)
      continue;
    disc += day.discount;
    base += day.orderValue;
  }
  expect(host.querySelector("[data-card='per100'] .v")?.textContent).toBe(
    "₹" + ((disc / base) * 100).toFixed(2),
  );
});

it("lists the biggest 5 offers, then the rest, and opens the full list", () => {
  const host = render(
    <DiscountsFixtureScreen
      fixture={{ outlets: 1, swiggyLag: 0 }}
      initial={{ preset: "last_30" }}
    />,
  );
  const list = host.querySelector("[data-testid='discounts-offer-list']");
  expect(list?.querySelectorAll("[data-offer]").length).toBe(6);
  expect(list?.textContent).toMatch(/All other offers \(4\)/);
  expect(list?.textContent).toContain("off their order value");
  const more = host.querySelector<HTMLButtonElement>(".ch-more");
  expect(more?.textContent).toBe("Show all offers (9)");
  act(() => more?.click());
  expect(host.querySelectorAll("[data-testid='discounts-offer-list'] [data-offer]").length).toBe(9);
});

it("shows only the offer split, with the whole-week note, when no payout week fits the range", () => {
  const host = render(<DiscountsFixtureScreen fixture={{ outlets: 1, swiggyLag: 0 }} />);
  const zomato = host.querySelector("[data-testid='discounts-offers'] [data-plat='zomato']");
  // Last 7 days rarely holds a whole Mon–Sun week with the offer files 4 days behind.
  if (zomato?.getAttribute("data-offers") === "split") {
    expect(zomato.textContent).toMatch(
      /No whole week fits inside .*, so only the split is shown\./,
    );
    expect(zomato.textContent).toMatch(/Days .* are not in yet\./);
  } else {
    expect(zomato?.getAttribute("data-offers")).toBe("weeks");
  }
});

it("picks the chart from the cards: columns for Total Discounts, lines for the others", () => {
  const host = render(<DiscountsFixtureScreen fixture={{ outlets: 1, swiggyLag: 11 }} />);
  const chart = () => host.querySelector("[data-testid='discounts-trend']");
  expect(chart()?.querySelectorAll("[data-col]").length).toBeGreaterThan(0);
  expect(chart()?.querySelectorAll("[data-cap='swiggy']").length).toBeGreaterThan(0);
  expect(chart()?.textContent).toContain("Hatched = Swiggy days not in yet");
  for (const key of ["per100", "orders", "avg"]) {
    act(() =>
      host.querySelector<HTMLButtonElement>("[data-card='" + key + "'] .card-hit")?.click(),
    );
    expect(window.location.search).toContain("card=" + key);
    expect(chart()?.querySelectorAll("[data-col]").length).toBe(0);
    // One line per app, never a Total line.
    expect(chart()?.querySelector(".leg")?.textContent ?? "").not.toContain("Total");
  }
});

it("shows only Zomato when it is the one app, and names Swiggy when its reports stop before the range", () => {
  let host = render(<DiscountsFixtureScreen fixture={{ outlets: 1, platforms: ["zomato"] }} />);
  expect(host.querySelector("[data-plat='swiggy']")).toBeNull();
  expect(host.querySelector("[data-card='per100'] .sub")?.textContent).toMatch(
    /^Zomato ₹[0-9]+\.[0-9]{2}$/,
  );
  act(() => root?.unmount());
  document.body.replaceChildren();
  host = render(<DiscountsFixtureScreen fixture={{ outlets: 1, swiggyLag: 20 }} />);
  const swiggy = host.querySelector("[data-testid='discounts-by-app'] [data-plat='swiggy']");
  expect(swiggy?.textContent).toMatch(/Nothing in this range yet\. Swiggy's newest day is/);
});

it("renders 3 and 25 outlets, and names an outlet with no offer file", () => {
  for (const outlets of [3, 25]) {
    const host = render(
      <DiscountsFixtureScreen
        fixture={{ outlets, noOfferFile: [2] }}
        initial={{ preset: "last_30" }}
      />,
    );
    expect(host.querySelector("[data-testid='discounts-by-app']")?.textContent).toContain(
      outlets + " outlets",
    );
    expect(host.querySelector("[data-testid='discounts-offers']")?.textContent).toContain(
      "No offer file yet for Outlet 2",
    );
    act(() => root?.unmount());
    document.body.replaceChildren();
  }
});

it("charts each card from its own top and bottom, with a gap where an app has no figure", () => {
  const data = discountsFixture({ outlets: 1, swiggyLag: 3 });
  const points = discountsChartPoints({
    days: data.discounts.days,
    apps: ["zomato", "swiggy"],
    card: "per100",
    from: data.discounts.from,
    toInclusive: data.discounts.toInclusive,
  });
  const last = points.at(-1) as unknown as {
    swiggy: { missing: boolean };
    zomato: { orders: number };
  };
  expect(last.swiggy.missing).toBe(true);
  expect(last.zomato.orders).toBeGreaterThan(0);
  expect(offerKind({ name: "SmartPromos X", noOffer: false } as never)).toBe("smart");
  expect(offerKind({ name: "X", noOffer: false } as never)).toBe("codes");
  expect(offerKind({ name: "No offer", noOffer: true } as never)).toBe("none");
});
