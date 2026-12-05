// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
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

import { isAwaitingArrival, PLATFORM_ARRIVAL } from "./arrival";
import { BlocksScreen } from "./blocks-page";
import { labelSlots, niceCeil } from "./chart";
import { metricsSheet } from "./excel";
import { defaultFilter } from "./filter";
import { fixtureSource } from "./fixture-source";
import { metricValue } from "./fixtures";
import { gapGroups, seriesLines } from "./format";
import type { MetricsPart, SnapshotBundle } from "./source";
import { bundleSource, loadBlocksData, readKey } from "./source";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function renderPage(source = fixtureSource()) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <BlocksScreen source={source} />
      </MemoryRouter>,
    );
  });
  await act(async () => {});
  return host;
}

async function press(host: HTMLElement, text: string) {
  const target = [...host.querySelectorAll("button")].find((item) => item.textContent === text);
  expect(target, `button ${text}`).toBeDefined();
  await act(async () => {
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

async function choose(select: HTMLSelectElement | null, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
    select?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {});
}

const columns = (host: HTMLElement) => host.querySelectorAll("th.owner-col-period");
const pressed = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")]
    .find((item) => item.textContent === text)
    ?.getAttribute("aria-pressed");

describe("1. grain is honoured (the page reads what the filter asks for)", () => {
  it("changes the table's columns with Daily, Weekly and Monthly", async () => {
    const host = await renderPage();
    // Weekly is the default: whole weeks that have ended, the first one cut to the window.
    const weekly = columns(host).length;
    expect(weekly).toBeGreaterThanOrEqual(4);
    expect(weekly).toBeLessThanOrEqual(5);
    await press(host, "Daily");
    expect(columns(host)).toHaveLength(14);
    expect(columns(host)[0]?.textContent).toBe("5 Jan");
    await press(host, "Monthly");
    const months = [...columns(host)].map((item) => item.textContent);
    expect(months).toHaveLength(4);
    expect(months.at(-1)).toContain("Jan");
    expect(months[0]).not.toBe("5 Jan");
    expect(host.querySelector("[data-chip='period']")?.textContent).toContain("Monthly");
  });
});

describe("2. compare-with changes the figures", () => {
  it("shows a change per platform on All, and none with No comparison", async () => {
    const host = await renderPage();
    const sales = host.querySelector("[data-metric='gross_sales_paise']");
    expect(
      sales?.querySelector("[data-platform-line='zomato'] [data-testid='card-delta']"),
    ).not.toBeNull();
    expect(
      sales?.querySelector("[data-platform-line='swiggy'] [data-testid='card-delta']"),
    ).not.toBeNull();
    expect(
      host.querySelector("[data-metric='payout_pct'] [data-testid='card-delta']"),
    ).not.toBeNull();
    expect(
      host.querySelector("[data-metric='delivered_orders'] [data-testid='card-delta']"),
    ).not.toBeNull();
    expect(host.querySelector("[data-testid='overview-header']")?.textContent).toContain(
      "Compared with",
    );
    const before = host.querySelector(
      "[data-metric='delivered_orders'] [data-testid='card-delta']",
    )?.textContent;
    await choose(host.querySelector("select"), "same_weekday_last_week");
    const after = host.querySelector(
      "[data-metric='delivered_orders'] [data-testid='card-delta']",
    )?.textContent;
    expect(after).not.toBe(before);
    await choose(host.querySelector("select"), "none");
    expect(host.querySelectorAll("[data-testid='card-delta']")).toHaveLength(0);
    expect(host.querySelector("[data-testid='overview-header']")?.textContent).not.toContain(
      "Compared with",
    );
  });

  it("changes the figures with the platform and outlet picks", async () => {
    const host = await renderPage();
    const orders = () =>
      host.querySelector("[data-metric='delivered_orders'] [data-testid='card-value']")
        ?.textContent;
    const all = orders();
    await press(host, "Zomato");
    expect(orders()).not.toBe(all);
    await press(host, "All");
    const boxes = host.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    await act(async () => {
      boxes[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {});
    expect(orders()).not.toBe(all);
  });
});

describe("3. charts", () => {
  it("draws a line per platform for a figure with no combined total, with a real axis", async () => {
    const host = await renderPage();
    await press(host, "Charts");
    const sales = host.querySelectorAll("figure")[0];
    expect(sales?.querySelectorAll("rect.owner-chart-zomato").length).toBeGreaterThan(0);
    expect(sales?.querySelectorAll("rect.owner-chart-swiggy").length).toBeGreaterThan(0);
    // 0, the middle and a round top.
    expect(sales?.querySelectorAll("[data-tick]")).toHaveLength(3);
    expect(sales?.textContent).not.toContain("₹0₹0");
    expect(sales?.textContent).toMatch(/₹[\d,]+/);
    expect(sales?.querySelector("[data-testid='chart-missing']")?.textContent ?? "").not.toContain(
      "No figure for: 5 Jan",
    );
    await press(host, "Daily");
    const orders = host.querySelectorAll("figure")[1];
    const ticks = [...(orders?.querySelectorAll("text.owner-chart-tick") ?? [])].map(
      (item) => item.textContent,
    );
    // Y: 0, mid, top; X: several dates ending on the newest day, not only the max.
    expect(ticks.length).toBeGreaterThanOrEqual(7);
    expect(ticks).toContain("18 Jan");
    expect(ticks.filter((item) => item?.endsWith("Jan")).length).toBeGreaterThanOrEqual(4);
  });

  it("picks round axis tops and a handful of date labels that include the newest", () => {
    expect(niceCeil(1_377_000)).toBe(2_000_000);
    expect(niceCeil(87)).toBe(100);
    expect(niceCeil(0)).toBe(1);
    const slots = labelSlots(14);
    expect(slots.at(-1)).toBe(13);
    expect(slots.length).toBeLessThanOrEqual(7);
    expect(labelSlots(1)).toEqual([0]);
  });

  it("splits a non-summable figure by platform and keeps a single combined line otherwise", () => {
    const point = (value: ReturnType<typeof metricValue>[]) => ({
      from: "2026-01-01",
      to: "2026-01-02",
      restated: false,
      provisional: false,
      values: value,
      adjustments: { amountPaise: 0, byDate: [] },
    });
    const perPlatform = [
      point([
        metricValue("s", "zomato", "paise", "sum", 100),
        metricValue("s", "swiggy", "paise", "sum", 50),
      ]),
    ];
    const lines = seriesLines(perPlatform, "s", "all", ["zomato", "swiggy"]);
    expect(lines.map((line) => line.platform)).toEqual(["zomato", "swiggy"]);
    expect(lines.map((line) => line.values[0])).toEqual([100, 50]);
    const combined = [point([metricValue("s", "all", "paise", "sum", 150)])];
    expect(seriesLines(combined, "s", "all", ["zomato", "swiggy"])).toHaveLength(1);
  });
});

describe("4. payout block names its dates plainly", () => {
  it("says which payout week it shows and why, with no ISO dates", async () => {
    const host = await renderPage();
    const block = host.querySelector("section[aria-label^='Where each']");
    expect(block?.querySelector("h3")?.textContent).toBe(
      "Where each ₹100 went · Latest settled payout week (5 Jan–11 Jan)",
    );
    expect(block?.textContent).toContain("does not follow the dates above");
    expect(block?.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("5. Reset puts everything back", () => {
  it("resets platform, period, compare, outlets, view and the open row", async () => {
    const host = await renderPage();
    const defaultChips = host.querySelector("[aria-label='Applied filters']")?.textContent;
    await press(host, "Swiggy");
    await press(host, "Daily");
    await choose(host.querySelector("select"), "none");
    const boxes = host.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    await act(async () => {
      boxes[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await press(host, "Charts");
    expect(host.querySelector("[data-chip='outlets']")).not.toBeNull();
    await press(host, "Reset");
    expect(pressed(host, "All")).toBe("true");
    expect(pressed(host, "Weekly")).toBe("true");
    expect(pressed(host, "Table")).toBe("true");
    expect(host.querySelector("select")?.value).toBe("previous_period");
    expect(
      [...host.querySelectorAll<HTMLInputElement>("input[type='checkbox']")].every(
        (box) => box.checked,
      ),
    ).toBe(true);
    expect(host.querySelector("[aria-label='Applied filters']")?.textContent).toBe(defaultChips);
    expect(host.querySelector("table")).not.toBeNull();
  });
});

describe("6. filters apply on pick", () => {
  it("reads new numbers straight away with no Apply button", async () => {
    const reads: string[] = [];
    const base = fixtureSource();
    const host = await renderPage({
      context: base.context,
      read: (params) => {
        reads.push(readKey(params));
        return base.read(params);
      },
    });
    const first = reads.length;
    expect([...host.querySelectorAll("button")].some((item) => item.textContent === "Apply")).toBe(
      false,
    );
    await press(host, "Daily");
    expect(reads.length).toBeGreaterThan(first);
    expect(reads.at(-1)).toContain("|day|");
  });
});

describe("7. late vs missing follows each platform's arrival rule", () => {
  const today = "2026-12-05";
  const blank = (platform: "zomato" | "swiggy" | "all", day: string) =>
    metricValue("delivered_orders", platform, "count", "sum", null, {
      status: "not_available",
      health: "empty",
      missingDates: [day],
    });

  it("calls yesterday Late and older days Missing, for both platforms", () => {
    expect(isAwaitingArrival("zomato", "2026-12-04", today)).toBe(true);
    expect(isAwaitingArrival("swiggy", "2026-12-04", today)).toBe(true);
    expect(isAwaitingArrival("zomato", "2026-12-03", today)).toBe(false);
    expect(isAwaitingArrival("swiggy", "2026-12-02", today)).toBe(false);
    expect(gapGroups(blank("zomato", "2026-12-04"), { today }).map((g) => g.kind)).toEqual([
      "late",
    ]);
  });

  it("waits for the morning run: before it lands a due day is still Late", () => {
    expect(isAwaitingArrival("zomato", "2026-12-03", today, 6)).toBe(true);
    expect(isAwaitingArrival("zomato", "2026-12-03", today, 12)).toBe(false);
  });

  it("is a per-platform setting, not dates in the code", () => {
    const saved = { ...PLATFORM_ARRIVAL.zomato };
    PLATFORM_ARRIVAL.zomato.lagDays = 3;
    expect(isAwaitingArrival("zomato", "2026-12-03", today)).toBe(true);
    expect(isAwaitingArrival("swiggy", "2026-12-03", today)).toBe(false);
    Object.assign(PLATFORM_ARRIVAL.zomato, saved);
  });

  it("names who is late and who is missing in a combined figure", () => {
    const combined = metricValue("delivered_orders", "all", "count", "sum", 10, {
      health: "mixed",
      missingDates: ["2026-12-02", "2026-12-04"],
    });
    const zomato = metricValue("delivered_orders", "zomato", "count", "sum", 6, {
      health: "mixed",
      missingDates: ["2026-12-04"],
    });
    const swiggy = metricValue("delivered_orders", "swiggy", "count", "sum", 4, {
      health: "mixed",
      missingDates: ["2026-12-02", "2026-12-04"],
    });
    const groups = gapGroups(combined, { split: { zomato, swiggy }, today });
    expect(groups).toEqual([
      { kind: "late", platforms: ["zomato", "swiggy"], dates: ["2026-12-04"] },
      { kind: "missing", platforms: ["swiggy"], dates: ["2026-12-02"] },
    ]);
  });

  it("shows Zomato late, not missing, on the page", async () => {
    const host = await renderPage();
    await press(host, "Daily");
    const zomato = host.querySelector(
      "[data-line='gross_sales_paise:zomato'] [data-cell='gross_sales_paise:2026-01-18']",
    );
    // No tag: a light dash whose reason says Zomato's 18 Jan lands tomorrow morning.
    expect(zomato?.querySelector("[data-label]")).toBeNull();
    const reason = zomato?.querySelector("button")?.getAttribute("aria-label") ?? "";
    expect(reason).toContain("Zomato 18 Jan arrives tomorrow morning");
    expect(reason).not.toContain("not in yet");
    const swiggy = host.querySelector(
      "[data-line='gross_sales_paise:swiggy'] [data-cell='gross_sales_paise:2026-01-16']",
    );
    expect(swiggy?.querySelector("button")?.getAttribute("aria-label")).toContain(
      "Swiggy 16 Jan is not in yet",
    );
    // The page-level note says both, once.
    const note = host.querySelector("[data-testid='data-note']")?.textContent ?? "";
    expect(note).toContain("Zomato 18 Jan arrives tomorrow morning");
    expect(note).toContain("Swiggy 16–18 Jan not in yet");
  });
});

describe("8. sparkline", () => {
  it("is empty for a platform with fewer than two figures", async () => {
    const host = await renderPage();
    await press(host, "Daily");
    await press(host, "Swiggy");
    // Zomato's own line has many points; a one-point series draws nothing.
    expect(host.querySelectorAll("tbody svg.owner-spark polyline").length).toBeGreaterThan(0);
    expect(host.querySelectorAll("tbody svg.owner-spark circle")).toHaveLength(0);
  });
});

describe("snapshots", () => {
  it("looks a read up by what the page asked, and says so when it has none", async () => {
    const live = fixtureSource();
    const filter = defaultFilter("2026-01-19");
    const keys = ["gross_sales_paise"];
    const reads: Record<string, MetricsPart> = {};
    for (const platform of ["all", "zomato", "swiggy"] as const) {
      const params = new URLSearchParams({
        platform,
        from: filter.from,
        to: filter.to,
        grain: "week_mon_sun",
        keys: keys.join(","),
        compare: "previous_period",
      });
      reads[readKey(params)] = await live.read(params);
    }
    const bundle: SnapshotBundle = { version: 1, context: live.context, reads };
    const source = bundleSource(bundle);
    const data = await loadBlocksData(filter, keys, source);
    expect(data.metrics.grain).toBe("week_mon_sun");
    await expect(loadBlocksData({ ...filter, period: "daily" }, keys, source)).rejects.toThrow(
      /no read/,
    );
    const host = await renderPage(source);
    await press(host, "Daily");
    expect(host.querySelector("[role='alert']")?.textContent).toContain(
      "no numbers for that choice",
    );
    expect(pressed(host, "Weekly")).toBe("true");
  });
});

describe("excel matches the table", () => {
  it("writes one row per platform for a non-summable figure, with the table's numbers", async () => {
    const source = fixtureSource();
    const filter = { ...defaultFilter("2026-01-19"), period: "daily" as const, from: "2026-01-05" };
    const data = await loadBlocksData(filter, ["gross_sales_paise"], source);
    const series = data.metrics.series ?? [];
    const sheet = metricsSheet(
      "Metrics",
      [{ key: "gross_sales_paise", label: "Sales" }],
      series,
      "all",
      ["zomato", "swiggy"],
      {
        zomato: data.split.zomato?.series ?? undefined,
        swiggy: data.split.swiggy?.series ?? undefined,
      },
      {
        metric: "Metric",
        notes: "Notes",
        missing: "Missing",
        late: "Late",
        zomato: "Zomato",
        swiggy: "Swiggy",
      },
      { today: data.today, hourIst: data.hourIst },
    );
    expect(sheet.rows.map((row) => row[0])).toEqual(["Metric", "Sales · Zomato", "Sales · Swiggy"]);
    const host = await renderPage();
    await press(host, "Daily");
    for (const [index, name] of (["zomato", "swiggy"] as const).entries()) {
      const shown = [
        ...host.querySelectorAll(`[data-line='gross_sales_paise:${name}'] td.owner-col-period`),
      ].map((cell) => {
        const text = cell.textContent ?? "";
        const match = text.match(/^₹([\d,]+)/);
        return match ? Number(match[1]?.replace(/,/g, "")) : null;
      });
      const written = (sheet.rows[index + 1] ?? [])
        .slice(1, -1)
        .map((cell) => (typeof cell === "number" ? Math.round(cell) : null));
      expect(written).toEqual(shown);
    }
    expect(String(sheet.rows[2]?.at(-1))).toContain("Swiggy Missing: 2026-01-16");
    expect(String(sheet.rows[2]?.at(-1))).toContain("Swiggy Missing: 2026-01-17");
    expect(String(sheet.rows[2]?.at(-1))).toContain("Swiggy Late: 2026-01-18");
  });
});
