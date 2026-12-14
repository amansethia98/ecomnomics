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

import { estimateAxisLabelWidth } from "../overview/overview-labels";
import { adsFixture } from "./ads-fixture";
import {
  AdsFixtureScreen,
  adsBiggestDays,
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

it("builds the biggest spend days and their shares from the same days as the cards", () => {
  // Zomato's earlier period has gaps, so with compare on the cards use fewer days than the range.
  const fixture = { zomatoGapBack: [62, 65, 70, 75, 80] };
  const host = render(
    <AdsFixtureScreen fixture={fixture} initial={{ preset: "last_90", compare: "on" }} />,
  );
  const money = host.querySelector("[data-testid='ads-money'] [data-plat='zomato']");
  const sub = money?.querySelector(".top .sh")?.textContent ?? "";
  const cardDays = Number(/(\d+) days/.exec(sub)?.[1]);
  expect(cardDays).toBeGreaterThan(0);
  expect(cardDays).toBeLessThan(90);
  expect(money?.querySelector(".sublab")?.textContent).toContain("of " + cardDays);
  const rows = [...(money?.querySelectorAll("[data-testid='ads-biggest-days'] .ch-row") ?? [])];
  expect(rows.length).toBe(6);
  const shares = rows.map((row) =>
    Number(/(\d+)%/.exec(row.querySelector(".p")?.textContent ?? "")?.[1]),
  );
  expect(shares.every((value) => Number.isFinite(value))).toBe(true);
  const total = shares.reduce((sum, value) => sum + value, 0);
  expect(Math.abs(total - 100)).toBeLessThanOrEqual(2);
  for (const value of shares) expect(value).toBeLessThanOrEqual(100);
  const plain = host.querySelector("[data-testid='ads-plain']")?.textContent ?? "";
  const sentence = Number(/biggest spend days[^.]*?made (\d+)% of the spend/.exec(plain)?.[1]);
  expect(sentence).toBeLessThanOrEqual(100);
  // Helper: only the given days count.
  const data = adsFixture(fixture);
  const all = adsBiggestDays(data.ads.days, "2026-01-01", data.asOf);
  const some = adsBiggestDays(data.ads.days, "2026-01-01", data.asOf, [data.asOf]);
  expect(all.length).toBeGreaterThan(1);
  expect(some.map((row) => row.date)).toEqual([data.asOf]);
});

it("picks the card (i) texts by the app filter", () => {
  const info = (host: HTMLElement, key: string) => {
    const trigger = host
      .querySelector("[data-card='" + key + "']")
      ?.querySelector<HTMLElement>("[aria-label^='About ']");
    if (!trigger) return "";
    act(() => trigger.focus());
    const text = document.querySelector("[role='tooltip']")?.textContent ?? "";
    act(() => trigger.blur());
    return text;
  };
  const both = render(<AdsFixtureScreen fixture={{}} initial={{ preset: "last_30" }} />);
  expect(info(both, "orders")).toContain("Zomato and Swiggy ad-click ads added together");
  act(() => root?.unmount());
  document.body.replaceChildren();
  const swiggy = render(
    <AdsFixtureScreen
      fixture={{ platforms: ["swiggy"], swiggyLag: 0 }}
      initial={{ preset: "last_30" }}
    />,
  );
  expect(info(swiggy, "sales")).toContain("Swiggy says came from your ad-click ads");
  expect(info(swiggy, "return")).not.toContain("Zomato");
  expect(info(swiggy, "orders")).toBe("Orders Swiggy credits to its ad-click ads.");
  expect(swiggy.querySelector("[data-card='sales']")?.textContent).not.toContain("Zomato");
});

it("shows Not available after the no-campaign-names line and an (i) on each Swiggy ad-type row", () => {
  const host = render(
    <AdsFixtureScreen
      fixture={{ swiggyLag: 0, swiggyPaidLag: 2 }}
      initial={{ preset: "last_30" }}
    />,
  );
  expect(
    host.querySelector("[data-testid='ads-money'] [data-plat='zomato'] .ch-split-nyi")?.textContent,
  ).toMatch(/not split further\. Not available$/);
  const types = [...host.querySelectorAll("[data-testid='ads-swiggy-types'] [data-type]")].filter(
    (row) => row.getAttribute("data-type") !== "rest",
  );
  expect(types.length).toBeGreaterThan(0);
  for (const row of types) expect(row.querySelector(".l [aria-label^='About ']")).not.toBeNull();
});

it("keeps both Swiggy money spots on every chosen day when earlier days are missing", () => {
  // Gaps in the earlier period only shorten the comparison; the chosen dates are never cut.
  const fixture = {
    swiggyLag: 0,
    swiggyPaidLag: 2,
    gapBack: Array.from({ length: 30 }, (_, i) => 150 + i),
  };
  const on = render(
    <AdsFixtureScreen fixture={fixture} initial={{ preset: "last_90", compare: "on" }} />,
  );
  const zDays = Number(
    /(\d+) days/.exec(
      on.querySelector("[data-testid='ads-money'] [data-plat='zomato'] .top .sh")?.textContent ??
        "",
    )?.[1],
  );
  expect(zDays).toBe(90);
  const column = on.querySelector("[data-testid='ads-by-app'] [data-plat='swiggy']");
  const line = column?.querySelector("[data-row='charges'] .e")?.textContent ?? "";
  const money = on.querySelector("[data-testid='ads-money'] [data-plat='swiggy']");
  const moneyText = money?.textContent ?? "";
  act(() => root?.unmount());
  document.body.replaceChildren();
  const off = render(
    <AdsFixtureScreen fixture={fixture} initial={{ preset: "last_90", compare: "off" }} />,
  );
  const lineOff =
    off.querySelector("[data-testid='ads-by-app'] [data-plat='swiggy'] [data-row='charges'] .e")
      ?.textContent ?? "";
  const moneyOff =
    off.querySelector("[data-testid='ads-money'] [data-plat='swiggy']")?.textContent ?? "";
  // Compare on or off, the confirmed line and the type split cover the same days.
  const firstDate = (text: string) => /(\d+ \w{3})/.exec(text)?.[1] ?? "";
  expect(line).toMatch(/confirmed for /);
  expect(line).toBe(lineOff);
  expect(firstDate(moneyText)).not.toBe("");
  expect(firstDate(moneyText)).toBe(firstDate(moneyOff));
});

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Each Daily date label against the bar for the same day: the label's centre (from its x and
 * anchor) minus the bar's centre. jsdom has no layout, so a start- or end-anchored label's
 * centre is estimated from its text width.
 */
