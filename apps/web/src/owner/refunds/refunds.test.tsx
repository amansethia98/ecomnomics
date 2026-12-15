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

import { refundsFixture } from "./refunds-fixture";
import { RefundsFixtureScreen, refundsChartNote, refundsChartPoints } from "./refunds-screen";
import "../owner.css";
import "../owner-dash.css";

const bul = (h: HTMLElement) =>
  [...h.querySelectorAll("[data-callout=bullets] li")].map((l) => l.textContent);

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-refunds") {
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

it("shows the four cards, the money grid, the reasons and the kitchen panel on made-up outlets", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, swiggyLag: 0 }} />);
  const text = host.textContent ?? "";
  for (const label of [
    "Complaints",
    "Complaints % of Orders",
    "Refunded Complaints",
    "Total Orders",
  ]) {
    expect(text).toContain(label);
  }
  expect(host.querySelectorAll("[data-card]").length).toBe(4);
  expect(text).toContain("Refunds and cancelled orders in rupees");
  expect(text).toContain("What went wrong, by app");
  expect(text).toContain("Kitchen and ratings");
  expect(host.querySelectorAll("[data-money-col='both']").length).toBeGreaterThan(0);
  // Swiggy has no rating row and says so; Zomato has one.
  expect(host.querySelector("[data-plat='swiggy'] [data-kitchen='rating']")).toBeNull();
  expect(host.querySelector("[data-plat='zomato'] [data-kitchen='rating']")).not.toBeNull();
  expect(text).toContain("Swiggy's rating isn't fetched yet");
  expect(text).not.toMatch(/crore|lakh/i);
});

it("draws stacked columns with a total, hatched caps for missing Swiggy days, and 'so far' only on the newest", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, swiggyLag: 11 }} />);
  const chart = host.querySelector("[data-testid='refunds-trend']");
  expect(chart?.querySelectorAll("[data-col]").length).toBeGreaterThan(0);
  expect(chart?.querySelectorAll("[data-cap='swiggy']").length).toBeGreaterThan(0);
  expect(chart?.querySelectorAll("[data-cap='zomato']").length).toBe(0);
  expect(chart?.querySelectorAll("[data-testid='column-total']").length).toBeGreaterThan(0);
  const soFar = [...(chart?.querySelectorAll("svg text") ?? [])].filter((node) =>
    (node.textContent ?? "").includes("so far"),
  );
  expect(soFar.length).toBeLessThanOrEqual(1);
  expect(chart?.textContent).toContain("Hatched = Swiggy days not in yet");
  expect(host.querySelector("[data-testid='refunds-chart-note']")?.textContent).toMatch(
    /Swiggy sent [0-9] of 7 days for the week of/,
  );
});

it("picks the chart from the cards and keeps the pick in the address", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1 }} />);
  const pct = host.querySelector<HTMLButtonElement>("[data-card='complaints_pct'] .card-hit");
  act(() => pct?.click());
  expect(window.location.search).toContain("card=complaints_pct");
  expect(host.querySelector("[data-card='complaints_pct']")?.className).toContain("sel");
  // The % card charts lines, not columns.
  expect(host.querySelectorAll("[data-testid='refunds-trend'] [data-col]").length).toBe(0);
});

it("leaves a Zomato day with no refund split out of Refunded, and says so", () => {
  const data = refundsFixture({ outlets: 1, refundGaps: [3] });
  const gap = data.refunds.days.find((day) => day.app === "zomato" && day.refunded == null);
  expect(gap).toBeDefined();
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, refundGaps: [3] }} />);
  expect(host.querySelector("[data-plat='zomato']")?.textContent ?? "").toBeTruthy();
  expect(host.textContent).toContain("Refunded leaves out 1 day with no refund split.");
});

it("shows only Zomato when Swiggy has no days in the range, and one money column per app", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, platforms: ["zomato"] }} />);
  expect(host.querySelectorAll("[data-money-col='both']").length).toBe(0);
  expect(host.querySelector("[data-plat='swiggy']")).toBeNull();
});

it("names the missing app in the reasons panel when its reports stop before the range", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, swiggyLag: 20 }} />);
  const swiggy = host.querySelector("[data-testid='refunds-reasons'] [data-plat='swiggy']");
  expect(swiggy?.textContent).toMatch(/Nothing in this range yet\. Swiggy's newest day is/);
  expect(bul(host)).toContain(
    "Swiggy: no days in 25 Nov – 1 Dec; newest day is 11 Nov; left out of every figure",
  );
});

it("renders 3 and 25 outlets with an outlet line under each app", () => {
  for (const outlets of [3, 25]) {
    const host = render(<RefundsFixtureScreen fixture={{ outlets }} />);
    expect(host.querySelector("[data-testid='refunds-reasons']")?.textContent).toContain(
      outlets + " outlets",
    );
    act(() => root?.unmount());
    document.body.replaceChildren();
  }
});

it("writes the partial-week note from the days each app sent", () => {
  const data = refundsFixture({ outlets: 1, swiggyLag: 11 });
  const end = data.asOf;
  const points = refundsChartPoints({
    days: data.refunds.days,
    apps: ["zomato", "swiggy"],
    card: "complaints",
    from: "2026-10-12",
    toInclusive: end,
  });
  const note = refundsChartNote({
    points,
    apps: ["zomato", "swiggy"],
    grain: "week",
    latestDaily: new Map(data.refunds.latestDaily.map((item) => [item.app, item.date] as const)),
  });
  expect(note).toMatch(
    /^Swiggy sent [0-9] of 7 days for the week of [0-9]+ [A-Z][a-z]+ and none after /,
  );
  expect(note).toMatch(/The week of [0-9]+ [A-Z][a-z]+ is Zomato only, [0-9] days so far\./);
});

it("reads the % legend from the newest period only: an app with no days there shows —, never 0.00%", () => {
  const host = render(<RefundsFixtureScreen fixture={{ outlets: 1, swiggyLag: 11 }} />);
  act(() =>
    host.querySelector<HTMLButtonElement>("[data-card='complaints_pct'] .card-hit")?.click(),
  );
  const legend = host.querySelector("[data-testid='refunds-trend'] .leg")?.textContent ?? "";
  expect(legend).toMatch(/Swiggy\s*—/);
  expect(legend).not.toContain("0.00%");
  expect(host.querySelector("[data-testid='refunds-trend']")?.textContent).toContain(
    "Complaints % of Orders, newest weekly: Zomato",
  );
  expect(host.querySelector("[data-testid='refunds-trend']")?.textContent).toMatch(/Swiggy —/);
});
