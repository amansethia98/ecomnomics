// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

const linguiT = (msg: unknown, ...values: unknown[]) => {
  if (typeof msg === "string") return msg;
  if (msg && typeof msg === "object" && "message" in (msg as object)) {
    let text = String((msg as { message: string }).message);
    const vars = (msg as { values?: Record<string, unknown> }).values;
    if (vars) {
      for (const [key, value] of Object.entries(vars)) {
        text = text.replace(`{${key}}`, String(value));
      }
    }
    return text;
  }
  if (msg && typeof (msg as TemplateStringsArray).reduce === "function") {
    return (msg as TemplateStringsArray).reduce(
      (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
      "",
    );
  }
  return String(msg ?? "");
};
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: linguiT, _: linguiT }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ t: linguiT, _: linguiT }),
}));

import { compareMetricsStorageKey } from "@rakazo/contracts";
import "../owner.css";
import "../owner-dash.css";
import { compareFixture } from "./compare-fixture";
import {
  formatAbsentLabel,
  formatCompareChangePill,
  formatCompareMinutes,
  formatComparePaise,
  formatComparePer100,
  formatCompareRating,
  formatPer100ChangePill,
  formatWasLine,
  notGivenByLabel,
} from "./compare-format";
import {
  loadCompareExtras,
  resetCompareExtras,
  sanitizeExtraKeys,
  saveCompareExtras,
} from "./compare-metrics-prefs";
import { CompareFixtureScreen } from "./compare-screen";

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-compare") {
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
  window.localStorage.clear();
});

it("formats paise with Indian grouping and never shows null as ₹0", () => {
  expect(formatComparePaise(9_876_500)).toBe("₹98,765");
  expect(formatComparePaise(0)).toBe("₹0");
  expect(formatComparePaise(null)).toBe("—");
  expect(formatCompareMinutes(10.5)).toBe("10.5 min");
  expect(formatCompareRating(4.321)).toBe("4.32");
  expect(formatComparePer100(24.1)).toBe("₹24.10");
  expect(formatComparePer100(-0.25)).toBe("−₹0.25");
  expect(formatWasLine(7_844_700, "paise")).toBe("was ₹78,447");
  expect(notGivenByLabel("swiggy")).toBe("Not given by Swiggy");
  expect(formatAbsentLabel("not_given", "swiggy")).toBe("Not given by Swiggy");
});

it("builds change pills with tone and skips % when previous is missing", () => {
  const up = formatCompareChangePill({ value: 9_876_500, previous: 7_844_700 }, true);
  expect(up?.text).toContain("+25.9%");
  expect(up?.tone).toBe("good");
  const badDiscount = formatCompareChangePill({ value: 14_800, previous: 11_200 }, false);
  expect(badDiscount?.tone).toBe("bad");
  expect(formatCompareChangePill({ value: 5, previous: null }, true)).toBeNull();
  expect(formatCompareChangePill({ value: 5, previous: 1 }, null)).toBeNull();
  const per100 = formatPer100ChangePill({ value: 44.15, previous: 45.6 }, true);
  expect(per100?.text).toContain("₹1.45");
  expect(per100?.tone).toBe("bad");
});

it("remembers extras in localStorage and drops unknown keys on reset", () => {
  const key = compareMetricsStorageKey("fixture", "apps");
  saveCompareExtras("fixture", "apps", ["menu_opens", "bogus_metric", "poor_rated_orders"]);
  expect(JSON.parse(window.localStorage.getItem(key) ?? "[]")).toEqual([
    "menu_opens",
    "poor_rated_orders",
  ]);
  expect(loadCompareExtras("fixture", "apps")).toEqual(["menu_opens", "poor_rated_orders"]);
  expect(sanitizeExtraKeys("apps", ["sales", "menu_opens"])).toEqual(["menu_opens"]);
  resetCompareExtras("fixture", "apps");
  expect(loadCompareExtras("fixture", "apps")).toEqual([]);
});

