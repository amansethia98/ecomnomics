import type { PnlCell, PnlColumn } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { cardSoFarText } from "./pnl-model";

// Made-up figures only.
const cell = (state: PnlCell["state"], paise: number | null): PnlCell => ({
  state,
  paise,
  confirmedPaise: null,
  per100: null,
  previousPaise: null,
});
const column = (app: "zomato" | "swiggy" | null, money: PnlCell) =>
  ({
    key: app ?? "both",
    app,
    isTotal: app == null,
    rows: { money_to_bank: money },
  }) as unknown as PnlColumn;
const rupees = (paise: number | null) =>
  paise == null ? "—" : "₹" + (paise / 100).toLocaleString("en-IN");

describe("P&L card: the known part of a Not in yet total", () => {
  const columns = [
    column("zomato", cell("exact", 29_499_000)),
    column("swiggy", cell("not-in-yet", null)),
    column(null, cell("not-in-yet", null)),
  ];
  const platforms = [
    { platform: "zomato", name: "Zomato", lastDaily: "2026-12-12" },
    {
      platform: "swiggy",
      name: "Swiggy",
      lastDaily: "2026-12-01",
      payoutEstimate: { pendingDays: ["2026-11-22", "2026-11-23"] },
    },
  ];

  it("names the app that is in and where the other one's figures stop", () => {
    expect(
      cardSoFarText({
        cardKey: "money_to_bank",
        cell: cell("not-in-yet", null),
        columns,
        platforms,
        toInclusive: "2026-11-30",
        rupees,
      }),
    ).toBe("Zomato ₹2,94,990 so far · Swiggy missing from 22 Nov");
  });

  it("says after which day an app's reports stop when no payout day is listed", () => {
    const lagging = [
      { platform: "zomato", name: "Zomato", lastDaily: "2026-12-12" },
      { platform: "swiggy", name: "Swiggy", lastDaily: "2026-12-01" },
    ];
    expect(
      cardSoFarText({
        cardKey: "money_to_bank",
        cell: cell("not-in-yet", null),
        columns,
        platforms: lagging,
        toInclusive: "2026-12-12",
        rupees,
      }),
    ).toBe("Zomato ₹2,94,990 so far · Swiggy missing after 1 Dec");
  });

  it("says nothing extra for a card that has its figure, or when no app is in", () => {
    expect(
      cardSoFarText({
        cardKey: "money_to_bank",
        cell: cell("exact", 1),
        columns,
        platforms,
        toInclusive: "2026-11-30",
        rupees,
      }),
    ).toBeNull();
    const none = [
      column("zomato", cell("not-in-yet", null)),
      column("swiggy", cell("not-in-yet", null)),
    ];
    expect(
      cardSoFarText({
        cardKey: "money_to_bank",
        cell: cell("not-in-yet", null),
        columns: none,
        platforms,
        toInclusive: "2026-11-30",
        rupees,
      }),
    ).toBeNull();
  });
});
