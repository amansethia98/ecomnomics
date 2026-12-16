import type {
  CompareAppMetricRow,
  CompareAppsBlock,
  CompareCell,
  CompareData,
  CompareMenuBlock,
  CompareMenuOutlet,
  CompareMenuScore,
  CompareOutletAppPair,
  CompareOutletRow,
  CompareOutletsBlock,
  ComparePer100App,
  PlatformBlock,
} from "@rakazo/contracts";
import {
  COMPARE_APPS_EXTRA_DEFS,
  COMPARE_APPS_FIXED_DEFS,
  COMPARE_APPS_METRIC_DEFS,
  COMPARE_MENU_DEFS,
  COMPARE_OUTLETS_EXTRA_KEYS,
  COMPARE_PER100_KEYS,
} from "@rakazo/contracts";
import { overviewFixture } from "../overview/overview-fixture";

export type CompareFixtureOptions = {
  /** Outlet count (made-up "Outlet N" names). Default 1. */
  outlets?: number;
  /** Connected apps. Default both. */
  platforms?: Array<"zomato" | "swiggy">;
  /**
   * Apps day rows: `live` = Last 7 with Swiggy not in yet (mock numbers);
   * `both` = 25 Nov – 1 Dec both apps; `partial` = one missing day; `empty` = no orders.
   */
  appsKind?: "live" | "both" | "partial" | "empty" | "zero";
  /**
   * Compare on with no earlier period: compareFrom/compareToInclusive null, no compareLabel
   * (matches live custom ranges before first stored day).
   */
  noEarlier?: boolean;
  /**
   * Compare off payload: compareFrom stays set, compareLabel omitted (matches live off
   * responses). Ignored when noEarlier is set.
   */
  comparisonOff?: boolean;
  /** Menu: scores | empty | connect | notGiven blanks | hidden (Zomato only). */
  menu?: "scores" | "empty" | "connect" | "hidden";
  /**
   * Per-outlet menu snapshot days (made-up ISO dates). When omitted every outlet shares
   * 2026-12-01. Length may be shorter than the outlet list; later outlets reuse the last day.
   */
  menuDays?: readonly string[];
  /** Mark one sales cell restated. */
  restated?: boolean;
  /** First outlet gets a 7-digit rupee sales figure (made-up) for Sales width checks. */
  bigSales?: boolean;
  /** First outlet gets a long made-up name (ellipsis in the sticky column). */
  longName?: boolean;
};

const RANGE_LIVE = { from: "2026-12-07", to: "2026-12-13" } as const;
const COMPARE_LIVE = { from: "2026-11-30", to: "2026-12-06" } as const;
const RANGE_BOTH = { from: "2026-11-25", to: "2026-12-01" } as const;
const COMPARE_BOTH = { from: "2026-11-18", to: "2026-11-24" } as const;

function cell(
  value: number | null,
  previous: number | null,
  extra?: Partial<CompareCell>,
): CompareCell {
  return { value, previous, ...extra };
}

function absent(kind: NonNullable<CompareCell["absent"]>): CompareCell {
  return { value: null, previous: null, absent: kind };
}

function per100App(
  from: string,
  toInclusive: string,
  paidOn: string,
  values: Record<(typeof COMPARE_PER100_KEYS)[number], [number, number]>,
): ComparePer100App {
  const cells = {} as ComparePer100App["cells"];
  for (const key of COMPARE_PER100_KEYS) {
    const [value, previous] = values[key];
    cells[key] = cell(value, previous);
  }
  return {
    from,
    toInclusive,
    paidOn,
    grossSalesPaise: 10_000_000,
    cells,
  };
}

/** Made-up per ₹100 figures (sum to ₹100 each column; same shape as the live layout). */
function fixturePer100(): CompareAppsBlock["per100"] {
  const zomato = per100App("2026-11-16", "2026-11-22", "2026-11-25", {
    app_charges: [24.1, 23.9],
    discounts_paid: [16.8, 17.5],
    ads: [15.2, 13.4],
    refunds_other: [-0.25, -0.4],
    paid_to_you: [44.15, 45.6],
  });
  const swiggy = per100App("2026-11-15", "2026-11-21", "2026-11-24", {
    app_charges: [22.5, 23.2],
    discounts_paid: [27.1, 25.0],
    ads: [12.4, 8.9],
    refunds_other: [0.4, 0.7],
    paid_to_you: [37.6, 42.2],
  });
  return {
    zomato,
    swiggy,
    previousZomato: null,
    previousSwiggy: null,
  };
}

type MetricNums = {
  z: [number | null, number | null];
  s: [number | null, number | null];
  zAbsent?: CompareCell["absent"];
  sAbsent?: CompareCell["absent"];
};

