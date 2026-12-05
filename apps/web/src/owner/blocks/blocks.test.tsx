// @vitest-environment jsdom
import type { ReactNode } from "react";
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

import OwnerBlocksPage from "./blocks-page";
import { TrendChart } from "./chart";
import { buildXlsx, crc32, metricsSheet } from "./excel";
import { defaultFilter, metricsSearch } from "./filter";
import { FilterBar } from "./filter-bar";
import { BLOCKS_FIXTURE, metricValue } from "./fixtures";
import {
  formatRupees,
  formatValue,
  periodLabel,
  pickValue,
  seriesValues,
  valueLabels,
} from "./format";
import { MoneyWent, perHundred } from "./money-went";
import { NumberCard } from "./number-card";
import { Sparkline } from "./sparkline";
import { WeekTable } from "./week-table";

let root: Root | null = null;

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<MemoryRouter>{node}</MemoryRouter>));
  return host;
}

function click(element: Element | null | undefined) {
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function button(host: HTMLElement, text: string) {
  return [...host.querySelectorAll("button")].find((item) => item.textContent === text);
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe("format", () => {
  it("writes rupees with Indian grouping and keeps a missing figure as a dash", () => {
    expect(formatRupees(12_345_600)).toBe("₹1,23,456");
    expect(formatRupees(null)).toBe("—");
    expect(formatValue(metricValue("gross_sales_paise", "zomato", "paise", "sum", null))).toBe("—");
    expect(formatValue(metricValue("payout_pct", "zomato", "pct", "ratio", 67.25))).toBe("67.3%");
  });

  it("labels missing, late and partial figures", () => {
    const missing = metricValue("gross_sales_paise", "swiggy", "paise", "sum", null, {
      health: "missing",
      missingDates: ["2026-01-15"],
    });
    expect(valueLabels(missing)).toEqual(["missing"]);
    expect(valueLabels(metricValue("x", "swiggy", "paise", "sum", 1, { health: "late" }))).toEqual([
      "late",
    ]);
    expect(
      valueLabels(metricValue("x", "all", "paise", "sum", 1), {
        onlyPlatform: "zomato",
        partialWeek: true,
      }),
    ).toEqual(["zomato_only", "partial_week"]);
  });

  it("labels a day with nothing stored as Missing, or Late inside Swiggy's two-day lag", () => {
    const blank = (
      platform: "zomato" | "swiggy",
      day: string,
      health: "empty" | "fresh" = "empty",
    ) =>
      metricValue("delivered_orders", platform, "count", "sum", null, {
        status: "not_available",
        health,
        missingDates: health === "empty" ? [day] : [],
      });
    const today = "2026-12-05";
    expect(valueLabels(blank("swiggy", "2026-12-02"), { today })).toEqual(["missing"]);
    expect(valueLabels(blank("swiggy", "2026-12-03"), { today })).toEqual(["missing"]);
    expect(valueLabels(blank("swiggy", "2026-12-04"), { today })).toEqual(["late"]);
    expect(valueLabels(blank("zomato", "2026-12-04"), { today })).toEqual(["missing"]);
    // The day exists but the figure is not out yet (payout files settle later).
    expect(valueLabels(blank("zomato", "2026-12-01", "fresh"), { today })).toEqual([
      "not_available",
    ]);
  });

  it("never adds ratios across platforms", () => {
    const values = [
      metricValue("payout_pct", "zomato", "pct", "ratio", 60),
      metricValue("payout_pct", "swiggy", "pct", "ratio", 70),
      metricValue("gross_sales_paise", "all", "paise", "sum", 1_000),
      metricValue("ads_pct", "zomato", "pct", "ratio", 4),
    ];
    const ratio = pickValue(values, "payout_pct", "all");
    expect(ratio.value).toBeNull();
    expect(ratio.perPlatform?.map((value) => value.value)).toEqual([60, 70]);
    expect(pickValue(values, "gross_sales_paise", "all").value?.value).toBe(1_000);
    expect(pickValue(values, "ads_pct", "all").onlyPlatform).toBe("zomato");
    expect(pickValue(values, "gross_sales_paise", "swiggy").value).toBeNull();
  });

  it("names a day bucket and a week bucket", () => {
    expect(periodLabel({ from: "2026-01-05", to: "2026-01-06" })).toBe("5 Jan");
    expect(periodLabel({ from: "2026-01-05", to: "2026-01-12" })).toBe("5 Jan–11 Jan");
  });
});

describe("filter bar", () => {
  const outlets = [
    { id: "outlet-a", name: "Outlet A" },
    { id: "outlet-b", name: "Outlet B" },
  ];

  it("builds the numbers-service query", () => {
    const filter = {
      ...defaultFilter("2026-01-19"),
      outletIds: ["outlet-a"],
      platform: "swiggy" as const,
    };
    const params = metricsSearch(filter, ["gross_sales_paise", "payout_pct"]);
    expect(params.get("platform")).toBe("swiggy");
    expect(params.get("grain")).toBe("week_mon_sun");
    expect(params.get("from")).toBe("2025-12-22");
    expect(params.get("to")).toBe("2026-01-19");
    expect(params.get("outletIds")).toBe("outlet-a");
    expect(params.get("compare")).toBe("previous_period");
    expect(params.get("keys")).toBe("gross_sales_paise,payout_pct");
    expect(metricsSearch({ ...filter, outletIds: [], compare: "none" }, ["x"]).has("compare")).toBe(
      false,
    );
  });

  it("waits for Apply, resets to defaults and removes a chip", () => {
    const onApply = vi.fn();
    const value = defaultFilter("2026-01-19");
    const host = render(
      <FilterBar
        value={value}
        today="2026-01-19"
        outlets={outlets}
        platforms={["zomato", "swiggy"]}
        onApply={onApply}
      />,
    );
    expect(button(host, "Apply")?.disabled).toBe(true);
    click(button(host, "Swiggy"));
    click(button(host, "Daily"));
    expect(onApply).not.toHaveBeenCalled();
    click(button(host, "Apply"));
    expect(onApply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        platform: "swiggy",
        period: "daily",
        from: "2026-01-05",
        to: "2026-01-19",
      }),
    );
    click(button(host, "Reset"));
    expect(onApply).toHaveBeenLastCalledWith(value);
    click(host.querySelector("[data-chip='compare'] button"));
    expect(onApply).toHaveBeenLastCalledWith({ ...value, compare: "none" });
  });

  it("ticks outlets and hides pickers that have one choice", () => {
    const onApply = vi.fn();
    const host = render(
      <FilterBar
        value={defaultFilter("2026-01-19")}
        today="2026-01-19"
        outlets={outlets}
        platforms={["zomato", "swiggy"]}
        onApply={onApply}
      />,
    );
    const boxes = host.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    expect(boxes).toHaveLength(2);
    click(boxes[1]);
    click(button(host, "Apply"));
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ outletIds: ["outlet-a"] }));
    act(() => root?.unmount());
    const single = render(
      <FilterBar
        value={defaultFilter("2026-01-19")}
        today="2026-01-19"
        outlets={outlets.slice(0, 1)}
        platforms={["zomato"]}
        onApply={onApply}
      />,
    );
    expect(single.querySelectorAll("input[type='checkbox']")).toHaveLength(0);
    expect(button(single, "Swiggy")).toBeUndefined();
  });

  it("offers custom dates", () => {
    const host = render(
      <FilterBar
        value={defaultFilter("2026-01-19")}
        today="2026-01-19"
        outlets={outlets}
        platforms={["zomato", "swiggy"]}
        onApply={vi.fn()}
      />,
    );
    click(button(host, "Custom"));
    expect(host.querySelectorAll("input[type='date']")).toHaveLength(2);
  });
});

