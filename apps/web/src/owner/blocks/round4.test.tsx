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

import { metricsSheet } from "./excel";
import { FIXTURE_TODAY, fixtureSource } from "./fixture-source";
import { metricValue } from "./fixtures";
import { figureReach, gapGroups, partialKind } from "./format";
import { NumberCard } from "./number-card";
import { PlatformCompare } from "./platform-compare";
import { Dash } from "./reason";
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

function query(entries: Record<string, string>) {
  return new URLSearchParams(entries);
}

async function read(entries: Record<string, string>) {
  return fixtureSource().read(query(entries));
}

describe("round 4 · 1. a missing comparison period is no change, never a change from zero", () => {
  it("the fixture service sends null, and the card says there is no earlier data", async () => {
    // 1–14 Jun 2025 is the first stored fortnight; the fortnight before it has nothing.
    const part = await read({
      platform: "zomato",
      from: "2025-06-01",
      to: "2025-06-15",
      compare: "previous_period",
    });
    const sales = part.compare?.deltas.find((item) => item.key === "gross_sales_paise");
    expect(sales?.comparison).toBeNull();
    expect(sales?.delta).toBeNull();
    expect(sales?.deltaPct).toBeNull();
    const host = render(
      <NumberCard
        label="Sales"
        metricKey="gross_sales_paise"
        values={part.values}
        platform="zomato"
        deltas={part.compare?.deltas ?? null}
      />,
    );
    expect(host.querySelector("[data-testid='card-delta']")).toBeNull();
    expect(host.querySelector("[data-testid='no-earlier-data']")?.textContent).toBe(
      "No earlier data",
    );
    expect(host.textContent).not.toMatch(/\+|pts/);
  });

  it("a real comparison of zero is still a change", () => {
    const host = render(
      <NumberCard
        label="Orders"
        metricKey="delivered_orders"
        values={[metricValue("delivered_orders", "all", "count", "sum", 40)]}
        platform="all"
        deltas={[
          {
            key: "delivered_orders",
            platform: "all",
            current: 40,
            comparison: 0,
            delta: 40,
            deltaPct: null,
            contribution: 40,
          },
        ]}
      />,
    );
    expect(host.querySelector("[data-testid='card-delta']")?.textContent).toContain("+40");
  });
});

