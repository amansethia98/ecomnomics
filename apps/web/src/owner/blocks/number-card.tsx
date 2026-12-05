import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { BlockPlatform, NamedPlatform } from "./format";
import {
  formatCompactValue,
  formatNumber,
  formatValue,
  hasChange,
  okNumber,
  pickValue,
} from "./format";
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
 * One headline figure on an equal-size card: label, one hero number, one change
 * line, a share bar (or an empty slot), and a footer. Every card has the same
 * five rows at the same heights, so they line up across a row.
 *
 * - A figure that adds up (sales, orders, spend, payout) is shown as its total,
 *   with a thin Zomato/Swiggy share bar when both platforms have a figure.
 * - A ratio is shown combined only when the read has a combined figure (the
 *   service's own, or one worked out over the same days); otherwise each
 *   platform's own figure sits side by side. Ratios are never added up.
 * - When only one platform has a figure the card shows it and the footer says
 *   "Zomato only". A missing figure is a dash, never 0.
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
  share,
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
  /** The footer line, e.g. "Settled through 29 Nov". */
  note?: string;
  /** Draw a thin Zomato/Swiggy share bar under the total when both have a figure. */
  share?: boolean;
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
  const pair = lines && lines.length > 1 ? lines : null;
  const delta = single ? deltaFor(single.platform) : undefined;

  // The share of the total each platform has, only for a combined figure both platforms feed.
  const parts =
    share && platform === "all" && single?.platform === "all" && present.length === 2
      ? present.map((name) => ({
          name,
          amount: okNumber(pickValue(split?.[name] ?? [], metricKey, name).value) ?? 0,
        }))
      : null;
  const whole = parts?.reduce((sum, part) => sum + part.amount, 0) ?? 0;
  const bar =
    parts && whole > 0
      ? parts.map((part) => ({ ...part, pct: (part.amount / whole) * 100 }))
      : null;

  const change = (item: OwnerMetricDelta | undefined, unit: string, brief = false) =>
    item ? (
      hasChange(item) ? (
        <DeltaLine
          delta={item}
          unit={unit}
          lowerIsBetter={LOWER_IS_BETTER.has(metricKey)}
          compareName={compareName}
        />
      ) : (
        <NoEarlierData brief={brief} />
      )
    ) : null;

  return (
    <article className="owner-kpi" data-metric={metricKey}>
      <h3 className="owner-kpi-label">{label}</h3>
      <div className="owner-kpi-hero">
        {pair ? (
          <ul className="owner-kpi-pair">
            {pair.map((value) => (
              <li
                key={value.platform}
                className="owner-kpi-line tabular-nums"
                data-platform-line={value.platform}
              >
                <span
                  className={`owner-dot owner-dot-${value.platform === "swiggy" ? "swiggy" : "zomato"}`}
                  role="img"
                  aria-label={value.platform === "swiggy" ? names.swiggy : names.zomato}
                />
                {formatValue(value)}
              </li>
            ))}
          </ul>
        ) : (
          <Hero value={single} />
        )}
      </div>
      <div className="owner-kpi-change">
        {pair ? (
          <ul className="owner-kpi-pair">
            {pair.map((value) => (
              <li key={value.platform}>{change(deltaFor(value.platform), value.unit, true)}</li>
            ))}
          </ul>
        ) : single ? (
          change(delta, single.unit)
        ) : null}
      </div>
      <div className="owner-kpi-bar">
        {bar ? (
          <>
            <div
              className="owner-share"
              role="img"
              aria-label={bar
                .map((part) => `${names[part.name]} ${Math.round(part.pct)}%`)
                .join(", ")}
              data-testid="share-bar"
            >
              {bar.map((part) => (
                <span
                  key={part.name}
                  className={`owner-share-${part.name}`}
                  style={{ width: `${part.pct}%` }}
                />
              ))}
            </div>
            <p className="owner-share-labels tabular-nums" aria-hidden="true">
              {bar.map((part) => (
                <span key={part.name}>
                  <span className={`owner-dot owner-dot-${part.name}`} />
                  {Math.round(part.pct)}%
                </span>
              ))}
            </p>
          </>
        ) : null}
      </div>
      <p className="owner-kpi-foot">
        {note ? <span data-testid="card-note">{note}</span> : null}
        {note && only ? " · " : null}
        {only ? <span data-testid="only-note">{t`${names[only]} only`}</span> : null}
      </p>
    </article>
  );
}

/**
 * The hero number: one size on every card. If the full figure would not fit the
 * card it falls back to the short form (₹4.8L), never to a smaller font.
 */
function Hero({ value }: { value: OwnerMetricValue | null }) {
  const full = formatValue(value);
  const frame = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useLayoutEffect(() => {
    const box = frame.current;
    const ruler = measure.current;
    if (!box || !ruler) return;
    const fit = () => setShort(ruler.offsetWidth > box.clientWidth && box.clientWidth > 0);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [full]);
  return (
    <div ref={frame} className="owner-kpi-hero-frame">
      <p className="owner-kpi-value tabular-nums" data-testid="card-value">
        {okNumber(value) == null ? <Dash /> : short ? formatCompactValue(value) : full}
      </p>
      <span
        ref={measure}
        className="owner-kpi-ruler owner-kpi-value tabular-nums"
        aria-hidden="true"
      >
        {full}
      </span>
    </div>
  );
}

/** The earlier period has no figure, so there is no change to show; never "+100%" or "from zero". */
function NoEarlierData({ brief = false }: { brief?: boolean }) {
  const { t } = useLingui();
  // Side by side there is room for a dash only; the words stay for a screen reader.
  return (
    <p className="owner-quiet" data-testid="no-earlier-data">
      {brief ? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">{t`No earlier data`}</span>
        </>
      ) : (
        t`No earlier data`
      )}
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
    <p className="owner-kpi-delta tabular-nums" data-testid="card-delta">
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
      <span className="owner-quiet owner-kpi-vs">{compareName ?? t`vs last period`}</span>
    </p>
  );
}
