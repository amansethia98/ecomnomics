import { ownerOutletColorVars, ownerOutletPalette, ownerPalette } from "@rakazo/ui-tokens";
import { describe, expect, it } from "vitest";
import type { OutletSeries, OverviewOutlet, OverviewPoint, PlatformSeries } from "./overview-model";
import {
  groupOutletLines,
  OTHERS_ID,
  OUTLET_LINE_CAP,
  othersLegendLabel,
  outletDaily,
  outletMetricValue,
  rankOutlets,
} from "./overview-outlet-lines";

const series = (salesPaise: number, orders: number): PlatformSeries => ({ salesPaise, orders });

function part(salesPaise: number, orders: number): OutletSeries {
  // All of it on a combined total; platform split is unused by these tests.
  const half = { salesPaise: Math.round(salesPaise / 2), orders: Math.round(orders / 2) };
  return {
    salesPaise,
    orders,
    zomato: half,
    swiggy: { salesPaise: salesPaise - half.salesPaise, orders: orders - half.orders },
  };
}

function point(
  date: string,
  outlets: Record<string, { salesPaise: number; orders: number }>,
): OverviewPoint {
  const parts = Object.fromEntries(
    Object.entries(outlets).map(([id, value]) => [id, part(value.salesPaise, value.orders)]),
  );
  const salesPaise = Object.values(outlets).reduce((sum, item) => sum + item.salesPaise, 0);
  const orders = Object.values(outlets).reduce((sum, item) => sum + item.orders, 0);
  return {
    date,
    salesPaise,
    orders,
    zomato: series(0, 0),
    swiggy: series(0, 0),
    outlets: parts,
  };
}

function outlets(...names: string[]): OverviewOutlet[] {
  return names.map((name) => ({
    id: `outlet-${name.toLowerCase().replace(/\s+/g, "-")}`,
    name,
  }));
}

describe("groupOutletLines", () => {
  it("ranks by the period's sales and keeps a short list as one line each, in that order", () => {
    const list = outlets("Cedar", "Salt Lake", "Howrah");
    const daily = [
      point("2026-11-25", {
        "outlet-cedar": { salesPaise: 100, orders: 2 },
        "outlet-salt-lake": { salesPaise: 500, orders: 10 },
        "outlet-howrah": { salesPaise: 300, orders: 6 },
      }),
      point("2026-11-26", {
        "outlet-cedar": { salesPaise: 100, orders: 2 },
        "outlet-salt-lake": { salesPaise: 500, orders: 10 },
        "outlet-howrah": { salesPaise: 200, orders: 4 },
      }),
    ];
    const lines = groupOutletLines(list, daily);
    expect(lines.map((line) => line.name)).toEqual(["Salt Lake", "Howrah", "Cedar"]);
    expect(lines.map((line) => line.color)).toEqual([...ownerOutletColorVars.slice(0, 3)]);
    expect(lines.some((line) => line.id === OTHERS_ID)).toBe(false);
    expect(lines).toHaveLength(3);
  });

  it("keeps one line when only one outlet is selected", () => {
    const list = outlets("Salt Lake");
    const daily = [point("2026-11-25", { "outlet-salt-lake": { salesPaise: 800, orders: 8 } })];
    const lines = groupOutletLines(list, daily);
    expect(lines).toEqual([
      {
        id: "outlet-salt-lake",
        name: "Salt Lake",
        color: ownerOutletColorVars[0],
        memberIds: ["outlet-salt-lake"],
        plotted: true,
      },
    ]);
  });

  it("shows the top 5 plus a text-only Others row when there are more than 5", () => {
    const list = outlets("A", "B", "C", "D", "E", "F", "G", "H");
    // Sales: H 800, G 700, F 600, E 500, D 400, C 300, B 200, A 100
    const daily = [
      point("2026-11-25", {
        "outlet-a": { salesPaise: 100, orders: 10 },
        "outlet-b": { salesPaise: 200, orders: 10 },
        "outlet-c": { salesPaise: 300, orders: 10 },
        "outlet-d": { salesPaise: 400, orders: 10 },
        "outlet-e": { salesPaise: 500, orders: 10 },
        "outlet-f": { salesPaise: 600, orders: 10 },
        "outlet-g": { salesPaise: 700, orders: 10 },
        "outlet-h": { salesPaise: 800, orders: 10 },
      }),
    ];
    const lines = groupOutletLines(list, daily);
    expect(lines).toHaveLength(OUTLET_LINE_CAP + 1);
    expect(lines.map((line) => line.name)).toEqual(["H", "G", "F", "E", "D", "3 more outlets"]);
    expect(lines.filter((line) => line.plotted).map((line) => line.color)).toEqual([
      ...ownerOutletColorVars.slice(0, 5),
    ]);
    expect(lines[5]?.id).toBe(OTHERS_ID);
    expect(lines[5]?.plotted).toBe(false);
    expect(lines[5]?.color).toBe("");
    expect(lines[5]?.memberIds).toEqual(["outlet-c", "outlet-b", "outlet-a"]);
    const hex = ownerOutletPalette.map((colour) => colour.toLowerCase());
    expect(hex).not.toContain(ownerPalette.zomato.toLowerCase());
    expect(hex).not.toContain(ownerPalette.swiggy.toLowerCase());
  });

  it("names the Others row with a singular or plural count", () => {
    expect(othersLegendLabel(20)).toBe("20 more outlets");
    expect(othersLegendLabel(1)).toBe("1 more outlet");
  });

  it("breaks a sales tie by name so the rank is stable", () => {
    const list = outlets("Zed", "Ann");
    const daily = [
      point("2026-11-25", {
        "outlet-zed": { salesPaise: 100, orders: 1 },
        "outlet-ann": { salesPaise: 100, orders: 4 },
      }),
    ];
    expect(rankOutlets(list, daily).map((item) => item.name)).toEqual(["Ann", "Zed"]);
  });

  it("computes Others AOV as its sales ÷ its orders, not an average of the AOVs", () => {
    const list = outlets("A", "B", "C", "D", "E", "F", "G");
    // Top 5 (A–E) are ignored for Others. F: 1000 paise / 1 order (AOV 10). G: 100 paise / 10 orders (AOV 0.1).
    // Average of AOVs would be 5.05; the group's AOV is 1100/11 = 1.
    const daily = [
      point("2026-11-25", {
        "outlet-a": { salesPaise: 9000, orders: 9 },
        "outlet-b": { salesPaise: 8000, orders: 8 },
        "outlet-c": { salesPaise: 7000, orders: 7 },
        "outlet-d": { salesPaise: 6000, orders: 6 },
        "outlet-e": { salesPaise: 5000, orders: 5 },
        "outlet-f": { salesPaise: 1000, orders: 1 },
        "outlet-g": { salesPaise: 100, orders: 10 },
      }),
    ];
    const lines = groupOutletLines(list, daily);
    const others = lines.find((line) => line.id === OTHERS_ID);
    expect(others).toBeTruthy();
    expect(outletMetricValue(daily, others?.memberIds ?? [], "aov")).toBe(1);
    expect(outletMetricValue(daily, others?.memberIds ?? [], "sales")).toBe(11);
    expect(outletMetricValue(daily, others?.memberIds ?? [], "orders")).toBe(11);
    const summed = outletDaily(daily, others?.memberIds ?? []);
    expect(summed[0]?.salesPaise).toBe(1100);
    expect(summed[0]?.orders).toBe(11);
  });

  it("answers an empty selection with no lines", () => {
    expect(groupOutletLines([], [point("2026-11-25", {})])).toEqual([]);
  });
});