describe("round 4 · 2. the running week is a column, and the columns add up to the cards", () => {
  it("labels the newest cut week 'so far' and any other cut one a part", () => {
    const week = { from: "2026-11-30", to: "2026-12-05" };
    expect(partialKind(week, "week_mon_sun", { newest: true, today: "2026-12-05" })).toBe("so_far");
    expect(partialKind(week, "week_mon_sun", { newest: false, today: "2026-12-05" })).toBe("part");
    expect(
      partialKind({ from: "2026-11-23", to: "2026-11-30" }, "week_mon_sun", {
        newest: false,
        today: "2026-12-05",
      }),
    ).toBeNull();
    // A part month: the running one is "so far", an old cut one is a part.
    expect(
      partialKind({ from: "2026-12-01", to: "2026-12-05" }, "month", {
        newest: true,
        today: "2026-12-05",
      }),
    ).toBe("so_far");
    expect(
      partialKind({ from: "2026-10-12", to: "2026-11-01" }, "month", {
        newest: false,
        today: "2026-12-05",
      }),
    ).toBe("part");
    expect(partialKind(week, "day", { newest: true, today: "2026-12-05" })).toBeNull();
  });

  it("shows the part week in the header and on the phone card, and in Excel", () => {
    const point = (from: string, to: string, orders: number) => ({
      from,
      to,
      restated: false,
      provisional: false,
      values: [metricValue("delivered_orders", "zomato", "count", "sum", orders)],
      adjustments: { amountPaise: 0, byDate: [] },
      isPartialWeek: from === "2026-11-30",
    });
    const series = [point("2026-11-23", "2026-11-30", 100), point("2026-11-30", "2026-12-05", 60)];
    const rows = [{ key: "delivered_orders", label: "Orders" }];
    const host = render(
      <WeekTable
        rows={rows}
        series={series}
        platform="zomato"
        platforms={["zomato"]}
        today="2026-12-05"
        grain="week_mon_sun"
      />,
    );
    const heads = [...host.querySelectorAll("th.owner-col-period")].map((item) => item.textContent);
    expect(heads).toEqual(["23 Nov–29 Nov", "30 Nov–4 Decso far"]);
    act(() => root?.unmount());
    phone(true);
    const cards = render(
      <WeekTable
        rows={rows}
        series={series}
        platform="zomato"
        platforms={["zomato"]}
        today="2026-12-05"
        grain="week_mon_sun"
      />,
    );
    expect(cards.textContent).toContain("30 Nov–4 Dec · so far");
    const sheet = metricsSheet(
      "Metrics",
      rows,
      series,
      "zomato",
      ["zomato"],
      undefined,
      {
        metric: "Metric",
        notes: "Notes",
        missing: "Missing",
        late: "Late",
        zomato: "Zomato",
        swiggy: "Swiggy",
        soFar: "so far",
        partWeek: "part week",
        partMonth: "part month",
      },
      { today: "2026-12-05", grain: "week_mon_sun" },
    );
    expect(sheet.rows[0]).toEqual(["Metric", "23 Nov–29 Nov", "30 Nov–4 Dec (so far)", "Notes"]);
    // The columns add up to the figure for the whole window.
    expect(sheet.rows[1]?.slice(1, 3).reduce((sum, cell) => Number(sum) + Number(cell), 0)).toBe(
      160,
    );
  });

  it("the fixture service keeps the cut week, so its columns equal the card", async () => {
    const part = await read({
      platform: "zomato",
      from: "2026-01-01",
      to: "2026-01-17",
      grain: "week_mon_sun",
    });
    const orders = (values: readonly { key: string; value: number | null }[]) =>
      values.find((item) => item.key === "delivered_orders")?.value ?? 0;
    const columns = (part.series ?? []).reduce((sum, point) => sum + orders(point.values), 0);
    expect(part.series?.at(-1)?.to).toBe("2026-01-17");
    expect(columns).toBe(orders(part.values));
  });
});

describe("round 4 · 3. week before and month before are not the previous period", () => {
  it("the fixture service shifts the window by the contract's rules", async () => {
    const window = { from: "2026-01-05", to: "2026-01-19" };
    const range = async (compare: string) => {
      const part = await read({ ...window, compare });
      return [part.compare?.from, part.compare?.to];
    };
    expect(await range("previous_period")).toEqual(["2025-12-22", "2026-01-05"]);
    expect(await range("wow")).toEqual(["2025-12-29", "2026-01-12"]);
    expect(await range("mom")).toEqual(["2025-12-05", "2025-12-19"]);
  });
});