it("shows the live-like Apps fixture with Zomato figures and Swiggy Not in yet", () => {
  const host = render(<CompareFixtureScreen fixture={{ outlets: 1, appsKind: "live" }} />);
  const text = host.textContent ?? "";
  expect(host.querySelector("[data-testid='owner-compare']")).not.toBeNull();
  expect(text).toContain("₹98,765");
  expect(text).toContain("+25.9%");
  expect(text).toContain("Not in yet");
  expect(text).toContain("PER ₹100 OF SALES");
  expect(text).toContain("₹24.10");
  expect(text).toContain("Menu health");
  expect(text).toContain("Not given");
  expect(host.querySelector("[data-testid='cmp-not-in-warn']")).not.toBeNull();
});

it("opens the add-metric panel, ticks a metric, and Reset clears it", () => {
  const host = render(<CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />);
  const add = host.querySelector<HTMLButtonElement>("[data-testid='cmp-add-metric']");
  expect(add).not.toBeNull();
  act(() => add?.click());
  expect(host.querySelector("[data-testid='cmp-add-panel']")).not.toBeNull();
  expect(host.textContent).toContain("Repeat customer orders");
  expect(host.textContent).toContain("Lunch orders");
  const opt = host.querySelector<HTMLButtonElement>("[data-metric='menu_opens']");
  act(() => opt?.click());
  expect(host.querySelector("[data-metric='menu_opens']")?.className).toContain("on");
  expect(window.localStorage.getItem(compareMetricsStorageKey("fixture", "apps"))).toContain(
    "menu_opens",
  );
  act(() => {
    host.querySelector<HTMLButtonElement>(".cmp-reset")?.click();
  });
  expect(loadCompareExtras("fixture", "apps")).toEqual([]);
  act(() => {
    host.querySelector<HTMLButtonElement>(".cmp-done")?.click();
  });
  expect(host.querySelector("[data-testid='cmp-add-panel']")).toBeNull();
});

it("switches to Outlets view and shows the one-outlet message", () => {
  const host = render(<CompareFixtureScreen fixture={{ outlets: 1 }} />);
  const outletsBtn = [...host.querySelectorAll("[data-testid='cmp-view'] button")].find((btn) =>
    (btn.textContent ?? "").includes("Outlets"),
  ) as HTMLButtonElement | undefined;
  act(() => outletsBtn?.click());
  expect(host.querySelector("[data-testid='cmp-outlets']")).not.toBeNull();
  expect(host.querySelector("[data-testid='cmp-one-outlet']")?.textContent).toContain(
    "You have 1 outlet",
  );
  expect(window.location.search).toContain("view=outlets");
});

it("shows a sortable outlets table with a total for 3 outlets", () => {
  const host = render(<CompareFixtureScreen fixture={{ outlets: 3, appsKind: "both" }} />);
  // Default view for 2+ outlets is Outlets
  expect(host.querySelector("[data-testid='cmp-outlets']")).not.toBeNull();
  expect(host.textContent).toContain("Outlet 1");
  expect(host.textContent).toContain("Outlet 3");
  expect(host.textContent).toContain("All 3 outlets");
  expect(host.textContent).toContain("Outlet 2");
});

it("totals added outlet metrics per app and rebuilds discount per order", () => {
  const data = compareFixture({ outlets: 3, appsKind: "both" });
  const total = data.outletsBlock.total;
  expect(total).not.toBeNull();
  if (!total) return;
  // Design example: Outlet 3 Swiggy blank; totals omit that outlet for Swiggy.
  expect(data.outletsBlock.rows[2]?.extras.repeat_customer_orders?.swiggy.value).toBeNull();
  expect(total.extras.repeat_customer_orders?.zomato.value).toBe(158);
  expect(total.extras.repeat_customer_orders?.swiggy.value).toBe(118);
  expect(total.extras.menu_opens?.zomato.value).toBe(9_150);
  expect(total.extras.menu_opens?.swiggy.value).toBe(4_250);
  expect(total.extras.poor_rated_orders?.zomato.value).toBe(3);
  expect(total.extras.poor_rated_orders?.swiggy.value).toBe(5);
  // Discount = Σ (per-order × orders) ÷ Σ orders; Outlet 3 Swiggy left out.
  expect(total.extras.discount_per_order?.zomato.value).toBe(15_240);
  expect(total.extras.discount_per_order?.swiggy.value).toBe(18_851);

  saveCompareExtras("fixture", "outlets", [
    "repeat_customer_orders",
    "menu_opens",
    "poor_rated_orders",
  ]);
  const host = render(<CompareFixtureScreen fixture={{ outlets: 3, appsKind: "both" }} />);
  const tot = host.querySelector("tr.cmp-tot");
  expect(tot?.textContent).toContain("158 · 118");
  expect(tot?.textContent).toContain("9,150 · 4,250");
  expect(tot?.textContent).toContain("3 · 5");
  expect(tot?.textContent).toMatch(/per app total/);
  expect(tot?.textContent).toContain("per outlet");
});

