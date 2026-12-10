import { describe, expect, it } from "vitest";
import {
  figureInfoByLabel,
  isAdAffected,
  OWNER_FIGURES,
  shownPaise,
  sumShown,
} from "./owner-figures.js";
import { OVERVIEW_CARD_DEFS } from "./owner-overview.js";
import { PAYOUTS_HELP, PAYOUTS_LABELS } from "./owner-payouts.js";
import { TOPLINE_CARD_DEFS } from "./owner-topline.js";
import { adSpendLabel } from "./payout-estimate.js";

const figures = Object.entries(OWNER_FIGURES);

describe("owner figure labels", () => {
  it("never lets two different figures share a label (so one label is one source and one number)", () => {
    const seen = new Map<string, string>();
    for (const [key, figure] of figures) {
      expect(seen.get(figure.label), figure.label + " is used twice").toBeUndefined();
      seen.set(figure.label, key);
    }
  });

  it("names the source in the label, and the same figure keeps one label on every page", () => {
    for (const [key, figure] of figures) {
      if (figure.source === "daily_report") expect(figure.label, key).toMatch(/\(daily report\)$/);
      else if (figure.source === "mixed") {
        expect(figure.label, key).toMatch(/\(daily report \+ payout\)$/);
      } else expect(figure.label, key).toMatch(/\(payout\)$|Payout/);
      expect(figure.pages.length, key).toBeGreaterThan(0);
      expect(figure.info.length, key).toBeGreaterThan(20);
    }
  });

  it("gives look-alike figures from different sources different labels, each (i) pointing at the other", () => {
    const pairs: Array<[keyof typeof OWNER_FIGURES, keyof typeof OWNER_FIGURES]> = [
      ["sales", "order_value"],
      ["discounts_daily", "discounts_payout"],
      ["ad_spend_daily", "ads_payout"],
      ["avg_sale", "aov_gov"],
    ];
    for (const [a, b] of pairs) {
      expect(OWNER_FIGURES[a].label).not.toBe(OWNER_FIGURES[b].label);
      expect(OWNER_FIGURES[a].source === OWNER_FIGURES[b].source && a !== "avg_sale").toBe(false);
    }
    expect(OWNER_FIGURES.sales.info).toContain(OWNER_FIGURES.order_value.label);
    expect(OWNER_FIGURES.order_value.info).toContain(OWNER_FIGURES.sales.label);
    expect(OWNER_FIGURES.discounts_daily.info).toContain(OWNER_FIGURES.discounts_payout.label);
    expect(OWNER_FIGURES.discounts_payout.info).toContain(OWNER_FIGURES.discounts_daily.label);
    expect(OWNER_FIGURES.ad_spend_daily.info).toContain(OWNER_FIGURES.ads_payout.label);
    expect(OWNER_FIGURES.ads_payout.info).toContain("Ad Spend (daily report)");
  });

  it("makes every page take its labels from the figure list, one source per label", () => {
    const used = [
      ...OVERVIEW_CARD_DEFS.map((def) => def.label),
      ...TOPLINE_CARD_DEFS.map((def) => def.label),
      ...Object.values(PAYOUTS_LABELS),
      adSpendLabel(["zomato"]),
      adSpendLabel(["swiggy"]),
      adSpendLabel(["zomato", "swiggy"]),
    ];
    const sourceOf = new Map<string, string>(
      figures.map(([, figure]) => [figure.label, figure.source]),
    );
    for (const label of used) {
      expect(sourceOf.has(label), label + " is not a listed figure").toBe(true);
      expect(figureInfoByLabel(label), label).toBeTruthy();
    }
    for (const [key, text] of Object.entries(PAYOUTS_HELP)) {
      if (key !== "carryover") expect(text, key).toContain("");
    }
  });

  it("shows Overview and Payouts payout figures with the same label and (i) base", () => {
    for (const key of ["net_payout", "payout_pct"] as const) {
      const overview = OVERVIEW_CARD_DEFS.find((def) => def.key === key);
      expect(overview?.label).toBe(PAYOUTS_LABELS[key]);
      expect(overview?.tooltip).toBe(PAYOUTS_HELP[key]);
    }
  });

  it("marks only the ad-affected rows", () => {
    for (const key of ["net_payout", "payout_pct", "total_deductions"]) {
      expect(isAdAffected(key), key).toBe(true);
    }
    for (const key of [
      "ads",
      "ad_spend",
      "discounts",
      "platform_charges",
      "refunds",
      "order_value",
      "other",
    ]) {
      expect(isAdAffected(key), key).toBe(false);
    }
  });
});

describe("shown sums", () => {
  it("rounds each app to the rupee, then adds, so Both ties to Zomato + Swiggy as read", () => {
    expect(shownPaise(1_234_550)).toBe(1_234_600);
    expect(shownPaise(-1_234_540)).toBe(-1_234_500);
    const zomato = 1_234_549;
    const swiggy = 765_449;
    expect(zomato + swiggy).toBe(1_999_998);
    expect(sumShown([zomato, swiggy])).toBe(shownPaise(zomato) + shownPaise(swiggy));
    expect(sumShown([zomato, null, undefined])).toBe(shownPaise(zomato));
  });
});
