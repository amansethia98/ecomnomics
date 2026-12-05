import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricValue } from "@rakazo/contracts";
import { isSettledPayoutKey } from "@rakazo/contracts";
import { useState } from "react";
import { formatValue, okNumber, pickValue } from "./format";
import type { NamedPlatform } from "./platforms";
import { toneClass, usePlatformName } from "./platforms";
import { Dash } from "./reason";

/** Platform cards shown before "Show all (N)": the biggest by share come first. */
const PLATFORM_CAP = 4;

export interface CompareMetric {
  key: string;
  label: string;
  /** Use another key for one platform (Zomato and Swiggy report sales under different keys). */
  platformKeys?: Partial<Record<NamedPlatform, string>>;
}

/**
 * Zomato and Swiggy side by side: each with its share of the total and the
 * same set of figures. The share bar sums the platforms' own sales; no figure
 * is ever added across platforms here. A metric neither platform has a figure
 * for is left out; one only a platform lacks says "No data yet", with the reason on hover or tap.
 */
export function PlatformCompare({
  title,
  byPlatform,
  platforms,
  metrics,
  share,
}: {
  title: string;
  byPlatform: Partial<Record<NamedPlatform, readonly OwnerMetricValue[] | undefined>>;
  platforms: readonly NamedPlatform[];
  metrics: readonly CompareMetric[];
  /** The metric the share is measured on (sales). */
  share: CompareMetric;
}) {
  const { t } = useLingui();
  const nameOf = usePlatformName();
  const [all, setAll] = useState(false);
  const figure = (name: NamedPlatform, metric: CompareMetric) =>
    pickValue(byPlatform[name] ?? [], metric.platformKeys?.[name] ?? metric.key, name).value;
  const amounts = platforms.map((name) => Math.max(0, okNumber(figure(name, share)) ?? 0));
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  /** Why a platform has no figure for this metric: said from what it is, never a date. */
  const missing = (name: NamedPlatform, metric: CompareMetric) =>
    isSettledPayoutKey(metric.platformKeys?.[name] ?? metric.key)
      ? t`No settled payouts for ${nameOf(name)} yet`
      : t`No ${nameOf(name)} ${metric.label.toLowerCase()} data yet`;
  const percent = (index: number) =>
    total > 0 ? Math.round(((amounts[index] ?? 0) / total) * 100) : null;
  const shown = metrics.filter((metric) =>
    platforms.some((name) => okNumber(figure(name, metric)) != null),
  );
  if (shown.length === 0 || platforms.length < 2) return null;
  // Biggest share first; the linked order breaks ties. Many platforms are capped.
  const order = platforms
    .map((name, index) => ({ name, index }))
    .sort((a, b) => (amounts[b.index] ?? 0) - (amounts[a.index] ?? 0) || a.index - b.index);
  const visible = all ? order : order.slice(0, PLATFORM_CAP);
  return (
    <section
      className="owner-card flex flex-col gap-4"
      aria-label={title}
      data-testid="platform-compare"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="text-body-lg font-semibold">{title}</h3>
        {total > 0 ? (
          <div className="flex items-center gap-2 text-body tabular-nums owner-quiet">
            <div
              className="owner-share-bar"
              role="img"
              aria-label={order
                .map(({ name, index }) => `${nameOf(name)} ${percent(index)}%`)
                .join(", ")}
              title={order
                .map(({ name, index }) => `${nameOf(name)} ${percent(index)}%`)
                .join(", ")}
            >
              {order.map(({ name, index }) => (
                <span
                  key={name}
                  className={toneClass("owner-share", name, platforms)}
                  style={{ flexGrow: amounts[index] ?? 0 }}
                />
              ))}
            </div>
            <span data-testid="share-split" aria-hidden="true">
              {platforms.length <= 3
                ? platforms.map((_, index) => percent(index)).join(" / ")
                : t`${platforms.length} platforms`}
            </span>
          </div>
        ) : null}
      </div>
      <div className="owner-platform-grid grid gap-3">
        {visible.map(({ name, index }) => (
          <article
            key={name}
            className="owner-inset flex min-w-0 flex-col gap-4 rounded-2xl p-4"
            data-platform-card={name}
          >
            <header className="flex min-w-0 items-center justify-between gap-2">
              <span
                className={`owner-platform-pill owner-truncate ${toneClass("owner-platform", name, platforms)}`}
                title={nameOf(name)}
              >
                {nameOf(name)}
              </span>
              {percent(index) != null ? (
                <span className="shrink-0 text-body owner-quiet" data-testid="share">
                  {t`${percent(index)}% share`}
                </span>
              ) : null}
            </header>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
              {shown.map((metric) => {
                const value = figure(name, metric);
                return (
                  <div key={metric.key} className="owner-platform-cell" data-metric={metric.key}>
                    <dt className="text-body owner-quiet" title={metric.label}>
                      {metric.label}
                    </dt>
                    <dd
                      className="text-body-lg font-medium tabular-nums"
                      title={okNumber(value) == null ? undefined : formatValue(value)}
                    >
                      {okNumber(value) == null ? (
                        <Dash reason={missing(name, metric)} label={t`No data yet`} />
                      ) : (
                        <FitNumber value={value} />
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </article>
        ))}
      </div>
      {order.length > PLATFORM_CAP ? (
        <button
          type="button"
          className="owner-show-all self-start text-body-sm font-medium text-primary"
          aria-expanded={all}
          onClick={() => setAll((current) => !current)}
        >
          {all ? t`Show fewer` : t`Show all (${order.length})`}
        </button>
      ) : null}
    </section>
  );
}

/** A big figure always in full (₹1,23,45,67,890); a very long one is set a little smaller, never abbreviated. */
function FitNumber({ value }: { value: OwnerMetricValue | null }) {
  const full = formatValue(value);
  return full.length > 11 ? (
    <span style={{ fontSize: `${Math.max(0.7, 11 / full.length).toFixed(2)}em` }}>{full}</span>
  ) : (
    <>{full}</>
  );
}
