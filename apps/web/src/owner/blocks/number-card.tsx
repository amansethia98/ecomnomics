import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import { PlatformDot } from "../marks";
import type { BlockPlatform, NamedPlatform } from "./format";
import { formatNumber, formatValue, gapDetail, pickValue, valueLabels } from "./format";
import { HealthLabels } from "./labels";

/** Keys where a fall is good news (costs and cuts). */
const LOWER_IS_BETTER = new Set([
  "charges_pct",
  "commission_pct",
  "ads_pct",
  "effective_discount_pct",
  "burn_pct",
  "cancelled_orders",
  "lost_sales_paise",
]);

/**
 * One figure with its label, change against the comparison, and status tags.
 * On an All read a ratio shows each platform; it is never added up.
 */
export function NumberCard({
  label,
  metricKey,
  values,
  platform,
  deltas,
  split,
  today,
}: {
  label: string;
  metricKey: string;
  values: readonly OwnerMetricValue[];
  platform: BlockPlatform;
  deltas?: readonly OwnerMetricDelta[] | null;
  /** The same window read per platform; names which platform a combined gap is on. */
  split?: Partial<Record<NamedPlatform, readonly OwnerMetricValue[] | undefined>>;
  today?: string;
}) {
  const { t } = useLingui();
  const picked = pickValue(values, metricKey, platform);
  const splitValues = {
    zomato: pickValue(split?.zomato ?? [], metricKey, "zomato").value,
    swiggy: pickValue(split?.swiggy ?? [], metricKey, "swiggy").value,
  };
  const gap = (value: OwnerMetricValue | null) => gapDetail(value, { split: splitValues });
  const delta = deltas?.find(
    (item) => item.key === metricKey && item.platform === (picked.value?.platform ?? platform),
  );
  return (
    <article className="owner-card flex min-w-0 flex-col gap-1" data-metric={metricKey}>
      <h3 className="text-body-sm text-muted-foreground">{label}</h3>
      {picked.perPlatform ? (
        <ul className="flex flex-col gap-0.5">
          {picked.perPlatform.map((value) => (
            <li key={value.platform} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <PlatformDot platform={value.platform === "swiggy" ? "swiggy" : "zomato"} />
              <span className="text-heading4 font-medium tabular-nums">{formatValue(value)}</span>
              <HealthLabels kinds={valueLabels(value, { today })} {...gapProps(gap(value))} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-heading3 font-medium tabular-nums" data-testid="card-value">
          {formatValue(picked.value)}
        </p>
      )}
      {picked.perPlatform ? null : (
        <HealthLabels
          kinds={valueLabels(picked.value, { onlyPlatform: picked.onlyPlatform, today })}
          {...gapProps(gap(picked.value))}
        />
      )}
      {delta && delta.delta != null && picked.value ? (
        <DeltaLine
          delta={delta}
          unit={picked.value.unit}
          lowerIsBetter={LOWER_IS_BETTER.has(metricKey)}
        />
      ) : delta && picked.value ? (
        <p className="text-body-sm text-muted-foreground">{t`No comparison figure`}</p>
      ) : null}
    </article>
  );
}

function gapProps(detail: ReturnType<typeof gapDetail>) {
  return { platforms: detail.platforms, dates: detail.dates };
}

function DeltaLine({
  delta,
  unit,
  lowerIsBetter,
}: {
  delta: OwnerMetricDelta;
  unit: string;
  lowerIsBetter: boolean;
}) {
  const { t } = useLingui();
  const change = delta.delta ?? 0;
  const good = change === 0 ? null : lowerIsBetter ? change < 0 : change > 0;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  const amount =
    unit === "pct"
      ? t`${formatNumber(Math.abs(change), "count")} pts`
      : formatNumber(Math.abs(change), unit);
  const pct =
    unit !== "pct" && delta.deltaPct != null
      ? ` (${sign}${formatNumber(Math.abs(delta.deltaPct) * 100, "pct")})`
      : "";
  return (
    <p
      className={`text-body-sm tabular-nums ${good == null ? "text-muted-foreground" : good ? "owner-change-up" : "owner-change-down"}`}
      data-testid="card-delta"
    >
      {sign}
      {amount}
      {pct}{" "}
      <span className="text-muted-foreground">{t`vs ${formatNumber(delta.comparison, unit)}`}</span>
    </p>
  );
}