describe("round 4 · 4. settled-payout rows say how far the settled data reaches", () => {
  const rows = [{ key: "payout_pct", label: "Payout %" }];

  it("explains a payout dash from the data source, never as 'not in yet'", async () => {
    const part = await read({
      platform: "all",
      from: "2026-01-05",
      to: "2026-01-19",
      grain: "day",
    });
    const split = {
      zomato:
        (await read({ platform: "zomato", from: "2026-01-05", to: "2026-01-19", grain: "day" }))
          .series ?? undefined,
      swiggy:
        (await read({ platform: "swiggy", from: "2026-01-05", to: "2026-01-19", grain: "day" }))
          .series ?? undefined,
    };
    // The fixture settles Swiggy payouts 10 days back: 9 Jan is the last one in.
    expect(figureReach(part.series ?? [], "payout_pct", "swiggy", split)).toBe("2026-01-09");
    const host = render(
      <WeekTable
        rows={rows}
        series={part.series ?? []}
        platform="all"
        split={split}
        today={FIXTURE_TODAY}
        hourIst={12}
        grain="day"
      />,
    );
    const swiggy = (day: string) =>
      host.querySelector(`[data-line='payout_pct:swiggy'] [data-cell='payout_pct:${day}']`);
    expect(swiggy("2026-01-09")?.textContent).toMatch(/%$/);
    // The run of empty cells after the cut-off is one quiet label, not a row of dashes.
    expect(swiggy("2026-01-12")).toBeNull();
    const note = host.querySelector("[data-line='payout_pct:swiggy'] [data-trailing-gap]");
    expect(note?.textContent).toBe("Settled up to 9 Jan");
    expect(note?.getAttribute("colspan")).toBe("9");
    expect(host.textContent).not.toContain("not in yet");
  });

  it("treats settled keys as settling, and order keys by the arrival rule", () => {
    const gone = metricValue("payout_pct", "swiggy", "pct", "ratio", null, {
      status: "not_available",
      health: "missing",
      missingDates: ["2026-01-12"],
    });
    expect(gapGroups(gone, { today: FIXTURE_TODAY }).map((group) => group.kind)).toEqual([
      "settling",
    ]);
    const orders = { ...gone, key: "delivered_orders" };
    expect(gapGroups(orders, { today: FIXTURE_TODAY }).map((group) => group.kind)).toEqual([
      "missing",
    ]);
    // A settled figure that is simply not there is still "settling", even with no days listed.
    const bare = { ...gone, missingDates: [], health: "empty" as const };
    expect(gapGroups(bare, { today: FIXTURE_TODAY, day: "2026-01-12" })[0]?.kind).toBe("settling");
  });

  it("Excel notes how far a settled row reaches, not missing days", async () => {
    const part = await read({
      platform: "swiggy",
      from: "2026-01-05",
      to: "2026-01-19",
      grain: "day",
    });
    const sheet = metricsSheet(
      "Metrics",
      rows,
      part.series ?? [],
      "swiggy",
      ["swiggy"],
      undefined,
      {
        metric: "Metric",
        notes: "Notes",
        missing: "Missing",
        late: "Late",
        zomato: "Zomato",
        swiggy: "Swiggy",
        settled: (date) => `Settled payouts so far cover up to ${date}`,
      },
      { today: FIXTURE_TODAY, hourIst: 12, grain: "day" },
    );
    expect(sheet.rows[1]?.at(-1)).toBe("Settled payouts so far cover up to 9 Jan");
  });
});

