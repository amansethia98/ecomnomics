import { addIsoDays, COMPARE_PER100_KEYS, shownPaise } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { CompareCycleRow, CompareHealthDay } from "./owner-compare-assemble.js";
import {
  assembleCompare,
  bothAppsShortcutRange,
  COMPARE_MIN_SHARED_DAYS,
  sharedAppDays,
} from "./owner-compare-assemble.js";
import type {
  OverviewDailyFact,
  OverviewFeedSpan,
  OverviewOutletRow,
  OverviewRequest,
} from "./owner-overview-assemble.js";

const TODAY = "2026-12-14";
const FIRST = "2026-08-16";

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

function outlet(
  n: number,
  linked: Array<"zomato" | "swiggy"> = ["zomato", "swiggy"],
): OverviewOutletRow {
  return { id: `o${n}`, name: `Outlet ${n}`, city: `City ${n}`, area: null, linked };
}

function fact(
  partial: Omit<OverviewDailyFact, "value"> & { value?: number | null },
): OverviewDailyFact {
  return { value: partial.value ?? 0, ...partial };
}

function cycle(
  partial: Partial<CompareCycleRow> &
    Pick<CompareCycleRow, "outletId" | "platform" | "from" | "toInclusive">,
): CompareCycleRow {
  return {
    cycleId: `${partial.outletId}-${partial.platform}-${partial.from}`,
    paidAmountPaise: 44_520,
    grossSalesPaise: 100_000,
    discountPaise: 17_690,
    commissionPaise: 15_000,
    platformFeesPaise: 3_000,
    taxesPaise: 3_000,
    tdsPaise: 1_330,
    tcsPaise: 1_000,
    complaintsCancellationChargesPaise: 0,
    adSpendPaise: 14_630,
    settlementDate: addIsoDays(partial.toInclusive, 3),
    ...partial,
  };
}

/** Flat daily facts for one outlet-app over a range. */
function dailyFor(
  outletId: string,
  platform: "zomato" | "swiggy",
  from: string,
  toInclusive: string,
  values: {
    sales?: number;
    orders?: number;
    discount?: number;
    newCust?: number;
    kpt?: number;
    complaints?: number;
    skip?: ReadonlySet<string>;
  } = {},
): OverviewDailyFact[] {
  const salesKey = platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise";
  const newKey = platform === "zomato" ? "new_user_orders" : "swiggy_new_customer_orders";
  const out: OverviewDailyFact[] = [];
  for (const date of days(from, toInclusive)) {
    if (values.skip?.has(date)) continue;
    const base = { outletId, platform, date };
    out.push(fact({ ...base, key: salesKey, value: values.sales ?? 10_000 }));
    out.push(fact({ ...base, key: "delivered_orders", value: values.orders ?? 10 }));
    out.push(fact({ ...base, key: "discount_paise", value: values.discount ?? 1_000 }));
    out.push(fact({ ...base, key: newKey, value: values.newCust ?? 3 }));
    out.push(fact({ ...base, key: "kpt_weighted_sum", value: values.kpt ?? 80 }));
    out.push(fact({ ...base, key: "complaints", value: values.complaints ?? 0 }));
    out.push(fact({ ...base, key: "impressions", value: 100.4 }));
    if (platform === "zomato") {
      out.push(fact({ ...base, key: "lunch_orders", value: 4 }));
      out.push(fact({ ...base, key: "dinner_orders", value: 6 }));
      out.push(fact({ ...base, key: "rating_snapshot_sum", value: 4.3 }));
      out.push(fact({ ...base, key: "rating_snapshot_days", value: 1 }));
    } else {
      out.push(fact({ ...base, key: "restaurant_cancelled_orders", value: 1 }));
      out.push(fact({ ...base, key: "menu_score", value: 63 }));
      out.push(fact({ ...base, key: "menu_category_score", value: 100 }));
      out.push(fact({ ...base, key: "menu_item_score", value: null }));
      out.push(fact({ ...base, key: "menu_addon_score", value: null }));
      out.push(fact({ ...base, key: "menu_combo_score", value: 82 }));
      out.push(fact({ ...base, key: "menu_photo_pct", value: 97 }));
      out.push(fact({ ...base, key: "menu_desc_pct", value: 100 }));
    }
  }
  return out;
}

function spansFor(
  outlets: readonly OverviewOutletRow[],
  latest: { zomato: string; swiggy: string },
): OverviewFeedSpan[] {
  return outlets.flatMap((o) =>
    o.linked.map((platform) => ({
      outletId: o.id,
      platform,
      first: FIRST,
      latest: latest[platform],
    })),
  );
}

