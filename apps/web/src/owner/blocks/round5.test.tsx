// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce(
        (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
        "",
      ),
  }),
}));

import { FIXTURE_TODAY, fixtureSource } from "./fixture-source";
import { metricValue } from "./fixtures";
import { PlatformCompare } from "./platform-compare";
import { Sparkline } from "./sparkline";
import { WeekTable } from "./week-table";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}
function phone(matches: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
async function series(platform: string, grain: string, from = "2026-01-05") {
  return fixtureSource().read(new URLSearchParams({ platform, from, to: "2026-01-19", grain }));
}
async function table(grain: string, from?: string) {
  const all = await series("all", grain, from);
  return {
    all,
    split: {
      zomato: (await series("zomato", grain, from)).series ?? undefined,
      swiggy: (await series("swiggy", grain, from)).series ?? undefined,
    },
  };
}

describe("round 5 · settled rows end with one quiet label", () => {
  it("desktop: the cells after the cut-off are the table's one empty-cell dash, with the reason", async () => {
    phone(false);
    const { all, split } = await table("day");
    const host = render(
      <WeekTable
        rows={[{ key: "payout_pct", label: "Payout %" }]}
        series={all.series ?? []}
        platform="all"
        split={split}
        today={FIXTURE_TODAY}
        hourIst={12}
        grain="day"
      />,
    );
    // Round 7: one empty-cell style everywhere, so the settled tail is dashes too (no blank band).
    expect(host.querySelector("[data-line='payout_pct:swiggy'] [data-trailing-gap]")).toBeNull();
    const dashes = [
      ...host.querySelectorAll("[data-line='payout_pct:swiggy'] .owner-dash-reason"),
    ].filter((dash) => dash.getAttribute("aria-label")?.includes("Settled up to 9 Jan"));
    expect(dashes.length).toBeGreaterThan(1);
  });

  it("phone: the card has the same single line", async () => {
    phone(true);
    const { all, split } = await table("day");
    const host = render(
      <WeekTable
        rows={[{ key: "payout_pct", label: "Payout %" }]}
        series={all.series ?? []}
        platform="all"
        split={split}
        today={FIXTURE_TODAY}
        hourIst={12}
        grain="day"
      />,
    );
    const note = host.querySelector("[data-line='payout_pct:swiggy'] [data-trailing-gap]");
    expect(note?.textContent).toBe("Settled up to 9 Jan");
  });

  it("a single empty cell keeps its dash, and order rows never get the label", async () => {
    phone(false);
    const { all, split } = await table("day");
    const host = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={all.series ?? []}
        platform="all"
        split={split}
        today={FIXTURE_TODAY}
        hourIst={12}
        grain="day"
      />,
    );
    expect(host.querySelector("[data-trailing-gap]")).toBeNull();
  });
});

describe("round 5 · platform comparison says 'No data yet'", () => {
  it("a missing value is small grey text with the reason behind it", () => {
    const host = render(
      <PlatformCompare
        title="Platform comparison"
        byPlatform={{
          zomato: [metricValue("ad_spend_paise", "zomato", "paise", "sum", 10_000)],
          swiggy: [
            metricValue("ad_spend_paise", "swiggy", "paise", "sum", null, {
              status: "not_available",
            }),
          ],
        }}
        platforms={["zomato", "swiggy"]}
        share={{ key: "ad_spend_paise", label: "Ads" }}
        metrics={[{ key: "ad_spend_paise", label: "Ad spend" }]}
      />,
    );
    const cell = host.querySelector(
      "[data-platform-card='swiggy'] [data-metric='ad_spend_paise'] dd",
    );
    expect(cell?.textContent).toBe("No data yet");
    expect(cell?.querySelector(".owner-dash-text")).not.toBeNull();
    expect(cell?.textContent).not.toContain("—");
  });
});

describe("round 5 · few columns, sparkline and text size", () => {
  it("caps column width with few periods, and not with many", async () => {
    phone(false);
    const weekly = await table("week_mon_sun", "2025-12-22");
    const few = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={weekly.all.series ?? []}
        platform="all"
        split={weekly.split}
        today={FIXTURE_TODAY}
        grain="week_mon_sun"
      />,
    );
    const fewTable = few.querySelector("table");
    expect(fewTable?.getAttribute("data-few")).toBe("true");
    expect(fewTable?.className).not.toContain("w-full");
    const daily = await table("day", "2025-12-22");
    const many = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={daily.all.series ?? []}
        platform="all"
        split={daily.split}
        today={FIXTURE_TODAY}
        grain="day"
      />,
    );
    expect(many.querySelector("table")?.getAttribute("data-few")).toBe("false");
  });

  it("hides the sparkline (and the Trend column) under 4 points", async () => {
    expect(render(<Sparkline label="t" points={[1, 2, 3]} />).querySelector("svg")).toBeNull();
    expect(
      render(<Sparkline label="t" points={[1, 2, 3, 4]} />).querySelector("svg"),
    ).not.toBeNull();
    phone(false);
    const three = await table("week_mon_sun", "2026-01-05");
    const host = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={(three.all.series ?? []).slice(0, 3)}
        platform="all"
        split={three.split}
        today={FIXTURE_TODAY}
        grain="week_mon_sun"
      />,
    );
    expect(host.querySelector("svg.owner-spark")).toBeNull();
    expect(host.querySelector("th.owner-col-trend")).toBeNull();
  });

  it("table text is a step larger", async () => {
    phone(false);
    const { all, split } = await table("week_mon_sun", "2025-12-22");
    const host = render(
      <WeekTable
        rows={[{ key: "delivered_orders", label: "Orders" }]}
        series={all.series ?? []}
        platform="all"
        split={split}
        today={FIXTURE_TODAY}
        grain="week_mon_sun"
      />,
    );
    expect(host.querySelector("table")?.className).toContain("text-body-lg");
  });
});
