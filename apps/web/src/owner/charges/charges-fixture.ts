import type {
  ChargesCycle,
  ChargesData,
  ChargesDay,
  ChargesMissingCycle,
  PayoutEstimateBlock,
  PayoutParts,
} from "@rakazo/contracts";
import {
  addIsoDays,
  chargesCycleId,
  comparisonRange,
  STARTING_PASS_TABLE,
} from "@rakazo/contracts";
import { overviewFixture } from "../overview/overview-fixture";

export type ChargesFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  emptyPayout?: boolean;
};

/** Made-up split of Platform Charges: commission, fees, tax on fees, TDS + TCS. */
const SPLIT = { fees: 0.068, taxes: 0.152, tds_tcs: 0.004 } as const;

function splitParts(parts: PayoutParts): PayoutParts {
  const out: PayoutParts = { ...parts };
  for (const side of ["confirmed", "estimated"] as const) {
    const charges = parts.platform_charges[side];
    const fees = Math.round(charges * SPLIT.fees);
    const taxes = Math.round(charges * SPLIT.taxes);
    const tdsTcs = Math.round(charges * SPLIT.tds_tcs);
    out.commission = {
      ...(out.commission ?? { confirmed: 0, estimated: 0 }),
      [side]: charges - fees - taxes - tdsTcs,
    };
    out.fees = { ...(out.fees ?? { confirmed: 0, estimated: 0 }), [side]: fees };
    out.taxes = { ...(out.taxes ?? { confirmed: 0, estimated: 0 }), [side]: taxes };
    out.tds_tcs = { ...(out.tds_tcs ?? { confirmed: 0, estimated: 0 }), [side]: tdsTcs };
  }
  return out;
}

function withChargeParts(
  block: PayoutEstimateBlock,
  app: "zomato" | "swiggy",
): PayoutEstimateBlock {
  const table = STARTING_PASS_TABLE[app];
  return {
    ...block,
    passes: {
      ...block.passes,
      commission: table.commission,
      fees: table.fees,
      taxes: table.taxes,
      tds_tcs: table.tds_tcs,
    },
    current: splitParts(block.current),
    previous: block.previous ? splitParts(block.previous) : null,
  };
}

/** A made-up day: order value wobbles by weekday; Zomato keeps ~23%, Swiggy drifts 25% → 23.5%. */
function fixtureDay(app: "zomato" | "swiggy", date: string, index: number, outlets: number) {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const base = app === "zomato" ? 1_850_000 : 1_250_000;
  const orderValue = Math.round(
    (base + ((weekday * 137_000 + index * 41_000) % 520_000)) * outlets,
  );
  const rate =
    app === "zomato"
      ? 0.229 + ((index * 7) % 5) * 0.0008
      : 0.251 - Math.min(index, 60) * 0.00028 + ((index * 3) % 4) * 0.0006;
  const charges = Math.round(orderValue * rate);
  return { orderValue, charges, commission: Math.round(charges * 0.776) };
}

