import { formatOwnerDateRange } from "@rakazo/contracts";
import type { CSSProperties } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { noteBullets } from "./callout-bullets";
import { notesForPickedApps } from "./callout-notes";
import { useMaxWidth } from "./metric-label";
import { payoutCalloutLine } from "./payout-estimate";

/** One linked app's latest daily date and latest paid payout week, as ISO civil dates. */
export type AppDataSpan = {
  name: string;
  latestDaily?: string | null;
  /** Newest stored daily day even when the app has no days in the shown range. */
  lastDaily?: string | null;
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
        .map((app) => app.latestDaily ?? app.lastDaily)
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
  // An app with no days in the range still names the last day it sent ("Swiggy 1 Dec").
  const day = app.latestDaily ?? app.lastDaily;
  if (!day) return `${app.name} not in yet`;
  return `${app.name} ${formatOwnerDateRange(day, day, withYear ? "always" : "never")}`;
}

function payoutPart(app: AppDataSpan, withYear: boolean): string {
  const year = withYear ? "always" : "never";
  const pending = app.pendingWeek
    ? ` (${formatOwnerDateRange(app.pendingWeek.from, app.pendingWeek.toInclusive, year)} not paid yet)`
    : "";
  if (!app.latestPaidWeek) return `${app.name} not in yet${pending}`;
  return `${app.name} ${formatOwnerDateRange(app.latestPaidWeek.from, app.latestPaidWeek.toInclusive, year)}${pending}`;
}

/** "Zomato 1 Dec · Swiggy 29 Nov": each app's newest daily-report day. The chip and the callout line both read this. */
export function dailyReportsText(apps: readonly AppDataSpan[]): string {
  const withYear = yearsForDaily(apps).length > 1;
  return apps.map((app) => dailyPart(app, withYear)).join(" · ");
}

