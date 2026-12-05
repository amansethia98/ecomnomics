import type {
  OwnerMetricDelta,
  OwnerMetricsSeriesPoint,
  OwnerMetricValue,
} from "@rakazo/contracts";
import type { BlocksData } from "./data";

/**
 * Made-up figures for tests and the dev blocks page. Not any real restaurant.
 * Swiggy is missing 15–16 Jan and late on 18 Jan, Zomato is complete.
 */
type P = "all" | "zomato" | "swiggy";

export function metricValue(
  key: string,
  platform: P,
  unit: OwnerMetricValue["unit"],
  kind: OwnerMetricValue["kind"],
  value: number | null,
  extra: Partial<OwnerMetricValue> = {},
): OwnerMetricValue {
  return {
    key,
    platform,
    unit,
    kind,
    accuracy: "exact",
    value,
    status: "ok",
    coverageDays: 1,
    expectedDays: 1,
    missingDates: [],
    updatingDates: [],
    partialDates: [],
    provisional: false,
    restated: false,
    health: "fresh",
    ...extra,
  };
}

const DAYS = Array.from({ length: 14 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 0, 5 + index));
  return date.toISOString().slice(0, 10);
});
const SWIGGY_MISSING = new Set(["2026-01-15", "2026-01-16"]);
const LATE_DAY = "2026-01-18";

