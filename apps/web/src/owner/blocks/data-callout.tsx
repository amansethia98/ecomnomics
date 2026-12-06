import { formatOwnerDateRange } from "@rakazo/contracts";

/** One linked app's latest daily date and latest paid payout week, as ISO civil dates. */
export type AppDataSpan = {
  name: string;
  latestDaily?: string | null;
  latestPaidWeek?: { from: string; toInclusive: string } | null;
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
  if (!app.latestPaidWeek) return `${app.name} not in yet`;
  return `${app.name} ${formatOwnerDateRange(app.latestPaidWeek.from, app.latestPaidWeek.toInclusive, withYear ? "always" : "never")}`;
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
    payoutLine: `Payout metrics: latest paid week ${apps.map((app) => payoutPart(app, payoutYear)).join(" · ")}`,
  };
}

/**
 * Two short callout lines under the chips. Line 2 (payout weeks) is shown only when
 * `showPayoutWeek` is on — Overview has payout-week cards, so it passes true.
 */
export function DataCallout({
  apps,
  showPayoutWeek = false,
}: {
  apps: readonly AppDataSpan[];
  showPayoutWeek?: boolean;
}) {
  if (apps.length === 0) return null;
  const { metricsLine, payoutLine } = buildDataCallout(apps);
  return (
    <div className="owner-data-callout" data-testid="data-callout">
      <p data-callout="metrics">{metricsLine}</p>
      {showPayoutWeek ? <p data-callout="payout">{payoutLine}</p> : null}
    </div>
  );
}
