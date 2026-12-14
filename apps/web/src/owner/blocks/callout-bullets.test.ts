import { expect, it } from "vitest";
import { collapseDays, compactBullets, noteBullets, sentenceBullets } from "./callout-bullets";

// Every sentence below is made up in the wording the pages use.
it("cuts the Swiggy-not-in-yet notes into short facts", () => {
  expect(sentenceBullets("Swiggy figures after 1 Dec haven't come in yet.")).toEqual([
    "Swiggy: nothing after 1 Dec yet",
  ]);
  expect(
    sentenceBullets("Swiggy figures after 1 Dec haven't come in yet, so Swiggy is left out."),
  ).toEqual(["Swiggy: nothing after 1 Dec yet", "Swiggy left out"]);
  expect(
    sentenceBullets(
      "Swiggy's figures after 1 Dec haven't come in yet, so its column and the totals show Not in yet, and there's no comparison.",
    ),
  ).toEqual([
    "Swiggy: nothing after 1 Dec yet",
    "Its column and the totals show Not in yet",
    "There's no comparison",
  ]);
});

it("cuts the payout-not-in-yet notes with and without an app name", () => {
  expect(
    sentenceBullets(
      'Swiggy payout figures for 2 – 12 Dec aren\'t in yet, so Swiggy and All apps show "Not in yet" on payout cards; Zomato still shows.',
    ),
  ).toEqual(["Swiggy payout: not in yet for 2 – 12 Dec; Zomato payout still shown"]);
  expect(
    sentenceBullets('Payout figures for 12 Dec aren\'t in yet, so payout cards show "Not in yet".'),
  ).toEqual(["Payout: not in yet for 12 Dec"]);
});

it("cuts the changes-compare notes", () => {
  expect(
    noteBullets([
      "Changes compare 19 days only (13 Nov – 1 Dec with 14 Oct – 1 Nov): the other earlier days have no data. The cards cover all the chosen dates. Swiggy counts in the changes on 18 days only (14 Nov – 1 Dec with 16 Aug – 2 Sep; its figures stop on 1 Dec), the days it has on both sides.",
    ]),
  ).toEqual([
    "Changes compare 19 days only (13 Nov – 1 Dec vs 14 Oct – 1 Nov); the other earlier days have no data",
    "Cards cover all chosen dates",
    "Swiggy in the changes: 18 days only (14 Nov – 1 Dec vs 16 Aug – 2 Sep); figures stop on 1 Dec",
  ]);
  expect(
    sentenceBullets(
      "Payout changes compare 20 days only (11 – 30 Nov with 11 – 30 Oct), as there are no payout files for the earlier days.",
    ),
  ).toEqual([
    "Payout changes compare 20 days only (11 – 30 Nov vs 11 – 30 Oct); no payout files for the earlier days",
  ]);
});

it("cuts the left-out and no-payout-file notes", () => {
  expect(
    sentenceBullets(
      "No Zomato payout files for 14 Sep – 11 Oct, so payout cards leave those days out.",
    ),
  ).toEqual(["No Zomato payout files for 14 Sep – 11 Oct (left out)"]);
  expect(
    sentenceBullets(
      "Swiggy has no days in 12 Dec (its newest day is 1 Dec), so it is left out of every figure on this page.",
    ),
  ).toEqual(["Swiggy: no days in 12 Dec; newest day is 1 Dec; left out of every figure"]);
});

it("cuts the 'figures:' lists one app per bullet", () => {
  expect(
    sentenceBullets(
      "Money figures: Zomato actual to 6 Dec, Swiggy actual to 21 Nov; Zomato's later days are estimated.",
    ),
  ).toEqual([
    "Money: Zomato actual to 6 Dec · Swiggy actual to 21 Nov",
    "Money: Zomato's later days are estimated",
  ]);
  expect(sentenceBullets("Payout files cover: Zomato to 6 Dec · Swiggy not in yet")).toEqual([
    "Payout files: Zomato to 6 Dec · Swiggy not in yet",
  ]);
});

it("keeps a sentence it has no rule for, cut at its joints, with the app name carried", () => {
  expect(
    sentenceBullets(
      "Swiggy: exact to 21 Nov; 22 – 30 Nov is estimated from the last 4 paid weeks.",
    ),
  ).toEqual([
    "Swiggy: exact to 21 Nov",
    "Swiggy: 22 – 30 Nov is estimated from the last 4 paid weeks",
  ]);
  expect(
    sentenceBullets(
      "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet, so it is worked out as ad spend × 1.18.",
    ),
  ).toEqual([
    "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet",
    "It is worked out as ad spend × 1.18",
  ]);
  expect(sentenceBullets("Zomato ad spend is shown before 18% GST.")).toEqual([
    "Zomato ad spend is shown before 18% GST",
  ]);
});