function buildDayRows(
  nums: Record<string, MetricNums>,
  options?: { noEarlier?: boolean; restated?: boolean },
): CompareAppMetricRow[] {
  const defs = [...COMPARE_APPS_FIXED_DEFS, ...COMPARE_APPS_EXTRA_DEFS];
  return defs.map((def) => {
    const row = nums[def.key] ?? {
      z: [null, null] as [number | null, number | null],
      s: [null, null] as [number | null, number | null],
      sAbsent: "not_given" as const,
      zAbsent: "not_given" as const,
    };
    const zPrev = options?.noEarlier ? null : row.z[1];
    const sPrev = options?.noEarlier ? null : row.s[1];
    let zomato: CompareCell = row.zAbsent ? absent(row.zAbsent) : cell(row.z[0], zPrev);
    let swiggy: CompareCell = row.sAbsent ? absent(row.sAbsent) : cell(row.s[0], sPrev);
    if (options?.restated && def.key === "sales" && zomato.value != null) {
      zomato = {
        ...zomato,
        restated: true,
        // Made-up from→to only — never a real restaurant figure.
        restatedHint: "Updated: Sales for 3 Dec was restated from ₹9,100 to ₹9,876",
      };
    }
    // One-app-only from defs
    if (def.availability === "zomato" && !row.sAbsent) {
      swiggy = absent("not_given");
    }
    if (def.availability === "swiggy" && !row.zAbsent) {
      zomato = absent("not_given");
    }
    return {
      key: def.key,
      unit: def.unit,
      higherIsBetter: def.higherIsBetter,
      zomato,
      swiggy,
    };
  });
}

/** Live case: Zomato filled, Swiggy not_in_yet for day rows (made-up; ratios match the layout). */
function liveDayNums(): Record<string, MetricNums> {
  return {
    sales: { z: [9_876_500, 7_844_700], s: [null, null], sAbsent: "not_in_yet" },
    orders: { z: [184, 161], s: [null, null], sAbsent: "not_in_yet" },
    aov: { z: [53_700, 48_700], s: [null, null], sAbsent: "not_in_yet" },
    discount_per_order: { z: [14_800, 11_200], s: [null, null], sAbsent: "not_in_yet" },
    new_customer_orders: { z: [88, 82], s: [null, null], sAbsent: "not_in_yet" },
    prep_time: { z: [10.5, 7.4], s: [null, null], sAbsent: "not_in_yet" },
    complaints: { z: [4, 1], s: [null, null], sAbsent: "not_in_yet" },
    repeat_customer_orders: { z: [76, 66], s: [null, null], sAbsent: "not_in_yet" },
    lapsed_dormant_orders: { z: [11, 9], s: [null, null], sAbsent: "not_in_yet" },
    impressions: { z: [11_700, 10_400], s: [null, null], sAbsent: "not_in_yet" },
    menu_opens: { z: [3_010, 2_730], s: [null, null], sAbsent: "not_in_yet" },
    cart_builds: { z: [840, 750], s: [null, null], sAbsent: "not_in_yet" },
    rated_orders: { z: [132, 122], s: [null, null], sAbsent: "not_in_yet" },
    poor_rated_orders: { z: [7, 5], s: [null, null], sAbsent: "not_in_yet" },
    late_10_min: { z: [10, 8], s: [null, null], sAbsent: "not_in_yet" },
    ads_orders: { z: [21, 17], s: [null, null], sAbsent: "not_in_yet" },
    ads_sales: { z: [1_130_000, 920_000], s: [null, null], sAbsent: "not_in_yet" },
    rating: { z: [4.31, 4.27], s: [null, null], sAbsent: "not_given" },
    lunch_orders: { z: [66, 61], s: [null, null], sAbsent: "not_given" },
    dinner_orders: { z: [85, 75], s: [null, null], sAbsent: "not_given" },
    cancelled_by_you: {
      z: [null, null],
      zAbsent: "not_given",
      s: [null, null],
      sAbsent: "not_in_yet",
    },
  };
}

/** Both apps on 25 Nov – 1 Dec (made-up figures; same relationships). */
function bothDayNums(): Record<string, MetricNums> {
  return {
    sales: { z: [9_612_800, 9_221_400], s: [7_084_500, 7_138_200] },
    orders: { z: [194, 181], s: [147, 159] },
    aov: { z: [49_500, 50_900], s: [48_200, 44_900] },
    discount_per_order: { z: [11_200, 11_300], s: [18_400, 16_500] },
    new_customer_orders: { z: [104, 80], s: [42, 61] },
    prep_time: { z: [7.2, 8.5], s: [8.4, 9.8] },
    complaints: { z: [3, 1], s: [0, 4] },
    repeat_customer_orders: { z: [83, 85], s: [66, 71] },
    lapsed_dormant_orders: { z: [13, 11], s: [8, 10] },
    impressions: { z: [11_100, 10_500], s: [8_850, 8_560] },
    menu_opens: { z: [2_870, 2_630], s: [2_260, 2_070] },
    cart_builds: { z: [810, 770], s: [570, 545] },
    rated_orders: { z: [141, 132], s: [103, 94] },
    poor_rated_orders: { z: [6, 5], s: [4, 5] },
    late_10_min: { z: [8, 10], s: [11, 13] },
    ads_orders: { z: [19, 17], s: [14, 11] },
    ads_sales: { z: [1_035_000, 940_000], s: [680_000, 640_000] },
    rating: { z: [4.34, 4.29], s: [null, null], sAbsent: "not_given" },
    lunch_orders: { z: [71, 66], s: [null, null], sAbsent: "not_given" },
    dinner_orders: { z: [89, 83], s: [null, null], sAbsent: "not_given" },
    cancelled_by_you: { z: [null, null], zAbsent: "not_given", s: [3, 5] },
  };
}