function next(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

interface DayFigures {
  sales: number;
  orders: number;
  ads: number;
  discount: number;
  payout: number;
  commission: number;
}

function figures(platform: "zomato" | "swiggy", index: number): DayFigures | null {
  const day = DAYS[index] ?? "";
  if (platform === "swiggy" && (SWIGGY_MISSING.has(day) || day === LATE_DAY)) return null;
  const weekend = index % 7 >= 5;
  const base = platform === "zomato" ? 40 : 25;
  const orders = base + (weekend ? 12 : 0) + (index % 3);
  const sales = orders * (platform === "zomato" ? 31_000 : 28_500);
  return {
    sales,
    orders,
    ads: index % 4 === 0 ? 0 : platform === "zomato" ? 60_000 : 35_000,
    discount: Math.round(sales * 0.08),
    payout: Math.round(sales * 0.68),
    commission: Math.round(sales * (platform === "zomato" ? 0.2 : 0.18)),
  };
}

function platformValues(
  platform: "zomato" | "swiggy",
  f: DayFigures | null,
  day: string,
): OwnerMetricValue[] {
  const extra: Partial<OwnerMetricValue> =
    f == null
      ? day === LATE_DAY
        ? { health: "late", coverageDays: 0, status: "updating" }
        : { health: "missing", coverageDays: 0, missingDates: [day] }
      : {};
  const ratio = (num: number, den: number) =>
    den === 0 ? null : Math.round((num / den) * 10_000) / 100;
  return [
    metricValue("gross_sales_paise", platform, "paise", "sum", f?.sales ?? null, extra),
    metricValue("delivered_orders", platform, "count", "sum", f?.orders ?? null, extra),
    metricValue(
      "gross_aov_paise",
      platform,
      "paise",
      "ratio",
      f ? Math.round(f.sales / f.orders) : null,
      extra,
    ),
    metricValue("ad_spend_paise", platform, "paise", "sum", f?.ads ?? null, extra),
    metricValue("payout_pct", platform, "pct", "ratio", f ? ratio(f.payout, f.sales) : null, extra),
    metricValue(
      "effective_discount_pct",
      platform,
      "pct",
      "ratio",
      f ? ratio(f.discount, f.sales) : null,
      extra,
    ),
    metricValue(
      "commission_pct",
      platform,
      "pct",
      "ratio",
      f ? ratio(f.commission, f.sales) : null,
      extra,
    ),
  ];
}

function combined(z: DayFigures | null, s: DayFigures | null, day: string): OwnerMetricValue[] {
  const swiggyGap = s == null;
  const extra: Partial<OwnerMetricValue> = swiggyGap
    ? day === LATE_DAY
      ? { health: "late", coverageDays: 1, expectedDays: 2 }
      : { health: "missing", coverageDays: 1, expectedDays: 2, missingDates: [day] }
    : {};
  const sum = (pick: (f: DayFigures) => number) => (z ? pick(z) : 0) + (s ? pick(s) : 0);
  return [
    metricValue(
      "gross_sales_paise",
      "all",
      "paise",
      "sum",
      sum((f) => f.sales),
      extra,
    ),
    metricValue(
      "delivered_orders",
      "all",
      "count",
      "sum",
      sum((f) => f.orders),
      extra,
    ),
    metricValue(
      "ad_spend_paise",
      "all",
      "paise",
      "sum",
      sum((f) => f.ads),
      extra,
    ),
  ];
}

function point(day: string, values: OwnerMetricValue[]): OwnerMetricsSeriesPoint {
  return {
    from: day,
    to: next(day),
    restated: false,
    provisional: false,
    values,
    adjustments: { amountPaise: 0, byDate: [] },
  };
}

function totals(platform: "zomato" | "swiggy") {
  const days = DAYS.map((_, index) => figures(platform, index)).filter(
    (f): f is DayFigures => f != null,
  );
  const add = (pick: (f: DayFigures) => number) => days.reduce((sum, f) => sum + pick(f), 0);
  return {
    sales: add((f) => f.sales),
    orders: add((f) => f.orders),
    ads: add((f) => f.ads),
    discount: add((f) => f.discount),
    payout: add((f) => f.payout),
    commission: add((f) => f.commission),
  };
}

function windowValues(platform: "zomato" | "swiggy"): OwnerMetricValue[] {
  const t = totals(platform);
  const extra: Partial<OwnerMetricValue> =
    platform === "swiggy"
      ? { health: "mixed", coverageDays: 11, expectedDays: 14, missingDates: [...SWIGGY_MISSING] }
      : { coverageDays: 14, expectedDays: 14 };
  return [
    metricValue("gross_sales_paise", platform, "paise", "sum", t.sales, extra),
    metricValue("delivered_orders", platform, "count", "sum", t.orders, extra),
    metricValue(
      "gross_aov_paise",
      platform,
      "paise",
      "ratio",
      Math.round(t.sales / t.orders),
      extra,
    ),
    metricValue("ad_spend_paise", platform, "paise", "sum", t.ads, extra),
    metricValue(
      "payout_pct",
      platform,
      "pct",
      "ratio",
      Math.round((t.payout / t.sales) * 10_000) / 100,
      extra,
    ),
    metricValue(
      "effective_discount_pct",
      platform,
      "pct",
      "ratio",
      Math.round((t.discount / t.sales) * 10_000) / 100,
      extra,
    ),
    metricValue(
      "commission_pct",
      platform,
      "pct",
      "ratio",
      Math.round((t.commission / t.sales) * 10_000) / 100,
      extra,
    ),
  ];
}

function delta(
  key: string,
  platform: P,
  current: number | null,
  comparison: number | null,
  summable: boolean,
): OwnerMetricDelta {
  const change = current != null && comparison != null ? current - comparison : null;
  return {
    key,
    platform,
    current,
    comparison,
    delta: change,
    // The numbers service sends a fraction (-0.31 is -31%).
    deltaPct: change != null && comparison ? change / comparison : null,
    contribution: summable ? change : null,
  };
}

const zSeries = DAYS.map((day, index) =>
  point(day, platformValues("zomato", figures("zomato", index), day)),
);
const sSeries = DAYS.map((day, index) =>
  point(day, platformValues("swiggy", figures("swiggy", index), day)),
);
const z = windowValues("zomato");
const s = windowValues("swiggy");
const zt = totals("zomato");
const st = totals("swiggy");
const allValues: OwnerMetricValue[] = [
  metricValue("gross_sales_paise", "all", "paise", "sum", zt.sales + st.sales, {
    health: "mixed",
    coverageDays: 14,
    expectedDays: 14,
    missingDates: [...SWIGGY_MISSING],
  }),
  metricValue("delivered_orders", "all", "count", "sum", zt.orders + st.orders, {
    health: "mixed",
    missingDates: [...SWIGGY_MISSING],
  }),
  metricValue("ad_spend_paise", "all", "paise", "sum", zt.ads + st.ads, {
    health: "mixed",
    missingDates: [...SWIGGY_MISSING],
  }),
  ...z.filter((value) => value.kind === "ratio"),
  ...s.filter((value) => value.kind === "ratio"),
];

export const BLOCKS_FIXTURE: BlocksData = {
  restaurantName: "Sample Kitchen",
  today: "2026-01-19",
  outlets: [
    { id: "outlet-a", name: "Outlet A" },
    { id: "outlet-b", name: "Outlet B" },
  ],
  platforms: ["zomato", "swiggy"],
  metrics: {
    platform: "all",
    from: DAYS[0] ?? "",
    to: "2026-01-19",
    grain: "day",
    lagBanner: true,
    lastCompleteDay: "2026-01-17",
    note: null,
    values: allValues,
    series: DAYS.map((day, index) =>
      point(day, [
        ...combined(figures("zomato", index), figures("swiggy", index), day),
        ...(zSeries[index]?.values.filter((value) => value.kind === "ratio") ?? []),
        ...(sSeries[index]?.values.filter((value) => value.kind === "ratio") ?? []),
      ]),
    ),
    compare: {
      kind: "previous_period",
      from: "2025-12-22",
      to: "2026-01-05",
      values: [],
      deltas: [
        delta("gross_sales_paise", "all", zt.sales + st.sales, 2_480_000_00 / 10, true),
        delta("delivered_orders", "all", zt.orders + st.orders, 900, true),
        delta("ad_spend_paise", "all", zt.ads + st.ads, 1_100_000, true),
        delta(
          "payout_pct",
          "zomato",
          z.find((v) => v.key === "payout_pct")?.value ?? null,
          66.5,
          false,
        ),
        delta(
          "payout_pct",
          "swiggy",
          s.find((v) => v.key === "payout_pct")?.value ?? null,
          69.1,
          false,
        ),
      ],
    },
  },
  split: {
    zomato: { values: z, series: zSeries, compare: null },
    swiggy: { values: s, series: sSeries, compare: null },
  },
  moneyWent: {
    platform: "zomato",
    from: "2026-01-05",
    to: "2026-01-12",
    basePaise: 1_000_000_00 / 10,
    lines: [
      { id: "commission", label: "Commission", paise: 1_900_000 },
      { id: "fees", label: "Platform fees", paise: 450_000 },
      { id: "taxes", label: "GST on fees", paise: 423_000 },
      { id: "tds", label: "TDS", paise: 100_000 },
      { id: "tcs", label: "TCS", paise: 50_000 },
      { id: "ads", label: "Ads", paise: 600_000 },
      { id: "discounts", label: "Discounts", paise: 800_000 },
      { id: "complaints", label: "Complaints & cancellations", paise: 120_000 },
      { id: "adjustments", label: "Adjustments", paise: null },
    ],
  },
};
