import { ownerOutletColorVars } from "@rakazo/ui-tokens";
import type { OverviewOutlet, OverviewPoint, PlatformSeries, TrendMetric } from "./overview-model";

export const OUTLET_LINE_CAP = 5;
export const OTHERS_ID = "others";

/** Legend label for the outlets not drawn: "20 more outlets", or "1 more outlet". */
export function othersLegendLabel(count: number): string {
  return count === 1 ? "1 more outlet" : `${count} more outlets`;
}

export type OutletChartLine = {
  id: string;
  name: string;
  color: string;
  memberIds: string[];
  /** False for the Others summary: it stays in the legend, but is not drawn. */
  plotted: boolean;
};

const emptySeries = (): PlatformSeries => ({ salesPaise: 0, orders: 0 });

function partOf(point: OverviewPoint, id: string): PlatformSeries {
  const part = point.outlets?.[id];
  if (!part) return emptySeries();
  return { salesPaise: part.salesPaise, orders: part.orders };
}

/** Period sales and orders for one outlet (or a set, for Others). Ranking always uses sales. */
export function outletPeriodTotals(
  daily: readonly OverviewPoint[],
  memberIds: readonly string[],
): { salesPaise: number; orders: number } {
  let salesPaise = 0;
  let orders = 0;
  for (const point of daily) {
    for (const id of memberIds) {
      const part = partOf(point, id);
      salesPaise += part.salesPaise;
      orders += part.orders;
    }
  }
  return { salesPaise, orders };
}

/**
 * The value an Outlet line shows for a metric over a period. Additive metrics sum;
 * an AOV-type metric is the group's own sales ÷ its own orders, never an average of AOVs.
 */
export function outletMetricValue(
  daily: readonly OverviewPoint[],
  memberIds: readonly string[],
  metric: TrendMetric,
): number {
  const { salesPaise, orders } = outletPeriodTotals(daily, memberIds);
  if (metric === "orders") return orders;
  if (metric === "aov") return orders === 0 ? 0 : Math.round(salesPaise / orders) / 100;
  return salesPaise / 100;
}

/** Rank selected outlets by this period's sales (then name, so a tie is stable). */
export function rankOutlets(
  outlets: readonly OverviewOutlet[],
  daily: readonly OverviewPoint[],
): Array<{ id: string; name: string; salesPaise: number; orders: number }> {
  return outlets
    .map((outlet) => {
      const totals = outletPeriodTotals(daily, [outlet.id]);
      return { id: outlet.id, name: outlet.name, ...totals };
    })
    .sort((a, b) => b.salesPaise - a.salesPaise || a.name.localeCompare(b.name));
}

/**
 * Lines for the Outlet tab: the top `cap` outlets by the period's sales, plus (when
 * there are more than `cap`) one Others row that sums the rest. Others is kept for
 * the legend and the readout, but is not plotted. Colours follow the fixed outlet
 * palette, in legend order (top seller first). One selected outlet is a single line.
 * There is never a Total line.
 */
export function groupOutletLines(
  outlets: readonly OverviewOutlet[],
  daily: readonly OverviewPoint[],
  options: { cap?: number; colors?: readonly string[] } = {},
): OutletChartLine[] {
  const cap = options.cap ?? OUTLET_LINE_CAP;
  const colors = options.colors ?? ownerOutletColorVars;
  const ranked = rankOutlets(outlets, daily);
  const colour = (index: number) =>
    colors[index] ?? colors[colors.length - 1] ?? "var(--owner-ink)";
  if (ranked.length <= cap) {
    return ranked.map((item, index) => ({
      id: item.id,
      name: item.name,
      color: colour(index),
      memberIds: [item.id],
      plotted: true,
    }));
  }
  const top = ranked.slice(0, cap);
  const rest = ranked.slice(cap);
  return [
    ...top.map((item, index) => ({
      id: item.id,
      name: item.name,
      color: colour(index),
      memberIds: [item.id],
      plotted: true,
    })),
    {
      id: OTHERS_ID,
      name: othersLegendLabel(rest.length),
      color: "",
      memberIds: rest.map((item) => item.id),
      plotted: false,
    },
  ];
}

/** A daily series for one Outlet line (a single outlet, or the Others group). */
export function outletDaily(
  daily: readonly OverviewPoint[],
  memberIds: readonly string[],
): OverviewPoint[] {
  return daily.map((point) => {
    let salesPaise = 0;
    let orders = 0;
    let zomato = emptySeries();
    let swiggy = emptySeries();
    for (const id of memberIds) {
      const part = point.outlets?.[id];
      if (!part) continue;
      salesPaise += part.salesPaise;
      orders += part.orders;
      zomato = {
        salesPaise: zomato.salesPaise + part.zomato.salesPaise,
        orders: zomato.orders + part.zomato.orders,
      };
      swiggy = {
        salesPaise: swiggy.salesPaise + part.swiggy.salesPaise,
        orders: swiggy.orders + part.swiggy.orders,
      };
    }
    return { ...point, salesPaise, orders, zomato, swiggy, outlets: point.outlets };
  });
}