describe("number card", () => {
  it("shows a summable change and each platform for a ratio", () => {
    const { metrics } = BLOCKS_FIXTURE;
    const host = render(
      <>
        <NumberCard
          label="Sales"
          metricKey="gross_sales_paise"
          values={metrics.values}
          platform="all"
          deltas={metrics.compare?.deltas}
          split={{
            zomato: BLOCKS_FIXTURE.split.zomato?.values,
            swiggy: BLOCKS_FIXTURE.split.swiggy?.values,
          }}
        />
        <NumberCard
          label="Payout %"
          metricKey="payout_pct"
          values={metrics.values}
          platform="all"
          deltas={metrics.compare?.deltas}
        />
      </>,
    );
    const sales = host.querySelector("[data-metric='gross_sales_paise']");
    expect(sales?.querySelector("[data-testid='card-value']")?.textContent).toMatch(/^₹/);
    expect(sales?.querySelector("[data-label='missing']")?.textContent).toBe(
      "Swiggy 15 Jan, 16 Jan missing",
    );
    expect(sales?.querySelector("[data-testid='card-delta']")?.textContent).toContain("vs ₹");
    // The service sends a fraction: 0.144 is shown as 14.4%, not 0.1%.
    expect(sales?.querySelector("[data-testid='card-delta']")?.textContent).toMatch(/\(\+14\.4%\)/);
    const payout = host.querySelector("[data-metric='payout_pct']");
    expect(payout?.textContent).toContain("Zomato");
    expect(payout?.textContent).toContain("Swiggy");
    expect(payout?.querySelector("[data-testid='card-value']")).toBeNull();
  });

  it("shows a dash, not zero, when nothing is stored", () => {
    const host = render(
      <NumberCard
        label="Sales"
        metricKey="gross_sales_paise"
        values={[]}
        platform="zomato"
        deltas={null}
      />,
    );
    expect(host.querySelector("[data-testid='card-value']")?.textContent).toBe("—");
    expect(host.querySelector("[data-label='not_available']")).not.toBeNull();
  });
});

