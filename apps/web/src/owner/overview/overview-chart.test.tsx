// @vitest-environment jsdom
// The Trends chart: the last-period window, the Platform tab, the fitted AOV axis, and the
// scrub (a finger stays pinned). Every figure is made up.
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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

import { OverviewChart } from "./overview-chart";
import { overviewFixture } from "./overview-fixture";
import { OverviewScreen } from "./overview-screen";

let root: Root | null = null;

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    run(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const data = overviewFixture();
const click = (element: Element | null | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const button = (host: Element, selector: string, text: string) =>
  [...host.querySelectorAll(selector)].find((item) => item.textContent?.startsWith(text));
const circles = (host: Element, series: string) => [
  ...host.querySelectorAll(`.plot circle[data-series=${series}]`),
];

function chart(props: Partial<React.ComponentProps<typeof OverviewChart>> = {}) {
  return render(
    <OverviewChart
      daily={data.daily}
      compareDaily={data.compareDaily}
      metric="sales"
      grain="day"
      narrow={false}
      asOf={data.asOf}
      compareOff={false}
      {...props}
    />,
  );
}

// A pointer event as React reads it: a native event named for the pointer, with its type.
function pointer(
  target: Element,
  type: string,
  init: { clientX?: number; pointerType: string; relatedTarget?: Element | null },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: init.clientX ?? 0,
    relatedTarget: init.relatedTarget ?? null,
  });
  Object.defineProperty(event, "pointerType", { value: init.pointerType });
  act(() => {
    target.dispatchEvent(event);
  });
}

function sized(host: Element) {
  const svg = host.querySelector(".plot svg") as SVGSVGElement;
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 910, height: 262, right: 910, bottom: 262 }) as DOMRect;
  return svg;
}

it("plots only min(lengths) of a shorter last period, never a point at x = 0", () => {
  const host = chart({ compareDaily: data.compareDaily.slice(0, 4) });
  expect(circles(host, "total")).toHaveLength(7);
  const compare = circles(host, "compare");
  expect(compare).toHaveLength(4);
  const totalXs = circles(host, "total").map((item) => item.getAttribute("cx"));
  expect(compare.map((item) => item.getAttribute("cx"))).toEqual(totalXs.slice(0, 4));
  for (const item of compare) expect(Number(item.getAttribute("cx"))).toBeGreaterThan(0);
});

it("plots only min(lengths) of a longer last period", () => {
  const longer = [...data.compareDaily, ...data.compareDaily, ...data.compareDaily];
  const host = chart({ compareDaily: longer });
  expect(circles(host, "compare")).toHaveLength(7);
  for (const item of circles(host, "compare"))
    expect(Number(item.getAttribute("cx"))).toBeGreaterThan(0);
});

it("cuts the last period to the comparison window on Last week, same length as the current one", () => {
  const host = render(<OverviewScreen data={data} />);
  click(host.querySelector(".filters .btn"));
  click(button(host, ".filter-panel button", "Last week"));
  click(host.querySelector(".filters .btn"));
  expect(host.querySelector(".ps")?.textContent).toContain("23 – 29 Nov 2026");
  expect(host.querySelector(".ps")?.textContent).toContain("16 – 22 Nov");
  const current = circles(host, "total");
  const compare = circles(host, "compare");
  expect(current).toHaveLength(7);
  expect(compare).toHaveLength(7);
  for (const item of [...current, ...compare]) {
    expect(Number(item.getAttribute("cx"))).toBeGreaterThanOrEqual(58);
  }
});

it("draws one line per linked app on Platform, with its legend and no Total line", () => {
  const host = chart({ metric: "platform" });
  expect(circles(host, "total")).toHaveLength(0);
  expect(circles(host, "zomato")).toHaveLength(7);
  expect(circles(host, "swiggy")).toHaveLength(7);
  expect(circles(host, "compare")).toHaveLength(0);
  const legend = host.querySelector(".leg")?.textContent ?? "";
  expect(legend).toContain("Zomato");
  expect(legend).toContain("Swiggy");
  expect(legend).not.toContain("Total");
  expect(legend).not.toContain("Last period");
});

it("keeps one line on Platform when one app is linked or filtered", () => {
  const linked = chart({ metric: "platform", apps: ["zomato"] });
  expect(circles(linked, "zomato")).toHaveLength(7);
  expect(circles(linked, "swiggy")).toHaveLength(0);
  expect(linked.querySelector(".leg")?.textContent).not.toContain("Swiggy");
  act(() => root?.unmount());
  const filtered = chart({ metric: "platform", platform: "swiggy" });
  expect(circles(filtered, "swiggy")).toHaveLength(7);
  expect(circles(filtered, "zomato")).toHaveLength(0);
});

