import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import type { BlockPlatform, NamedPlatform } from "./format";
import { okNumber } from "./format";
import { NumberCard } from "./number-card";

export interface KpiSpec {
  key: string;
  label: string;
  /** A short line under the figure. */
  note?: string;
}

const COLUMNS: Record<number, string> = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
  5: "lg:grid-cols-5",
  6: "lg:grid-cols-6",
};

/**
 * Headline figure cards in rows (the Sales screen's top block, and any other
 * screen's). Each card shows its change against the comparison. A card is left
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
    <section
      className="owner-kpi-panel grid grid-flow-dense grid-cols-2 gap-1 lg:flex lg:flex-col"
      aria-label={label}
      data-testid="kpi-grid"
    >
      {rows
        .map((row) => row.filter((card) => known(card.key)))
        .filter((row) => row.length > 0)
        .map((row) => (
          <div
            key={row.map((card) => card.key).join()}
            className={`contents lg:grid lg:gap-3 ${COLUMNS[Math.min(row.length, 6)] ?? "lg:grid-cols-4"}`}
          >
            {row.map((card) => (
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
              />
            ))}
          </div>
        ))}
    </section>
  );
}
