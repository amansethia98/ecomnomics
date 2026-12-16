// @vitest-environment jsdom
import type { OwnerProfile } from "@rakazo/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const lingui = vi.hoisted(() => ({
  t: (msg: unknown, ...values: unknown[]) => {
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
  },
}));
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: lingui.t, _: lingui.t }) }));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ t: lingui.t, _: lingui.t }) }));
vi.mock("../lib/i18n", () => ({ setUiLocale: vi.fn() }));

import { accountingFixture } from "./accounting/accounting-fixture";
import { compareFixture } from "./compare/compare-fixture";
import { costsFixture } from "./costs/costs-fixture";
import { OwnerPage } from "./page";
import { payoutsFixture } from "./payouts/payouts-fixture";
import { pnlFixture } from "./pnl/pnl-fixture";

// Made-up restaurant. These tests run as a production build would: import.meta.env.DEV is off and
// no preview restaurant is set, so only routes that ship to owners exist.
const profile: OwnerProfile = {
  restaurant: { id: "r1", name: "Sample Kitchen", timezone: "Asia/Kolkata" },
  owner: { name: "Sample Owner", email: "owner@example.com", locale: "en" },
  outlets: ["o1", "o2", "o3"].map((id, index) => ({
    id,
    name: `Outlet ${index + 1}`,
    city: "Testcity",
    connections: [
      { platform: "zomato" as const, status: "connected" as const },
      { platform: "swiggy" as const, status: "connected" as const },
    ],
  })),
};

let root: Root | null = null;
let staffProfile = false;
const requested: string[] = [];