it("toggles a Platform line off, and always keeps one", () => {
  const host = chart({ metric: "platform" });
  expect(host.querySelector("[data-testid=legend-hint]")?.textContent).toBe("Tap to hide/show");
  const zomato = button(host, ".leg button", "Zomato");
  expect(zomato?.getAttribute("aria-pressed")).toBe("true");
  click(zomato);
  expect(circles(host, "zomato")).toHaveLength(0);
  expect(circles(host, "swiggy")).toHaveLength(7);
  expect(zomato?.getAttribute("aria-pressed")).toBe("false");
  expect(zomato?.classList.contains("off")).toBe(true);
  click(button(host, ".leg button", "Swiggy"));
  expect(circles(host, "swiggy")).toHaveLength(7);
});

it("fits the AOV axis to its data instead of forcing zero, labels clear of the lines", () => {
  const host = chart({ metric: "aov" });
  const ticks = [...host.querySelectorAll("[data-testid=y-tick]")].map((item) => item.textContent);
  expect(ticks.length).toBeGreaterThanOrEqual(3);
  expect(ticks).not.toContain("₹0");
  const values = ticks.map((text) => Number((text ?? "").replace(/[^\d.]/g, "")));
  expect(Math.min(...values)).toBeGreaterThan(100);
  expect(new Set(ticks).size).toBe(ticks.length);
  // Every tick label ends left of where the lines start.
  const lineStart = Math.min(
    ...circles(host, "total").map((item) => Number(item.getAttribute("cx"))),
  );
  for (const label of host.querySelectorAll("[data-testid=y-tick]")) {
    expect(Number(label.getAttribute("x"))).toBeLessThan(lineStart - 8);
  }
});

it("keeps Sales and Orders on a zero-based axis", () => {
  for (const metric of ["sales", "orders"] as const) {
    const host = chart({ metric });
    const ticks = [...host.querySelectorAll("[data-testid=y-tick]")].map(
      (item) => item.textContent,
    );
    expect(ticks[0] === "0" || ticks[0] === "₹0").toBe(true);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    expect(ticks.length).toBeLessThanOrEqual(6);
    expect(new Set(ticks).size).toBe(ticks.length);
    const lineStart = Math.min(
      ...circles(host, "total").map((item) => Number(item.getAttribute("cx"))),
    );
    for (const label of host.querySelectorAll("[data-testid=y-tick]")) {
      expect(Number(label.getAttribute("x"))).toBeLessThan(lineStart - 8);
    }
    act(() => root?.unmount());
    document.body.replaceChildren();
  }
});

it("a finger scrubs, stays pinned after the lift, and lets go on a tap outside", () => {
  const host = chart();
  const svg = sized(host);
  expect(host.querySelector("[data-testid=chart-scrub-label]")).toBeNull();
  const idle = host.querySelector("[data-testid=scrub-value]")?.textContent;
  pointer(svg, "pointerdown", { clientX: 200, pointerType: "touch" });
  pointer(svg, "pointermove", { clientX: 300, pointerType: "touch" });
  const label = host.querySelector("[data-testid=chart-scrub-label]")?.textContent;
  expect(label).toMatch(/\d/);
  expect(host.querySelectorAll("[data-testid=chart-scrub-dot]").length).toBeGreaterThanOrEqual(4);
  expect(host.querySelector("[data-testid=chart-heard]")?.textContent).toContain(label ?? "?");
  const scrubbed = host.querySelector("[data-testid=scrub-value]")?.textContent;
  expect(scrubbed).not.toBe(idle);
  // Lift, leave, cancel, blur: a finger stays pinned.
  pointer(svg, "pointerup", { clientX: 300, pointerType: "touch" });
  pointer(svg, "pointerout", { clientX: 300, pointerType: "touch" });
  pointer(svg, "pointercancel", { clientX: 300, pointerType: "touch" });
  const box = host.querySelector("[data-testid=chart-box]") as HTMLElement;
  act(() => {
    box.focus();
    box.blur();
  });
  expect(host.querySelector("[data-testid=chart-scrub-label]")?.textContent).toBe(label);
  expect(host.querySelector("[data-testid=scrub-value]")?.textContent).toBe(scrubbed);
  // The next scrub moves it.
  pointer(svg, "pointerdown", { clientX: 700, pointerType: "touch" });
  expect(host.querySelector("[data-testid=chart-scrub-label]")?.textContent).not.toBe(label);
  // A tap on the chart itself does not let go; a tap outside does.
  pointer(svg, "pointerdown", { clientX: 700, pointerType: "touch" });
  expect(host.querySelector("[data-testid=chart-scrub-label]")).not.toBeNull();
  pointer(document.body, "pointerdown", { pointerType: "touch" });
  expect(host.querySelector("[data-testid=chart-scrub-label]")).toBeNull();
  expect(host.querySelector("[data-testid=scrub-value]")?.textContent).toBe(idle);
});