describe("round 4 · 6. a dash's reason is reachable by touch", () => {
  const touch = (type: string, target: Element) =>
    act(() => {
      const event = new MouseEvent(type, { bubbles: true });
      Object.assign(event, { pointerType: "touch" });
      target.dispatchEvent(event);
    });

  it("a tap shows it, a second tap or a tap elsewhere hides it", () => {
    const host = render(
      <div>
        <Dash reason="Settled payouts so far cover up to 21 Nov" />
        <p id="elsewhere">elsewhere</p>
      </div>,
    );
    const dash = host.querySelector("button.owner-dash-reason");
    expect(dash).not.toBeNull();
    if (!dash) return;
    // A touch emulates hover first; that must not open and then close it.
    touch("pointerover", dash);
    expect(document.querySelector("[role='tooltip']")).toBeNull();
    act(() => dash.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.querySelector("[role='tooltip']")?.textContent).toBe(
      "Settled payouts so far cover up to 21 Nov",
    );
    act(() => dash.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.querySelector("[role='tooltip']")).toBeNull();
    act(() => dash.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.querySelector("[role='tooltip']")).not.toBeNull();
    touch("pointerdown", host.querySelector("#elsewhere") as Element);
    expect(document.querySelector("[role='tooltip']")).toBeNull();
  });

  it("a mouse hover still shows it and leaving hides it", () => {
    const host = render(<Dash reason="Why" />);
    const dash = host.querySelector("button.owner-dash-reason") as Element;
    act(() => dash.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(document.querySelector("[role='tooltip']")).not.toBeNull();
    act(() => dash.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    expect(document.querySelector("[role='tooltip']")).toBeNull();
  });

  it("keeps the tooltip inside a narrow screen", () => {
    vi.stubGlobal("innerWidth", 390);
    const host = render(<Dash reason="Why" />);
    const dash = host.querySelector("button.owner-dash-reason") as HTMLElement;
    dash.getBoundingClientRect = () =>
      ({ left: 2, width: 10, top: 100, bottom: 116, height: 16, right: 12 }) as DOMRect;
    act(() => dash.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const tip = document.querySelector("[role='tooltip']") as HTMLElement;
    // Drawn at the page's root, never inside the card that may squeeze it, and inside the screen.
    expect(host.contains(tip)).toBe(false);
    expect(Number.parseFloat(tip.style.left)).toBeGreaterThanOrEqual(8);
  });
});

describe("round 4 · 7. platform comparison gives a missing figure a reason", () => {
  it("says what is missing and for whom, and spaces the cells in one grid", () => {
    const zomato = [
      metricValue("gross_sales_paise", "zomato", "paise", "sum", 500_000),
      metricValue("ad_spend_paise", "zomato", "paise", "sum", 10_000),
      metricValue("payout_pct", "zomato", "pct", "ratio", 70),
    ];
    const swiggy = [
      metricValue("gross_sales_paise", "swiggy", "paise", "sum", 300_000),
      metricValue("ad_spend_paise", "swiggy", "paise", "sum", null, { status: "not_available" }),
      metricValue("payout_pct", "swiggy", "pct", "ratio", null, { status: "not_available" }),
    ];
    const host = render(
      <PlatformCompare
        title="Platform comparison"
        byPlatform={{ zomato, swiggy }}
        platforms={["zomato", "swiggy"]}
        share={{ key: "gross_sales_paise", label: "Sales" }}
        metrics={[
          { key: "gross_sales_paise", label: "Sales" },
          { key: "ad_spend_paise", label: "Ad spend" },
          { key: "payout_pct", label: "Payout %" },
        ]}
      />,
    );
    const reasons = (metric: string) =>
      host
        .querySelector(`[data-platform-card='swiggy'] [data-metric='${metric}'] button`)
        ?.getAttribute("aria-label");
    expect(reasons("ad_spend_paise")).toBe("No data yet. No Swiggy ad spend data yet");
    expect(reasons("payout_pct")).toBe("No data yet. No settled payouts for Swiggy yet");
    // A bare dash with no reason never appears.
    expect(host.querySelectorAll(".owner-dash:not(button)")).toHaveLength(0);
    // Larger labels, and the cells share one auto-fitting grid.
    expect(host.querySelector("dt")?.className).toContain("text-body");
    expect(host.querySelector("dt")?.className).not.toContain("text-label");
    expect(host.querySelector("dl")?.className).toContain("grid");
  });
});

describe("round 4 · 8. larger, darker figures and one phone control", () => {
  it("the change line is a step larger and no longer the faint grey", () => {
    const host = render(
      <NumberCard
        label="Orders"
        metricKey="delivered_orders"
        values={[metricValue("delivered_orders", "all", "count", "sum", 120)]}
        platform="all"
        deltas={[
          {
            key: "delivered_orders",
            platform: "all",
            current: 120,
            comparison: 100,
            delta: 20,
            deltaPct: 0.2,
            contribution: 20,
          },
        ]}
      />,
    );
    const line = host.querySelector("[data-testid='card-delta']");
    expect(line?.className).toContain("owner-kpi-delta");
    expect(line?.innerHTML).not.toContain("text-muted-foreground");
  });

  it("shows one 'Show earlier periods' for the whole table, however many metrics", async () => {
    phone(true);
    const part = await read({
      platform: "zomato",
      from: "2026-01-05",
      to: "2026-01-19",
      grain: "day",
    });
    const host = render(
      <WeekTable
        rows={[
          { key: "gross_sales_paise", label: "Sales" },
          { key: "delivered_orders", label: "Orders" },
          { key: "ad_spend_paise", label: "Ad spend" },
        ]}
        series={part.series ?? []}
        platform="zomato"
        platforms={["zomato"]}
        today={FIXTURE_TODAY}
      />,
    );
    const controls = () =>
      [...host.querySelectorAll("button")].filter((item) =>
        item.textContent?.startsWith("Show earlier"),
      );
    expect(host.querySelectorAll("[data-testid='metric-cards'] > article")).toHaveLength(3);
    expect(controls()).toHaveLength(1);
    const days = () => host.querySelectorAll("[data-row='delivered_orders'] [data-cell]").length;
    expect(days()).toBe(7);
    act(() => controls()[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    // Every card opens together.
    expect(days()).toBe(14);
    expect(host.querySelectorAll("[data-row='gross_sales_paise'] [data-cell]")).toHaveLength(14);
  });
});
