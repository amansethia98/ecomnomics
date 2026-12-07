// @vitest-environment jsdom
import { toplineStats } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { toplineFixture } from "./topline-fixture";
import {
  panelTotals,
  partialMonthNote,
  scopeTopline,
  shortWeek,
  toplineNote,
  weeklyTrendNote,
  weeklyTrendThrough,
} from "./topline-model";
import { ToplineScreen } from "./topline-screen";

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
  document.body.innerHTML = "";
});

const text = (host: HTMLElement, selector: string) =>
  host.querySelector(selector)?.textContent?.trim() ?? "";

describe("Topline screen", () => {
  it("shows the eight cards with Gross Order Value first, pooled from delivered orders", () => {
    const data = toplineFixture();
    const host = render(<ToplineScreen data={data} showSidebar />);
    const labels = [...host.querySelectorAll(".card .t")].map((node) => node.textContent);
    expect(labels).toEqual([
      "Gross Order Value",
      "Total Orders",
      "Average Order Value",
      "Max Order Value",
      "Min Order Value",
      "Median Order Value",
      "Total Packaging Charge",
      "Packaging / Order Value",
    ]);
    const stats = toplineStats(data.current);
    expect(text(host, "[data-card=orders] .v")).toBe(stats.orders.toLocaleString("en-IN"));
    expect(text(host, "[data-card=gov] .ch")).toContain("vs last week");
    expect(host.querySelector(".side .it.on")?.textContent).toBe("Topline");
    expect(text(host, "[data-testid=topline-note]")).toContain("item total plus packaging");
  });

  it("leaves packaging cards empty, never 0, when some packaging is not stored yet", () => {
    const host = render(<ToplineScreen data={toplineFixture({ packagingUnset: true })} />);
    expect(text(host, "[data-card=packaging]")).toContain("Packaging not in yet");
    expect(text(host, "[data-card=packaging_pct]")).toContain("Packaging not in yet");
    expect(text(host, "[data-card=packaging] .v")).toBe("");
  });

  it("shows — for AOV, max, min and median when the paid week has no delivered orders", () => {
    const host = render(<ToplineScreen data={toplineFixture({ zeroOrders: true })} />);
    expect(text(host, "[data-card=gov] .v")).toBe("₹0");
    expect(text(host, "[data-card=orders] .v")).toBe("0");
    for (const key of ["aov", "max", "min", "median", "packaging", "packaging_pct"]) {
      expect(text(host, `[data-card=${key}] .v`)).toBe("—");
    }
  });

  it("says the first payout is not in yet when no week is paid", () => {
    const host = render(<ToplineScreen data={toplineFixture({ noPaid: true })} />);
    expect(text(host, "[data-card=gov]")).toContain("First payout not in yet");
    expect(host.querySelector("[data-testid=trend-empty]")).not.toBeNull();
  });

  it("marks Swiggy not in yet and pools Zomato alone", () => {
    const data = toplineFixture({ swiggyNotIn: true });
    const host = render(<ToplineScreen data={data} />);
    expect(text(host, "[data-platform=swiggy]")).toContain("First payout not in yet");
    expect(text(host, "[data-testid=topline-note]")).toContain(
      "Swiggy’s first payout is not in yet",
    );
    expect(data.current.every((order) => order.platform === "zomato")).toBe(true);
  });

  it("hides every change line with compare off", () => {
    const host = render(<ToplineScreen data={toplineFixture()} compareDefault="off" />);
    expect(host.querySelectorAll(".card .ch")).toHaveLength(0);
    expect(host.querySelector("[data-compare-chip]")).toBeNull();
  });

  it("offers Weekly and Monthly only, and says when the month is partial", () => {
    const host = render(<ToplineScreen data={toplineFixture()} />);
    const grains = [...host.querySelectorAll(".tools .seg:not(.big) button")].map(
      (b) => b.textContent,
    );
    expect(grains).toEqual(["Weekly", "Monthly"]);
    expect(text(host, "[data-testid=trend-subtitle]")).toContain("Weekly view");
    const monthly = [...host.querySelectorAll("button")].find((b) => b.textContent === "Monthly");
    act(() => monthly?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(text(host, "[data-testid=trend-subtitle]")).toContain("Nov is partial (paid to 22 Nov)");
  });

  it("turns the Outlet switcher off for one outlet and on for three", () => {
    const one = render(<ToplineScreen data={toplineFixture()} />);
    const outlet = [...one.querySelectorAll("button")].find((b) => b.textContent === "Outlet");
    expect(outlet?.hasAttribute("disabled")).toBe(true);
    act(() => root?.unmount());
    const three = render(<ToplineScreen data={toplineFixture({ outlets: 3 })} />);
    const enabled = [...three.querySelectorAll("button")].find((b) => b.textContent === "Outlet");
    expect(enabled?.hasAttribute("disabled")).toBe(false);
  });

  it("shows mealtime and bill-size panels with their own 7 dates; a missing key is —, a real zero is 0", () => {
    const data = toplineFixture();
    if (data.mealtime) {
      for (const row of Object.values(data.mealtime.byOutlet)) row.snacks_orders = null;
    }
    const host = render(<ToplineScreen data={data} />);
    expect(text(host, "[data-testid=mealtime] .ps")).toBe("Zomato · last 7 days, 25 Nov – 1 Dec");
    expect(text(host, "[data-testid=bill-size] .ps")).toBe("Swiggy · last 7 days, 25 Nov – 1 Dec");
    const rows = [...host.querySelectorAll("[data-testid=mealtime] .hb b")].map(
      (b) => b.textContent,
    );
    expect(rows).toEqual(["0", "68", "—", "139", "0"]);
  });
});

it("keeps the Platform choice after a live answer narrows to one app", () => {
  const data = toplineFixture();
  const zomatoOnly = { ...data, apps: data.apps.filter((app) => app.platform === "zomato") };
  const host = render(<ToplineScreen data={zomatoOnly} />);
  const filters = host.querySelector("[data-testid=filters-btn]");
  act(() => filters?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host.querySelector("#topline-filters")?.textContent).toContain("Platform");
});

it("keeps the figures on screen while the outlet picker is cleared", () => {
  const host = render(<ToplineScreen data={toplineFixture({ outlets: 2 })} />);
  const before = host.querySelector("[data-card=gov] .v")?.textContent;
  const open = host.querySelector("[data-testid=outlet-picker-btn]");
  act(() => open?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const clear = [...host.querySelectorAll("[data-testid=outlet-picker-menu] button")].find(
    (button) => button.textContent === "Clear",
  );
  expect(clear).toBeTruthy();
  act(() => clear?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host.querySelector("[data-card=gov] .v")?.textContent).toBe(before);
});

describe("Topline model", () => {
  it("ends the Weekly trend at the last full Mon–Sun week every app has paid", () => {
    const week = (from: string, toInclusive: string) => ({ from, toInclusive });
    const apps = [
      {
        platform: "zomato" as const,
        latestPaidWeek: week("2026-11-23", "2026-11-29"),
        previousPaidWeek: null,
        pendingWeek: null,
      },
      {
        platform: "swiggy" as const,
        latestPaidWeek: week("2026-11-22", "2026-11-28"),
        previousPaidWeek: null,
        pendingWeek: null,
      },
    ];
    expect(weeklyTrendThrough(apps as never, "2026-11-29")).toBe("2026-11-22");
    expect(weeklyTrendThrough(apps.slice(0, 1) as never, "2026-11-29")).toBe("2026-11-29");
    expect(weeklyTrendNote("2026-11-22", "2026-11-29")).toContain("to 22 Nov");
    expect(weeklyTrendNote("2026-11-29", "2026-11-29")).toBeNull();
  });

  it("scopes orders and trend points to one platform and some outlets", () => {
    const data = toplineFixture({ outlets: 3 });
    const zomato = scopeTopline(data, { platform: "zomato", outletIds: null });
    expect(zomato.current.every((order) => order.platform === "zomato")).toBe(true);
    expect(zomato.history[0]?.swiggy.orders).toBe(0);
    const first = data.outlets[0]?.id ?? "";
    const one = scopeTopline(data, { platform: "all", outletIds: [first] });
    expect(one.current.every((order) => order.outletId === first)).toBe(true);
    expect(one.history[0]?.orders).toBe(data.history[0]?.outlets?.[first]?.orders);
  });

  it("uses an even count's two middle orders for the median", () => {
    const even = toplineFixture({ even: true });
    expect(even.current.length % 2).toBe(0);
    const odd = toplineFixture();
    expect(odd.current.length % 2).toBe(1);
  });

  it("formats weeks, the partial month and the note", () => {
    expect(shortWeek({ from: "2026-11-16", toInclusive: "2026-11-22" })).toBe("16–22 Nov");
    expect(shortWeek({ from: "2026-11-30", toInclusive: "2026-12-06" })).toBe("30 Nov – 6 Dec");
    expect(partialMonthNote("2026-11-30")).toBeNull();
    const note = toplineNote(toplineFixture().apps, false);
    expect(note).toContain("Zomato’s week is 16–22 Nov and Swiggy’s 15–21 Nov");
    expect(note).toContain("Date presets don’t apply here");
  });

  it("adds panel counts across selected outlets only", () => {
    const panel = {
      platform: "zomato" as const,
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      byOutlet: {
        a: { lunch_orders: 3, dinner_orders: null },
        b: { lunch_orders: 2, dinner_orders: null },
      },
    };
    expect(panelTotals(panel, ["lunch_orders", "dinner_orders"], ["a"])).toEqual({
      lunch_orders: 3,
      dinner_orders: null,
    });
  });
});