function zeroDayNums(): Record<string, MetricNums> {
  const z: MetricNums = { z: [0, 0], s: [0, 0] };
  return {
    sales: z,
    orders: z,
    aov: { z: [null, null], s: [null, null], zAbsent: "no_orders", sAbsent: "no_orders" },
    discount_per_order: {
      z: [null, null],
      s: [null, null],
      zAbsent: "no_orders",
      sAbsent: "no_orders",
    },
    new_customer_orders: z,
    prep_time: {
      z: [null, null],
      s: [null, null],
      zAbsent: "no_orders",
      sAbsent: "no_orders",
    },
    complaints: z,
    repeat_customer_orders: z,
    lapsed_dormant_orders: z,
    impressions: z,
    menu_opens: z,
    cart_builds: z,
    rated_orders: z,
    poor_rated_orders: z,
    late_10_min: z,
    ads_orders: z,
    ads_sales: z,
    rating: { z: [null, null], zAbsent: "no_orders", s: [null, null], sAbsent: "not_given" },
    lunch_orders: { z: [0, 0], s: [null, null], sAbsent: "not_given" },
    dinner_orders: { z: [0, 0], s: [null, null], sAbsent: "not_given" },
    cancelled_by_you: { z: [null, null], zAbsent: "not_given", s: [0, 0] },
  };
}

function buildAppsBlock(
  options: CompareFixtureOptions,
  apps: Array<"zomato" | "swiggy">,
): CompareAppsBlock {
  const kind = options.appsKind ?? "live";
  const per100 = fixturePer100();

  if (kind === "empty") {
    return {
      kind: "empty",
      apps,
      sharedDays: [],
      missingDays: [],
      missingApp: null,
      rangeFrom: RANGE_LIVE.from,
      rangeToInclusive: RANGE_LIVE.to,
      compareFrom: options.noEarlier ? null : COMPARE_LIVE.from,
      compareToInclusive: options.noEarlier ? null : COMPARE_LIVE.to,
      notInYet: null,
      dayRows: buildDayRows({}, { noEarlier: options.noEarlier }),
      per100,
      partialCompare: false,
    };
  }

  if (kind === "zero") {
    return {
      kind: "same",
      apps,
      sharedDays: [
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
      ],
      missingDays: [],
      missingApp: null,
      rangeFrom: RANGE_LIVE.from,
      rangeToInclusive: RANGE_LIVE.to,
      compareFrom: options.noEarlier ? null : COMPARE_LIVE.from,
      compareToInclusive: options.noEarlier ? null : COMPARE_LIVE.to,
      notInYet: null,
      dayRows: buildDayRows(zeroDayNums(), { noEarlier: options.noEarlier }),
      per100,
      partialCompare: false,
    };
  }

  if (kind === "both") {
    return {
      kind: "same",
      apps,
      sharedDays: [
        "2026-11-25",
        "2026-11-26",
        "2026-11-27",
        "2026-11-28",
        "2026-11-29",
        "2026-11-30",
        "2026-12-01",
      ],
      missingDays: [],
      missingApp: null,
      rangeFrom: RANGE_BOTH.from,
      rangeToInclusive: RANGE_BOTH.to,
      compareFrom: options.noEarlier ? null : COMPARE_BOTH.from,
      compareToInclusive: options.noEarlier ? null : COMPARE_BOTH.to,
      notInYet: null,
      dayRows: buildDayRows(bothDayNums(), {
        noEarlier: options.noEarlier,
        restated: options.restated,
      }),
      per100,
      partialCompare: false,
    };
  }

  if (kind === "partial") {
    const rows = buildDayRows(bothDayNums(), { noEarlier: options.noEarlier });
    return {
      kind: "partial",
      apps,
      sharedDays: [
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
      ].filter((d) => d !== "2026-12-09"),
      missingDays: ["2026-12-09"],
      missingApp: "swiggy",
      rangeFrom: RANGE_LIVE.from,
      rangeToInclusive: RANGE_LIVE.to,
      compareFrom: options.noEarlier ? null : COMPARE_LIVE.from,
      compareToInclusive: options.noEarlier ? null : COMPARE_LIVE.to,
      notInYet: null,
      dayRows: rows,
      per100,
      partialCompare: true,
      matchedDayCount: 6,
    };
  }

  // live: Swiggy not in yet
  return {
    kind: "one_app",
    apps,
    sharedDays: [],
    missingDays: [],
    missingApp: null,
    rangeFrom: RANGE_LIVE.from,
    rangeToInclusive: RANGE_LIVE.to,
    compareFrom: options.noEarlier ? null : COMPARE_LIVE.from,
    compareToInclusive: options.noEarlier ? null : COMPARE_LIVE.to,
    notInYet: {
      app: "swiggy",
      lastDay: "2026-12-01",
      bothAppsFrom: RANGE_BOTH.from,
      bothAppsToInclusive: RANGE_BOTH.to,
    },
    dayRows: buildDayRows(liveDayNums(), {
      noEarlier: options.noEarlier,
      restated: options.restated,
    }),
    per100,
    partialCompare: false,
  };
}