function run(
  opts: {
    outlets?: OverviewOutletRow[];
    selected?: string[];
    facts?: OverviewDailyFact[];
    spans?: OverviewFeedSpan[];
    cycles?: CompareCycleRow[];
    health?: CompareHealthDay[];
    request?: Partial<OverviewRequest>;
    today?: string;
  } = {},
) {
  const outlets = opts.outlets ?? [outlet(1)];
  const selected = opts.selected ?? outlets.map((o) => o.id);
  return assembleCompare({
    request: {
      preset: "last_7",
      compare: "on",
      grain: "day",
      platform: "all",
      ...opts.request,
    },
    today: opts.today ?? TODAY,
    outlets,
    selectedOutletIds: selected,
    spans: opts.spans ?? spansFor(outlets, { zomato: "2026-12-13", swiggy: "2026-12-01" }),
    facts: opts.facts ?? [],
    cycles: opts.cycles ?? [],
    health: opts.health,
  });
}

function row(data: ReturnType<typeof run>, key: string) {
  const found = data.appsBlock.dayRows.find((item) => item.key === key);
  if (!found) throw new Error(`missing row ${key}`);
  return found;
}

describe("sharedAppDays / bothAppsShortcutRange", () => {
  it("drops a day one app missed and builds a 7-day both-apps shortcut", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01", {
        skip: new Set(["2026-11-27"]),
      }),
    ];
    const result = sharedAppDays(
      facts,
      spans,
      ["zomato", "swiggy"],
      "2026-11-25",
      "2026-12-01",
      new Set(["o1"]),
    );
    expect(result.shared).toHaveLength(6);
    expect(result.missing).toEqual(["2026-11-27"]);
    expect(bothAppsShortcutRange(spans, ["zomato", "swiggy"])).toEqual({
      from: "2026-11-25",
      toInclusive: "2026-12-01",
    });
  });
});

