import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricValue } from "@rakazo/contracts";
import { isSettledPayoutKey } from "@rakazo/contracts";
import type { NamedPlatform } from "./format";
import { formatValue, okNumber, pickValue } from "./format";
import { Dash } from "./reason";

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
  const names: Record<NamedPlatform, string> = { zomato: t`Zomato`, swiggy: t`Swiggy` };
  const figure = (name: NamedPlatform, metric: CompareMetric) =>
    pickValue(byPlatform[name] ?? [], metric.platformKeys?.[name] ?? metric.key, name).value;
  const amounts = platforms.map((name) => Math.max(0, okNumber(figure(name, share)) ?? 0));
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  /** Why a platform has no figure for this metric: said from what it is, never a date. */
  const missing = (name: NamedPlatform, metric: CompareMetric) =>
    isSettledPayoutKey(metric.platformKeys?.[name] ?? metric.key)
      ? t`No settled payouts for ${names[name]} yet`
      : t`No ${names[name]} ${metric.label.toLowerCase()} data yet`;
  const percent = (index: number) =>
    total > 0 ? Math.round(((amounts[index] ?? 0) / total) * 100) : null;
  const shown = metrics.filter((metric) =>
    platforms.some((name) => okNumber(figure(name, metric)) != null),
  );
  if (shown.length === 0 || platforms.length < 2) return null;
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
            <div className="owner-share-bar" aria-hidden="true">
              {platforms.map((name, index) => (
                <span
                  key={name}
                  className={`owner-share-${name}`}
                  style={{ flexGrow: amounts[index] ?? 0 }}
                />
              ))}
            </div>
            <span data-testid="share-split">
              {platforms.map((_, index) => percent(index)).join(" / ")}
            </span>
          </div>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {platforms.map((name, index) => (
          <article
            key={name}
            className="owner-inset flex flex-col gap-4 rounded-2xl p-4"
            data-platform-card={name}
          >
            <header className="flex items-center justify-between gap-2">
              <span className={`owner-platform-pill owner-platform-${name}`}>{names[name]}</span>
              {percent(index) != null ? (
                <span className="text-body owner-quiet" data-testid="share">
                  {t`${percent(index)}% share`}
                </span>
              ) : null}
            </header>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
              {shown.map((metric) => {
                const value = figure(name, metric);
                return (
                  <div
                    key={metric.key}
                    className="flex min-w-0 flex-col gap-1"
                    data-metric={metric.key}
                  >
                    <dt className="text-body owner-quiet">{metric.label}</dt>
                    <dd className="text-body-lg font-medium tabular-nums">
                      {okNumber(value) == null ? (
                        <Dash reason={missing(name, metric)} label={t`No data yet`} />
                      ) : (
                        formatValue(value)
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}
