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

import { adsFixture } from "./ads-fixture";
import {
  AdsFixtureScreen,
  adsChartPoints,
  adsGstCheck,
  adsShownGrain,
  timesText,
} from "./ads-screen";
import "../owner.css";
import "../owner-dash.css";

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-ads") {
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

const pressed = (host: HTMLElement) =>
  [...host.querySelectorAll("[data-testid='ads-trend'] .seg button")]
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);

it("shows the four cards with their second lines and every panel", () => {
  const host = render(
    <AdsFixtureScreen fixture={{ outlets: 1, swiggyLag: 0 }} initial={{ preset: "last_30" }} />,
  );
  const text = host.textContent ?? "";
  for (const label of [
    "Ad Spend (Zomato)",
    "Sales from Ads",
    "Return on Ads (Zomato)",
    "Orders from Ads",
    "Ads Trend",
    "Ads by app",
    "From ad view to order",
    "Where the ad money goes",
    "In plain words:",
  ]) {
    expect(text).toContain(label);
  }
  expect(host.querySelectorAll("[data-card]").length).toBe(4);
  expect(host.querySelector("[data-card='spend'] .sub")?.textContent).toMatch(
    /^Before GST · Swiggy/,
  );
  expect(host.querySelector("[data-card='return'] .v")?.textContent).toMatch(/^[0-9]+\.[0-9]{2}×$/);
  expect(host.querySelector("[data-card='sales'] .sub")?.textContent).toMatch(/^incl\. Swiggy ₹/);
  expect(host.querySelector("[data-card='orders'] .sub")?.textContent).toMatch(
    /^Zomato [0-9,]+ · Swiggy [0-9,]+$/,
  );
  // Zomato's payout weeks are spend × 1.18 in the fixture, so the check passes.
  expect(text).toMatch(/each matches within ₹0\.01/);
});

it("picks Daily up to 31 days and Weekly beyond, and keeps a picked grain unless Daily is not offered", () => {
  expect(adsShownGrain(null, 7)).toBe("day");
  expect(adsShownGrain(null, 31)).toBe("day");
  expect(adsShownGrain(null, 32)).toBe("week");
  expect(adsShownGrain("week", 7)).toBe("week");
  expect(adsShownGrain("month", 30)).toBe("month");
  expect(adsShownGrain("day", 90)).toBe("week");
  const host = render(<AdsFixtureScreen fixture={{}} initial={{ preset: "last_90" }} />);
  expect(pressed(host)).toEqual(["Weekly"]);
  const daily = [...host.querySelectorAll("[data-testid='ads-trend'] .seg button")].find(
    (button) => button.textContent === "Daily",
  ) as HTMLButtonElement | undefined;
  expect(daily?.disabled).toBe(true);
});

it("opens a card's chart and keeps it in the URL; spend and return name Swiggy as Not in yet", () => {
  const host = render(<AdsFixtureScreen fixture={{}} initial={{ preset: "last_30" }} />);
  expect(pressed(host)).toEqual(["Daily"]);
  expect(host.querySelector("[data-testid='ads-trend']")?.textContent).toContain("Not in yet");
  act(() => {
    (host.querySelector("[data-card='return'] .card-hit") as HTMLButtonElement).click();
  });
  expect(window.location.search).toBe("?card=return");
  expect(host.querySelector("[data-testid='ads-trend'] .ps")?.textContent).toContain(
    "Return on Ads (Zomato)",
  );
  expect(host.querySelector("[data-testid='ads-chart-note']")?.textContent).toContain(
    "never averaged",
  );
  act(() => {
    (host.querySelector("[data-card='sales'] .card-hit") as HTMLButtonElement).click();
  });
  expect(window.location.search).toBe("?card=sales");
  expect(host.querySelector("[data-testid='ads-trend']")?.textContent).not.toContain("Not in yet");
});

it("drops the app names when Zomato is the one app", () => {
  const host = render(
    <AdsFixtureScreen fixture={{ platforms: ["zomato"] }} initial={{ preset: "last_30" }} />,
  );
  expect(host.querySelector("[data-card='spend'] .t")?.textContent).toBe("Ad Spend");
  expect(host.querySelector("[data-card='spend'] .sub")?.textContent).toMatch(/^With GST ₹/);
  expect(host.querySelector("[data-plat='swiggy']")).toBeNull();
  expect(host.querySelector("[data-testid='ads-trend']")?.textContent).not.toContain("Not in yet");
});

it("shows Swiggy's spend as Not in yet with the confirmed amount, and no spend chart", () => {
  const host = render(
    <AdsFixtureScreen
      fixture={{ platforms: ["swiggy"], swiggyLag: 0 }}
      initial={{ preset: "last_30" }}
    />,
  );
  expect(host.querySelector("[data-card='spend'] .t")?.textContent).toBe("Ad Spend (Swiggy)");
  expect(host.querySelector("[data-card='spend'] .v")?.textContent).toBe("Not in yet");
  expect(host.querySelector("[data-card='spend'] .sub")?.textContent).toMatch(
    /^₹[0-9,]+ confirmed /,
  );
  expect(host.querySelector("[data-testid='ads-chart-empty']")).not.toBeNull();
});

it("names Swiggy when its reports stop before the range", () => {
  const host = render(
    <AdsFixtureScreen fixture={{ swiggyLag: 12 }} initial={{ preset: "last_7" }} />,
  );
  expect(host.querySelector("[data-testid='ads-plain']")?.textContent).toMatch(
    /Zomato only, because Swiggy has no days after /,
  );
  expect(host.querySelector("[data-card='spend'] .sub")?.textContent).toBe(
    "Before GST · no Swiggy days",
  );
});

it("renders 3 outlets and impression ads", () => {
  const host = render(
    <AdsFixtureScreen
      fixture={{ outlets: 3, swiggyLag: 0, impressionAds: true }}
      initial={{ preset: "last_30" }}
    />,
  );
  expect(host.textContent).toContain("3 outlets");
  expect(host.querySelector("[data-row='cba'] .v")?.textContent).toMatch(/orders$/);
});

it("charts a return from each day's own sales and spend, with a gap where Zomato has no figure", () => {
  const data = adsFixture({});
  const days = data.ads.days.filter((row) => row.app === "zomato").slice(-3);
  const first = days[0];
  if (!first) throw new Error("no days");
  const withGap = [{ ...first, spend: null }, ...days.slice(1)];
  const points = adsChartPoints({
    days: withGap,
    apps: ["zomato"],
    card: "return",
    from: first.date,
    toInclusive: days.at(-1)?.date ?? first.date,
  });
  expect(points).toHaveLength(2);
  const second = days[1];
  expect(points[0]?.zomato?.salesPaise).toBe(second?.adSales);
  expect(points[0]?.zomato?.orders).toBe(second?.spend);
  expect(timesText(4)).toBe("4.00×");
  expect(adsGstCheck(data.ads.weeks, data.ads.days).matching).toBeGreaterThan(0);
});
