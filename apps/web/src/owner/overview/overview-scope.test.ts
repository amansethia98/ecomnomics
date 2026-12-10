import { shownPaise } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { overviewFixture } from "./overview-fixture";
import { aovPaise, formatCardValue, payoutPct } from "./overview-model";
import { scopeOverview } from "./overview-scope";

function byKey(cards: ReturnType<typeof scopeOverview>["cards"]) {
  return Object.fromEntries(cards.map((card) => [card.key, card]));
}

it("scopes every card and the daily series to one app, and rebuilds AOV and payout %", () => {
  const data = overviewFixture();
  const scoped = scopeOverview(data, { platform: "zomato", outletIds: null });
  expect(scoped.platformLabel).toBe("Zomato only");
  expect(scoped.platforms.map((item) => item.platform)).toEqual(["zomato"]);
  const z = data.platforms.find((item) => item.platform === "zomato");
  const cards = byKey(scoped.cards);
  expect(cards.sales?.value).toBe(shownPaise(z!.salesPaise));
  expect(cards.orders?.value).toBe(z?.orders);
  expect(cards.aov?.value).toBe(aovPaise(shownPaise(z!.salesPaise), z!.orders));
  expect(cards.aov?.value).not.toBe(data.cards.find((card) => card.key === "aov")?.value);
  expect(cards.payout_pct?.value).toBeCloseTo(
    payoutPct(z!.netPayoutPaise, z!.grossSalesPaise) ?? 0,
    3,
  );
  expect(cards.net_payout?.value).toBe(shownPaise(z!.netPayoutPaise));
  expect(scoped.daily.every((point) => point.salesPaise === point.zomato.salesPaise)).toBe(true);
  expect(scoped.daily.reduce((sum, point) => sum + point.salesPaise, 0)).toBe(z?.salesPaise);
  expect(scoped.apps).toEqual([
    {
      name: "Zomato",
      latestDaily: "2026-12-01",
      latestPaidWeek: { from: "2026-11-16", toInclusive: "2026-11-22" },
      lastActualPayout: "2026-11-29",
      payoutEstimated: true,
    },
  ]);
});

it("rebuilds per-app AOV from that app's sales divided by its orders, never an average", () => {
  const data = overviewFixture();
  const z = data.platforms.find((item) => item.platform === "zomato")!;
  const s = data.platforms.find((item) => item.platform === "swiggy")!;
  const zAov = aovPaise(z.salesPaise, z.orders)!;
  const sAov = aovPaise(s.salesPaise, s.orders)!;
  expect(zAov).not.toBe(sAov);
  expect((zAov + sAov) / 2).not.toBe(aovPaise(z.salesPaise + s.salesPaise, z.orders + s.orders));
  const zScoped = scopeOverview(data, { platform: "zomato", outletIds: null });
  expect(byKey(zScoped.cards).aov?.value).toBe(zAov);
  const sScoped = scopeOverview(data, { platform: "swiggy", outletIds: null });
  expect(byKey(sScoped.cards).aov?.value).toBe(sAov);
});

it("hides Outlets in the label at one outlet and scopes a 3-outlet fixture", () => {
  const one = overviewFixture();
  expect(one.outlets).toHaveLength(1);
  expect(scopeOverview(one, { platform: "all", outletIds: null }).outletLabel).toBe(
    "Salt Lake (1 outlet)",
  );
  const three = overviewFixture({ outlets: 3 });
  expect(three.outlets).toHaveLength(3);
  const all = scopeOverview(three, { platform: "all", outletIds: null });
  expect(all.outletLabel).toBe("3 outlets");
  expect(byKey(all.cards).sales?.value).toBe(byKey(one.cards).sales?.value);
  const salt = scopeOverview(three, { platform: "all", outletIds: ["outlet-salt-lake"] });
  expect(salt.outletLabel).toBe("Salt Lake");
  // Both is the sum of each app's shown (whole-rupee) figure.
  expect(salt.cards.find((card) => card.key === "sales")?.value).toBe(
    shownPaise(Math.round((10_237_300 * 5) / 10)) + shownPaise(Math.round((7_534_000 * 5) / 10)),
  );
  const two = scopeOverview(three, {
    platform: "all",
    outletIds: ["outlet-salt-lake", "outlet-park-street"],
  });
  expect(two.outletLabel).toBe("2 of 3 outlets");
  expect(two.cards.find((card) => card.key === "sales")?.value).toBe(
    shownPaise(Math.round((10_237_300 * 8) / 10)) + shownPaise(Math.round((7_534_000 * 8) / 10)),
  );
  const zomatoSalt = scopeOverview(three, { platform: "zomato", outletIds: ["outlet-salt-lake"] });
  const zSales = Math.round((10_237_300 * 5) / 10);
  const zOrders = Math.round((207 * 5) / 10);
  expect(zomatoSalt.cards.find((card) => card.key === "sales")?.value).toBe(shownPaise(zSales));
  expect(zomatoSalt.cards.find((card) => card.key === "aov")?.value).toBe(
    aovPaise(shownPaise(zSales), zOrders),
  );
});