it("shows city under the outlet name and the tap subtitle", () => {
  const data = compareFixture({ outlets: 1, appsKind: "live" });
  expect(data.outletsBlock.rows[0]?.city).toBe("City 1");
  const host = render(
    <CompareFixtureScreen fixture={{ outlets: 1, appsKind: "live" }} />,
    "/owner-compare?view=outlets",
  );
  const name = host.querySelector("[data-testid='cmp-outlets'] .cmp-oname");
  expect(name?.textContent).toContain("Outlet 1");
  expect(name?.querySelector("small")?.textContent).toBe("City 1");
  const sub = host.querySelector("[data-testid='cmp-outlets'] .cmp-sub")?.textContent ?? "";
  expect(sub).toMatch(/Last 7 days · .+ · tap an outlet to see every tab for it/);
});

it("lists one phone metric per row and keeps the scroll hint outside the table scroller", () => {
  const narrow = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: String(query).includes("700"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  })) as typeof window.matchMedia;
  const phone = render(
    <CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />,
    "/owner-compare?view=outlets",
  );
  expect(phone.querySelector(".cmp-oblock-grid")).not.toBeNull();
  expect(getComputedStyle(phone.querySelector(".cmp-oblock-grid")!).gridTemplateColumns).not.toBe(
    "1fr 1fr",
  );
  expect(phone.querySelectorAll(".cmp-oblock-grid > div").length).toBeGreaterThanOrEqual(6);

  window.matchMedia = narrow;
  const wide = render(
    <CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />,
    "/owner-compare?view=outlets",
  );
  // Force overflow class presence by checking structure: hint lives outside the wrap.
  const wrap = wide.querySelector(".cmp-outlets-scroll");
  expect(wrap).not.toBeNull();
  expect(wrap?.querySelector(".cmp-scroll-note")).toBeNull();
});

it("marks a restated cell with an updated dot that names what changed", () => {
  const data = compareFixture({ outlets: 1, appsKind: "both", restated: true });
  const sales = data.appsBlock.dayRows.find((row) => row.key === "sales")?.zomato;
  expect(sales?.restated).toBe(true);
  expect(sales?.restatedHint).toMatch(/^Updated: Sales for .+ was restated/);
  const host = render(
    <CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both", restated: true }} />,
  );
  const dot = host.querySelector<HTMLButtonElement>(".cmp-restated");
  expect(dot?.getAttribute("aria-label")).toMatch(/^Updated: Sales for .+ was restated/);
  act(() => {
    dot?.focus();
  });
  expect(host.querySelector(".cmp-restated-tip")?.textContent).toMatch(
    /^Updated: Sales for .+ was restated/,
  );
});

it("Zomato-only filter subtitle does not say same days for both apps", () => {
  const host = render(
    <CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />,
    "/owner-compare?platform=zomato&view=apps",
  );
  const sub = host.querySelector("[data-testid='cmp-apps'] .cmp-sub")?.textContent ?? "";
  expect(sub.toLowerCase()).not.toContain("same days");
  expect(sub).toContain("Zomato only");
});

it("keeps How these numbers work to 4–6 short bullets", () => {
  const host = render(<CompareFixtureScreen fixture={{ outlets: 1, appsKind: "live" }} />);
  act(() => {
    host.querySelector<HTMLButtonElement>("[data-testid='callout-more']")?.click();
  });
  const bullets = [...host.querySelectorAll("[data-callout='bullets'] li")].map(
    (item) => item.textContent ?? "",
  );
  expect(bullets.length).toBeGreaterThanOrEqual(4);
  expect(bullets.length).toBeLessThanOrEqual(6);
});

