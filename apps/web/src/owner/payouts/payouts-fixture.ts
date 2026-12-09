import type { PayoutBank, PayoutsData } from "@rakazo/contracts";
import { overviewFixture } from "../overview/overview-fixture";

/** Made-up bank payments for the fixture's Last 7 Days (25 Nov – 1 Dec 2026). */
const FIXTURE_BANK: PayoutBank = {
  from: "2026-11-25",
  toInclusive: "2026-12-01",
  rows: [
    {
      date: "2026-11-27",
      app: "zomato",
      cycleFrom: "2026-11-16",
      cycleTo: "2026-11-22",
      outletName: "Demo Kitchen",
      paise: 7_142_000,
      workedOut: false,
      refLast4: "4821",
    },
    {
      date: "2026-11-26",
      app: "swiggy",
      cycleFrom: "2026-11-15",
      cycleTo: "2026-11-21",
      outletName: "Demo Kitchen",
      paise: 4_896_000,
      workedOut: false,
      refLast4: "1937",
    },
    {
      date: "2026-11-25",
      app: "zomato",
      cycleFrom: "2026-11-09",
      cycleTo: "2026-11-15",
      outletName: "Demo Kitchen",
      paise: 6_903_550,
      workedOut: true,
      refLast4: null,
    },
  ],
  due: [],
};

export type PayoutsFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  emptyPayout?: boolean;
  noBank?: boolean;
};

export function payoutsFixture(options?: PayoutsFixtureOptions): PayoutsData {
  const overview = overviewFixture({
    outlets: options?.outlets,
    platforms: options?.platforms,
    settled: options?.settled,
    emptyPayout: options?.emptyPayout,
  });
  const names = overview.outlets.map((outlet) => outlet.name);
  const rows = options?.noBank
    ? []
    : FIXTURE_BANK.rows.map((row, index) => ({
        ...row,
        outletName: names[index % Math.max(1, names.length)] ?? row.outletName,
      }));
  // Made-up: Zomato's 23 – 29 Nov payment took ₹10,355.50 less ad charge than the invoices say.
  const platforms = overview.platforms.map((block) =>
    block.platform === "zomato" && block.payoutEstimate && !options?.settled
      ? {
          ...block,
          payoutEstimate: {
            ...block.payoutEstimate,
            carryovers: [{ from: "2026-11-23", to: "2026-11-29", paise: 1_035_550 }],
          },
        }
      : block,
  );
  return { ...overview, platforms, bank: { ...FIXTURE_BANK, rows } };
}

export function payoutsFixtureOptionsFromSearch(search: string): PayoutsFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  return {
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: platforms
      ? (platforms.split(",").filter((item) => item === "zomato" || item === "swiggy") as Array<
          "zomato" | "swiggy"
        >)
      : undefined,
    settled: params.get("settled") === "all",
    emptyPayout: params.get("empty") === "payout",
    noBank: params.get("bank") === "none",
  };
}
