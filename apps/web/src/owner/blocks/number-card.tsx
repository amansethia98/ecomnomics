import { useLingui } from "@lingui/react/macro";
import type { Format } from "@number-flow/react";
import NumberFlow from "@number-flow/react";
import type { OwnerMetricDelta, OwnerMetricValue } from "@rakazo/contracts";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { m } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  formatCompactValue,
  formatNumber,
  formatValue,
  hasChange,
  okNumber,
  pickValue,
} from "./format";
import { roundForUnit, useRollFrom } from "./motion";
import { canRoll, cardIn } from "./owner-motion";
import type { BlockPlatform, NamedPlatform } from "./platforms";
import { toneClass, usePlatformName } from "./platforms";
import { Dash, Tip } from "./reason";

/** Platform lines a ratio card shows before "Show all (N)". */
const PAIR_LINES = 2;
/** Share percentages named under the bar before "+N more". */
const SHARE_LABELS = 3;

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
  changeNote,
  changeReason,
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
  /** Said quietly in the change row when the card has no change to show, e.g. "Still settling". */
  changeNote?: string;
  /** Why there is no change (tap or hover on the dash), e.g. the earlier period has far fewer days of data. */
  changeReason?: string;
}) {
  const { t } = useLingui();
  const picked = pickValue(values, metricKey, platform);
  const deltaFor = (named: string) =>
    deltas?.find((item) => item.key === metricKey && item.platform === named);
  const nameOf = usePlatformName();

  // Platforms that have a real figure for this card, when the read is All.
  const linked = (Object.keys(split ?? {}) as NamedPlatform[]).filter((name) => split?.[name]);
  const tone = (prefix: string, name: NamedPlatform) => toneClass(prefix, name, linked);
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
  // Two platform lines fit the card; with more, the first two show and the rest open in a list.
  const shownPair = pair ? pair.slice(0, PAIR_LINES) : null;
  const morePair = pair && pair.length > PAIR_LINES ? pair : null;
  const delta = single ? deltaFor(single.platform) : undefined;

  // The share of the total each platform has, only for a combined figure two or more platforms feed.
  const parts =
    share && platform === "all" && single?.platform === "all" && present.length >= 2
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
          brief={brief}
        />
      ) : (
        <NoEarlierData brief={brief} />
      )
    ) : null;

  const footText = [note, only ? t`${nameOf(only)} only` : ""].filter(Boolean).join(" · ");
  return (
    <m.article
      variants={cardIn}
      className="owner-kpi"
      data-metric={metricKey}
      data-pair={pair ? "" : undefined}
      data-lines={pair ? pair.length : undefined}
    >
      <h3 className="owner-kpi-label" title={label}>
        {label}
      </h3>
      <div className="owner-kpi-hero">
        {shownPair ? (
          <ul className="owner-kpi-pair">
            {shownPair.map((value) => (
              <li
                key={value.platform}
                className="owner-kpi-line tabular-nums"
                data-platform-line={value.platform}
              >
                <span
                  className={`owner-dot ${tone("owner-dot", value.platform)}`}
                  role="img"
                  aria-label={nameOf(value.platform)}
                />
                <Figure value={value} className="owner-kpi-line-figure" />
                <span className="owner-kpi-line-change">
                  {change(deltaFor(value.platform), value.unit, true)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Figure value={single} className="owner-kpi-value" testId="card-value" />
        )}
      </div>
      <div className="owner-kpi-change">
        {shownPair
          ? null
          : single
            ? (change(delta, single.unit) ??
              (changeNote && okNumber(single) != null ? (
                <p className="owner-quiet flex items-center gap-1" data-testid="change-note">
                  {changeReason ? <Dash reason={changeReason} label={changeNote} /> : changeNote}
                </p>
              ) : null))
            : null}
      </div>
      <div className="owner-kpi-bar">
        {bar && !shownPair ? (
          <>
            <div
              className="owner-share"
              role="img"
              aria-label={bar
                .map((part) => `${nameOf(part.name)} ${Math.round(part.pct)}%`)
                .join(", ")}
              title={bar.map((part) => `${nameOf(part.name)} ${Math.round(part.pct)}%`).join(", ")}
              data-testid="share-bar"
            >
              {bar.map((part) => (
                <span
                  key={part.name}
                  className={tone("owner-share", part.name)}
                  style={{ width: `${part.pct}%` }}
                />
              ))}
            </div>
            <p className="owner-share-labels tabular-nums" aria-hidden="true">
              {/* The biggest shares are named; the rest are counted, so the line never wraps. */}
              {[...bar]
                .sort((a, b) => b.pct - a.pct)
                .slice(0, SHARE_LABELS)
                .map((part) => (
                  <span key={part.name}>
                    <span className={`owner-dot ${tone("owner-dot", part.name)}`} />
                    {Math.round(part.pct)}%
                  </span>
                ))}
              {bar.length > SHARE_LABELS ? (
                <span data-testid="share-more">{t`+${bar.length - SHARE_LABELS} more`}</span>
              ) : null}
            </p>
          </>
        ) : null}
      </div>
      {/* The footer is one line on every card at every width, empty or not; a long one is cut
          short and a tap or hover shows all of it. */}
      <div className="owner-kpi-foot" data-testid="card-foot">
        {morePair ? (
          <details className="owner-kpi-more" data-testid="card-more">
            <summary className="text-body-sm font-medium text-primary">
              {t`Show all (${morePair.length})`}
            </summary>
            <ul className="owner-kpi-more-list" aria-label={label}>
              {morePair.map((value) => {
                const item = deltaFor(value.platform);
                return (
                  <li key={value.platform} data-more-line={value.platform}>
                    <span
                      className="flex min-w-0 items-center gap-1.5"
                      title={nameOf(value.platform)}
                    >
                      <span
                        className={`owner-dot ${tone("owner-dot", value.platform)}`}
                        aria-hidden="true"
                      />
                      <span className="owner-truncate">{nameOf(value.platform)}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{formatValue(value)}</span>
                    <span className="owner-kpi-more-change">{change(item, value.unit, true)}</span>
                  </li>
                );
              })}
            </ul>
          </details>
        ) : footText ? (
          <Tip text={footText} className="owner-kpi-foot-text">
            {note ? <span data-testid="card-note">{note}</span> : null}
            {note && only ? " · " : null}
            {only ? <span data-testid="only-note">{t`${nameOf(only)} only`}</span> : null}
          </Tip>
        ) : null}
      </div>
    </m.article>
  );
}

/**
 * A figure that fits its box: the full number, or the short form (₹4.8L) when the
 * full one would not fit, and never a smaller font. The form is chosen once for
 * the figure it starts from and the one it ends on, at this width, and kept for
 * the whole roll, so a figure never switches between ₹8,38,425 and ₹10.9L on its
 * way. The hero and each value of a two-value card use it.
 */
function Figure({
  value,
  className,
  testId,
}: {
  value: OwnerMetricValue | null;
  className: string;
  testId?: string;
}) {
  const target = okNumber(value);
  const unit = value?.unit;
  const from = useRollFrom(target, value ? `${value.key}:${value.platform}` : undefined);
  const full = formatValue(value);
  const fromFull = value && from != null ? formatValue({ ...value, value: from }) : full;
  // Where this roll started, kept until the target changes: the form is chosen once per
  // roll (the wider of its two ends), so it never switches mid-roll or as the roll lands.
  const start = useRef<{ target: number | null; text: string } | null>(null);
  if (start.current?.target !== target) start.current = { target, text: fromFull };
  const startText = start.current.text;
  const frame = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const box = frame.current;
    const ruler = measure.current;
    if (!box || !ruler) return;
    const check = () => setShort(ruler.offsetWidth > box.clientWidth && box.clientWidth > 0);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(check);
    watch.observe(box);
    return () => watch.disconnect();
  }, [full, startText]);
  const finalText = target == null ? null : short ? formatCompactValue(value) : full;
  // The ruler holds the wider of the two ends, so the form chosen fits all the way.
  const widest = startText.length > full.length ? startText : full;
  return (
    <span ref={frame} className="owner-kpi-hero-frame">
      <span
        className={`${className} tabular-nums`}
        data-testid={testId}
        data-value={finalText ?? undefined}
        data-form={short ? "short" : "full"}
      >
        {finalText == null || from == null ? (
          <Dash />
        ) : canRoll() ? (
          <>
            <RollingFigure value={from} unit={unit} short={short} />
            <span className="sr-only">{finalText}</span>
          </>
        ) : (
          finalText
        )}
      </span>
      <span
        ref={measure}
        className={`owner-kpi-ruler ${className} tabular-nums`}
        aria-hidden="true"
      >
        {widest}
      </span>
    </span>
  );
}

/** NumberFlow's number and format for one figure, in the same form the card prints. */
export function flowFormat(
  value: number,
  unit: string | undefined,
  short: boolean,
): {
  value: number;
  prefix?: string;
  suffix?: string;
  format: Format;
} {
  const rounded = roundForUnit(value, unit);
  if (unit === "paise") {
    const rupees = Math.round(Math.abs(rounded) / 100);
    const prefix = rounded < 0 ? "−₹" : "₹";
    return short && rupees >= 1e3
      ? { value: rupees, prefix, format: { notation: "compact", maximumFractionDigits: 1 } }
      : { value: rupees, prefix, format: { maximumFractionDigits: 0 } };
  }
  if (unit === "pct") {
    return {
      value: rounded,
      suffix: "%",
      format: { minimumFractionDigits: 1, maximumFractionDigits: 1 },
    };
  }
  return { value: rounded, format: { maximumFractionDigits: 1 } };
}

/**
 * The rolling digits (NumberFlow): each digit spins to its new value with
 * transforms; the format is fixed for the whole roll. Under "reduce motion"
 * NumberFlow shows the new figure at once. Screen readers get the final figure
 * from the text beside it, so this is hidden from them.
 */
function RollingFigure({
  value,
  unit,
  short,
}: {
  value: number;
  unit: string | undefined;
  short: boolean;
}) {
  const spec = flowFormat(value, unit, short);
  return (
    <NumberFlow
      aria-hidden="true"
      className="owner-flow"
      value={spec.value}
      locales="en-IN"
      format={spec.format}
      prefix={spec.prefix}
      suffix={spec.suffix}
      respectMotionPreference
      willChange
      transformTiming={{ duration: 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }}
      spinTiming={{ duration: 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }}
      opacityTiming={{ duration: 260, easing: "ease-out" }}
    />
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
  brief = false,
}: {
  delta: OwnerMetricDelta;
  unit: string;
  lowerIsBetter: boolean;
  compareName?: string;
  /** Arrow and change only, no comparison words: for the two-value cards. */
  brief?: boolean;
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
      ? `${formatNumber(Math.abs(change), "count")} ${t`pts`}`
      : delta.deltaPct != null
        ? formatNumber(Math.abs(delta.deltaPct) * 100, "pct")
        : formatNumber(Math.abs(change), unit);
  const text = change === 0 ? t`No change` : `${sign}${amount}`;
  // A points change always says "pts", at every width; in the two-value card the word is its
  // own unbreakable span so it never wraps away from its figure. "No change" is left whole.
  const [figure, unitWord] =
    brief && unit === "pct" && change !== 0
      ? [`${sign}${formatNumber(Math.abs(change), "count")}`, t`pts`]
      : [text, ""];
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
        {figure}
        {unitWord ? <span className="owner-kpi-pts">{`\u00a0${unitWord}`}</span> : null}
      </span>
      {brief ? null : (
        <span className="owner-quiet owner-kpi-vs">{compareName ?? t`vs last period`}</span>
      )}
    </p>
  );
}