const ADDED_COLUMNS_NOTE =
  "Added columns add each app across outlets on its own — Zomato and Swiggy are never added together";

function openCalloutBullets(host: HTMLElement): string[] {
  act(() => {
    host.querySelector<HTMLButtonElement>("[data-testid='callout-more']")?.click();
  });
  return [...host.querySelectorAll("[data-callout='bullets'] li")].map(
    (item) => item.textContent ?? "",
  );
}

function switchToOutlets(host: HTMLElement) {
  const outletsBtn = [...host.querySelectorAll("[data-testid='cmp-view'] button")].find((btn) =>
    (btn.textContent ?? "").includes("Outlets"),
  ) as HTMLButtonElement | undefined;
  act(() => outletsBtn?.click());
}

function addOutletMetric(host: HTMLElement, key = "menu_opens") {
  act(() => {
    host.querySelector<HTMLButtonElement>("[data-testid='cmp-add-metric']")?.click();
  });
  act(() => {
    host.querySelector<HTMLButtonElement>(`[data-metric='${key}']`)?.click();
  });
}

it("hides the added-columns Outlets note when no metric is added", () => {
  const three = render(<CompareFixtureScreen fixture={{ outlets: 3, appsKind: "both" }} />);
  expect(three.querySelector("[data-testid='cmp-outlets']")).not.toBeNull();
  let bullets = openCalloutBullets(three);
  expect(bullets).toContain("Sales and orders are added across outlets");
  expect(bullets).not.toContain(ADDED_COLUMNS_NOTE);
  expect(bullets).toContain("Prep time and rating are shown per outlet");
  expect(bullets).toContain("Rating is the average of Zomato's daily rating");
  expect(bullets.join(" ").toLowerCase()).not.toContain("extras");

  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.replaceChildren();
  window.localStorage.clear();

  const one = render(<CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />);
  switchToOutlets(one);
  expect(one.querySelector("[data-testid='cmp-outlets']")).not.toBeNull();
  bullets = openCalloutBullets(one);
  expect(bullets).toContain("Sales and orders are added across outlets");
  expect(bullets).not.toContain(ADDED_COLUMNS_NOTE);
  expect(bullets).toContain("Prep time and rating are shown per outlet");
  expect(bullets).toContain("Rating is the average of Zomato's daily rating");
  expect(bullets.join(" ").toLowerCase()).not.toContain("extras");
});

it("shows the added-columns Outlets note exactly when a metric is added", () => {
  const three = render(<CompareFixtureScreen fixture={{ outlets: 3, appsKind: "both" }} />);
  addOutletMetric(three);
  let bullets = openCalloutBullets(three);
  expect(bullets).toContain(ADDED_COLUMNS_NOTE);
  expect(bullets).toContain("Sales and orders are added across outlets");
  expect(bullets).toContain("Prep time and rating are shown per outlet");
  expect(bullets).toContain("Rating is the average of Zomato's daily rating");
  expect(bullets.join(" ").toLowerCase()).not.toContain("extras");

  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.replaceChildren();
  window.localStorage.clear();

  const one = render(<CompareFixtureScreen fixture={{ outlets: 1, appsKind: "both" }} />);
  switchToOutlets(one);
  addOutletMetric(one);
  bullets = openCalloutBullets(one);
  expect(bullets).toContain(ADDED_COLUMNS_NOTE);
  expect(bullets.join(" ").toLowerCase()).not.toContain("extras");
});

it("never paints missing as ₹0 on one-app-only extras", () => {
  const data = compareFixture({ outlets: 1, appsKind: "both" });
  const rating = data.appsBlock.dayRows.find((row) => row.key === "rating");
  expect(rating?.swiggy.absent).toBe("not_given");
  expect(rating?.swiggy.value).toBeNull();
  const cancelled = data.appsBlock.dayRows.find((row) => row.key === "cancelled_by_you");
  expect(cancelled?.zomato.absent).toBe("not_given");
});