export function chargesFixture(options?: ChargesFixtureOptions): ChargesData {
  const overview = overviewFixture({
    outlets: options?.outlets,
    platforms: options?.platforms,
    settled: options?.settled,
    emptyPayout: options?.emptyPayout,
  });
  const outlets = overview.outlets.map((outlet, index) => ({
    ...outlet,
    name: "Outlet " + (index + 1),
  }));
  const platforms = overview.platforms.map((block) =>
    block.payoutEstimate
      ? { ...block, payoutEstimate: withChargeParts(block.payoutEstimate, block.platform) }
      : block,
  );
  const range = comparisonRange({ preset: "last_7", asOf: overview.asOf, compare: "off" });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);
  const days: ChargesDay[] = [];
  const cycles: ChargesCycle[] = [];
  const notInYet: ChargesMissingCycle[] = [];
  if (!options?.emptyPayout) {
    for (const block of platforms) {
      const app = block.platform;
      const lastActual = options?.settled
        ? overview.asOf
        : (block.payoutEstimate?.lastActual ?? overview.asOf);
      const start = addIsoDays(overview.asOf, -69);
      let index = 0;
      for (let date = start; date <= overview.asOf; date = addIsoDays(date, 1)) {
        const day = fixtureDay(app, date, index, outlets.length);
        days.push({
          app,
          date,
          kind: date > lastActual ? "estimate" : "actual",
          orderValuePaise: day.orderValue,
          chargesPaise: day.charges,
          commissionPaise: day.commission,
        });
        index += 1;
      }
      // Weekly cycles: Zomato Monday–Sunday, Swiggy Sunday–Saturday, touching the range.
      const weekday = (iso: string) => new Date(iso + "T00:00:00Z").getUTCDay();
      let cycleFrom = addIsoDays(
        from,
        -((weekday(from) - (app === "zomato" ? 1 : 0) + 7) % 7) - 14,
      );
      for (; cycleFrom <= toInclusive; cycleFrom = addIsoDays(cycleFrom, 7)) {
        const cycleTo = addIsoDays(cycleFrom, 6);
        if (cycleTo < from) continue;
        outlets.forEach((outlet, nth) => {
          if (cycleTo > lastActual) {
            notInYet.push({ app, outletName: outlet.name, from: cycleFrom, toInclusive: cycleTo });
            return;
          }
          const inCycle = days.filter(
            (row) => row.app === app && row.date >= cycleFrom && row.date <= cycleTo,
          );
          const share = (paise: number) => Math.round(paise / outlets.length);
          const orderValue = share(inCycle.reduce((sum, row) => sum + row.orderValuePaise, 0));
          const charges = share(inCycle.reduce((sum, row) => sum + row.chargesPaise, 0));
          const fees = Math.round(charges * SPLIT.fees);
          const taxes = Math.round(charges * SPLIT.taxes);
          const tds = Math.round(charges * SPLIT.tds_tcs);
          const commission = charges - fees - taxes - tds;
          const discounts = Math.round(orderValue * 0.21);
          const ads = Math.round(orderValue * 0.12);
          const net = orderValue - discounts - charges - Math.round(orderValue * 0.004);
          const pending = addIsoDays(cycleTo, 3) > overview.asOf;
          cycles.push({
            id: chargesCycleId(app, cycleFrom, nth + 1),
            app,
            outletName: outlet.name,
            from: cycleFrom,
            toInclusive: cycleTo,
            status: pending ? "pending" : "paid",
            settlementDate: pending ? null : addIsoDays(cycleTo, 2),
            orderValuePaise: orderValue,
            discountsPaise: discounts,
            commissionPaise: commission,
            feesPaise: fees,
            taxesPaise: taxes,
            tdsPaise: tds,
            tcsPaise: 0,
            chargesPaise: charges,
            gstCollectedPaise: Math.round(orderValue * 0.05),
            refundsPaise: Math.round(orderValue * 0.004),
            adsPaise: pending ? null : ads,
            adLines: pending
              ? []
              : app === "zomato"
                ? [{ label: "Ads", paise: ads }]
                : [
                    { label: "HyperBoost", paise: Math.round(ads * 0.6) },
                    { label: "Top Picks – Ads", paise: ads - Math.round(ads * 0.6) },
                  ],
            netPayoutPaise: pending ? net : net - ads,
            paidPaise: pending ? null : net - ads,
            duePaise: pending ? net : null,
            refLast4: pending ? null : String(4821 + nth),
            delivered: Math.round(orderValue / 52_000),
            cancelled: nth % 2,
          });
        });
      }
    }
  }
  cycles.sort((a, b) => b.from.localeCompare(a.from) || a.app.localeCompare(b.app) * -1);
  notInYet.sort((a, b) =>
    a.app === b.app ? b.from.localeCompare(a.from) : a.app === "zomato" ? -1 : 1,
  );
  return {
    ...overview,
    outlets,
    platforms,
    charges: { from, toInclusive, days, cycles, notInYet },
  };
}

export function chargesFixtureOptionsFromSearch(search: string): ChargesFixtureOptions {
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
  };
}