describe("assembleCompare", () => {
  it("marks Swiggy not_in_yet when it has no days in the range, with a both-apps shortcut", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-13", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-13"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01"),
    ];
    // Swiggy is >7 days behind, so liveFeeds drops it and asOf follows Zomato.
    const data = run({
      outlets,
      spans,
      facts,
      request: { preset: "last_7" },
    });
    expect(data.asOf).toBe("2026-12-13");
    const late = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-12-07", toInclusive: "2026-12-13" },
      },
    });
    expect(late.appsBlock.kind).toBe("one_app");
    expect(late.appsBlock.notInYet?.app).toBe("swiggy");
    expect(late.appsBlock.notInYet?.bothAppsToInclusive).toBe("2026-12-01");
    expect(late.appsBlock.notInYet?.bothAppsFrom).toBe("2026-11-25");
    expect(row(late, "sales").swiggy.absent).toBe("not_in_yet");
    expect(row(late, "sales").zomato.value).toBeGreaterThan(0);
    expect(row(late, "sales").swiggy.value).toBeNull();
    // Leading app compares its own 7 days, not the lagging app's shorter overlap.
    expect(late.appsBlock.partialCompare).toBe(false);
    expect(row(late, "orders").zomato.value).toBe(70);
    expect(row(late, "orders").zomato.previous).toBe(70);
    expect(late.platforms.length).toBe(2);
    expect(
      late.platforms.some((p) => p.platform === "swiggy" && p.lastDaily === "2026-12-01"),
    ).toBe(true);
  });

  it("uses like-for-like shared days when one Swiggy day is missing, and flags partial", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01", {
        skip: new Set(["2026-11-27"]),
      }),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(data.appsBlock.kind).toBe("partial");
    expect(data.appsBlock.sharedDays).toHaveLength(6);
    expect(data.appsBlock.missingDays).toEqual(["2026-11-27"]);
    expect(row(data, "orders").zomato.value).toBe(60);
    expect(row(data, "orders").swiggy.value).toBe(60);
  });

  it("treats fewer than 3 shared days like not-in-yet", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const sharedOnly = new Set(["2026-11-30", "2026-12-01"]);
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01", {
        skip: new Set(days("2026-11-25", "2026-12-01").filter((d) => !sharedOnly.has(d))),
      }),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(sharedOnly.size).toBeLessThan(COMPARE_MIN_SHARED_DAYS);
    expect(data.appsBlock.kind).toBe("one_app");
    expect(row(data, "sales").swiggy.absent).toBe("not_in_yet");
  });

  it("shows 0 for zero orders and blanks rate metrics with no_orders", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01", {
        orders: 0,
        sales: 0,
        discount: 0,
        kpt: 0,
      }),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01", {
        orders: 0,
        sales: 0,
        discount: 0,
        kpt: 0,
      }),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(row(data, "orders").zomato.value).toBe(0);
    expect(row(data, "sales").zomato.value).toBe(0);
    expect(row(data, "aov").zomato.absent).toBe("no_orders");
    expect(row(data, "discount_per_order").zomato.absent).toBe("no_orders");
    expect(row(data, "prep_time").zomato.absent).toBe("no_orders");
  });

  it("totals multi-outlet sales with sum-of-rounded-parts", () => {
    const outlets = [outlet(1), outlet(2), outlet(3)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = outlets.flatMap((o, i) => [
      ...dailyFor(o.id, "zomato", "2026-11-25", "2026-12-01", {
        sales: 10_050 + i * 100,
        orders: 10,
      }),
      ...dailyFor(o.id, "swiggy", "2026-11-25", "2026-12-01", {
        sales: 9_040 + i * 100,
        orders: 8,
      }),
    ]);
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(data.outletsBlock.rows).toHaveLength(3);
    expect(data.outletsBlock.total).not.toBeNull();
    const rounded = data.outletsBlock.rows.reduce(
      (sum, r) => sum + (r.sales.value == null ? 0 : shownPaise(r.sales.value)),
      0,
    );
    expect(data.outletsBlock.total?.sales.value).toBe(rounded);
    expect(data.defaultView).toBe("outlets");
  });

  it("builds outlet rows for 10+ outlets without summing non-summable metrics across outlets", () => {
    const outlets = Array.from({ length: 12 }, (_, i) => outlet(i + 1));
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = outlets.flatMap((o) => [
      ...dailyFor(o.id, "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor(o.id, "swiggy", "2026-11-25", "2026-12-01"),
    ]);
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(data.outletsBlock.rows).toHaveLength(12);
    expect(data.outletsBlock.total?.orders.value).toBe(12 * 7 * (10 + 10));
    // Prep time stays per outlet / per app — never a total field.
    expect(data.outletsBlock.total).not.toHaveProperty("prepTime");
    expect(data.outletsBlock.rows[0]?.prepTime.zomato.value).toBeCloseTo(8, 5);
  });

  it("totals summable extras per app and rebuilds discount across outlets", () => {
    const outlets = [outlet(1), outlet(2), outlet(3)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const from = "2026-11-25";
    const to = "2026-12-01";
    const facts: OverviewDailyFact[] = [
      ...dailyFor("o1", "zomato", from, to, { orders: 20, discount: 3_000 }),
      ...dailyFor("o1", "swiggy", from, to, { orders: 10, discount: 2_000 }),
      ...dailyFor("o2", "zomato", from, to, { orders: 10, discount: 1_500 }),
      ...dailyFor("o2", "swiggy", from, to, { orders: 10, discount: 1_000 }),
      // Outlet 3: Zomato only for extras — no Swiggy discount/orders facts.
      ...dailyFor("o3", "zomato", from, to, { orders: 10, discount: 2_000 }),
      ...days(from, to).flatMap((date) => [
        fact({
          outletId: "o1",
          platform: "zomato",
          date,
          key: "repeat_user_orders",
          value: 5,
        }),
        fact({
          outletId: "o1",
          platform: "swiggy",
          date,
          key: "swiggy_repeat_customer_orders",
          value: 4,
        }),
        fact({
          outletId: "o2",
          platform: "zomato",
          date,
          key: "repeat_user_orders",
          value: 3,
        }),
        fact({
          outletId: "o2",
          platform: "swiggy",
          date,
          key: "swiggy_repeat_customer_orders",
          value: 2,
        }),
        fact({
          outletId: "o3",
          platform: "zomato",
          date,
          key: "repeat_user_orders",
          value: 1,
        }),
      ]),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: { preset: "custom", custom: { from, toInclusive: to } },
    });
    const extras = data.outletsBlock.total?.extras;
    expect(extras).toBeDefined();
    if (!extras) return;
    // 7 days × per-day repeats; Outlet 3 Swiggy blank → omitted from Swiggy total.
    expect(extras.repeat_customer_orders?.zomato.value).toBe(7 * (5 + 3 + 1));
    expect(extras.repeat_customer_orders?.swiggy.value).toBe(7 * (4 + 2));
    // Discount = total discounts ÷ total orders per app (Outlet 3 Swiggy omitted).
    expect(extras.discount_per_order?.zomato.value).toBe(
      Math.round((7 * (3_000 + 1_500 + 2_000)) / (7 * (20 + 10 + 10))),
    );
    expect(extras.discount_per_order?.swiggy.value).toBe(
      Math.round((7 * (2_000 + 1_000)) / (7 * (10 + 10))),
    );
    expect(extras.discount_per_order?.swiggy.value).toBe(150);
  });

  it("honours a custom range and one-app-only extras as not_given on the other app", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01"),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(data.rangeFrom).toBe("2026-11-25");
    expect(data.rangeToInclusive).toBe("2026-12-01");
    expect(row(data, "lunch_orders").zomato.value).toBe(7 * 4);
    expect(row(data, "lunch_orders").swiggy.absent).toBe("not_given");
    expect(row(data, "dinner_orders").swiggy.absent).toBe("not_given");
    expect(row(data, "cancelled_by_you").swiggy.value).toBe(7);
    expect(row(data, "cancelled_by_you").zomato.absent).toBe("not_given");
    expect(row(data, "rating").swiggy.absent).toBe("not_given");
    // Decimals summed then rounded once (7 × 100.4 → 703).
    expect(row(data, "impressions").zomato.value).toBe(Math.round(7 * 100.4));
  });

  it("makes per ₹100 rows add to 100 and omits a pill on refunds_other", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-01", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-01", "2026-12-01"),
    ];
    const cycles = [
      cycle({
        outletId: "o1",
        platform: "zomato",
        from: "2026-11-16",
        toInclusive: "2026-11-22",
        paidAmountPaise: 44_520,
        grossSalesPaise: 100_000,
        discountPaise: 17_690,
        commissionPaise: 15_000,
        platformFeesPaise: 3_330,
        taxesPaise: 3_000,
        tdsPaise: 1_000,
        tcsPaise: 1_000,
        adSpendPaise: 14_630,
        settlementDate: "2026-11-25",
      }),
      cycle({
        outletId: "o1",
        platform: "zomato",
        from: "2026-11-09",
        toInclusive: "2026-11-15",
        paidAmountPaise: 45_960,
        grossSalesPaise: 100_000,
        discountPaise: 18_380,
        commissionPaise: 15_000,
        platformFeesPaise: 3_130,
        taxesPaise: 3_000,
        tdsPaise: 1_000,
        tcsPaise: 1_000,
        adSpendPaise: 12_890,
        settlementDate: "2026-11-18",
      }),
      cycle({
        outletId: "o1",
        platform: "swiggy",
        from: "2026-11-15",
        toInclusive: "2026-11-21",
        paidAmountPaise: 35_980,
        grossSalesPaise: 100_000,
        discountPaise: 26_740,
        commissionPaise: 15_000,
        platformFeesPaise: 3_380,
        taxesPaise: 3_000,
        tdsPaise: 1_000,
        tcsPaise: 1_000,
        adSpendPaise: 13_610,
        settlementDate: "2026-11-24",
      }),
      cycle({
        outletId: "o1",
        platform: "swiggy",
        from: "2026-11-08",
        toInclusive: "2026-11-14",
        paidAmountPaise: 41_740,
        grossSalesPaise: 100_000,
        discountPaise: 24_610,
        commissionPaise: 15_000,
        platformFeesPaise: 4_050,
        taxesPaise: 3_000,
        tdsPaise: 1_000,
        tcsPaise: 1_000,
        adSpendPaise: 9_020,
        settlementDate: "2026-11-17",
      }),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      cycles,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    const z = data.appsBlock.per100.zomato;
    expect(z?.from).toBe("2026-11-16");
    expect(z?.paidOn).toBe("2026-11-25");
    const sum = COMPARE_PER100_KEYS.reduce((total, key) => total + (z?.cells[key]?.value ?? 0), 0);
    expect(sum).toBeCloseTo(100, 5);
    expect(z?.cells.refunds_other.previous).not.toBeNull();
    expect(z?.cells.app_charges.previous).not.toBeNull();
    const s = data.appsBlock.per100.swiggy;
    const sSum = COMPARE_PER100_KEYS.reduce((total, key) => total + (s?.cells[key]?.value ?? 0), 0);
    expect(sSum).toBeCloseTo(100, 5);
  });

  it("marks restated on a cell when data_health says so", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01"),
    ];
    const health: CompareHealthDay[] = [
      {
        outletId: "o1",
        platform: "swiggy",
        date: "2026-11-28",
        status: "restated",
        previousPaise: 8_000,
        currentPaise: 9_500,
      },
    ];
    const data = run({
      outlets,
      spans,
      facts,
      health,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(row(data, "sales").swiggy.restated).toBe(true);
    expect(row(data, "sales").zomato.restated).toBeUndefined();
    expect(row(data, "sales").swiggy.restatedHint).toMatch(
      /^Updated: Sales for 28 Nov was restated from ₹80 to ₹95$/,
    );
  });

  it("pairs outlet earlier days with the current partial range, not the full previous window", () => {
    const outlets = [outlet(1)];
    const spans = spansFor(outlets, { zomato: "2026-12-04", swiggy: "2026-12-04" });
    // Current window 28 Nov – 4 Dec has data only on 1 – 4 Dec (4 days).
    // Previous window 21 – 27 Nov has all 7 days — without pairing, "was" would use 7 days.
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-21", "2026-11-27", { orders: 10, sales: 10_000 }),
      ...dailyFor("o1", "swiggy", "2026-11-21", "2026-11-27", { orders: 10, sales: 10_000 }),
      ...dailyFor("o1", "zomato", "2026-12-01", "2026-12-04", { orders: 10, sales: 10_000 }),
      ...dailyFor("o1", "swiggy", "2026-12-01", "2026-12-04", { orders: 10, sales: 10_000 }),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      today: "2026-12-04",
      request: {
        preset: "custom",
        custom: { from: "2026-11-28", toInclusive: "2026-12-04" },
        compare: "on",
      },
    });
    const outletRow = data.outletsBlock.rows[0];
    expect(outletRow?.orders.value).toBe(80); // 4 days × 2 apps × 10
    // Paired earlier days are 24 – 27 Nov only (4), not all 7 of 21 – 27 Nov.
    expect(outletRow?.orders.previous).toBe(80);
    expect(outletRow?.sales.previous).toBe(outletRow?.sales.value);
  });

  it("hides menu when Swiggy is not linked and surfaces notGiven for blank scores", () => {
    const zOnly = [outlet(1, ["zomato"])];
    const zSpans = spansFor(zOnly, { zomato: "2026-12-01", swiggy: "2026-12-01" }).filter(
      (s) => s.platform === "zomato",
    );
    const zFacts = dailyFor("o1", "zomato", "2026-11-25", "2026-12-01");
    const hidden = run({
      outlets: zOnly,
      spans: zSpans,
      facts: zFacts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(hidden.menu).toBeNull();

    const both = [outlet(1)];
    const spans = spansFor(both, { zomato: "2026-12-01", swiggy: "2026-12-01" });
    const earlier = days("2026-11-25", "2026-11-30").flatMap((date) => [
      fact({
        outletId: "o1",
        platform: "swiggy",
        date,
        key: "menu_item_score",
        value: 88,
      }),
      fact({
        outletId: "o1",
        platform: "swiggy",
        date,
        key: "menu_score",
        value: 95,
      }),
    ]);
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01"),
      ...earlier,
    ];
    const data = run({
      outlets: both,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(data.menu?.kind).toBe("scores");
    const items = data.menu?.outlets[0]?.scores.find((s) => s.key === "menu_item_score");
    expect(items?.notGiven).toBe(true);
    expect(items?.was).toBe(88);
    expect(items?.value).toBeNull();
  });

  it("does not invent ₹0 for a missing earlier compare period", () => {
    const outlets = [outlet(1)];
    // Feed starts late so the previous period has no days.
    const spans: OverviewFeedSpan[] = [
      { outletId: "o1", platform: "zomato", first: "2026-11-25", latest: "2026-12-01" },
      { outletId: "o1", platform: "swiggy", first: "2026-11-25", latest: "2026-12-01" },
    ];
    const facts = [
      ...dailyFor("o1", "zomato", "2026-11-25", "2026-12-01"),
      ...dailyFor("o1", "swiggy", "2026-11-25", "2026-12-01"),
    ];
    const data = run({
      outlets,
      spans,
      facts,
      request: {
        preset: "custom",
        custom: { from: "2026-11-25", toInclusive: "2026-12-01" },
      },
    });
    expect(row(data, "sales").zomato.value).toBeGreaterThan(0);
    expect(row(data, "sales").zomato.previous).toBeNull();
  });
});