function pair(
  z: [number | null, number | null],
  s: [number | null, number | null],
  sAbsent?: CompareCell["absent"],
): CompareOutletAppPair {
  return {
    zomato: cell(z[0], z[1]),
    swiggy: sAbsent ? absent(sAbsent) : cell(s[0], s[1]),
  };
}

/**
 * Made-up per-outlet extras for the 3-outlet both-apps layout (design example numbers).
 * Outlet 3 leaves Swiggy blank so the total row can omit that outlet from Swiggy sums.
 */
const THREE_OUTLET_EXTRAS: ReadonlyArray<{
  discountZ: number;
  discountS: number | null;
  newZ: number;
  newS: number | null;
  complaintsZ: number;
  complaintsS: number | null;
  repeatZ: number;
  repeatS: number | null;
  lapsedZ: number;
  lapsedS: number | null;
  impressionsZ: number;
  impressionsS: number | null;
  menuZ: number;
  menuS: number | null;
  cartZ: number;
  cartS: number | null;
  ratedZ: number;
  ratedS: number | null;
  poorZ: number;
  poorS: number | null;
  lateZ: number;
  lateS: number | null;
  adsOrdersZ: number;
  adsOrdersS: number | null;
  adsSalesZ: number;
  adsSalesS: number | null;
  lunchZ: number;
  dinnerZ: number;
  cancelledS: number | null;
  prepZ: number;
  prepS: number | null;
  ordersZ: number;
  ordersS: number | null;
  salesZ: number;
  salesS: number | null;
}> = [
  {
    discountZ: 15_300,
    discountS: 19_200,
    newZ: 88,
    newS: 52,
    complaintsZ: 4,
    complaintsS: 2,
    repeatZ: 71,
    repeatS: 66,
    lapsedZ: 14,
    lapsedS: 11,
    impressionsZ: 41_200,
    impressionsS: 22_400,
    menuZ: 4_120,
    menuS: 2_310,
    cartZ: 980,
    cartS: 640,
    ratedZ: 150,
    ratedS: 120,
    poorZ: 2,
    poorS: 3,
    lateZ: 9,
    lateS: 11,
    adsOrdersZ: 42,
    adsOrdersS: 28,
    adsSalesZ: 2_180_000,
    adsSalesS: 1_420_000,
    lunchZ: 82,
    dinnerZ: 110,
    cancelledS: 4,
    prepZ: 7.6,
    prepS: 8.9,
    ordersZ: 198,
    ordersS: 154,
    salesZ: 10_260_000,
    salesS: 7_985_000,
  },
  {
    discountZ: 14_100,
    discountS: 18_400,
    newZ: 61,
    newS: 48,
    complaintsZ: 2,
    complaintsS: 1,
    repeatZ: 48,
    repeatS: 52,
    lapsedZ: 10,
    lapsedS: 9,
    impressionsZ: 33_800,
    impressionsS: 18_900,
    menuZ: 3_380,
    menuS: 1_940,
    cartZ: 720,
    cartS: 510,
    ratedZ: 118,
    ratedS: 96,
    poorZ: 1,
    poorS: 2,
    lateZ: 8,
    lateS: 10,
    adsOrdersZ: 31,
    adsOrdersS: 22,
    adsSalesZ: 1_640_000,
    adsSalesS: 1_080_000,
    lunchZ: 64,
    dinnerZ: 88,
    cancelledS: 2,
    prepZ: 9.8,
    prepS: 10.4,
    ordersZ: 152,
    ordersS: 119,
    salesZ: 7_140_000,
    salesS: 5_558_000,
  },
  {
    discountZ: 16_200,
    discountS: null,
    newZ: 44,
    newS: null,
    complaintsZ: 1,
    complaintsS: null,
    repeatZ: 39,
    repeatS: null,
    lapsedZ: 7,
    lapsedS: null,
    impressionsZ: 19_600,
    impressionsS: null,
    menuZ: 1_650,
    menuS: null,
    cartZ: 410,
    cartS: null,
    ratedZ: 72,
    ratedS: null,
    poorZ: 0,
    poorS: null,
    lateZ: 5,
    lateS: null,
    adsOrdersZ: 18,
    adsOrdersS: null,
    adsSalesZ: 920_000,
    adsSalesS: null,
    lunchZ: 38,
    dinnerZ: 54,
    cancelledS: null,
    prepZ: 8.2,
    prepS: null,
    ordersZ: 168,
    ordersS: null,
    salesZ: 7_431_000,
    salesS: null,
  },
];

type BuiltOutlet = {
  row: CompareOutletRow;
  ordersZ: number | null;
  ordersS: number | null;
  ordersZPrev: number | null;
  ordersSPrev: number | null;
};

