import { describe, expect, it } from "vitest";
import { bankRowsFor, payoutsView } from "./owner-payouts.js";
import type { PayoutEstimateBlock, PayoutParts } from "./payout-estimate.js";
import { STARTING_PASS_TABLE, zeroParts } from "./payout-estimate.js";

// Made-up figures only (paise).
function parts(values: Partial<Record<keyof PayoutParts, [number, number]>>): PayoutParts {
  const out = zeroParts();
  for (const key of Object.keys(values) as Array<keyof PayoutParts>) {
    const [confirmed, estimated] = values[key] ?? [0, 0];
    out[key] = { confirmed, estimated };
  }
  return out;
}

function block(
  app: "zomato" | "swiggy",
  estimatedDays: number,
  current: PayoutParts,
): PayoutEstimateBlock {
  return {
    lastActual: app === "zomato" ? "2026-11-29" : "2026-11-21",
    weeks: estimatedDays > 0 ? 4 : 0,
    days: 7,
    estimatedDays,
    confirmedFrom: estimatedDays === 7 ? null : "2026-11-25",
    confirmedTo: estimatedDays === 7 ? null : "2026-11-29",
    estimatedFrom: estimatedDays > 0 ? (app === "zomato" ? "2026-11-30" : "2026-11-25") : null,
    estimatedTo: estimatedDays > 0 ? "2026-12-01" : null,
    carryovers:
      app === "zomato" ? [{ from: "2026-11-23", to: "2026-11-29", paise: 1_000_000 }] : [],
    passes: { ...STARTING_PASS_TABLE[app] },
    current,
    previous: null,
    previousEstimatedDays: 0,
    leftOutOutlets: [],
  };
}

const ZOMATO = block(
  "zomato",
  2,
  parts({
    order_value: [9_000_000, 3_500_000],
    discounts: [1_700_000, 690_000],
    platform_charges: [2_100_000, 800_000],
    ads: [1_250_000, 500_000],
    refunds: [6_000, 200],
    cancelled_payout: [3_000, 1_100],
    net_payout: [3_960_000, 1_620_000],
  }),
);
const SWIGGY = block(
  "swiggy",
  7,
  parts({
    order_value: [0, 10_090_300],
    discounts: [0, 2_866_000],
    platform_charges: [0, 2_423_800],
    ads: [0, 1_650_600],
    refunds: [0, 30_500],
    cancelled_payout: [0, 11_500],
    net_payout: [0, 3_498_400],
  }),
);
const BOTH = [
  { platform: "zomato" as const, payoutEstimate: ZOMATO },
  { platform: "swiggy" as const, payoutEstimate: SWIGGY },
];