/** Plain-language data spans for every linked app. Names and dates come from `apps`, never from literals in this helper. */
export function buildDataCallout(apps: readonly AppDataSpan[]): {
  metricsLine: string;
  payoutLine: string;
} {
  const payoutYear = yearsForPayout(apps).length > 1;
  return {
    metricsLine: `All metrics: data till ${dailyReportsText(apps)}`,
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

/** The width at which the notes fold into one line and a link (phones; tablets and laptops keep the paragraphs). */
export const CALLOUT_FOLD_MAX = 600;

/** "Data till Zomato 12 Dec · Swiggy 1 Dec": the one line a phone shows, from the same days the paragraph names. */
export function dataTillLine(apps: readonly AppDataSpan[]): string {
  return `Data till ${dailyReportsText(apps)}`;
}

/**
 * The same facts as the two paragraphs, one per bullet: each app's newest daily day and, where the
 * page shows payout weeks, how far its payout files go. Names and dates come from `apps`.
 */
export function dataBullets(apps: readonly AppDataSpan[], showPayoutWeek: boolean): string[] {
  const dayText = (iso: string) => formatOwnerDateRange(iso, iso, "never");
  const rangeText = (week: { from: string; toInclusive: string }) =>
    formatOwnerDateRange(
      week.from,
      week.toInclusive,
      yearsForPayout(apps).length > 1 ? "always" : "never",
    );
  const out = apps.map((app) => {
    const day = app.latestDaily ?? app.lastDaily;
    return day
      ? `${app.name}: daily reports to ${dayText(day)}`
      : `${app.name}: no daily reports yet`;
  });
  if (!showPayoutWeek) return out;
  if (apps.some((app) => app.lastActualPayout !== undefined)) {
    for (const app of apps) {
      out.push(
        app.lastActualPayout
          ? `${app.name}: payouts actual to ${dayText(app.lastActualPayout)}`
          : `${app.name}: no payout file yet`,
      );
    }
    if (apps.some((app) => app.payoutEstimated)) out.push("Later days are estimated");
    return out;
  }
  for (const app of apps) {
    out.push(
      app.latestPaidWeek
        ? `${app.name}: latest paid week ${rangeText(app.latestPaidWeek)}`
        : `${app.name}: no paid week yet`,
    );
    if (app.pendingWeek) out.push(`${app.name}: ${rangeText(app.pendingWeek)} not paid yet`);
  }
  return out;
}

/**
 * Two short callout lines under the chips. Line 2 (payout weeks) is shown only when
 * `showPayoutWeek` is on — Overview has payout-week cards, so it passes true.
 */
export function DataCallout({
  apps,
  showPayoutWeek = false,
  notes = [],
  reserveLines = 0,
  reserveLinesNarrow,
}: {
  apps: readonly AppDataSpan[];
  /**
   * Lines the callout keeps free even when it has fewer (default none), so a note that comes
   * and goes with the range, platform or compare never moves what is under it. On a phone the
   * same lines wrap, so `reserveLinesNarrow` (default: the same) sets that count.
   */
  reserveLines?: number;
  reserveLinesNarrow?: number;
  showPayoutWeek?: boolean;
  /** Extra plain lines, e.g. days left out of both periods. Empty strings are skipped. */
  notes?: readonly (string | undefined)[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastHeight = useRef<number | null>(null);
  const folded = useMaxWidth(CALLOUT_FOLD_MAX);
  const [open, setOpen] = useState(false);
  const notesId = useId();
  // The callout is as tall as its current lines. When that height changes (a range, app or
  // compare change adds or drops a line), it slides from the old height to the new one over
  // about 200ms, so what is under it moves smoothly instead of jumping. No slide when the
  // user asks for reduced motion.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const next = node.getBoundingClientRect().height;
    const prev = lastHeight.current;
    lastHeight.current = next;
    if (prev == null || Math.abs(prev - next) < 0.5) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof node.animate !== "function") return;
    for (const running of node.getAnimations()) running.cancel();
    node.animate([{ height: `$prevpx` }, { height: `$nextpx` }], {
      duration: 200,
      easing: "ease-out",
    });
    // Runs after every render; it only acts when the rendered height changed.
  });
  // No app yet (a filter change waiting for its figures): keep the space, say nothing.
  if (apps.length === 0 && reserveLines === 0) return null;
  const { metricsLine, payoutLine } = buildDataCallout(apps);
  // A line about an app that isn't picked is not shown, on any page.
  const extra = notesForPickedApps(
    notes,
    apps.map((app) => app.name),
  );
  const style = {
    "--callout-lines": reserveLines,
    "--callout-lines-narrow": reserveLinesNarrow ?? reserveLines,
  } as CSSProperties;
  if (folded) {
    // A phone: one line with the days the data runs to, and a link that opens the notes as bullets.
    const bullets = [...dataBullets(apps, showPayoutWeek), ...noteBullets(extra)];
    return (
      <div
        ref={ref}
        className="owner-data-callout folded"
        data-testid="data-callout"
        data-open={open ? "true" : "false"}
      >
        {apps.length > 0 ? <p data-callout="summary">{dataTillLine(apps)}</p> : null}
        <button
          type="button"
          className="callout-more"
          data-testid="callout-more"
          aria-expanded={open}
          aria-controls={notesId}
          onClick={() => setOpen((value) => !value)}
        >
          How these numbers work <span aria-hidden="true">›</span>
        </button>
        <ul id={notesId} className="callout-bullets" data-callout="bullets" hidden={!open}>
          {bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div ref={ref} className="owner-data-callout" data-testid="data-callout" style={style}>
      {apps.length > 0 ? <p data-callout="metrics">{metricsLine}</p> : null}
      {apps.length > 0 && showPayoutWeek ? <p data-callout="payout">{payoutLine}</p> : null}
      {extra.map((note) => (
        <p key={note} data-callout="note">
          {note}
        </p>
      ))}
    </div>
  );
}
