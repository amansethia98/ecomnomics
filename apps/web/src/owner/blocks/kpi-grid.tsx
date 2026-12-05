import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import { m } from "motion/react";
import { useState } from "react";
import type { BlockPlatform, NamedPlatform } from "./format";
import { okNumber } from "./format";
import { NumberCard } from "./number-card";
import { cardsIn } from "./owner-motion";

/** Two rows of four on a wide screen; more cards wait behind "Show all (N)". */
export const KPI_CAP = 8;

export interface KpiSpec {
  key: string;
  label: string;
  /** A short line under the figure. */
  note?: string;
  /** Show a Zomato/Swiggy share bar under the total. */
  share?: boolean;
  /** Said quietly when the card has no change to show. */
  changeNote?: string;
  /** Why there is no change, reachable by tap or hover. */
  changeReason?: string;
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
  cap = KPI_CAP,
  stagger = false,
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
  /** Cards shown before "Show all (N)". */
  cap?: number;
  /** The cards come in one after another (when the figures first arrive). */
  stagger?: boolean;
}) {
  const { t } = useLingui();
  const [all, setAll] = useState(false);
  // A card needs a figure to show: one that is only late or missing leaves the card out.
  const known = (key: string) =>
    values.some((value) => value.key === key && okNumber(value) != null) ||
    Object.values(split ?? {}).some((list) =>
      list?.some((value) => value.key === key && okNumber(value) != null),
    );
  const cards = rows.flat().filter((card) => known(card.key));
  if (cards.length === 0) {
    return (
      <p className="owner-card owner-quiet text-body" data-testid="kpi-empty">
        {t`No figures for these dates yet`}
      </p>
    );
  }
  const shown = all ? cards : cards.slice(0, cap);
  return (
    <div className="flex flex-col gap-2">
      <m.section
        className="owner-kpi-grid"
        aria-label={label}
        data-testid="kpi-grid"
        variants={cardsIn}
        initial={stagger ? "hidden" : false}
        animate="shown"
      >
        {shown.map((card) => (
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
            changeReason={card.changeReason}
          />
        ))}
      </m.section>
      {cards.length > cap ? (
        <button
          type="button"
          className="owner-show-all self-start text-body-sm font-medium text-primary"
          aria-expanded={all}
          onClick={() => setAll((current) => !current)}
        >
          {all ? t`Show fewer` : t`Show all (${cards.length})`}
        </button>
      ) : null}
    </div>
  );
}