it("a mouse follows the pointer and lets go when it leaves", () => {
  const host = chart();
  const svg = sized(host);
  pointer(svg, "pointermove", { clientX: 450, pointerType: "mouse" });
  expect(host.querySelector("[data-testid=chart-scrub-label]")).not.toBeNull();
  pointer(svg, "pointerout", { clientX: 450, pointerType: "mouse" });
  expect(host.querySelector("[data-testid=chart-scrub-label]")).toBeNull();
});

it("keys move the crosshair and Escape lets go", () => {
  const host = chart();
  const box = host.querySelector("[data-testid=chart-box]") as HTMLElement;
  expect(box.getAttribute("role")).toBe("slider");
  expect(box.getAttribute("tabindex")).toBe("0");
  const key = (name: string) =>
    act(() => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    });
  key("End");
  const last = host.querySelector("[data-testid=chart-scrub-label]")?.textContent;
  expect(last).toBeTruthy();
  key("ArrowLeft");
  expect(host.querySelector("[data-testid=chart-scrub-label]")?.textContent).not.toBe(last);
  key("Home");
  expect(box.getAttribute("aria-valuenow")).toBe("0");
  key("Escape");
  expect(host.querySelector("[data-testid=chart-scrub-label]")).toBeNull();
});

it("draws one line per selected outlet, with its legend and no Total or last-period line", () => {
  const data = overviewFixture({ outlets: 3 });
  const host = chart({ metric: "outlet", daily: data.daily, outlets: data.outlets });
  expect(circles(host, "total")).toHaveLength(0);
  expect(circles(host, "compare")).toHaveLength(0);
  expect(circles(host, "outlet-salt-lake").length).toBe(7);
  expect(circles(host, "outlet-park-street").length).toBe(7);
  expect(circles(host, "outlet-howrah").length).toBe(7);
  const legend = host.querySelector(".leg")?.textContent ?? "";
  expect(legend).toContain("Salt Lake");
  expect(legend).toContain("Park Street");
  expect(legend).toContain("Howrah");
  expect(legend).not.toContain("Total");
  expect(legend).not.toContain("Last period");
  expect(legend).not.toContain("more outlet");
  const names = [...host.querySelectorAll(".leg .owner-scrub-name")].map(
    (item) => item.textContent,
  );
  expect(names[0]).toBe("Salt Lake");
});

it("keeps a single Outlet line when only one outlet is selected", () => {
  const data = overviewFixture({ outlets: 3 });
  const host = chart({
    metric: "outlet",
    daily: data.daily,
    outlets: data.outlets.filter((item) => item.id === "outlet-howrah"),
  });
  expect(circles(host, "outlet-howrah")).toHaveLength(7);
  expect(circles(host, "outlet-salt-lake")).toHaveLength(0);
  const legend = host.querySelector(".leg")?.textContent ?? "";
  expect(legend).toContain("Howrah");
  expect(legend).not.toContain("Salt Lake");
  expect(legend).not.toContain("Total");
  expect(legend).not.toContain("Others");
});