it("keeps the unfiltered Salt Lake figures that the Overview already approved", () => {
  const cards = byKey(scopeOverview(overviewFixture(), { platform: "all", outletIds: null }).cards);
  expect(formatCardValue(cards.sales!)).toBe("₹1,77,713");
  expect(formatCardValue(cards.orders!)).toBe("363");
  expect(formatCardValue(cards.aov!)).toBe("₹490");
  expect(formatCardValue(cards.net_payout!)).toBe("₹1,06,372");
  expect(formatCardValue(cards.payout_pct!)).toBe("40.4%");
});

it("live data is never scaled by outlet, and an app with no payout file shows Not in yet instead of ₹0", () => {
  const data = overviewFixture({ outlets: 3 });
  const swiggyUnpaid = {
    ...data,
    platforms: data.platforms.map((block) =>
      block.platform === "swiggy" && block.payoutEstimate
        ? {
            ...block,
            latestPaidWeek: null,
            payoutEstimate: {
              ...block.payoutEstimate,
              lastActual: null,
              days: 0,
              estimatedDays: 0,
            },
          }
        : block,
    ),
  };
  const first = data.outlets[0]?.id ?? "";
  const live = scopeOverview(swiggyUnpaid, { platform: "all", outletIds: [first] }, { live: true });
  // The server already scoped the figures to this outlet.
  expect(byKey(live.cards).sales?.value).toBe(
    data.cards.find((card) => card.key === "sales")?.value,
  );
  const swiggy = scopeOverview(
    swiggyUnpaid,
    { platform: "swiggy", outletIds: null },
    { live: true },
  );
  const cards = byKey(swiggy.cards);
  expect(cards.net_payout).toMatchObject({ value: null, estimate: { state: "none" } });
  expect(cards.payout_pct).toMatchObject({ value: null, estimate: { state: "none" } });
  expect(cards.sales?.value).toBe(data.platforms.find((b) => b.platform === "swiggy")?.salesPaise);
  expect(cards.ad_spend?.value).toBe(data.platforms.find((b) => b.platform === "swiggy")?.adsPaise);
  // No outlet picked: nothing to show, not the old figures.
  const none = scopeOverview(data, { platform: "all", outletIds: [] }, { live: true });
  expect(none.cards.every((card) => card.value === null)).toBe(true);
  expect(none.daily).toEqual([]);
  expect(none.platforms.every((block) => block.latestDaily === null)).toBe(true);
  expect(none.apps.every((app) => app.latestDaily)).toBe(true);
});

it("shows payout figures as a dash, with no estimate, when the made-up data has no outlet picked", () => {
  const data = overviewFixture({ outlets: 3 });
  const none = scopeOverview(data, { platform: "all", outletIds: [] });
  for (const key of [
    "net_payout",
    "platform_charges",
    "refunds",
    "cancelled_payout",
    "payout_pct",
  ]) {
    const card = none.cards.find((item) => item.key === key);
    expect(card?.value).toBeNull();
    expect(card?.estimate).toBeUndefined();
  }
  expect(none.platforms.every((block) => block.payoutEstimate === null)).toBe(true);
});

it("shows a plain dash, not Not in yet, while the picked app's figures are still loading", () => {
  const data = overviewFixture({ outlets: 3 });
  // The page switched to Swiggy but still holds the Zomato-only response.
  const stale = {
    ...data,
    platforms: data.platforms.filter((block) => block.platform === "zomato"),
  };
  const cards = byKey(
    scopeOverview(stale, { platform: "swiggy", outletIds: null }, { live: true }).cards,
  );
  for (const key of [
    "net_payout",
    "platform_charges",
    "refunds",
    "cancelled_payout",
    "payout_pct",
    "ad_spend",
  ]) {
    expect(cards[key], key).toMatchObject({ value: null, previous: null });
    expect(cards[key]?.estimate, key).toBeUndefined();
    expect(cards[key]?.empty, key).toBeUndefined();
  }
});

it("labels and values the Ad Spend card for the app shown", () => {
  const data = overviewFixture({ outlets: 3 });
  const zomato = data.platforms.find((block) => block.platform === "zomato");
  const swiggy = data.platforms.find((block) => block.platform === "swiggy");
  const live = (platform: "all" | "zomato" | "swiggy") =>
    byKey(scopeOverview(data, { platform, outletIds: null }, { live: true }).cards).ad_spend;
  expect(live("zomato")).toMatchObject({
    label: "Zomato Ad Spend (daily report)",
    value: zomato?.adsPaise,
  });
  expect(live("swiggy")).toMatchObject({ label: "Ads Charged (payout)", value: swiggy?.adsPaise });
  // Both apps (a live server response is shown as it came, so rebuild from the blocks).
  const both = scopeOverview(
    { ...data, platforms: data.platforms },
    { platform: "all", outletIds: ["x"] },
    {
      live: true,
    },
  );
  expect(byKey(both.cards).ad_spend?.label).toMatch(/Ad Spend|Ads Charged/);
});