function buildOutletRow(
  index: number,
  appsKind: CompareFixtureOptions["appsKind"],
  apps: Array<"zomato" | "swiggy">,
  options: Pick<CompareFixtureOptions, "restated" | "bigSales" | "longName"> & {
    outletCount: number;
  },
): BuiltOutlet {
  const scale = 1 + (index % 5) * 0.08;
  const three =
    appsKind === "both" && options.outletCount >= 3 && index < THREE_OUTLET_EXTRAS.length
      ? THREE_OUTLET_EXTRAS[index]
      : null;
  // Third outlet in the 3-outlet both fixture leaves Swiggy blank (design example).
  const swiggyBlankThird = Boolean(three && three.ordersS == null);
  const swiggyMissing = appsKind === "live" || appsKind === "partial" || swiggyBlankThird;
  const salesZ = three ? three.salesZ : Math.round(9_876_500 * scale * (0.55 + (index % 3) * 0.05));
  const salesS = three
    ? three.salesS
    : appsKind === "live" || appsKind === "partial"
      ? null
      : Math.round(7_084_500 * scale * (0.45 + (index % 4) * 0.04));
  const ordersZ = three ? three.ordersZ : Math.round(184 * scale);
  const ordersS = three ? three.ordersS : salesS == null ? null : Math.round(147 * scale);
  let salesTotal =
    (salesZ ?? 0) + (salesS ?? 0) || (salesZ == null && salesS == null ? null : (salesZ ?? salesS));
  // Made-up 7-digit total (₹17,71,300) so Sales width checks cover ₹ + amount + restated dot.
  if (index === 0 && (options.bigSales || options.restated) && salesTotal != null) {
    salesTotal = 177_130_000;
  }
  const ordersTotal =
    (ordersZ ?? 0) + (ordersS ?? 0) ||
    (ordersZ == null && ordersS == null ? null : (ordersZ ?? ordersS));
  const aov =
    salesTotal != null && ordersTotal != null && ordersTotal > 0
      ? Math.round(salesTotal / ordersTotal)
      : null;
  const tag =
    appsKind === "live"
      ? "Swiggy not in for 7 – 13 Dec · Zomato only"
      : appsKind === "partial"
        ? "Swiggy missing 9 Dec"
        : swiggyBlankThird
          ? "Swiggy missing 27 Nov"
          : null;
  const colors = ["#0a7a72", "#fc8019", "#4c2f86", "#b4232f", "#0a5c56"];
  // Matching previous for the made-up 7-digit Sales figure (Outlets hides "was").
  const salesPrevious =
    index === 0 && (options.bigSales || options.restated) && salesTotal != null
      ? 150_560_500
      : Math.round((salesTotal ?? 0) * 0.85);
  const salesCell =
    index === 0 && options.restated
      ? cell(salesTotal, salesPrevious, {
          restated: true,
          restatedHint: "Updated: Sales for 25 Nov was restated",
        })
      : cell(salesTotal, salesPrevious);
  const sAbsent: CompareCell["absent"] | undefined = swiggyMissing
    ? swiggyBlankThird
      ? "not_given"
      : "not_in_yet"
    : undefined;
  const discountZ = three ? three.discountZ : 15_300;
  const discountS = three ? three.discountS : swiggyMissing ? null : 19_200;
  const row: CompareOutletRow = {
    id: `outlet-${index + 1}`,
    name:
      index === 0 && options.longName
        ? "Outlet North Flagship Kitchen And Event Cafe"
        : `Outlet ${index + 1}`,
    // City under the name; area left blank so the UI prefers city (made-up only).
    city: `City ${index + 1}`,
    area: null,
    color: colors[index % colors.length],
    linked: apps,
    tag,
    sales: salesCell,
    orders: cell(ordersTotal, Math.round((ordersTotal ?? 0) * 0.9)),
    aov: cell(aov, aov != null ? Math.round(aov * 0.95) : null),
    prepTime: pair(
      three ? [three.prepZ, three.prepZ - 0.4] : [11.0, 7.8],
      swiggyMissing ? [null, null] : three ? [three.prepS!, three.prepS! + 0.3] : [8.6, 10.0],
      sAbsent,
    ),
    rating: cell(three ? ([4.31, 4.12, 4.4][index] ?? 4.32) : 4.32, 4.28),
    extras: {
      discount_per_order: pair(
        [discountZ, Math.round(discountZ * 0.76)],
        discountS == null ? [null, null] : [discountS, Math.round(discountS * 0.9)],
        sAbsent,
      ),
      new_customer_orders: pair(
        three ? [three.newZ, three.newZ - 6] : [93, 87],
        swiggyMissing ? [null, null] : three ? [three.newS!, three.newS! + 4] : [45, 65],
        sAbsent,
      ),
      complaints: pair(
        three ? [three.complaintsZ, Math.max(0, three.complaintsZ - 1)] : [5, 1],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.complaintsS!, three.complaintsS! + 1]
            : [0, 4],
        sAbsent,
      ),
      repeat_customer_orders: pair(
        three ? [three.repeatZ, three.repeatZ - 8] : [80, 70],
        swiggyMissing ? [null, null] : three ? [three.repeatS!, three.repeatS! + 4] : [70, 75],
        sAbsent,
      ),
      lapsed_dormant_orders: pair(
        three ? [three.lapsedZ, three.lapsedZ - 2] : [12, 10],
        swiggyMissing ? [null, null] : three ? [three.lapsedS!, three.lapsedS! + 1] : [9, 11],
        sAbsent,
      ),
      impressions: pair(
        three ? [three.impressionsZ, Math.round(three.impressionsZ * 0.94)] : [38_274, 35_910],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.impressionsS!, Math.round(three.impressionsS! * 0.92)]
            : [17_482, 16_050],
        sAbsent,
      ),
      menu_opens: pair(
        three ? [three.menuZ, Math.round(three.menuZ * 0.9)] : [3_200, 2_900],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.menuS!, Math.round(three.menuS! * 0.92)]
            : [2_400, 2_200],
        sAbsent,
      ),
      cart_builds: pair(
        three ? [three.cartZ, Math.round(three.cartZ * 0.9)] : [890, 800],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.cartS!, Math.round(three.cartS! * 0.92)]
            : [610, 580],
        sAbsent,
      ),
      rated_orders: pair(
        three ? [three.ratedZ, three.ratedZ - 10] : [140, 130],
        swiggyMissing ? [null, null] : three ? [three.ratedS!, three.ratedS! - 8] : [110, 100],
        sAbsent,
      ),
      poor_rated_orders: pair(
        three ? [three.poorZ, Math.max(0, three.poorZ)] : [8, 6],
        swiggyMissing ? [null, null] : three ? [three.poorS!, three.poorS! + 1] : [4, 6],
        sAbsent,
      ),
      late_10_min: pair(
        three ? [three.lateZ, three.lateZ - 1] : [11, 9],
        swiggyMissing ? [null, null] : three ? [three.lateS!, three.lateS! + 1] : [12, 14],
        sAbsent,
      ),
      ads_orders: pair(
        three ? [three.adsOrdersZ, three.adsOrdersZ - 5] : [247, 205],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.adsOrdersS!, three.adsOrdersS! - 3]
            : [63, 52],
        sAbsent,
      ),
      ads_sales: pair(
        three ? [three.adsSalesZ, Math.round(three.adsSalesZ * 0.9)] : [6_418_300, 5_850_000],
        swiggyMissing
          ? [null, null]
          : three
            ? [three.adsSalesS!, Math.round(three.adsSalesS! * 0.9)]
            : [3_062_400, 2_750_000],
        sAbsent,
      ),
      lunch_orders: pair(
        three ? [three.lunchZ, three.lunchZ - 5] : [70, 65],
        [null, null],
        "not_given",
      ),
      dinner_orders: pair(
        three ? [three.dinnerZ, three.dinnerZ - 8] : [90, 80],
        [null, null],
        "not_given",
      ),
      cancelled_by_you: {
        zomato: absent("not_given"),
        swiggy: swiggyMissing
          ? absent(sAbsent ?? "not_in_yet")
          : cell(three ? three.cancelledS! : 3, three ? (three.cancelledS ?? 0) + 1 : 5),
      },
    },
    appChips: apps.map((app) => ({
      app,
      until:
        app === "swiggy" && swiggyMissing ? (swiggyBlankThird ? "2026-11-26" : "2026-12-01") : null,
      muted: Boolean(app === "swiggy" && swiggyMissing),
    })),
  };
  return {
    row,
    ordersZ,
    ordersS,
    ordersZPrev: ordersZ == null ? null : Math.round(ordersZ * 0.9),
    ordersSPrev: ordersS == null ? null : Math.round(ordersS * 0.9),
  };
}

