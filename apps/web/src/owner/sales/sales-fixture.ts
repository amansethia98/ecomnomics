import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import type { FixtureOptions } from "../blocks/fixture-source";
import { fixtureSource } from "../blocks/fixture-source";
import type { MetricsPart, MetricsSource } from "../blocks/source";
import { OPTIONAL_KEYS, SALES_KEY, SALES_SOURCE_KEYS, salesKeyFor } from "./sales-model";

/**
 * Made-up numbers shaped like the real numbers service answers the Sales
 * screen: each platform's own sales key, aov_paise, net_payout_paise from
 * settled days, and (when `derived`) the later derived figures. With
 * `derived: false` it refuses those keys the way a service without them does,
 * so the screen's "leave them out" path can be tried.
 */
export function salesFixtureSource(
  options: { derived?: boolean } & FixtureOptions = {},
): MetricsSource {
  const derived = options.derived ?? true;
  const inner = fixtureSource(options);
  return {
    context: inner.context,
    async read(params) {
      const keys = (params.get("keys") ?? "").split(",").filter(Boolean);
      if (!derived && keys.some((key) => (OPTIONAL_KEYS as readonly string[]).includes(key))) {
        throw new Error("Local API answered 400");
      }
      return realShaped(await inner.read(params), derived, inner.context.platforms.length);
    },
  };
}

function copy(
  from: OwnerMetricValue,
  key: string,
  unit: OwnerMetricValue["unit"],
  kind: OwnerMetricValue["kind"],
  value: number | null,
): OwnerMetricValue {
  const empty = value == null;
  return {
    ...from,
    key,
    unit,
    kind,
    value,
    status: empty ? "not_available" : from.status,
  };
}

function convert(
  list: OwnerMetricValue[],
  derived: boolean,
  platformCount: number,
): OwnerMetricValue[] {
  const out: OwnerMetricValue[] = [];
  const find = (key: string, platform: string) =>
    list.find((item) => item.key === key && item.platform === platform);
  for (const item of list) {
    if (item.key === "gross_sales_paise") {
      if (item.platform !== "all") out.push({ ...item, key: salesKeyFor(item.platform) });
      continue;
    }
    if (item.key === "gross_aov_paise") {
      out.push({ ...item, key: "aov_paise" });
      continue;
    }
    if (item.key === "commission_pct" && !derived) continue;
    out.push(item);
    if (item.platform === "all") continue;
    const sales = find("gross_sales_paise", item.platform);
    if (item.key === "payout_pct" && sales?.value != null && item.value != null) {
      // Payout money covers only the days that have settled.
      const share = sales.coverageDays ? item.coverageDays / sales.coverageDays : 0;
      out.push(
        copy(
          item,
          "net_payout_paise",
          "paise",
          "sum",
          Math.round((sales.value * item.value * share) / 100),
        ),
      );
    }
    if (derived && item.key === "commission_pct" && item.value != null) {
      out.push(
        copy(item, "charges_pct", "pct", "ratio", Math.round((item.value + 5.4) * 100) / 100),
      );
    }
    const aov = find("gross_aov_paise", item.platform);
    if (
      derived &&
      item.key === "effective_discount_pct" &&
      aov?.value != null &&
      item.value != null
    ) {
      out.push(
        copy(
          item,
          "avg_discount_per_order_paise",
          "paise",
          "ratio",
          Math.round((aov.value * item.value) / 100),
        ),
      );
    }
  }
  const named = out.filter((item) => item.key === "net_payout_paise");
  const [first] = named;
  if (
    first &&
    named.length === platformCount &&
    named.length > 1 &&
    named.every((item) => item.value != null)
  ) {
    out.push({
      ...first,
      platform: "all",
      value: named.reduce((sum, item) => sum + (item.value ?? 0), 0),
      missingDates: [...new Set(named.flatMap((item) => item.missingDates))].sort(),
      coverageDays: Math.min(...named.map((item) => item.coverageDays)),
    });
  }
  return out;
}

const SUMMED = new Set([
  ...Object.values(SALES_SOURCE_KEYS),
  SALES_KEY,
  "delivered_orders",
  "ad_spend_paise",
  "net_payout_paise",
]);

function deltaList(now: OwnerMetricValue[], before: OwnerMetricValue[]): OwnerMetricDelta[] {
  return now.map((item) => {
    const then = before.find((entry) => entry.key === item.key && entry.platform === item.platform);
    const a = item.status === "ok" ? item.value : null;
    const b = then?.status === "ok" ? then.value : null;
    const change = a != null && b != null ? a - b : null;
    return {
      key: item.key,
      platform: item.platform,
      current: a,
      comparison: b,
      delta: change,
      deltaPct: change != null && b ? change / b : null,
      contribution: SUMMED.has(item.key) ? change : null,
    };
  });
}

function realShaped(part: MetricsPart, derived: boolean, platformCount: number): MetricsPart {
  const values = convert(part.values, derived, platformCount);
  const compare = part.compare && {
    ...part.compare,
    values: convert(part.compare.values, derived, platformCount),
    deltas: [] as OwnerMetricDelta[],
  };
  if (compare) compare.deltas = deltaList(values, compare.values);
  return {
    ...part,
    values,
    series:
      part.series?.map((point) => ({
        ...point,
        values: convert(point.values, derived, platformCount),
      })) ?? null,
    compare,
  };
}
