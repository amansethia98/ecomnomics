import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { PlatformDot } from "../marks";
import type { BlockPlatform, NamedPlatform } from "./format";
import { formatNumber, formatValue, hasChange, okNumber, pickValue } from "./format";
import { Dash } from "./reason";

/** Keys where a fall is good news (costs and cuts). */
const LOWER_IS_BETTER = new Set([
  "charges_pct",
  "commission_pct",
  "ads_pct",
  "effective_discount_pct",
  "avg_discount_per_order_paise",
  "burn_pct",
  "cancelled_orders",
  "lost_sales_paise",
]);

/**
 * One headline figure: a quiet label, a large number, and its change against
 * the comparison. On an All read a ratio shows each platform's own figure and
 * is never added up. The card carries no tags; when only one platform has a
 * figure it says so in small text ("Zomato only"). Gaps are explained once, in
 * the page note.
 */
export function NumberCard({
  label,
  metricKey,
  values,
  platform,
  deltas,
  split,
  compareName,
  note,
}: {
  label: string;
  metricKey: string;
  values: readonly OwnerMetricValue[];
  platform: BlockPlatform;
  deltas?: readonly OwnerMetricDelta[] | null;
  /** The same window read per platform; says when only one platform has a figure. */
  split?: Partial<Record<NamedPlatform, readonly OwnerMetricValue[] | undefined>>;
  /** Words after the change, e.g. "vs last period". */
  compareName?: string;
  /** A short line under the figure, e.g. "Settled through 29 Nov". */
  note?: string;
}) {
  const { t } = useLingui();
  const picked = pickValue(values, metricKey, platform);
  const deltaFor = (named: string) =>
    deltas?.find((item) => item.key === metricKey && item.platform === named);
  const names: Record<NamedPlatform, string> = { zomato: t`Zomato`, swiggy: t`Swiggy` };

  // Platforms that have a real figure for this card, when the read is All.
  const linked = (Object.keys(split ?? {}) as NamedPlatform[]).filter((name) => split?.[name]);
  const present = linked.filter(
    (name) => okNumber(pickValue(split?.[name] ?? [], metricKey, name).value) != null,
  );
  const lines = picked.perPlatform?.filter((value) => okNumber(value) != null) ?? null;
  const only: NamedPlatform | null =
    platform !== "all"
      ? null
      : lines
        ? lines.length === 1
          ? ((lines[0]?.platform as NamedPlatform | undefined) ?? null)
          : null
        : picked.onlyPlatform && picked.value
          ? picked.onlyPlatform
          : linked.length > 1 && present.length === 1
            ? (present[0] ?? null)
            : null;

  const single =
    lines && lines.length === 1 ? (lines[0] ?? null) : picked.perPlatform ? null : picked.value;
  const delta = single ? deltaFor(single.platform) : undefined;

  return (
    <article
      className={`owner-kpi flex min-w-0 flex-col gap-2 ${lines && lines.length > 1 ? "col-span-2 lg:col-span-1" : ""}`}
      data-metric={metricKey}
    >
      <h3 className="text-body owner-quiet">{label}</h3>
      {lines && lines.length > 1 ? (
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          {lines.map((value) => (
            <li
              key={value.platform}
              className="flex flex-col gap-0.5"
              data-platform-line={value.platform}
            >
              <PlatformDot platform={value.platform === "swiggy" ? "swiggy" : "zomato"} />
              <span className="owner-kpi-line tabular-nums">{formatValue(value)}</span>
              <PlatformDelta
                delta={deltaFor(value.platform)}
                unit={value.unit}
                metricKey={metricKey}
                compareName={compareName}
              />
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="owner-kpi-value tabular-nums" data-testid="card-value">
            {okNumber(single) == null ? <Dash /> : formatValue(single)}
          </p>
          {delta && single ? (
            hasChange(delta) ? (
              <DeltaLine
                delta={delta}
                unit={single.unit}
                lowerIsBetter={LOWER_IS_BETTER.has(metricKey)}
                compareName={compareName}
              />
            ) : (
              <NoEarlierData />
            )
          ) : null}
        </>
      )}
      {note ? (
        <p className="text-label owner-quiet" data-testid="card-note">
          {note}
        </p>
      ) : null}
      {only ? (
        <p className="text-label text-muted-foreground" data-testid="only-note">
          {t`${names[only]} only`}
        </p>
      ) : null}
    </article>
  );
}

function PlatformDelta({
  delta,
  unit,
  metricKey,
  compareName,
}: {
  delta: OwnerMetricDelta | undefined;
  unit: string;
  metricKey: string;
  compareName?: string;
}) {
  if (!delta) return null;
  if (!hasChange(delta)) return <NoEarlierData />;
  return (
    <DeltaLine
      delta={delta}
      unit={unit}
      lowerIsBetter={LOWER_IS_BETTER.has(metricKey)}
      compareName={compareName}
    />
  );
}

/** The earlier period has no figure, so there is no change to show; never "+100%" or "from zero". */
function NoEarlierData() {
  const { t } = useLingui();
  return (
    <p className="text-body owner-quiet" data-testid="no-earlier-data">
      {t`No earlier data`}
    </p>
  );
}

function DeltaLine({
  delta,
  unit,
  lowerIsBetter,
  compareName,
}: {
  delta: OwnerMetricDelta;
  unit: string;
  lowerIsBetter: boolean;
  compareName?: string;
}) {
  const { t } = useLingui();
  // No figure on either side is no change at all, never a change from zero.
  if (delta.delta == null || delta.comparison == null) return null;
  const raw = delta.delta;
  // A change that rounds to nothing is shown as no change, not as a tiny up or down.
  const tiny =
    unit === "pct"
      ? Math.abs(raw) < 0.05
      : delta.deltaPct != null
        ? Math.abs(delta.deltaPct) * 100 < 0.05
        : raw === 0;
  const change = tiny ? 0 : raw;
  const good = change === 0 ? null : lowerIsBetter ? change < 0 : change > 0;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  // The service sends a fraction (-0.31 is -31%). Ratios change in points.
  const amount =
    unit === "pct"
      ? t`${formatNumber(Math.abs(change), "count")} pts`
      : delta.deltaPct != null
        ? formatNumber(Math.abs(delta.deltaPct) * 100, "pct")
        : formatNumber(Math.abs(change), unit);
  const text = change === 0 ? t`No change` : `${sign}${amount}`;
  return (
    <p
      className="flex flex-wrap items-center gap-x-1 text-body tabular-nums whitespace-nowrap"
      data-testid="card-delta"
    >
      <span
        className={`flex items-center font-medium ${good == null ? "owner-quiet" : good ? "owner-change-up" : "owner-change-down"}`}
      >
        {change === 0 ? null : change > 0 ? (
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        ) : (
          <ArrowDownRight aria-hidden="true" className="size-3.5" />
        )}
        {text}
      </span>
      <span className="owner-quiet">{compareName ?? t`vs last period`}</span>
    </p>
  );
}
