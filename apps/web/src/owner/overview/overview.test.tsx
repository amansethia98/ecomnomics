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

import { overviewFixture } from "./overview-fixture";
import { OverviewScreen } from "./overview-screen";
import "../owner.css";
import "../owner-dash.css";

const bul = (h: HTMLElement) =>
  [...h.querySelectorAll("[data-callout=bullets] li")].map((l) => l.textContent);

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
  document.body.replaceChildren();
});

it("renders the Overview copy, figures, and mixed-basis note", () => {
  const host = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  expect(host.querySelector("h1")?.textContent).toBe("Overview");
  expect(host.querySelector("[data-testid=page-subtitle]")?.textContent).toBe(
    "Business performance overview",
  );
  expect(host.querySelector("[data-testid=page-subtitle]")?.textContent).not.toMatch(
    /Salt Lake|outlet/i,
  );
  expect(host.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (1)",
  );
  expect(host.textContent).toContain("₹1,77,713");
  expect(host.textContent).toContain("₹1,06,372");
  expect(host.textContent).toContain("₹390");
  // The notes fold on every width: a link, and the facts as bullets.
  expect(bul(host)).toEqual([
    "Zomato daily reports to 1 Dec · Swiggy daily reports to 1 Dec",
    "Zomato payouts actual to 29 Nov · Swiggy payouts actual to 21 Nov; later days are estimated",
  ]);
  expect(host.textContent).not.toContain("All metrics: data till");
  expect(host.textContent).not.toContain("Payout figures are for 16–22 Nov");
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  expect(host.textContent).toContain("18 – 24 Nov");
  expect(host.querySelector("[data-card=sales]")?.className).toContain("sel");
});

it("tapping a top-row card selects it and switches Trends, and so does the switcher", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const orders = host.querySelector("[data-card=orders]");
  const ordersHit = host.querySelector("[data-card=orders] .card-hit");
  expect(orders).toBeTruthy();
  act(() => {
    ordersHit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(orders?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/Orders/i);
  const aov = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "AOV",
  );
  act(() => {
    aov?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector("[data-card=aov]")?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/AOV/i);
});

it("hides every change line when comparison is off", () => {
  const host = render(<OverviewScreen data={overviewFixture()} compareDefault="off" />);
  expect(host.textContent).not.toContain("vs prev");
  // The second-line slot stays (heights never change); it just has no change in it.
  expect(host.querySelector(".ch .up, .ch .dn, .ch .flat")).toBeNull();
});

it("omits an unlinked app and disables Outlet at one outlet", () => {
  const host = render(<OverviewScreen data={overviewFixture({ platforms: ["zomato"] })} />);
  expect(host.querySelector(".pz")?.textContent).toContain("Zomato");
  expect(host.querySelector(".ps2")).toBeNull();
  const outlet = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "Outlet",
  );
  expect(outlet).toHaveProperty("disabled", true);
  expect(outlet?.getAttribute("title")).toBe("You have 1 outlet");
});

it("rebuilds the Trends chart on the Weekly grain without throwing", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toMatch(/Weekly/i);
  expect(host.querySelector(".plot svg")).toBeTruthy();
});

it("shows Not in yet with no orange dot before the first payout file", () => {
  const host = render(<OverviewScreen data={overviewFixture({ emptyPayout: true })} />);
  expect(host.querySelector("[data-card=net_payout] .v")?.textContent).toBe("Not in yet");
  expect(host.querySelector("[data-card=net_payout] .ch")?.textContent).toBe("");
  expect(host.textContent).not.toContain("First payout not in yet");
  expect(host.querySelector(".grid .odot")).toBeNull();
});

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("hides the Last Period chip and every change line when comparison is off", () => {
  const host = render(<OverviewScreen data={overviewFixture()} compareDefault="off" />);
  expect(host.querySelector(".ch .up, .ch .dn, .ch .flat")).toBeNull();
  expect(host.querySelector("[data-compare-chip]")).toBeNull();
  expect(host.textContent).not.toMatch(/Last Period/);
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
});

