import { metricAddability, OVERVIEW_CARD_DEFS } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { overviewFixture } from "./overview-fixture";
import {
  aovPaise,
  changeArrow,
  changePct,
  changeTone,
  formatCardValue,
  formatChangePct,
  payoutPct,
  platformChargesPaise,
  rupeesFromPaise,
  shortRupee,
} from "./overview-model";

describe("overview formulas", () => {
  it("adds Zomato and Swiggy sales and rebuilds AOV, never summing the ratio", () => {
    const data = overviewFixture();
    const z = data.platforms.find((item) => item.platform === "zomato");
    const s = data.platforms.find((item) => item.platform === "swiggy");
    expect((z?.salesPaise ?? 0) + (s?.salesPaise ?? 0)).toBe(17_771_300);
    expect((z?.orders ?? 0) + (s?.orders ?? 0)).toBe(363);
    expect(aovPaise(17_771_300, 363)).toBe(Math.round(17_771_300 / 363));
    expect(metricAddability("aov_paise")).toBe("rebuild");
    expect(metricAddability("delivered_orders")).toBe("sum");
  });

  it("shows an em dash when orders are zero, never 0 or Infinity", () => {
    expect(aovPaise(10_000, 0)).toBeNull();
    expect(payoutPct(100, 0)).toBeNull();
    expect(
      formatCardValue({
        key: "aov",
        label: "Average Order Value",
        tooltip: "",
        basis: "daily",
        metricKey: "aov_paise",
        value: null,
        previous: 100,
        unit: "paise",
      }),
    ).toBe("—");
  });

  it("sums platform charges from the five cycle lines", () => {
    expect(
      platformChargesPaise({
        commissionPaise: 100,
        platformFeesPaise: 20,
        taxesPaise: 5,
        tdsPaise: 3,
        tcsPaise: 2,
      }),
    ).toBe(130);
  });

  it("keeps the real sign, paints colour from good or bad, and points the arrow with the sign", () => {
    expect(formatChangePct(-1.6)).toBe("-1.6%");
    expect(formatChangePct(-0.04)).toBe("0%");
    expect(formatChangePct(0.04)).toBe("0%");
    expect(formatChangePct(-0.0)).toBe("0%");
    expect(
      changeTone({
        key: "ad_spend",
        label: "Ad Spend (Zomato)",
        tooltip: "",
        basis: "daily",
        metricKey: "ad_spend_paise",
        value: 100,
        matched: 100,
        previous: 200,
        unit: "paise",
      }),
    ).toBe("good");
    expect(changeArrow(changePct(100, 200))).toBe("↘");
    expect(changePct(100, 0)).toBeNull();
    expect(changePct(100, null)).toBeNull();
  });

  it("uses Indian grouping on cards and K/L only for short axis labels", () => {
    expect(
      formatCardValue({
        key: "sales",
        label: "Sales",
        tooltip: "",
        basis: "daily",
        metricKey: "ops_sales_paise",
        value: 17_771_300,
        previous: 17_405_800,
        unit: "paise",
      }),
    ).toBe("₹1,77,713");
    expect(rupeesFromPaise(10_637_300)).toBe(106_373);
    expect(shortRupee(48_000)).toBe("₹48K");
    expect(shortRupee(140_000)).toBe("₹1.4L");
    expect(shortRupee(0)).toBe("₹0");
    expect(
      formatCardValue({
        key: "sales",
        label: "Sales",
        tooltip: "",
        basis: "daily",
        metricKey: "ops_sales_paise",
        value: 1_50_00_00_000,
        previous: null,
        unit: "paise",
      }),
    ).toBe("₹1,50,00,000");
  });

  it("the made-up fixture matches the approved Overview figures", () => {
    const data = overviewFixture();
    const byKey = Object.fromEntries(data.cards.map((card) => [card.key, card]));
    expect(formatCardValue(byKey.sales!)).toBe("₹1,77,713");
    expect(formatCardValue(byKey.orders!)).toBe("363");
    expect(formatCardValue(byKey.aov!)).toBe("₹490");
    expect(formatCardValue(byKey.net_payout!)).toBe("₹1,06,372");
    expect(formatCardValue(byKey.cancelled_payout!)).toBe("₹390");
    expect(formatCardValue(byKey.payout_pct!)).toBe("40.4%");
    expect(formatChangePct(changePct(byKey.sales!.value, byKey.sales!.previous))).toBe("+2.1%");
    expect(formatChangePct(changePct(byKey.net_payout!.value, byKey.net_payout!.previous))).toBe(
      "-34.2%",
    );
    expect(formatChangePct(changePct(byKey.ad_spend!.value, byKey.ad_spend!.previous))).toBe(
      "-1.6%",
    );
    const empty = overviewFixture({ emptyPayout: true });
    expect(empty.cards.find((card) => card.key === "net_payout")?.estimate?.state).toBe("none");
  });
});

describe("change arrow and colour on every live card", () => {
  // The arrow follows the sign of the change; colour alone shows good or bad, so a cost that
  // falls is a green down-arrow with a minus sign.
  const FALL_IS_GOOD = new Set([
    "ad_spend",
    "platform_charges",
    "discounts",
    "refunds",
    "cancelled_payout",
  ]);
  for (const def of OVERVIEW_CARD_DEFS) {
    it(`${def.key}: a fall is a ${FALL_IS_GOOD.has(def.key) ? "green" : "red"} down-arrow with a minus sign, a rise the opposite`, () => {
      const fall = { ...def, value: 95, matched: 95, previous: 100 };
      expect(formatChangePct(changePct(95, 100))).toBe("-5.0%");
      expect(changeTone(fall)).toBe(FALL_IS_GOOD.has(def.key) ? "good" : "bad");
      expect(changeArrow(changePct(95, 100))).toBe("↘");
      const rise = { ...def, value: 105, matched: 105, previous: 100 };
      expect(formatChangePct(changePct(105, 100))).toBe("+5.0%");
      expect(changeTone(rise)).toBe(FALL_IS_GOOD.has(def.key) ? "bad" : "good");
      expect(changeArrow(changePct(105, 100))).toBe("↗");
    });
  }

  it("a change that rounds to 0.0% is a grey flat marker on a good-when-up card and a good-when-down card", () => {
    const sales = OVERVIEW_CARD_DEFS.find((item) => item.key === "sales");
    const adSpend = OVERVIEW_CARD_DEFS.find((item) => item.key === "ad_spend");
    expect(sales && adSpend).toBeTruthy();
    for (const def of [sales!, adSpend!]) {
      const even = { ...def, value: 100, matched: 100, previous: 100 };
      expect(formatChangePct(changePct(100, 100))).toBe("0%");
      expect(changeTone(even)).toBe("flat");
      expect(changeArrow(changePct(100, 100))).toBe("→");
      // A raw minus that rounds to 0.0% still prints 0% and stays flat, not -0%.
      const tinyDown = { ...def, value: 9_996, matched: 9_996, previous: 10_000 };
      expect(formatChangePct(changePct(9_996, 10_000))).toBe("0%");
      expect(changeTone(tinyDown)).toBe("flat");
      expect(changeArrow(changePct(9_996, 10_000))).toBe("→");
    }
  });
});