it("drops nothing and repeats nothing", () => {
  expect(noteBullets(["A made-up note. A made-up note.", "Another one."])).toEqual([
    "A made-up note",
    "Another one",
  ]);
  expect(noteBullets([])).toEqual([]);
});

it("keeps who is left out of the changes and why", () => {
  expect(
    sentenceBullets(
      "Swiggy is left out of the changes (its figures stop on 1 Dec), as it has no figures on matching days.",
    ),
  ).toEqual(["Swiggy left out of the changes: no figures on matching days; figures stop on 1 Dec"]);
});

it("collapses a run of days into one range, and leaves other lists as they are", () => {
  expect(collapseDays("2 Dec, 3 Dec, 4 Dec, 5 Dec, 6 Dec and 7 Dec")).toBe("2 – 7 Dec");
  expect(collapseDays("29 Nov, 30 Nov, 1 Dec and 2 Dec")).toBe("29 Nov – 2 Dec");
  expect(collapseDays("2 Dec, 4 Dec and 6 Dec")).toBe("2 Dec, 4 Dec and 6 Dec");
  expect(collapseDays("12 Dec")).toBe("12 Dec");
  expect(
    sentenceBullets(
      "No data for 2 Dec, 3 Dec, 4 Dec, 5 Dec, 6 Dec, 7 Dec, 8 Dec, 9 Dec, 10 Dec, 11 Dec and 12 Dec in this chart range; the trend line breaks there.",
    ),
  ).toEqual(["No data 2 – 12 Dec; the trend line breaks there"]);
});

it("shows each fact once: repeats go, and a fact that continues the one before joins it", () => {
  expect(
    compactBullets([
      "Swiggy: daily reports to 1 Dec",
      "Swiggy: nothing after 1 Dec yet",
      "Swiggy in the changes: 19 days only (13 Nov – 1 Dec vs 14 Oct – 1 Nov); figures stop on 1 Dec",
      "Swiggy's commission, fees and TDS can't be estimated reliably",
      "They show Not in yet until its payout file arrives",
      "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet",
      "It is worked out as ad spend × 1.18",
    ]),
  ).toEqual([
    "Swiggy: daily reports to 1 Dec",
    "Swiggy in the changes: 19 days only (13 Nov – 1 Dec vs 14 Oct – 1 Nov); figures stop on 1 Dec",
    "Swiggy's commission, fees and TDS can't be estimated reliably; shows Not in yet until the payout file arrives",
    "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet; worked out as ad spend × 1.18",
  ]);
  // Without a "figures stop on" bullet, "nothing after" stays.
  expect(compactBullets(["Swiggy: nothing after 1 Dec yet"])).toEqual([
    "Swiggy: nothing after 1 Dec yet",
  ]);
});

it("joins the two apps' matching lines and keeps the list short", () => {
  const bullets = compactBullets([
    "Zomato: daily reports to 12 Dec",
    "Swiggy: daily reports to 1 Dec",
    "Zomato: payouts actual to 6 Dec",
    "Swiggy: payouts actual to 21 Nov",
    "Later days are estimated",
    "Changes compare 29 days only (14 Nov – 12 Dec vs 16 Aug – 13 Sep); the other earlier days have no data",
    "Cards cover all chosen dates",
    "No Zomato payout files for 14 Sep – 11 Oct (left out)",
    "No Swiggy payout files for 14 Sep – 10 Oct (left out)",
  ]);
  expect(bullets).toEqual([
    "Zomato daily reports to 12 Dec · Swiggy daily reports to 1 Dec",
    "Zomato payouts actual to 6 Dec · Swiggy payouts actual to 21 Nov; later days are estimated",
    "Changes compare 29 days only (14 Nov – 12 Dec vs 16 Aug – 13 Sep); the other earlier days have no data; cards cover all chosen dates",
    "No payout files: Zomato 14 Sep – 11 Oct · Swiggy 14 Sep – 10 Oct (left out)",
  ]);
  expect(bullets.length).toBeLessThanOrEqual(8);
});