describe("week table, sparkline and chart", () => {
  const rows = [
    { key: "gross_sales_paise", label: "Sales" },
    { key: "payout_pct", label: "Payout %" },
  ];
  const { metrics, split } = BLOCKS_FIXTURE;
  const splitSeries = {
    zomato: split.zomato?.series ?? undefined,
    swiggy: split.swiggy?.series ?? undefined,
  };

  function phone(matches: boolean) {
    vi.stubGlobal("matchMedia", () => ({
      matches,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  }

  afterEach(() => vi.unstubAllGlobals());

  it("shows Zomato and Swiggy lines straight away for a ratio row, no expand", () => {
    const host = render(
      <WeekTable rows={rows} series={metrics.series ?? []} platform="all" split={splitSeries} />,
    );
    const head = host.querySelector("[data-line='payout_pct']");
    expect(head?.textContent).toContain("Payout %");
    expect(head?.textContent).not.toContain("By platform");
    expect(head?.querySelector("button")).toBeNull();
    expect(head?.querySelector("[data-cell]")).toBeNull();
    const zomato = host.querySelector("[data-line='payout_pct:zomato']");
    const swiggy = host.querySelector("[data-line='payout_pct:swiggy']");
    expect(zomato?.textContent).toContain("Zomato");
    expect(zomato?.querySelector("[data-cell='payout_pct:2026-01-05']")?.textContent).toBe("68%");
    expect(swiggy?.querySelector("[data-cell='payout_pct:2026-01-05']")?.textContent).toBe("68%");
    expect(host.textContent).not.toContain("By platform");
  });

  it("shows one platform's value on a single-platform row", () => {
    const host = render(
      <WeekTable
        rows={rows}
        series={split.swiggy?.series ?? []}
        platform="swiggy"
        split={splitSeries}
      />,
    );
    expect(host.querySelector("[data-line='payout_pct:swiggy']")).toBeNull();
    expect(
      host.querySelector("[data-line='payout_pct'] [data-cell='payout_pct:2026-01-05']")
        ?.textContent,
    ).toBe("68%");
  });

  it("keeps a summable row as one line with a tap-to-split", () => {
    const host = render(
      <WeekTable rows={rows} series={metrics.series ?? []} platform="all" split={splitSeries} />,
    );
    expect(host.querySelectorAll("[data-split]")).toHaveLength(2);
    click(host.querySelector("[data-row='gross_sales_paise'] button"));
    expect(host.querySelectorAll("[data-split]")).toHaveLength(4);
    expect(host.querySelector("[data-line='gross_sales_paise:swiggy']")).not.toBeNull();
  });

  it("says what is missing in a quiet grey tag, and names late days", () => {
    const host = render(
      <WeekTable rows={rows} series={metrics.series ?? []} platform="all" split={splitSeries} />,
    );
    const combined = host.querySelector(
      "[data-line='gross_sales_paise'] [data-cell='gross_sales_paise:2026-01-15']",
    );
    const tag = combined?.querySelector("[data-label='missing']");
    expect(tag?.textContent).toBe("Swiggy 15 Jan missing");
    const swiggy = host.querySelector(
      "[data-line='payout_pct:swiggy'] [data-cell='payout_pct:2026-01-16']",
    );
    expect(swiggy?.textContent).toContain("—");
    expect(swiggy?.querySelector("[data-label='missing']")?.textContent).toBe(
      "Swiggy 16 Jan missing",
    );
    const late = host.querySelector(
      "[data-line='payout_pct:swiggy'] [data-cell='payout_pct:2026-01-18']",
    );
    expect(late?.querySelector("[data-label='late']")?.textContent).toBe("Swiggy late");
    expect(late?.querySelector("[data-label='updating']")).toBeNull();
    expect(host.querySelector("[data-line='payout_pct:zomato'] [data-label]")).toBeNull();
  });

  it("marks a part week in the header", () => {
    const point = {
      from: "2026-01-01",
      to: "2026-01-05",
      restated: false,
      provisional: false,
      values: [metricValue("gross_sales_paise", "zomato", "paise", "sum", 100)],
      adjustments: { amountPaise: 0, byDate: [] },
      isPartialWeek: true,
    };
    const host = render(<WeekTable rows={rows.slice(0, 1)} series={[point]} platform="zomato" />);
    expect(host.querySelector("thead [data-label='partial_week']")).not.toBeNull();
  });

  it("keeps the metric and trend columns in place and shows a scroll cue", () => {
    const sizes: Record<string, number> = { scrollWidth: 1600, clientWidth: 700 };
    const originals = Object.keys(sizes).map((name) => {
      const original = Object.getOwnPropertyDescriptor(Element.prototype, name);
      Object.defineProperty(Element.prototype, name, {
        configurable: true,
        get: () => sizes[name],
      });
      return [name, original] as const;
    });
    try {
      const host = render(
        <WeekTable rows={rows} series={metrics.series ?? []} platform="all" split={splitSeries} />,
      );
      const scroller = host.querySelector<HTMLElement>(".owner-scroll");
      // It opens on the newest periods, so the cue points back to earlier ones.
      expect(scroller?.dataset.moreLeft).toBe("true");
      expect(host.querySelector(".owner-fade-left")?.getAttribute("data-visible")).toBe("true");
      if (scroller) scroller.scrollLeft = 0;
      act(() => scroller?.dispatchEvent(new Event("scroll")));
      expect(scroller?.dataset.moreRight).toBe("true");
      expect(host.querySelector(".owner-fade-right")?.getAttribute("data-visible")).toBe("true");
      for (const cell of host.querySelectorAll("tbody tr:first-child .owner-sticky")) {
        expect(cell.className).toMatch(/owner-col-(metric|trend)/);
      }
    } finally {
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(Element.prototype, name, original);
        else delete (Element.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  });

  it("stacks a card per metric on a phone, with platform lines and the same labels", () => {
    phone(true);
    const host = render(
      <WeekTable rows={rows} series={metrics.series ?? []} platform="all" split={splitSeries} />,
    );
    expect(host.querySelector("table")).toBeNull();
    const cards = host.querySelectorAll("[data-testid='metric-cards'] > article");
    expect(cards).toHaveLength(2);
    const payout = host.querySelector("article[data-row='payout_pct']");
    expect(payout?.querySelector("[data-line='payout_pct:zomato']")).not.toBeNull();
    expect(payout?.querySelector("[data-line='payout_pct:swiggy']")).not.toBeNull();
    const swiggyLate = payout?.querySelector(
      "[data-line='payout_pct:swiggy'] [data-cell='payout_pct:2026-01-18']",
    );
    expect(swiggyLate?.textContent).toContain("Swiggy late");
    const swiggyGap = payout?.querySelector(
      "[data-line='payout_pct:swiggy'] [data-cell='payout_pct:2026-01-16']",
    );
    expect(swiggyGap?.textContent).toContain("Swiggy 16 Jan missing");
    expect(payout?.querySelector("[data-cell='payout_pct:2026-01-05']")).toBeNull();
    click(
      [...(payout?.querySelectorAll("button") ?? [])].find((item) =>
        item.textContent?.startsWith("Show earlier"),
      ),
    );
    expect(payout?.querySelector("[data-cell='payout_pct:2026-01-05']")).not.toBeNull();
  });

  it("draws gaps cleanly: no stray dot after a gap", () => {
    const host = render(<Sparkline label="trend" points={[1, 2, null, 4, 5]} />);
    expect(host.querySelectorAll("polyline")).toHaveLength(2);
    const withStray = render(<Sparkline label="trend" points={[1, 2, 3, null, null, 6, null]} />);
    expect(withStray.querySelectorAll("circle")).toHaveLength(0);
    expect(withStray.querySelectorAll("polyline")).toHaveLength(1);
    const lone = render(<Sparkline label="trend" points={[null, 6, null]} />);
    expect(lone.querySelectorAll("circle")).toHaveLength(1);
    const flat = render(<Sparkline label="trend" points={[5, 5, 5]} height={24} />);
    expect(flat.querySelector("polyline")?.getAttribute("points")).toContain(",12.0");
  });

  it("leaves chart gaps and names them", () => {
    const values = seriesValues(
      BLOCKS_FIXTURE.split.swiggy?.series ?? [],
      "gross_sales_paise",
      "swiggy",
    );
    expect(values.filter((value) => value == null)).toHaveLength(3);
    const chart = render(
      <TrendChart
        title="Sales"
        labels={["5 Jan", "6 Jan", "7 Jan"]}
        values={[100, null, 300]}
        unit="paise"
        missingLabel="No figure for"
      />,
    );
    expect(chart.querySelectorAll("rect")).toHaveLength(2);
    expect(chart.querySelector("[data-testid='chart-missing']")?.textContent).toBe(
      "No figure for: 6 Jan",
    );
  });
});

describe("excel", () => {
  it("writes the same numbers as the payload, with empty missing cells", () => {
    const series = BLOCKS_FIXTURE.split.swiggy?.series ?? [];
    const sheet = metricsSheet(
      "Metrics",
      [{ key: "gross_sales_paise", label: "Sales" }],
      series,
      "swiggy",
      {
        metric: "Metric",
        notes: "Notes",
        missing: "Missing",
        late: "Late",
        byPlatform: "Shown per platform",
      },
    );
    const first = series[0]?.values.find((value) => value.key === "gross_sales_paise")?.value ?? 0;
    expect(sheet.rows[0]?.[0]).toBe("Metric");
    expect(sheet.rows[1]?.[1]).toBe(first / 100);
    expect(sheet.rows[1]?.[11]).toBeNull();
    expect(String(sheet.rows[1]?.at(-1))).toContain("Missing: 2026-01-15");
    expect(String(sheet.rows[1]?.at(-1))).toContain("Late: 18 Jan");
    const bytes = buildXlsx([sheet]);
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain(`<c r="B2"><v>${first / 100}</v></c>`);
    expect(text).not.toContain('r="L2"');
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("money went", () => {
  it("splits each ₹100 and lists unknown lines instead of ₹0", () => {
    const money = BLOCKS_FIXTURE.moneyWent;
    expect(perHundred(1_900_000, 10_000_000)).toBe(19);
    const host = render(
      <MoneyWent
        title="Where each ₹100 went"
        basePaise={money?.basePaise ?? null}
        lines={money?.lines ?? []}
      />,
    );
    expect(host.querySelector("[data-line='commission']")?.textContent).toContain("₹19.0");
    expect(host.querySelector("[data-line='paid']")?.textContent).toContain(
      "Paid to you (payout, not profit)",
    );
    expect(host.querySelector("[data-line='paid']")?.textContent).toContain("₹55.6");
    expect(host.textContent).not.toContain("You kept");
    expect(host.textContent).toContain("Not known yet: Adjustments");
    act(() => root?.unmount());
    const empty = render(<MoneyWent title="Where each ₹100 went" basePaise={0} lines={[]} />);
    expect(empty.textContent).toContain("Not available");
  });
});

describe("blocks test page", () => {
  it("draws every block from the made-up fixture and switches to charts", () => {
    const host = render(<OwnerBlocksPage />);
    expect(host.textContent).toContain("Sample Kitchen");
    expect(host.textContent).toContain("Customers & funnel");
    expect(host.querySelector("[aria-label='Filters']")).not.toBeNull();
    expect(host.querySelectorAll("[data-metric]")).toHaveLength(4);
    expect(host.querySelector("table")).not.toBeNull();
    expect(host.querySelector("[role='status']")?.textContent).toContain("Swiggy");
    click(button(host, "Charts"));
    expect(host.querySelector("table")).toBeNull();
    expect(host.querySelectorAll("figure")).toHaveLength(2);
    expect(host.textContent).not.toMatch(/Mynt|Pyvot/);
  });

  it("uses a local snapshot when one is handed to it", () => {
    window.__OWNER_BLOCKS_DATA__ = { ...BLOCKS_FIXTURE, restaurantName: "Local Snapshot" };
    const host = render(<OwnerBlocksPage />);
    expect(host.textContent).toContain("Local Snapshot");
    delete window.__OWNER_BLOCKS_DATA__;
  });
});
