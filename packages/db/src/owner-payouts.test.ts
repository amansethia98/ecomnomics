import { describe, expect, it } from "vitest";
import type { PayoutBankCycle } from "./owner-payouts.js";
import { assemblePayoutBank } from "./owner-payouts.js";

// Made-up figures only.
function cycle(over: Partial<PayoutBankCycle>): PayoutBankCycle {
  return {
    outletId: "o1",
    platform: "zomato",
    cycleId: "c1",
    from: "2026-11-16",
    toInclusive: "2026-11-22",
    settlementDate: "2026-11-25",
    settled: true,
    paidPaise: 5_000_000,
    adsPaise: 900_000,
    orderNetPaise: 6_200_000,
    refLast4: "1234",
    ...over,
  };
}

describe("assemblePayoutBank (kind E)", () => {
  const outlets = [
    { id: "o1", name: "Alpha Road" },
    { id: "o2", name: "Beta Street" },
  ];

  it("lists payments that landed in the range, newest first, exact", () => {
    const bank = assemblePayoutBank({
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      outlets,
      cycles: [
        cycle({}),
        cycle({
          cycleId: "c2",
          platform: "swiggy",
          settlementDate: "2026-11-27",
          paidPaise: 3_000_000,
        }),
        cycle({ cycleId: "c3", settlementDate: "2026-11-24" }),
        cycle({ cycleId: "c4", settlementDate: "2026-12-02" }),
      ],
    });
    expect(bank.rows.map((row) => [row.date, row.app, row.paise, row.workedOut])).toEqual([
      ["2026-11-27", "swiggy", 3_000_000, false],
      ["2026-11-25", "zomato", 5_000_000, false],
    ]);
    expect(bank.rows[0]?.outletName).toBe("Alpha Road");
  });

  it("works out a missing paid amount as order net payout minus ad charge, labelled", () => {
    const bank = assemblePayoutBank({
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      outlets,
      cycles: [cycle({ paidPaise: null, outletId: "o2" })],
    });
    expect(bank.rows).toEqual([
      expect.objectContaining({ paise: 5_300_000, workedOut: true, outletName: "Beta Street" }),
    ]);
  });

  it("lists a cycle with order rows and no pay date as due, but never a settled one", () => {
    const bank = assemblePayoutBank({
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      outlets,
      cycles: [
        cycle({
          cycleId: "d1",
          settlementDate: null,
          settled: false,
          from: "2026-11-23",
          toInclusive: "2026-11-29",
        }),
        cycle({ cycleId: "d2", settlementDate: null, settled: true }),
        cycle({ cycleId: "d3", settlementDate: null, settled: false, orderNetPaise: null }),
      ],
    });
    expect(bank.rows).toEqual([]);
    expect(bank.due).toEqual([
      {
        app: "zomato",
        cycleFrom: "2026-11-23",
        cycleTo: "2026-11-29",
        outletName: "Alpha Road",
        paise: 5_300_000,
      },
    ]);
  });
});

describe("assemblePayoutBank: a cycle whose ad line isn't in the file yet", () => {
  const outlets = [{ id: "o1", name: "Outlet 1" }];

  it("flags a due cycle with no ad line, and keeps a real ₹0 line unflagged", () => {
    const bank = assemblePayoutBank({
      from: "2026-12-01",
      toInclusive: "2026-12-07",
      outlets,
      cycles: [
        cycle({
          cycleId: "no-line",
          from: "2026-11-30",
          toInclusive: "2026-12-06",
          settlementDate: null,
          settled: false,
          paidPaise: null,
          adsPaise: 0,
          hasAdLine: false,
        }),
        cycle({
          cycleId: "zero-line",
          platform: "swiggy",
          from: "2026-11-23",
          toInclusive: "2026-11-29",
          settlementDate: null,
          settled: false,
          paidPaise: null,
          adsPaise: 0,
          hasAdLine: true,
        }),
      ],
    });
    expect(bank.due).toEqual([
      expect.objectContaining({ app: "zomato", paise: 6_200_000, adLineMissing: true }),
      expect.not.objectContaining({ adLineMissing: true }),
    ]);
  });

  it("flags a worked-out payment with no ad line; a paid amount in the file needs no flag", () => {
    const bank = assemblePayoutBank({
      from: "2026-11-25",
      toInclusive: "2026-12-01",
      outlets,
      cycles: [
        cycle({ paidPaise: null, adsPaise: 0, hasAdLine: false }),
        cycle({ cycleId: "c2", platform: "swiggy", adsPaise: 0, hasAdLine: false }),
      ],
    });
    const zomato = bank.rows.find((row) => row.app === "zomato");
    const swiggy = bank.rows.find((row) => row.app === "swiggy");
    expect(zomato).toMatchObject({ workedOut: true, adLineMissing: true });
    expect(swiggy?.adLineMissing).toBeUndefined();
  });
});
