import { expect, it } from "vitest";
import { noteBullets, sentenceBullets } from "./callout-bullets";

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
  ).toEqual(["Swiggy payout: not in yet for 2 – 12 Dec", "Zomato payout: still shown"]);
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
    "Changes compare 19 days only (13 Nov – 1 Dec vs 14 Oct – 1 Nov)",
    "Cards cover all chosen dates",
    "Swiggy in the changes: 18 days only (14 Nov – 1 Dec vs 16 Aug – 2 Sep)",
    "Swiggy figures stop on 1 Dec",
  ]);
  expect(
    sentenceBullets(
      "Payout changes compare 20 days only (11 – 30 Nov with 11 – 30 Oct), as there are no payout files for the earlier days.",
    ),
  ).toEqual([
    "Payout changes compare 20 days only (11 – 30 Nov vs 11 – 30 Oct)",
    "No payout files for the earlier days",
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
  ).toEqual([
    "Swiggy: no days in 12 Dec",
    "Newest day is 1 Dec",
    "Swiggy left out of every figure",
  ]);
});

it("cuts the 'figures:' lists one app per bullet", () => {
  expect(
    sentenceBullets(
      "Money figures: Zomato actual to 6 Dec, Swiggy actual to 21 Nov; Zomato's later days are estimated.",
    ),
  ).toEqual([
    "Money: Zomato actual to 6 Dec",
    "Money: Swiggy actual to 21 Nov",
    "Money: Zomato's later days are estimated",
  ]);
  expect(sentenceBullets("Payout files cover: Zomato to 6 Dec · Swiggy not in yet")).toEqual([
    "Zomato: payout files to 6 Dec",
    "Swiggy: payout files not in yet",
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
  ).toEqual([
    "Swiggy left out of the changes",
    "Swiggy's figures stop on 1 Dec",
    "Swiggy has no figures on matching days",
  ]);
});
