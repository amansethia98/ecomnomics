import type {
  OwnerInputRow,
  PayoutEstimateBlock,
  PayoutParts,
  PayoutSplit,
  PnlData,
} from "@rakazo/contracts";
import { addIsoDays, buildPnl, comparisonRange } from "@rakazo/contracts";
import { chargesFixture } from "../charges/charges-fixture";
import type { PlatformBlock } from "../overview/overview-model";

/** Made-up P&L figures for the dev page and tests. Outlets are "Outlet 1", "Outlet 2", and so on. */
export type PnlFixtureOptions = {
  outlets?: number;
  platforms?: Array<"zomato" | "swiggy">;
  settled?: boolean;
  /** No payout files yet. */
  emptyPayout?: boolean;
  /** Your costs: none (default), all, partial (rent from mid-range, nothing else), or outlets (each outlet's own). */
  costs?: "none" | "all" | "partial" | "outlets";
  /** Costs big enough that profit is a loss. */
  negative?: boolean;
  /** Every payout figure ₹0. */
  zero?: boolean;
  /** A cycle's ad charge: worked out from ad spend, or not possible. */
  ads?: "estimated" | "missing";
  /** Swiggy's daily reports stop before the range ends. */
  lag?: boolean;
};

export type PnlFixtureQuery = {
  platform: "all" | "zomato" | "swiggy";
  compare: "on" | "off";
  outletIds: string[] | null;
};

const DEFAULT_QUERY: PnlFixtureQuery = { platform: "all", compare: "on", outletIds: null };

function scaleSplit(split: PayoutSplit, weight: number): PayoutSplit {
  return {
    confirmed: Math.round(split.confirmed * weight),
    estimated: Math.round(split.estimated * weight),
  };
}

function scaleParts(parts: PayoutParts, weight: number): PayoutParts {
  const out: PayoutParts = { ...parts };
  for (const key of Object.keys(parts) as Array<keyof PayoutParts>) {
    const split = parts[key];
    if (split) out[key] = scaleSplit(split, weight);
  }
  return out;
}

function scaleBlock(block: PayoutEstimateBlock, weight: number): PayoutEstimateBlock {
  return {
    ...block,
    current: scaleParts(block.current, weight),
    previous: block.previous ? scaleParts(block.previous, weight) : null,
  };
}

function weights(count: number): number[] {
  const raw = Array.from({ length: count }, (_, index) => count - index + 1);
  const sum = raw.reduce((total, item) => total + item, 0);
  return raw.map((item) => item / sum);
}

function costRows(
  options: PnlFixtureOptions,
  outletIds: readonly string[],
  from: string,
): OwnerInputRow[] {
  if (!options.costs || options.costs === "none") return [];
  const big = options.negative ? 12 : 1;
  const row = (key: string, paise: number, extra: Partial<OwnerInputRow> = {}): OwnerInputRow => ({
    outletId: null,
    key,
    unit: "paise",
    valueNumeric: paise * big,
    valueText: null,
    effectiveFrom: "2026-01-01",
    supersededAt: null,
    ...extra,
  });
  if (options.costs === "partial") {
    return [
      row("salaries_month", 6_000_000),
      // Rent starts part way through the range: Not complete.
      row("rent_month", 3_000_000, { effectiveFrom: addIsoDays(from, 3) }),
    ];
  }
  if (options.costs === "outlets") {
    // Each outlet has its own rent and salaries; the rest are restaurant-wide.
    return [
      ...outletIds.flatMap((id, index) => [
        row("rent_month", 1_500_000 + index * 250_000, { outletId: id }),
        row("salaries_month", 3_000_000 + index * 500_000, { outletId: id }),
      ]),
      row("food_cost_month", 4_000_000),
      row("electricity_month", 900_000),
      row("other_month", 600_000),
      row("dinein_sales_month", 0),
    ];
  }
  return [
    row("food_cost_month", 4_000_000),
    row("salaries_month", 6_000_000),
    row("rent_month", 3_000_000),
    row("electricity_month", 900_000),
    row("other_month", 600_000),
    row("dinein_sales_month", 2_000_000),
  ];
}