it("groups a 25-outlet Outlet tab into the top 5 plus a text-only Others row", () => {
  const data = overviewFixture({ outlets: 25 });
  const host = chart({ metric: "outlet", daily: data.daily, outlets: data.outlets });
  const names = [...host.querySelectorAll(".leg .owner-scrub-name")].map(
    (item) => item.textContent,
  );
  expect(names).toHaveLength(6);
  expect(names[5]).toBe("20 more outlets");
  expect(
    names.slice(0, 5).every((name) => name && !name.includes("more outlet") && name !== "Total"),
  ).toBe(true);
  expect(circles(host, "others")).toHaveLength(0);
  expect(circles(host, "total")).toHaveLength(0);
  expect(circles(host, "compare")).toHaveLength(0);
  const others = host.querySelector("[data-testid=outlet-others]");
  expect(others).toBeTruthy();
  expect(others?.querySelector("i")).toBeNull();
  expect(others?.closest("button")).toBeNull();
  expect(others?.tagName).toBe("DIV");
  expect(others?.querySelector("[data-testid=scrub-value]")?.textContent).toMatch(/₹/);
  const swatches = [...host.querySelectorAll(".leg button .owner-scrub-name i")].map(
    (item) => (item as HTMLElement).style.background,
  );
  expect(swatches).toHaveLength(5);
  expect(new Set(swatches).size).toBe(5);
  // The y-axis is fitted to the five plotted lines, not to the Others sum.
  const plottedIds = [
    ...new Set(
      [...host.querySelectorAll(".plot circle[data-series]")].map(
        (el) => el.getAttribute("data-series") ?? "",
      ),
    ),
  ].filter(Boolean);
  expect(plottedIds).toHaveLength(5);
  const rupeesOn = (ids: readonly string[], mode: "each" | "sum") =>
    Math.max(
      0,
      ...data.daily.map((point) => {
        const values = ids.map((id) => (point.outlets?.[id]?.salesPaise ?? 0) / 100);
        return mode === "sum"
          ? values.reduce((sum, value) => sum + value, 0)
          : Math.max(0, ...values);
      }),
    );
  const othersIds = data.outlets.map((item) => item.id).filter((id) => !plottedIds.includes(id));
  const ticks = [...host.querySelectorAll("[data-testid=y-tick]")].map(
    (item) => item.textContent ?? "",
  );
  const topLabel = ticks.at(-1) ?? "";
  const topTick = topLabel.includes("K")
    ? Number(topLabel.replace(/[₹,K]/g, "")) * 1000
    : Number(topLabel.replace(/[₹,]/g, ""));
  expect(topTick).toBeGreaterThanOrEqual(rupeesOn(plottedIds, "each"));
  expect(topTick).toBeLessThan(rupeesOn(othersIds, "sum"));
});

it("scrubs the five plotted outlet lines and still reads the Others figure", () => {
  const data = overviewFixture({ outlets: 25 });
  const host = chart({ metric: "outlet", daily: data.daily, outlets: data.outlets });
  const svg = sized(host);
  pointer(svg, "pointerdown", { clientX: 450, pointerType: "touch" });
  expect(host.querySelectorAll("[data-testid=chart-scrub-dot]")).toHaveLength(5);
  const heard = host.querySelector("[data-testid=chart-heard]")?.textContent ?? "";
  expect(heard).toMatch(/20 more outlets/);
  expect(
    host.querySelector("[data-testid=outlet-others] [data-testid=scrub-value]")?.textContent,
  ).toMatch(/₹/);
  const idleOthers = host.querySelector(
    "[data-testid=outlet-others] [data-testid=scrub-value]",
  )?.textContent;
  pointer(svg, "pointermove", { clientX: 200, pointerType: "touch" });
  // The Others figure follows the finger even though it is not plotted.
  expect(
    host.querySelector("[data-testid=outlet-others] [data-testid=scrub-value]")?.textContent,
  ).not.toBe(idleOthers);
});

it("lets an Outlet line toggle off and always keeps one", () => {
  const data = overviewFixture({ outlets: 3 });
  const host = chart({ metric: "outlet", daily: data.daily, outlets: data.outlets });
  expect(host.querySelector("[data-testid=legend-hint]")?.textContent).toBe("Tap to hide/show");
  const howrah = button(host, ".leg button", "Howrah");
  expect(howrah?.getAttribute("aria-pressed")).toBe("true");
  click(howrah);
  expect(circles(host, "outlet-howrah")).toHaveLength(0);
  expect(circles(host, "outlet-salt-lake").length).toBeGreaterThan(0);
  expect(howrah?.getAttribute("aria-pressed")).toBe("false");
  expect(howrah?.classList.contains("off")).toBe(true);
  // Turning the last two off is refused.
  click(button(host, ".leg button", "Park Street"));
  click(button(host, ".leg button", "Salt Lake"));
  expect(circles(host, "outlet-salt-lake").length).toBeGreaterThan(0);
  expect(button(host, ".leg button", "Salt Lake")?.getAttribute("aria-pressed")).toBe("true");
});

