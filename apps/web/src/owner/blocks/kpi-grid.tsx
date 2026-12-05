import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import type { BlockPlatform, NamedPlatform } from "./format";
import { okNumber } from "./format";
import { NumberCard } from "./number-card";

export interface KpiSpec {
  key: string;
  label: string;
  /** A short line under the figure. */
  note?: string;
  /** Show a Zomato/Swiggy share bar under the total. */
  share?: boolean;
  /** Said quietly when the card has no change to show. */
  changeNote?: string;
}

/**
 * Headline figure cards on one strict grid of equal-size cards: four across on
 * a wide screen, two on a phone. `rows` only orders the cards. Each card shows its change against the comparison. A card is left
 * out when the read has no figure of that key at all: no empty placeholders.
 * A figure that exists but is late or missing still gets its card, with its tag.
 */
export function KpiGrid({
  rows,
  values,
  split,
  platform,
  deltas,
  compareName,
  label,
}: {
  /** One array per row, left to right. */
  rows: ReadonlyArray<readonly KpiSpec[]>;
  values: readonly OwnerMetricValue[];
  /** The same window read per platform, for tags and the platform lines. */
  split?: Partial<Record<NamedPlatform, readonly OwnerMetricValue[] | undefined>>;
  platform: BlockPlatform;
  deltas?: readonly OwnerMetricDelta[] | null;
  /** Words after each change, e.g. "vs last period". */
  compareName?: string;
  label: string;
}) {
  // A card needs a figure to show: one that is only late or missing leaves the card out.
  const known = (key: string) =>
    values.some((value) => value.key === key && okNumber(value) != null) ||
    Object.values(split ?? {}).some((list) =>
      list?.some((value) => value.key === key && okNumber(value) != null),
    );
  return (
    <section className="owner-kpi-grid" aria-label={label} data-testid="kpi-grid">
      {rows
        .flat()
        .filter((card) => known(card.key))
        .map((card) => (
          <NumberCard
            key={card.key}
            label={card.label}
            metricKey={card.key}
            values={values}
            platform={platform}
            deltas={deltas}
            split={split}
            compareName={compareName}
            note={card.note}
            share={card.share}
            changeNote={card.changeNote}
          />
        ))}
    </section>
  );
}