describe("payoutsView", () => {
  it("adds Zomato and Swiggy on every money figure (Both = Z + S)", () => {
    const both = payoutsView(BOTH);
    const z = payoutsView([BOTH[0]!]);
    const s = payoutsView([BOTH[1]!]);
    for (const [index, step] of both.steps.entries()) {
      expect(step.value, step.key).toBe(
        (z.steps[index]?.value ?? 0) + (s.steps[index]?.value ?? 0),
      );
    }
    for (const key of ["order_value", "total_deductions", "net_payout"]) {
      const of = (view: typeof both) => view.cards.find((card) => card.key === key)?.value ?? 0;
      expect(of(both), key).toBe(of(z) + of(s));
    }
  });

  it("adds the shown (whole-rupee) figures, so Both ties to Zomato + Swiggy as read and the list adds up", () => {
    const z = block(
      "zomato",
      2,
      parts({
        order_value: [9_000_049, 3_500_049],
        discounts: [1_700_049, 690_049],
        platform_charges: [2_100_049, 800_049],
        ads: [1_250_049, 500_049],
        refunds: [6_049, 249],
        cancelled_payout: [3_049, 1_049],
        net_payout: [3_960_049, 1_620_049],
      }),
    );
    const s = block(
      "swiggy",
      7,
      parts({
        order_value: [0, 10_090_349],
        discounts: [0, 2_866_049],
        platform_charges: [0, 2_423_849],
        ads: [0, 1_650_649],
        refunds: [0, 30_549],
        cancelled_payout: [0, 11_549],
        net_payout: [0, 3_498_449],
      }),
    );
    const both = payoutsView([
      { platform: "zomato", payoutEstimate: z },
      { platform: "swiggy", payoutEstimate: s },
    ]);
    const zv = payoutsView([{ platform: "zomato", payoutEstimate: z }]);
    const sv = payoutsView([{ platform: "swiggy", payoutEstimate: s }]);
    for (const view of [both, zv, sv]) {
      for (const step of view.steps) expect((step.value ?? 0) % 100, step.key).toBe(0);
      const v = (key: string) => view.steps.find((step) => step.key === key)?.value ?? 0;
      expect(
        v("order_value") -
          v("discounts") -
          v("platform_charges") -
          v("ads") -
          v("refunds") +
          v("other"),
      ).toBe(v("net_payout"));
    }
    both.steps.forEach((step, index) => {
      expect(step.value, step.key).toBe(
        (zv.steps[index]?.value ?? 0) + (sv.steps[index]?.value ?? 0),
      );
      const e = step.estimate;
      expect(e.confirmed + e.estimated, step.key).toBe(step.value);
    });
    both.cards
      .filter((card) => card.unit === "paise")
      .forEach((card, index) => {
        const of = (view: typeof both) => view.cards[both.cards.indexOf(card)]?.value ?? 0;
        expect(card.value, card.key + index).toBe(of(zv) + of(sv));
      });
  });

  it("sums the list to Net Payout exactly, with other balancing it", () => {
    for (const view of [payoutsView(BOTH), payoutsView([BOTH[0]!]), payoutsView([BOTH[1]!])]) {
      const v = (key: string) => view.steps.find((step) => step.key === key)?.value ?? 0;
      expect(
        v("order_value") -
          v("discounts") -
          v("platform_charges") -
          v("ads") -
          v("refunds") +
          v("other"),
      ).toBe(v("net_payout"));
      const deductions = view.cards.find((card) => card.key === "total_deductions");
      expect(deductions?.value).toBe(v("order_value") - v("net_payout"));
      expect((deductions?.estimate.confirmed ?? 0) + (deductions?.estimate.estimated ?? 0)).toBe(
        deductions?.value,
      );
    }
  });

  it("follows the backtest: Swiggy Order Value and Platform Charges estimate, the rest is Not in yet", () => {
    const both = payoutsView(BOTH);
    const state = (key: string) => both.steps.find((step) => step.key === key)?.estimate.state;
    expect(state("order_value")).toBe("estimated");
    expect(state("platform_charges")).toBe("estimated");
    for (const key of ["discounts", "ads", "refunds", "other", "net_payout"]) {
      expect(state(key), key).toBe("not-in-yet");
    }
    const card = (key: string) => both.cards.find((item) => item.key === key)?.estimate;
    expect(card("total_deductions")?.state).toBe("not-in-yet");
    expect(card("total_deductions")?.failing).toEqual(["swiggy"]);
    expect(card("payout_pct")?.state).toBe("not-in-yet");
    // Zomato alone passes everything, so every figure is estimated with the tag.
    const zomato = payoutsView([BOTH[0]!]);
    expect(new Set(zomato.steps.map((step) => step.estimate.state))).toEqual(
      new Set(["estimated"]),
    );
    expect(zomato.cards.map((item) => item.estimate.state)).toEqual([
      "estimated",
      "estimated",
      "estimated",
      "estimated",
    ]);
    expect(zomato.carryovers.map((item) => item.paise)).toEqual([1_000_000]);
    expect(payoutsView([BOTH[1]!]).carryovers).toEqual([]);
  });

  it("labels the card plain Order Value and says it comes from the payout file", () => {
    const card = payoutsView(BOTH).cards[0];
    expect(card?.label).toBe("Order Value (payout)");
    expect(card?.tooltip).toContain("payout file");
  });

  it("is exact with no tag when every shown day is settled", () => {
    const settled = { ...ZOMATO, estimatedDays: 0, estimatedFrom: null, estimatedTo: null };
    const view = payoutsView([{ platform: "zomato", payoutEstimate: settled }]);
    expect(new Set(view.steps.map((step) => step.estimate.state))).toEqual(new Set(["exact"]));
  });
});

describe("bankRowsFor", () => {
  it("keeps the shown apps' payments, newest first, with their total", () => {
    const bank = {
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      due: [],
      rows: [
        {
          date: "2026-11-25",
          app: "zomato" as const,
          cycleFrom: "2026-11-16",
          cycleTo: "2026-11-22",
          outletName: "A",
          paise: 100,
          workedOut: false,
          refLast4: null,
        },
        {
          date: "2026-11-27",
          app: "swiggy" as const,
          cycleFrom: "2026-11-15",
          cycleTo: "2026-11-21",
          outletName: "A",
          paise: 50,
          workedOut: false,
          refLast4: null,
        },
      ],
    };
    expect(bankRowsFor(bank, ["zomato", "swiggy"]).rows.map((row) => row.date)).toEqual([
      "2026-11-27",
      "2026-11-25",
    ]);
    expect(bankRowsFor(bank, ["zomato", "swiggy"]).totalPaise).toBe(150);
    expect(bankRowsFor(bank, ["swiggy"]).totalPaise).toBe(50);
  });
});

describe("bankRowsFor: a worked-out payment whose ad line isn't in yet", () => {
  it("leaves it out of the total", () => {
    const row = {
      date: "2026-12-02",
      app: "zomato" as const,
      cycleFrom: "2026-11-23",
      cycleTo: "2026-11-29",
      outletName: "Outlet 1",
      paise: 500_000,
      workedOut: true,
      refLast4: null,
    };
    const bank = {
      from: "2026-12-01",
      toInclusive: "2026-12-07",
      due: [],
      rows: [row, { ...row, date: "2026-12-03", paise: 200_000, adLineMissing: true }],
    };
    expect(bankRowsFor(bank, ["zomato"]).totalPaise).toBe(500_000);
  });
});