function sumExtraApp(
  built: BuiltOutlet[],
  key: string,
  app: "zomato" | "swiggy",
  unit: string,
): CompareCell {
  let sum: number | null = null;
  let prev: number | null = null;
  for (const item of built) {
    const part = item.row.extras[key]?.[app];
    if (!part || part.absent != null || part.value == null) continue;
    sum = (sum ?? 0) + part.value;
    if (part.previous != null) prev = (prev ?? 0) + part.previous;
  }
  // unit kept for parity with assemble (fixture figures are already display units).
  void unit;
  return cell(sum, prev);
}

function discountTotalApp(built: BuiltOutlet[], app: "zomato" | "swiggy"): CompareCell {
  let discounts = 0;
  let orders = 0;
  let prevDiscounts = 0;
  let prevOrders = 0;
  let any = false;
  let anyPrev = false;
  for (const item of built) {
    const part = item.row.extras.discount_per_order?.[app];
    const ord = app === "zomato" ? item.ordersZ : item.ordersS;
    const ordPrev = app === "zomato" ? item.ordersZPrev : item.ordersSPrev;
    if (!part || part.absent != null || part.value == null || ord == null || ord <= 0) continue;
    any = true;
    discounts += part.value * ord;
    orders += ord;
    if (part.previous != null && ordPrev != null && ordPrev > 0) {
      anyPrev = true;
      prevDiscounts += part.previous * ordPrev;
      prevOrders += ordPrev;
    }
  }
  if (!any || orders <= 0) return cell(null, null);
  return cell(
    Math.round(discounts / orders),
    anyPrev && prevOrders > 0 ? Math.round(prevDiscounts / prevOrders) : null,
  );
}

