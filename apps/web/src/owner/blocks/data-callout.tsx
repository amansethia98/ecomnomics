import { formatOwnerDateRange } from "@rakazo/contracts";
import { payoutCalloutLine } from "./payout-estimate";

/** One linked app's latest daily date and latest paid payout week, as ISO civil dates. */
export type AppDataSpan = {
  name: string;
  latestDaily?: string | null;
  latestPaidWeek?: { from: string; toInclusive: string } | null;
  /** A newer payout week that is out but not paid yet. Named, never summed. */
  pendingWeek?: { from: string; toInclusive: string } | null;
  /** Kind H pages: newest settled payout day. When set (even null), line 2 uses the estimate wording. */
  lastActualPayout?: string | null;
  /** Some shown days of this app are estimated. */
  payoutEstimated?: boolean;
};

function yearOf(iso: string): number {
  return Number(iso.slice(0, 4));
}

function yearsForDaily(apps: readonly AppDataSpan[]): number[] {
  return [
    ...new Set(
      apps
        .map((app) => app.latestDaily)
        .filter((day): day is string => Boolean(day))
        .map(yearOf),
    ),
  ];
}

function yearsForPayout(apps: readonly AppDataSpan[]): number[] {
  const years = new Set<number>();
  for (const app of apps) {
    const week = app.latestPaidWeek;
    if (!week) continue;
    years.add(yearOf(week.from));
    years.add(yearOf(week.toInclusive));
  }
  return [...years];
}

function dailyPart(app: AppDataSpan, withYear: boolean): string {
  if (!app.latestDaily) return `${app.name} not in yet`;
  return `${app.name} ${formatOwnerDateRange(app.latestDaily, app.latestDaily, withYear ? "always" : "never")}`;
}

function payoutPart(app: AppDataSpan, withYear: boolean): string {
  const year = withYear ? "always" : "never";
  const pending = app.pendingWeek
    ? ` (${formatOwnerDateRange(app.pendingWeek.from, app.pendingWeek.toInclusive, year)} not paid yet)`
    : "";
  if (!app.latestPaidWeek) return `${app.name} not in yet${pending}`;
  return `${app.name} ${formatOwnerDateRange(app.latestPaidWeek.from, app.latestPaidWeek.toInclusive, year)}${pending}`;
}

/** Plain-language data spans for every linked app. Names and dates come from `apps`, never from literals in this helper. */
export function buildDataCallout(apps: readonly AppDataSpan[]): {
  metricsLine: string;
  payoutLine: string;
} {
  const dailyYear = yearsForDaily(apps).length > 1;
  const payoutYear = yearsForPayout(apps).length > 1;
  return {
    metricsLine: `All metrics: data till ${apps.map((app) => dailyPart(app, dailyYear)).join(" · ")}`,
    payoutLine: apps.some((app) => app.lastActualPayout !== undefined)
      ? payoutCalloutLine(
          apps.map((app) => ({
            name: app.name,
            lastActual: app.lastActualPayout ?? null,
            estimated: Boolean(app.payoutEstimated),
          })),
        )
      : `Payout metrics: latest paid week ${apps.map((app) => payoutPart(app, payoutYear)).join(" · ")}`,
  };
}

/**
 * Two short callout lines under the chips. Line 2 (payout weeks) is shown only when
 * `showPayoutWeek` is on — Overview has payout-week cards, so it passes true.
 */
export function DataCallout({
  apps,
  showPayoutWeek = false,
  notes = [],
}: {
  apps: readonly AppDataSpan[];
  showPayoutWeek?: boolean;
  /** Extra plain lines, e.g. days left out of both periods. Empty strings are skipped. */
  notes?: readonly (string | undefined)[];
}) {
  if (apps.length === 0) return null;
  const { metricsLine, payoutLine } = buildDataCallout(apps);
  const extra = notes.filter((note): note is string => Boolean(note));
  return (
    <div className="owner-data-callout" data-testid="data-callout">
      <p data-callout="metrics">{metricsLine}</p>
      {showPayoutWeek ? <p data-callout="payout">{payoutLine}</p> : null}
      {extra.map((note) => (
        <p key={note} data-callout="note">
          {note}
        </p>
      ))}
    </div>
  );
}