it("keeps the last applied range until both custom dates are picked and Apply is pressed", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const customBtn = [...host.querySelectorAll(".filter-choice")].find((el) =>
    (el.textContent ?? "").includes("Custom"),
  );
  act(() => {
    customBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Last 7 Days");
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  const start = host.querySelector('input[aria-label="Custom start date"]');
  expect(start).toBeTruthy();
  setInputValue(start as HTMLInputElement, "2026-11-01");
  expect(host.textContent).toContain("Last 7 Days");
  expect(host.textContent).toContain("25 Nov – 1 Dec 2026");
  const end = host.querySelector('input[aria-label="Custom end date"]');
  setInputValue(end as HTMLInputElement, "2026-11-10");
  // Both dates are only a draft until Apply.
  expect(host.textContent).toContain("Last 7 Days");
  act(() => {
    host
      .querySelector("[data-testid='filters-apply']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("1 – 10 Nov 2026");
  expect(host.querySelector(".chipsrow")?.textContent).toMatch(/Custom/);
});

it("labels Last 90 days and marks part weeks on the Weekly grain", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Last 90 days");
  expect(host.textContent).not.toContain("Last 3 months");
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".plot")?.textContent).toMatch(/part week/);
});

it("labels Trends as AOV and follows the grain for Platform and Outlet", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const aov = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "AOV",
  );
  act(() => {
    aov?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe(
    "AOV · Daily · 25 Nov – 1 Dec 2026 · vs 18 – 24 Nov",
  );
  expect(host.querySelector(".ps")?.textContent).not.toMatch(/AOVov/);
  const platform = [...host.querySelectorAll(".seg.big button")].find(
    (item) => item.textContent === "Platform",
  );
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    platform?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe("Platform · Weekly · 5 Oct – 1 Dec 2026");
});

it("lets Sales, Orders and AOV be focused, selected, and underlined", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const keys = ["sales", "orders", "aov"] as const;
  for (const key of keys) {
    const card = host.querySelector(`[data-card=${key}]`);
    const hit = host.querySelector(`[data-card=${key}] .card-hit`);
    expect(hit, key).toBeTruthy();
    expect(hit?.tagName).toBe("BUTTON");
    expect(hit?.getAttribute("aria-label")).toBeTruthy();
    act(() => {
      (hit as HTMLButtonElement | null)?.focus();
      hit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(card?.className, key).toContain("sel");
    expect(hit?.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(hit);
  }
  expect(host.querySelector(".ps")?.textContent).toMatch(/AOV/i);
});

it("does not give the seven non-trend cards a button role or selection", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const keys = [
    "net_payout",
    "ad_spend",
    "platform_charges",
    "discounts",
    "refunds",
    "cancelled_payout",
    "payout_pct",
  ];
  for (const key of keys) {
    const card = host.querySelector(`[data-card=${key}]`);
    expect(card, key).toBeTruthy();
    expect(card?.querySelector(".card-hit"), key).toBeNull();
    expect(card?.className, key).not.toContain("sel");
    expect(card?.getAttribute("role"), key).not.toBe("button");
    expect(card?.getAttribute("aria-pressed"), key).toBeNull();
    const roles = [...(card?.querySelectorAll('[role="button"], button') ?? [])].filter(
      (el) => !el.classList.contains("i"),
    );
    expect(roles, key).toEqual([]);
    act(() => {
      card?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(card?.className, key).not.toContain("sel");
  }
  expect(host.querySelector("[data-card=sales]")?.className).toContain("sel");
  expect(host.querySelector(".ps")?.textContent).toMatch(/Sales/i);
});

it("scopes figures, chips and Trends to Zomato and hides the other app and the share bar", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  act(() => {
    host.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const zomato = [...host.querySelectorAll(".filter-panel button")].find(
    (item) => item.textContent === "Zomato",
  );
  act(() => {
    zomato?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Zomato only");
  expect(host.querySelector(".ps")?.textContent).toMatch(/Zomato only/);
  expect(host.querySelector(".pz")?.textContent).toContain("Zomato");
  expect(host.querySelector(".ps2")).toBeNull();
  expect(host.querySelector(".share")).toBeNull();
  expect(bul(host)).toEqual([
    "Zomato: daily reports to 1 Dec",
    "Zomato: payouts actual to 29 Nov; later days are estimated",
  ]);
  expect(host.textContent).not.toContain("Swiggy 1 Dec");
  const sales = host.querySelector("[data-card=sales] .v")?.textContent;
  expect(sales).toBe("₹1,02,373");
  expect(host.querySelector(".leg")?.textContent).toContain("Zomato");
  expect(host.querySelector(".leg")?.textContent).not.toContain("Total");
  expect(host.querySelector(".leg")?.textContent).not.toContain("Swiggy");
});

it("keeps the subtitle free of outlet scope and puts the picker in the header", () => {
  const one = render(<OverviewScreen data={overviewFixture()} />);
  expect(one.querySelector("[data-testid=page-subtitle]")?.textContent).toBe(
    "Business performance overview",
  );
  expect(one.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (1)",
  );
  act(() => {
    one
      .querySelector("[data-testid=outlet-picker-btn]")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(one.querySelector("[data-outlet-row=outlet-salt-lake] input")).toHaveProperty(
    "checked",
    true,
  );
  act(() => {
    one.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(one.querySelector(".filter-panel")?.textContent).toContain("Platform");
  expect(one.querySelector(".filter-panel")?.textContent).not.toContain("Outlets");
  expect(one.querySelector("[data-testid=outlet-picker-menu]")).toBeNull();
  act(() => root?.unmount());
  document.body.replaceChildren();

  const three = render(<OverviewScreen data={overviewFixture({ outlets: 3 })} />);
  expect(three.querySelector("[data-testid=page-subtitle]")?.textContent).toBe(
    "Business performance overview",
  );
  expect(three.querySelector("[data-testid=page-subtitle]")?.textContent).not.toMatch(/outlet/i);
  expect(three.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (3)",
  );
  act(() => {
    three.querySelector(".filters .btn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(three.querySelector(".filter-panel")?.textContent).not.toContain("Outlets");
  expect(three.querySelector(".filter-panel")?.textContent).not.toContain("Park Street");
  act(() => {
    three
      .querySelector("[data-testid=outlet-picker-btn]")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(three.querySelector(".filter-panel")).toBeNull();
  expect(three.querySelector("[data-testid=outlet-picker-menu]")?.textContent).toContain(
    "Park Street",
  );
  const box = three.querySelector(
    "[data-outlet-row=outlet-park-street] input",
  ) as HTMLInputElement | null;
  act(() => {
    box?.click();
  });
  expect(three.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "Salt Lake + 1 more",
  );
  expect(three.querySelector("[data-testid=page-subtitle]")?.textContent).toBe(
    "Business performance overview",
  );
});

it("toggles a Trends legend line off and back on", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  expect(host.querySelector("[data-testid=legend-hint]")?.textContent).toBe("Tap to hide/show");
  const swiggy = [...host.querySelectorAll(".leg button")].find((el) =>
    (el.textContent ?? "").includes("Swiggy"),
  );
  expect(swiggy?.getAttribute("aria-pressed")).toBe("true");
  expect(swiggy?.classList.contains("on")).toBe(true);
  act(() => {
    swiggy?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(swiggy?.getAttribute("aria-pressed")).toBe("false");
  expect(swiggy?.classList.contains("off")).toBe(true);
  expect(swiggy?.classList.contains("on")).toBe(false);
  act(() => {
    swiggy?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(swiggy?.getAttribute("aria-pressed")).toBe("true");
  expect(swiggy?.classList.contains("on")).toBe(true);
  expect(host.querySelector(".leg")?.textContent).toMatch(/Last period/);
});

it("closes the Filters panel on Escape and returns focus to the Filters button", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const button = host.querySelector("[data-testid=filters-btn]") as HTMLButtonElement | null;
  expect(button).toBeTruthy();
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".filter-panel")).toBeTruthy();
  act(() => {
    button?.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(host.querySelector(".filter-panel")).toBeNull();
  expect(document.activeElement).toBe(button);
});

it("shows different change percentages for Zomato-only than for All", () => {
  const allHost = render(<OverviewScreen data={overviewFixture({ settled: true })} />);
  const allChanges: Record<string, string> = {};
  for (const key of ["sales", "net_payout", "platform_charges", "discounts", "cancelled_payout"]) {
    allChanges[key] = allHost.querySelector(`[data-card=${key}] .ch`)?.textContent ?? "";
  }
  expect(allChanges.sales).toContain("+2.1%");
  expect(allChanges.net_payout).toContain("-34.2%");
  expect(allChanges.platform_charges).toContain("-29.4%");
  expect(allChanges.discounts).toContain("+4.3%");
  expect(allChanges.cancelled_payout).toContain("-52.5%");
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();

  const host = render(<OverviewScreen data={overviewFixture({ settled: true })} />);
  act(() => {
    host
      .querySelector("[data-testid=filters-btn]")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const zomato = [...host.querySelectorAll(".filter-panel button")].find(
    (item) => item.textContent === "Zomato",
  );
  act(() => {
    zomato?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  for (const key of Object.keys(allChanges)) {
    const next = host.querySelector(`[data-card=${key}] .ch`)?.textContent ?? "";
    expect(next, key).not.toBe(allChanges[key]);
  }
  expect(host.querySelector("[data-card=sales] .ch")?.textContent).toContain("+8.0%");
  expect(host.querySelector(".plats")?.className).toContain("single");
  expect(host.querySelectorAll(".plat")).toHaveLength(1);
});

it("gives Weekly and Monthly their own history, no last-period line, and clipped part labels", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const weekly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Weekly",
  );
  act(() => {
    weekly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe("Sales · Weekly · 5 Oct – 1 Dec 2026");
  expect(host.querySelector(".leg")?.textContent).not.toMatch(/Last period/);
  expect(host.querySelectorAll("circle[data-series=compare]")).toHaveLength(0);
  expect(host.querySelectorAll("circle[data-series=total]")).toHaveLength(9);
  const weeklyPlot = host.querySelector(".plot")?.textContent ?? "";
  expect(weeklyPlot).toContain("30 Nov – 1 Dec");
  expect(weeklyPlot).toContain("part week");
  expect(weeklyPlot).not.toMatch(/30 Nov–6 Dec/);
  expect(weeklyPlot).not.toMatch(/30 Nov – 6 Dec/);

  const monthly = [...host.querySelectorAll(".tools .seg button")].find(
    (item) => item.textContent === "Monthly",
  );
  act(() => {
    monthly?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector(".ps")?.textContent).toBe("Sales · Monthly · 1 Jul – 1 Dec 2026");
  expect(host.querySelector(".leg")?.textContent).not.toMatch(/Last period/);
  expect(host.querySelectorAll("circle[data-series=compare]")).toHaveLength(0);
  expect(host.querySelectorAll("circle[data-series=total]")).toHaveLength(6);
  const monthlyPlot = host.querySelector(".plot")?.textContent ?? "";
  expect(monthlyPlot).toContain("Nov 2026");
  expect(monthlyPlot).toContain("1 Dec");
  expect(monthlyPlot).toContain("so far");
  expect(monthlyPlot).not.toContain("Dec 2026");

  const about = host.querySelector("[aria-label='About Trends weeks']") as HTMLButtonElement;
  expect(about).not.toBeNull();
  expect(about.getAttribute("title")).toBeNull();
  act(() => {
    about.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const trendsTip = document.querySelector("[role='tooltip']");
  expect(trendsTip?.textContent).toMatch(/last 8 weeks/i);
  expect(trendsTip?.textContent).toMatch(/last 6 months/i);
  expect(trendsTip?.textContent).toMatch(/no last-period line/i);
  expect(about.getAttribute("aria-describedby")).toBe(trendsTip?.id);
  expect(trendsTip?.parentElement).toBe(document.body);
});

it("keeps Daily compare and the selected 7-day subtitle", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  expect(host.querySelector(".ps")?.textContent).toBe(
    "Sales · Daily · 25 Nov – 1 Dec 2026 · vs 18 – 24 Nov",
  );
  expect(host.querySelector(".leg")?.textContent).toMatch(/Last period/);
  expect(host.querySelectorAll("circle[data-series=compare]").length).toBeGreaterThan(0);
});

it("keeps the Overview page root at full opacity inside the owner frame", () => {
  const host = render(
    <div className="ecomnomics">
      <OverviewScreen data={overviewFixture()} showSidebar />
    </div>,
  );
  const root = host.querySelector("[data-testid=owner-overview]");
  expect(root).not.toBeNull();
  expect(root?.className).toContain("owner-dash");
  expect(getComputedStyle(root as HTMLElement).opacity).toBe("1");
});

it("names each app's daily-report day in the header, like the line under it, and never 'Last updated'", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const chip = host.querySelector("[data-chip=daily]")?.textContent ?? "";
  expect(chip).toContain("Daily reports till");
  expect(host.textContent).not.toContain("Last updated");
  const dates = (chip.match(/(Zomato|Swiggy) \d+ \w+/g) ?? []).join(" · ");
  expect(dates).not.toBe("");
  const bullets = bul(host).join(" ");
  for (const part of dates.split(" · ")) {
    const [app, ...day] = part.split(" ");
    expect(bullets).toContain(app + " daily reports to " + day.join(" "));
  }
});

it("draws the Trends (i) with the shared ring class on every page", () => {
  const host = render(<OverviewScreen data={overviewFixture()} />);
  const info = host.querySelector(".pt .week-i");
  expect(info).not.toBeNull();
  expect(info?.className).not.toContain("tl-info");
});

it("labels every Overview figure with its source, in the cards and in the platform panel", () => {
  const host = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  const cardLabels = [...host.querySelectorAll("[data-card] .t")].map((item) => item.textContent);
  expect(cardLabels).toEqual([
    "Sales (daily report)",
    "Total Orders (daily report)",
    "Avg Sale per Order (daily report)",
    "Net Payout",
    "Zomato Ad Spend (daily report)",
    "Platform Charges (payout)",
    "Discounts (daily report)",
    "Complaint Refunds (payout)",
    "Cancelled Order Payout",
    "Payout %",
  ]);
  const panel = [...host.querySelectorAll(".plat .mg .l")].map((item) => item.textContent);
  expect(panel).toContain("Discounts (daily report)");
  expect(panel).toContain("Zomato Ad Spend (daily report)");
  expect(panel).toContain("Ads Charged (payout)");
  expect(panel).not.toContain("Discounts");
  expect(panel).not.toContain("Ads");
});

it("on a phone the per-app card has short names and one source line; on a desktop it is unchanged", () => {
  const stub = (on: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: on && query === "(max-width: 700px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  stub(true);
  const phone = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  const names = [...phone.querySelectorAll(".plat .mg .l")].map((item) => item.textContent);
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) expect(name).not.toMatch(/\((daily report|payout)/);
  expect(phone.querySelectorAll(".plat .mg-src")).toHaveLength(
    phone.querySelectorAll(".plat").length,
  );
  expect(phone.querySelector(".plat .mg-src")?.textContent).toMatch(/from daily reports/);
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  stub(false);
  const desktop = render(<OverviewScreen data={overviewFixture()} showSidebar />);
  expect(desktop.querySelectorAll(".plat .mg-src")).toHaveLength(0);
  expect(
    [...desktop.querySelectorAll(".plat .mg .l")].some((item) =>
      /\((daily report|payout)\)/.test(item.textContent ?? ""),
    ),
  ).toBe(true);
  vi.unstubAllGlobals();
});