beforeEach(() => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_OWNER_PREVIEW_RESTAURANT", "");
  requested.length = 0;
  staffProfile = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      const body = url.endsWith("/api/v1/restaurants")
        ? { restaurants: [{ id: "r1", name: "Sample Kitchen" }] }
        : url.endsWith("/profile")
          ? { ...profile, canEdit: !staffProfile }
          : url.includes("/payouts?")
            ? payoutsFixture({ outlets: 3 })
            : url.includes("/accounting?")
              ? accountingFixture({ outlets: 3, gstin: "none" })
              : url.includes("/pnl?")
                ? pnlFixture({ outlets: 3, costs: "all" })
                : url.includes("/compare?")
                  ? compareFixture({ outlets: 3 })
                  : url.endsWith("/owner-inputs")
                    ? costsFixture({ state: "filled", outlets: 3 })
                    : null;
      return new Response(JSON.stringify(body), {
        status: body ? 200 : 409,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/restaurants/:restaurantId/settings/costs" element={<OwnerPage />} />
          <Route path="/restaurants/:restaurantId?/:screen?" element={<OwnerPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return host;
}

it("opens the Payouts page at /restaurants/:id/payouts in a production build", async () => {
  const host = await open("/restaurants/r1/payouts");
  expect(requested.some((url) => url.startsWith("/api/v1/restaurants/r1/payouts?"))).toBe(true);
  expect(host.querySelector("[data-testid='payouts-cards']")).not.toBeNull();
  // Not bounced to Home, and no old-frame header.
  expect(host.querySelector("header")).toBeNull();
  const current = host.querySelector(".side a.it.on, .side .it.on");
  expect(current?.textContent).toBe("Payouts");
});

it("opens the P&L page at /restaurants/:id/pnl in a production build", async () => {
  const host = await open("/restaurants/r1/pnl");
  expect(requested.some((url) => url.startsWith("/api/v1/restaurants/r1/pnl?"))).toBe(true);
  expect(host.querySelector("[data-testid='pnl-statement']")).not.toBeNull();
  expect(host.querySelector("header")).toBeNull();
  expect(host.querySelector(".side .it.on")?.textContent).toBe("P&L");
  // Three outlets: the By app / By outlet switch is there.
  expect(host.querySelector("[data-testid='pnl-view']")).not.toBeNull();
});

it("opens Settings > Your costs at /restaurants/:id/settings/costs in a production build", async () => {
  const host = await open("/restaurants/r1/settings/costs");
  expect(requested).toContain("/api/v1/restaurants/r1/owner-inputs");
  expect(host.querySelector("[data-testid='owner-costs']")).not.toBeNull();
  expect(host.querySelector("header")).toBeNull();
  expect(host.querySelector(".side .it.on")?.textContent).toBe("Settings");
});

it("links the P&L's Add in Settings to Settings > Your costs", async () => {
  const host = await open("/restaurants/r1/pnl");
  const links = [...host.querySelectorAll("a")].filter(
    (link) => link.getAttribute("href") === "/restaurants/r1/settings/costs",
  );
  expect(links.length).toBeGreaterThan(0);
});

it("links Payouts, Discounts, Charges, Refunds, P&L and Compare from the sidebar", async () => {
  const host = await open("/restaurants/r1/overview");
  const items = [...host.querySelectorAll(".side .it")];
  const payouts = items.find((item) => item.textContent === "Payouts");
  expect(payouts?.tagName).toBe("A");
  expect(payouts?.getAttribute("href")).toBe("/restaurants/r1/payouts");
  const charges = items.find((item) => item.textContent === "Charges");
  expect(charges?.tagName).toBe("A");
  expect(charges?.getAttribute("href")).toBe("/restaurants/r1/charges");
  const refunds = items.find((item) => item.textContent === "Refunds");
  expect(refunds?.tagName).toBe("A");
  expect(refunds?.getAttribute("href")).toBe("/restaurants/r1/refunds");
  const discounts = items.find((item) => item.textContent === "Discounts");
  expect(discounts?.tagName).toBe("A");
  expect(discounts?.getAttribute("href")).toBe("/restaurants/r1/discounts");
  const ads = items.find((item) => item.textContent === "Advertisements");
  expect(ads?.tagName).toBe("A");
  expect(ads?.getAttribute("href")).toBe("/restaurants/r1/ads");
  const pnl = items.find((item) => item.textContent === "P&L");
  expect(pnl?.tagName).toBe("A");
  expect(pnl?.getAttribute("href")).toBe("/restaurants/r1/pnl");
  const accounting = items.find((item) => item.textContent === "Accounting Summary");
  expect(accounting?.tagName).toBe("A");
  expect(accounting?.getAttribute("href")).toBe("/restaurants/r1/accounting");
  const compare = items.find((item) => item.textContent === "Compare");
  expect(compare?.tagName).toBe("A");
  expect(compare?.getAttribute("href")).toBe("/restaurants/r1/compare");
});

it("puts Payouts in the phone tab bar and Topline in the phone More menu", async () => {
  const host = await open("/restaurants/r1/payouts");
  const tabs = [...host.querySelectorAll(".owner-tabbar a")].map((item) => item.textContent);
  expect(tabs).toContain("Payouts");
  act(() => {
    (host.querySelector("[data-testid='owner-more']") as HTMLElement).click();
  });
  const labels = [...host.querySelectorAll(".owner-tabbar button")].map((item) => item.textContent);
  expect(labels).toContain("Topline");
  expect(labels).not.toContain("Kitchen");
});

it("/home renders the old owner frame exactly as main does, with no Payouts entry", async () => {
  const host = await open("/restaurants/r1/home");
  // The old sidebar and top bar are drawn; the new-frame sidebar is not.
  expect(host.querySelector("aside")).not.toBeNull();
  expect(host.querySelector("header")).not.toBeNull();
  expect(host.querySelector(".owner-dash .side")).toBeNull();
  expect(host.textContent).toContain("Coming soon");
  const oldSidebar = [...host.querySelectorAll("aside a")].map((item) => item.textContent);
  expect(oldSidebar.some((label) => label?.includes("Payouts"))).toBe(false);
  // The phone More menu on /home lists the same live pages, none that is not built.
  act(() => {
    (host.querySelector("[data-testid='owner-more']") as HTMLElement).click();
  });
  const labels = [...host.querySelectorAll(".owner-tabbar button")].map((item) => item.textContent);
  expect(labels).toContain("Topline");
  expect(labels).not.toContain("Kitchen");
});

it("still sends an unknown screen to Home in the old owner frame", async () => {
  const host = await open("/restaurants/r1/nonsense");
  expect(host.querySelector("aside")).not.toBeNull();
  expect(host.querySelector(".owner-dash .side")).toBeNull();
});

it("opens Accounting Summary at /restaurants/:id/accounting and its P&L and GSTIN links are real paths", async () => {
  const host = await open("/restaurants/r1/accounting");
  expect(requested.some((url) => url.startsWith("/api/v1/restaurants/r1/accounting?"))).toBe(true);
  expect(host.querySelector(".side .it.on")?.textContent).toBe("Accounting Summary");
  const hrefs = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
  expect(hrefs).toContain("/restaurants/r1/pnl");
  expect(hrefs).toContain("/restaurants/r1/settings");
  expect(hrefs.filter((href) => href.includes("\\") || href.includes("${"))).toEqual([]);
  const gstin = host.querySelector("[data-testid='acct-gstin'] a");
  expect(gstin?.getAttribute("href")).toBe("/restaurants/r1/settings");
});

it("hides the GSTIN Add link from staff (canEdit false)", async () => {
  staffProfile = true;
  const host = await open("/restaurants/r1/accounting");
  expect(host.querySelector("[data-testid='acct-gstin']")).not.toBeNull();
  expect(host.querySelector("[data-testid='acct-gstin'] a")).toBeNull();
});

it("keeps ?readonly=1 on the P&L link and hides the GSTIN Add link for staff", async () => {
  const host = await open("/restaurants/r1/accounting?readonly=1");
  const hrefs = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
  expect(hrefs).toContain("/restaurants/r1/pnl?readonly=1");
  expect(host.querySelector("[data-testid='acct-gstin'] a")).toBeNull();
});

// The chosen range stays put when moving between pages (sidebar, phone tab bar, More menu).
const query = (href: string | null | undefined) => new URL(href ?? "", "http://x").searchParams;
const sidebarLinks = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLAnchorElement>(".side a.it")].filter((link) => link.href);
const tabLinks = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLAnchorElement>(".owner-tabbar a"),
];
const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const press = async (el: Element | null | undefined) => {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
};
const typeInto = (input: Element | null, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const choose = async (host: HTMLElement, label: string) => {
  await press(host.querySelector("[data-testid='filters-btn']"));
  await press(
    [...host.querySelectorAll(".filter-choice")].find((el) =>
      (el.textContent ?? "").includes(label),
    ),
  );
};

it("carries the typed range and app through the sidebar, the phone tab bar and the More menu", async () => {
  const host = await open(
    "/restaurants/r1/payouts?readonly=1&preset=custom&from=2026-11-01&to=2026-11-10&platform=swiggy",
  );
  const links = sidebarLinks(host);
  expect(links.length).toBeGreaterThan(5);
  for (const link of [...links, ...tabLinks(host)]) {
    const params = query(link.getAttribute("href"));
    expect(params.get("preset"), link.textContent ?? "").toBe("custom");
    expect(params.get("from")).toBe("2026-11-01");
    expect(params.get("to")).toBe("2026-11-10");
    expect(params.get("platform")).toBe("swiggy");
    expect(params.get("readonly")).toBe("1");
  }
  // The More menu navigates with the same search.
  await press(host.querySelector("[data-testid='owner-more']"));
  const topline = [...host.querySelectorAll(".owner-tabbar button")].find(
    (item) => item.textContent === "Topline",
  );
  await press(topline);
  await settle();
  expect(
    requested.some(
      (url) =>
        url.includes("/topline?") &&
        url.includes("preset=custom") &&
        url.includes("2026-11-01") &&
        url.includes("2026-11-10") &&
        url.includes("platform=swiggy"),
    ),
  ).toBe(true);
});

it("a range chosen on a page follows the user to the next page, once", async () => {
  const host = await open("/restaurants/r1/payouts");
  // Just opening a page writes nothing: no preset in any link yet.
  expect(query(sidebarLinks(host)[0]?.getAttribute("href")).get("preset")).toBeNull();
  await choose(host, "Last 30");
  expect(
    requested.filter((url) => url.includes("/payouts?") && url.includes("preset=last_30")),
  ).toHaveLength(1);
  for (const link of [...sidebarLinks(host), ...tabLinks(host)]) {
    expect(query(link.getAttribute("href")).get("preset")).toBe("last_30");
  }
  // Moving on through the phone tab bar keeps it.
  const pnlTab = tabLinks(host).find((item) => item.textContent === "P&L");
  await press(pnlTab);
  expect(requested.some((url) => url.includes("/pnl?") && url.includes("preset=last_30"))).toBe(
    true,
  );
  expect(requested.some((url) => url.includes("/pnl?") && url.includes("preset=last_7"))).toBe(
    false,
  );
});

it("a custom range applied on one page is the range on the next page", async () => {
  const host = await open("/restaurants/r1/payouts");
  await choose(host, "Custom");
  typeInto(host.querySelector('input[aria-label="Custom start date"]'), "2026-11-03");
  typeInto(host.querySelector('input[aria-label="Custom end date"]'), "2026-11-12");
  await press(host.querySelector("[data-testid='filters-apply']"));
  const accountingLink = sidebarLinks(host).find(
    (item) => item.textContent === "Accounting Summary",
  );
  const params = query(accountingLink?.getAttribute("href"));
  expect(params.get("preset")).toBe("custom");
  expect(params.get("from")).toBe("2026-11-03");
  expect(params.get("to")).toBe("2026-11-12");
  await press(accountingLink);
  expect(
    requested.some(
      (url) =>
        url.includes("/accounting?") && url.includes("preset=custom") && url.includes("2026-11-03"),
    ),
  ).toBe(true);
});

it("the old Home frame passes the range on too", async () => {
  const host = await open("/restaurants/r1/home?preset=last_90&platform=zomato");
  const aside = [...host.querySelectorAll<HTMLAnchorElement>("aside a")];
  expect(aside.length).toBeGreaterThan(0);
  for (const link of [...aside, ...tabLinks(host)]) {
    expect(query(link.getAttribute("href")).get("preset"), link.textContent ?? "").toBe("last_90");
  }
});