function buildOutletsBlock(
  options: CompareFixtureOptions,
  apps: Array<"zomato" | "swiggy">,
): CompareOutletsBlock {
  const count = Math.max(1, options.outlets ?? 1);
  const appsKind = options.appsKind ?? "live";
  const range =
    appsKind === "both"
      ? { from: RANGE_BOTH.from, to: RANGE_BOTH.to }
      : { from: RANGE_LIVE.from, to: RANGE_LIVE.to };
  const built = Array.from({ length: count }, (_, i) =>
    buildOutletRow(i, appsKind, apps, {
      restated: options.restated,
      bigSales: options.bigSales,
      longName: options.longName,
      outletCount: count,
    }),
  );
  const rows = built.map((item) => item.row);
  // Sum-of-rounded-parts: total = sum of row figures as given; extras per app.
  const total =
    count < 2
      ? null
      : {
          sales: cell(
            rows.reduce((sum, row) => sum + (row.sales.value ?? 0), 0),
            rows.reduce((sum, row) => sum + (row.sales.previous ?? 0), 0),
          ),
          orders: cell(
            rows.reduce((sum, row) => sum + (row.orders.value ?? 0), 0),
            rows.reduce((sum, row) => sum + (row.orders.previous ?? 0), 0),
          ),
          aov: (() => {
            const sales = rows.reduce((sum, row) => sum + (row.sales.value ?? 0), 0);
            const orders = rows.reduce((sum, row) => sum + (row.orders.value ?? 0), 0);
            const value = orders > 0 ? Math.round(sales / orders) : null;
            const salesPrev = rows.reduce((sum, row) => sum + (row.sales.previous ?? 0), 0);
            const ordersPrev = rows.reduce((sum, row) => sum + (row.orders.previous ?? 0), 0);
            const previous = ordersPrev > 0 ? Math.round(salesPrev / ordersPrev) : null;
            return cell(value, previous);
          })(),
          extras: Object.fromEntries(
            COMPARE_OUTLETS_EXTRA_KEYS.map((key) => {
              if (key === "discount_per_order") {
                return [
                  key,
                  {
                    zomato: discountTotalApp(built, "zomato"),
                    swiggy: discountTotalApp(built, "swiggy"),
                  },
                ];
              }
              const def = COMPARE_APPS_METRIC_DEFS.find((item) => item.key === key);
              const unit = def?.unit ?? "count";
              return [
                key,
                {
                  zomato: sumExtraApp(built, key, "zomato", unit),
                  swiggy: sumExtraApp(built, key, "swiggy", unit),
                },
              ];
            }),
          ),
        };
  return {
    rows,
    total,
    rangeFrom: range.from,
    rangeToInclusive: range.to,
  };
}

function menuScores(): CompareMenuScore[] {
  const blank = new Set(["menu_item_score", "menu_addon_score"]);
  const values: Record<
    string,
    { value: number | null; was: number | null; wasDay: string | null }
  > = {
    menu_score: { value: 63, was: 95, wasDay: "2026-11-30" },
    menu_category_score: { value: 100, was: 98, wasDay: "2026-11-30" },
    menu_item_score: { value: null, was: 88, wasDay: "2026-11-30" },
    menu_addon_score: { value: null, was: 92, wasDay: "2026-11-30" },
    menu_combo_score: { value: 82, was: 100, wasDay: "2026-11-30" },
    menu_photo_pct: { value: 97, was: 97, wasDay: "2026-11-30" },
    menu_desc_pct: { value: 100, was: 100, wasDay: "2026-11-30" },
  };
  return COMPARE_MENU_DEFS.map((def) => {
    const row = values[def.key]!;
    const notGiven = blank.has(def.key);
    const same = !notGiven && row.value != null && row.was != null && row.value === row.was;
    return {
      key: def.key,
      value: row.value,
      was: row.was,
      wasDay: row.wasDay,
      notGiven,
      same,
    };
  });
}

function buildMenu(
  options: CompareFixtureOptions,
  outletRows: CompareOutletRow[],
): CompareMenuBlock | null {
  const menu = options.menu ?? "scores";
  if (menu === "hidden") return null;
  if (menu === "connect") {
    return { kind: "connect", day: null, outlets: [], footnote: null };
  }
  if (menu === "empty") {
    return { kind: "empty", day: null, outlets: [], footnote: null };
  }
  const defaultDay = "2026-12-01";
  const dayList = options.menuDays?.length ? options.menuDays : [defaultDay];
  const outlets: CompareMenuOutlet[] = outletRows.map((row, index) => ({
    outletId: row.id,
    outletName: row.name,
    day: dayList[Math.min(index, dayList.length - 1)] ?? defaultDay,
    scores: menuScores(),
    footnote: null,
  }));
  const firstDay = outlets[0]?.day ?? defaultDay;
  const sameDay = outlets.every((outlet) => outlet.day === firstDay);
  return {
    kind: "scores",
    day: sameDay ? firstDay : null,
    outlets,
    footnote:
      "Swiggy left Items and Add-ons blank on 1 Dec, the same day the menu score fell from 95 to 63. Swiggy hasn't sent newer scores since 1 Dec.",
  };
}

