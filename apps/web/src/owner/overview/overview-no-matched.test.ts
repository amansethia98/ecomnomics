import { describe, expect, it } from "vitest";
import { changeParts } from "../refunds/refunds-screen";
import { cardChangePct } from "./overview-model";

// Made-up figures only. With compare on, the % is matched vs previous. A missing matched figure
// gives no % instead of quietly using the full-period figure.
describe("change % without a matched figure", () => {
  it("uses the matched figure when there is one", () => {
    expect(cardChangePct({ value: 150, matched: 110, previous: 100 })).toBeCloseTo(10);
  });

  it("shows no % when matched is missing, even though value and previous are there", () => {
    expect(cardChangePct({ value: 150, previous: 100 })).toBeNull();
    expect(cardChangePct({ value: 150, matched: null, previous: 100 })).toBeNull();
    expect(changeParts(150, 100)).toBeNull();
    expect(changeParts(150, 100, null)).toBeNull();
    expect(changeParts(150, 100, 110)?.text).toBe("+10.0%");
  });
});
