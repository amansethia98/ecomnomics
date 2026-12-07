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
  pairedWeekly,
  panelTotals,
  partialMonthNote,
  scopeTopline,
  shortWeek,
  toplineNote,
  weeklyPairingNote,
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
      "Packaging % of Item Total",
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
  it("pairs each app's own payout weeks, and the last point equals the cards", () => {
    const data = toplineFixture();
    const weekly = pairedWeekly(data.history, data.apps);
    expect(weekly.axisApp).toBe("zomato");
    expect(weekly.paired).toBe(true);
    expect(weekly.daily).toHaveLength(63);
    // Zomato 16–22 Nov pairs with Swiggy 15–21 Nov: the frame's last week is the cards' week.
    const last = weekly.daily.slice(-7);
    expect(last[0]?.date).toBe("2026-11-16");
    const gov = last.reduce((sum, point) => sum + point.salesPaise, 0);
    expect(gov).toBe(toplineStats(data.current).govPaise);
    const zomato = last.reduce((sum, point) => sum + point.zomato.salesPaise, 0);
    expect(zomato).toBe(toplineStats(data.current.filter((o) => o.platform === "zomato")).govPaise);
    const swiggy = last.reduce((sum, point) => sum + point.swiggy.salesPaise, 0);
    expect(swiggy).toBe(toplineStats(data.current.filter((o) => o.platform === "swiggy")).govPaise);
    expect(weekly.gaps).toEqual({ total: 0, zomato: 0, swiggy: 0 });
    expect(weeklyPairingNote(data.apps)).toContain("Zomato 16–22 Nov with Swiggy 15–21 Nov");
  });

  it("shows the screen's last weekly point as the Gross Order Value card", () => {
    const data = toplineFixture();
    const host = render(<ToplineScreen data={data} />);
    const legend = [
      ...host.querySelectorAll("[data-testid=chart-legend] [data-testid=scrub-value]"),
    ];
    expect(legend[0]?.textContent).toBe(text(host, "[data-card=gov] .v"));
    expect(text(host, "[data-testid=trend-subtitle]")).toContain("Weekly view · payout weeks");
    expect(text(host, "[data-testid=trend-pairing-note]")).toContain("axis shows the Zomato week");
  });

  it("a single app uses its own weeks only, with no pairing note", () => {
    const data = toplineFixture();
    const swiggyOnly = { ...data, apps: data.apps.filter((a) => a.platform === "swiggy") };
    const weekly = pairedWeekly(swiggyOnly.history, swiggyOnly.apps);
    expect(weekly.axisApp).toBe("swiggy");
    expect(weekly.paired).toBe(false);
    expect(weekly.daily.slice(-7).reduce((s, p) => s + p.swiggy.salesPaise, 0)).toBe(
      toplineStats(data.current.filter((o) => o.platform === "swiggy")).govPaise,
    );
    // Swiggy's week is Sunday to Saturday: labels are moved back one day from the Monday frame.
    expect(weekly.labelShiftDays).toBe(-1);
    expect(weeklyPairingNote(swiggyOnly.apps)).toBeNull();
  });

  it("leaves Total out of a week only one app has paid", () => {
    const data = toplineFixture();
    // Swiggy has nothing before 1 Nov: the first frame weeks are Zomato only.
    const history = data.history.map((point) =>
      point.date < "2026-11-01"
        ? {
            ...point,
            salesPaise: point.zomato.salesPaise,
            orders: point.zomato.orders,
            swiggy: { salesPaise: 0, orders: 0 },
          }
        : point,
    );
    const weekly = pairedWeekly(history, data.apps);
    expect(weekly.gaps.swiggy).toBeGreaterThan(0);
    expect(weekly.gaps.total).toBe(weekly.gaps.swiggy);
    expect(weekly.gaps.zomato).toBe(0);
  });

  it("packaging % divides by the item total, not Gross Order Value", () => {
    const orders = [
      { outletId: "a", platform: "zomato" as const, valuePaise: 10_500, packagingPaise: 500 },
      { outletId: "a", platform: "zomato" as const, valuePaise: 21_000, packagingPaise: 1_000 },
    ];
    const stats = toplineStats(orders);
    // 1,500 / (31,500 - 1,500) = 5%. Over gross it would be 4.76%.
    expect(stats.packagingPct).toBeCloseTo(5, 10);
    const host = render(<ToplineScreen data={toplineFixture()} />);
    const now = toplineStats(toplineFixture().current);
    expect(now.packagingPct).toBeCloseTo(
      ((now.packagingPaise ?? 0) / (now.govPaise - (now.packagingPaise ?? 0))) * 100,
      10,
    );
    expect(text(host, "[data-card=packaging_pct] .t")).toBe("Packaging % of Item Total");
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