/** The P&L answer the API would give for this query, built from made-up payout figures. */
export function pnlFixture(
  options: PnlFixtureOptions = {},
  query: PnlFixtureQuery = DEFAULT_QUERY,
): PnlData {
  const { charges: _charges, ...base } = chargesFixture({
    outlets: options.outlets,
    platforms: options.platforms,
    settled: options.settled,
    emptyPayout: options.emptyPayout,
  });
  const range = comparisonRange({ preset: "last_7", asOf: base.asOf, compare: "on" });
  const from = range.current.from;
  const toInclusive = addIsoDays(range.current.to, -1);
  const compareOn = query.compare === "on" && range.compare != null;

  const shape = (block: PlatformBlock): PlatformBlock => {
    const estimate = block.payoutEstimate;
    if (!estimate) return block;
    let next: PayoutEstimateBlock = options.zero
      ? scaleBlock(estimate, 0)
      : { ...estimate, ...(compareOn ? {} : { previous: null }) };
    if (options.ads && block.platform === "zomato") {
      const cycle = { from: addIsoDays(toInclusive, -3), to: toInclusive };
      next =
        options.ads === "estimated"
          ? { ...next, adsEstimatedCycles: [{ ...cycle, ratio: 1.18 }] }
          : { ...next, adsMissingCycles: [cycle] };
    }
    const lag = options.lag && block.platform === "swiggy";
    return {
      ...block,
      payoutEstimate: next,
      ...(lag
        ? { latestDaily: addIsoDays(toInclusive, -4), lastDaily: addIsoDays(toInclusive, -4) }
        : {}),
    };
  };
  const wanted = (block: PlatformBlock) =>
    query.platform === "all" || block.platform === query.platform;
  const allBlocks = base.platforms.map(shape);
  const allOutlets = base.outlets;
  const picked = query.outletIds
    ? allOutlets.filter((outlet) => query.outletIds?.includes(outlet.id))
    : allOutlets;
  const weight = weights(allOutlets.length);
  const share = (outletId: string) =>
    weight[allOutlets.findIndex((outlet) => outlet.id === outletId)] ?? 0;
  const pickedShare = picked.reduce((sum, outlet) => sum + share(outlet.id), 0);
  const scaleFor = (blocks: PlatformBlock[], fraction: number): PlatformBlock[] =>
    blocks
      .filter(wanted)
      .map((block) =>
        block.payoutEstimate && fraction !== 1
          ? { ...block, payoutEstimate: scaleBlock(block.payoutEstimate, fraction) }
          : block,
      );
  const platforms = scaleFor(allBlocks, allOutlets.length > 1 ? pickedShare : 1);
  const outlets = picked.map((outlet) => ({
    id: outlet.id,
    name: outlet.name,
    platforms: scaleFor(allBlocks, share(outlet.id)),
  }));
  const allIds = allOutlets.map((outlet) => outlet.id);
  const inputs = costRows(options, allIds, from);
  const pnl = buildPnl({
    from,
    toInclusive,
    compareFrom: compareOn && range.compare ? range.compare.from : null,
    compareToInclusive: compareOn && range.compare ? addIsoDays(range.compare.to, -1) : null,
    compareOn,
    filter: query.platform,
    platforms,
    inputs,
    selectedOutletIds: picked.map((outlet) => outlet.id),
    allOutletIds: allIds,
    outlets: allOutlets.length > 1 ? outlets : undefined,
  });
  return {
    ...base,
    lagNote: options.lag ? base.lagNote : "",
    platforms,
    pnl,
  } as PnlData;
}

export function pnlFixtureOptionsFromSearch(search: string): PnlFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const costs = params.get("costs");
  const ads = params.get("ads");
  return {
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: platforms
      ? (platforms.split(",").filter((item) => item === "zomato" || item === "swiggy") as Array<
          "zomato" | "swiggy"
        >)
      : undefined,
    settled: params.get("settled") === "all",
    emptyPayout: params.get("empty") === "payout",
    costs:
      costs === "all" || costs === "partial" || costs === "outlets" || costs === "none"
        ? costs
        : undefined,
    negative: params.get("negative") === "1",
    zero: params.get("zero") === "1",
    ads: ads === "estimated" || ads === "missing" ? ads : undefined,
    lag: params.get("lag") === "swiggy",
  };
}