it("fits a ₹2.5L outlet with lakh ticks, and refits when that line is hidden", () => {
  const data = overviewFixture({ lakhAxis: true });
  const host = chart({ metric: "outlet", daily: data.daily, outlets: data.outlets });
  const ticks = () =>
    [...host.querySelectorAll("[data-testid=y-tick]")].map((item) => item.textContent);
  expect(ticks()).toEqual(["₹0", "₹1L", "₹2L", "₹3L"]);
  const lineStart = Math.min(
    ...[...host.querySelectorAll(".plot circle[data-series]")].map((item) =>
      Number(item.getAttribute("cx")),
    ),
  );
  const ys: number[] = [];
  for (const label of host.querySelectorAll("[data-testid=y-tick]")) {
    expect(Number(label.getAttribute("x"))).toBeLessThan(lineStart - 8);
    ys.push(Number(label.getAttribute("y")));
  }
  const uniqueY = new Set(ys.map((value) => Math.round(value)));
  expect(uniqueY.size).toBe(ys.length);
  click(button(host, ".leg button", "Park Street"));
  expect(circles(host, "outlet-park-street")).toHaveLength(0);
  expect(circles(host, "outlet-salt-lake").length).toBeGreaterThan(0);
  expect(ticks()).toEqual(["₹0", "₹5K", "₹10K", "₹15K", "₹20K", "₹25K"]);
  const refitStart = Math.min(
    ...circles(host, "outlet-salt-lake").map((item) => Number(item.getAttribute("cx"))),
  );
  for (const label of host.querySelectorAll("[data-testid=y-tick]")) {
    expect(Number(label.getAttribute("x"))).toBeLessThan(refitStart - 8);
  }
});

/** Made-up days: each app's complaints (salesPaise) over its orders, as a share in %. */
function shareDays(zomato: number[], swiggy: number[]) {
  return zomato.map((z, i) => ({
    date: `2026-11-${String(23 + i).padStart(2, "0")}`,
    salesPaise: z + (swiggy[i] ?? 0),
    orders: 200,
    zomato: { salesPaise: z, orders: 100 },
    swiggy: { salesPaise: swiggy[i] ?? 0, orders: 100 },
  }));
}
const yTicks = (host: Element) =>
  [...host.querySelectorAll("[data-testid='y-tick']")].map((item) => item.textContent ?? "");

it("keeps a % chart's axis at 0 or above when every value is 0 or above", () => {
  // Small shares near 0: the padding below the lowest value used to reach -1%.
  for (const metric of ["complaints_pct", "charges_pct", "commission_pct"] as const) {
    const host = chart({
      daily: shareDays([0.3, 0.6, 0.4, 0.9, 0.5, 0.2, 0.7], [0.1, 0.4, 0.2, 0.3, 0, 0.5, 0.4]),
      compareDaily: [],
      metric,
    });
    const ticks = yTicks(host);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks[0]).toBe("0%");
    for (const tick of ticks) expect(/^[-−]/.test(tick)).toBe(false);
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
  }
});

it("keeps rupee and count charts with non-negative data at 0 or above", () => {
  for (const metric of ["sales", "orders", "aov", "charges", "count"] as const) {
    const host = chart({
      daily: shareDays([300, 0, 120, 90, 40, 250, 10], [100, 20, 0, 50, 30, 10, 5]),
      compareDaily: [],
      metric,
    });
    const ticks = yTicks(host);
    expect(ticks.length).toBeGreaterThan(1);
    for (const tick of ticks) expect(/^[-−]/.test(tick)).toBe(false);
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
  }
});

it("still lets a % chart's axis go below 0 when a value is genuinely negative", () => {
  const host = chart({
    daily: shareDays([-2, -1.5, 0.5, 1, -0.5, 0.2, 0.8], [-1, 0.3, 0.4, -1.8, 0.1, 0.6, 0.2]),
    compareDaily: [],
    metric: "charges_pct",
  });
  const ticks = yTicks(host);
  expect(ticks.some((tick) => /^[-−]/.test(tick))).toBe(true);
});

it("names the last-period line with its dates on a desktop, and without them on a phone", () => {
  const desktop = chart({ compareRangeLabel: "vs 29 Nov – 5 Dec" });
  const full = [...desktop.querySelectorAll(".leg button")].find((item) =>
    item.textContent?.includes("Last period"),
  );
  expect(full?.textContent).toContain("Last period (29 Nov – 5 Dec)");
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  const phone = chart({ compareRangeLabel: "vs 29 Nov – 5 Dec", narrow: true });
  const short = [...phone.querySelectorAll(".leg button")].find((item) =>
    item.textContent?.includes("Last period"),
  );
  expect(short?.querySelector(".owner-scrub-name")?.textContent).toBe("Last period");
});