function patchPlatforms(
  platforms: PlatformBlock[],
  apps: Array<"zomato" | "swiggy">,
  appsKind: CompareFixtureOptions["appsKind"],
): PlatformBlock[] {
  return platforms
    .filter((block) => apps.includes(block.platform))
    .map((block) => {
      if (block.platform === "zomato") {
        return {
          ...block,
          latestDaily: appsKind === "both" ? "2026-12-01" : "2026-12-13",
          lastDaily: appsKind === "both" ? "2026-12-01" : "2026-12-13",
          latestPaidWeek: { from: "2026-11-16", toInclusive: "2026-11-22" },
        };
      }
      return {
        ...block,
        latestDaily: appsKind === "live" ? null : "2026-12-01",
        lastDaily: "2026-12-01",
        daysShown: appsKind === "live" ? 0 : 7,
        latestPaidWeek: { from: "2026-11-15", toInclusive: "2026-11-21" },
      };
    });
}

/**
 * Made-up CompareData for the fixture page and unit tests. Outlet names are "Outlet N" only.
 * Figures are invented; ratios match the live layout so change pills still read correctly.
 */
export function compareFixture(options: CompareFixtureOptions = {}): CompareData {
  const outletCount = Math.max(1, options.outlets ?? 1);
  const apps = options.platforms?.length
    ? options.platforms
    : (["zomato", "swiggy"] as Array<"zomato" | "swiggy">);
  const appsKind = options.appsKind ?? "live";
  const overview = overviewFixture({
    outlets: outletCount,
    platforms: apps,
  });
  const outlets = overview.outlets.map((outlet, index) => ({
    ...outlet,
    name: `Outlet ${index + 1}`,
    ...(outlet.area ? { area: outlet.area } : {}),
  }));
  const platforms = patchPlatforms(overview.platforms, apps, appsKind);
  const appsBlock = buildAppsBlock(options, apps);
  const outletsBlock = buildOutletsBlock(options, apps);
  const menu =
    apps.includes("swiggy") && options.menu !== "hidden"
      ? buildMenu(options, outletsBlock.rows)
      : null;
  const asOf = appsKind === "both" ? "2026-12-01" : "2026-12-13";
  // Live: off → compareFrom set, no compareLabel; on with no earlier → compareFrom null, no label.
  const compareLabel =
    options.noEarlier || options.comparisonOff
      ? undefined
      : appsKind === "both"
        ? "vs 18 – 24 Nov"
        : "vs 30 Nov – 6 Dec";
  const compareFrom = options.noEarlier
    ? null
    : (appsBlock.compareFrom ?? (appsKind === "both" ? COMPARE_BOTH.from : COMPARE_LIVE.from));
  const compareToInclusive = options.noEarlier
    ? null
    : (appsBlock.compareToInclusive ?? (appsKind === "both" ? COMPARE_BOTH.to : COMPARE_LIVE.to));

  return {
    asOf,
    lastUpdatedLabel: `Daily reports till ${
      apps.includes("zomato") ? (appsKind === "both" ? "Zomato 1 Dec" : "Zomato 13 Dec") : ""
    }${apps.length === 2 ? " · " : ""}${apps.includes("swiggy") ? "Swiggy 1 Dec" : ""}`.replace(
      /^ · | · $/g,
      "",
    ),
    outletLabel: outletCount === 1 ? "Outlet 1" : `All outlets (${outletCount})`,
    outlets,
    note: "Example figures for Compare. Not live restaurant data.",
    lagNote:
      appsKind === "live"
        ? "Swiggy has no days in 7 – 13 Dec, so its column says Not in yet."
        : undefined,
    compareLabel,
    platforms,
    payoutWeekLabel: "Zomato 16 – 22 Nov · Swiggy 15 – 21 Nov",
    rangeFrom: appsBlock.rangeFrom,
    rangeToInclusive: appsBlock.rangeToInclusive,
    compareFrom,
    compareToInclusive,
    apps,
    defaultView: outletCount >= 2 ? "outlets" : apps.length < 2 ? "outlets" : "apps",
    appsBlock,
    outletsBlock,
    menu,
  };
}

/** Parse ?outlets=&appsKind=&platforms=&menu=&noEarlier= from the fixture URL. */
export function compareFixtureOptionsFromSearch(search: string): CompareFixtureOptions {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const options: CompareFixtureOptions = {};
  const outlets = Number(params.get("outlets") ?? "");
  if (Number.isFinite(outlets) && outlets > 0) options.outlets = Math.min(30, Math.floor(outlets));
  const appsKind = params.get("appsKind") ?? params.get("kind");
  if (
    appsKind === "live" ||
    appsKind === "both" ||
    appsKind === "partial" ||
    appsKind === "empty" ||
    appsKind === "zero"
  ) {
    options.appsKind = appsKind;
  }
  const platforms = params.get("platforms");
  if (platforms === "zomato" || platforms === "swiggy") options.platforms = [platforms];
  const menu = params.get("menu");
  if (menu === "scores" || menu === "empty" || menu === "connect" || menu === "hidden") {
    options.menu = menu;
  }
  if (params.get("noEarlier") === "1") options.noEarlier = true;
  if (params.get("comparisonOff") === "1") options.comparisonOff = true;
  if (params.get("restated") === "1") options.restated = true;
  if (params.get("bigSales") === "1") options.bigSales = true;
  if (params.get("longName") === "1") options.longName = true;
  return options;
}