function labelOffsets(host: HTMLElement) {
  const svg = [...host.querySelectorAll("svg")].find((item) => item.querySelector("[data-column]"));
  const cols = [...(svg?.querySelectorAll("[data-column]") ?? [])];
  const labels = [...(svg?.querySelectorAll("text.ax") ?? [])].filter(
    (t) => Number(t.getAttribute("y")) === 238,
  );
  return labels.map((label) => {
    const text = (label.textContent ?? "").trim();
    const m = /^(\d+)(?: (\w{3}))?/.exec(text);
    const dayNum = Number(m?.[1]);
    const mon = m?.[2];
    const same = cols.filter(
      (c) => Number((c.getAttribute("data-column") ?? "").slice(8)) === dayNum,
    );
    const col =
      same.find(
        (c) => !mon || MON3[Number((c.getAttribute("data-column") ?? "").slice(5, 7)) - 1] === mon,
      ) ?? same[0];
    const rects = [...(col?.querySelectorAll("rect") ?? [])];
    const left = Math.min(...rects.map((r) => Number(r.getAttribute("x"))));
    const right = Math.max(
      ...rects.map((r) => Number(r.getAttribute("x")) + Number(r.getAttribute("width"))),
    );
    const centre = (left + right) / 2;
    const x = Number(label.getAttribute("x"));
    const anchor = label.getAttribute("text-anchor");
    const width = estimateAxisLabelWidth({ primary: text, secondary: null });
    const mid = anchor === "start" ? x + width / 2 : anchor === "end" ? x - width / 2 : x;
    return { text, anchor, offset: mid - centre, hasBar: rects.length > 0 };
  });
}

it("centres every Daily date label on its own bar (Ads Last 30)", () => {
  const host = render(<AdsFixtureScreen fixture={{}} initial={{ preset: "last_30" }} />);
  const rows = labelOffsets(host);
  expect(rows.length).toBeGreaterThan(3);
  for (const row of rows) {
    expect(row.hasBar, row.text).toBe(true);
    expect(row.anchor, row.text).toBe("middle");
    expect(Math.abs(row.offset), row.text + " offset " + row.offset).toBeLessThanOrEqual(1);
  }
});

it("keeps the Ads by app subtitle on the full range when earlier days are missing", () => {
  // Gaps in the earlier period only shorten the comparison; the chosen dates are never cut.
  const fixture = {
    swiggyLag: 0,
    swiggyPaidLag: 2,
    gapBack: Array.from({ length: 30 }, (_, i) => 150 + i),
  };
  const subOf = (host: HTMLElement) =>
    (host.querySelector("[data-testid='ads-by-app'] .ps")?.textContent ?? "").replace(
      "Same days as the cards · ",
      "",
    );
  const on = render(
    <AdsFixtureScreen fixture={fixture} initial={{ preset: "last_90", compare: "on" }} />,
  );
  const onSub = subOf(on);
  const notes = [...on.querySelectorAll("[data-testid='ads-by-app'] [data-plat] .top .sh")].map(
    (e) => e.textContent ?? "",
  );
  act(() => root?.unmount());
  document.body.replaceChildren();
  const off = render(
    <AdsFixtureScreen fixture={fixture} initial={{ preset: "last_90", compare: "off" }} />,
  );
  const offSub = subOf(off);
  // Compare on no longer drops the start: the subtitle matches the full range.
  const startOf = (range: string) => range.split(" – ")[0] ?? "";
  expect(startOf(onSub)).toBe(startOf(offSub));
  // The columns' notes end on the subtitle's last day.
  const endDay = (onSub.split(" – ").at(-1) ?? "?").replace(/ \d{4}$/, "");
  expect(notes.length).toBeGreaterThan(0);
  expect(notes.some((note) => note.includes("to " + endDay))).toBe(true);
});

it("names the compared days for one app even when it has every chosen day", () => {
  const host = render(
    <AdsFixtureScreen
      fixture={{ platforms: ["zomato"] }}
      initial={{ preset: "last_30", compare: "on" }}
    />,
  );
  const text = (host.textContent ?? "").replace(/\s+/g, " ");
  expect(text).toMatch(/Changes compare Zomato [^.]+ with [^.]+\./);
});
