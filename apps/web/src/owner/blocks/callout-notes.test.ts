import { expect, it } from "vitest";
import { notesForPickedApps } from "./callout-notes";

it("drops a sentence that names only an app that isn't picked", () => {
  expect(
    notesForPickedApps(["Swiggy figures after 1 Dec haven't come in yet."], ["Zomato"]),
  ).toEqual([]);
});

it("keeps the sentences that name a picked app or no app, and skips empty notes", () => {
  expect(
    notesForPickedApps(
      [
        undefined,
        "",
        "Swiggy figures after 1 Dec haven't come in yet. Zomato's ad charge is worked out as ad spend × 1.18.",
        "Both Zomato and Swiggy are late.",
        "Rent starts on 3 Dec.",
      ],
      ["Zomato"],
    ),
  ).toEqual([
    "Zomato's ad charge is worked out as ad spend × 1.18.",
    "Both Zomato and Swiggy are late.",
    "Rent starts on 3 Dec.",
  ]);
});

it("keeps every sentence when no app is given", () => {
  expect(notesForPickedApps(["Swiggy is late."], [])).toEqual(["Swiggy is late."]);
});
