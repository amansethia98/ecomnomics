import { formatOwnerDateRange } from "@rakazo/contracts";
import type { CSSProperties } from "react";
import { useLayoutEffect, useRef, useState } from "react";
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
  fitLines,
}: {
  apps: readonly AppDataSpan[];
  /**
   * Lines the callout keeps free even when it has fewer (default none), so a note that comes
   * and goes with the range, platform or compare never moves what is under it. On a phone the
   * same lines wrap, so `reserveLinesNarrow` (default: the same) sets that count.
   */
  reserveLines?: number;
  reserveLinesNarrow?: number;
  /**
   * Every callout line the page can show for any range, with the same apps and outlets (and the
   * lines shown now). The callout keeps room for as many lines as these need at its current
   * width, so it fits however many lines the data produces and never moves what is under it when
   * the range changes. Undefined while they are not known yet: the room it already keeps is held.
   */
  fitLines?: readonly (readonly string[])[];
  showPayoutWeek?: boolean;
  /** Extra plain lines, e.g. days left out of both periods. Empty strings are skipped. */
  notes?: readonly (string | undefined)[];
}) {
  // No app yet (a filter change waiting for its figures): keep the space, say nothing.
  if (apps.length === 0 && reserveLines === 0) return null;
  const { metricsLine, payoutLine } = buildDataCallout(apps);
  const extra = notes.filter((note): note is string => Boolean(note));
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef({ width: 0, height: 0 });
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  const fitKey = fitLines ? JSON.stringify(fitLines) : "";
  const fitRef = useRef(fitLines);
  fitRef.current = fitLines;
  // Measured before paint: the lines laid out at the callout's own width (so wrapping counts),
  // in a hidden copy. Held, never shrunk, while the lines for other ranges are still loading.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || fitLines === undefined) return;
    const measure = () => {
      const width = node.clientWidth;
      if (width <= 0) return;
      const probe = document.createElement("div");
      probe.className = node.className;
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:0;width:${width}px;min-height:0`;
      // Each range's own lines are laid out on their own; the room kept is the tallest range.
      let height = 0;
      for (const lines of fitRef.current ?? []) {
        probe.replaceChildren();
        for (const line of lines) {
          const p = document.createElement("p");
          p.textContent = line;
          probe.append(p);
        }
        node.parentElement?.append(probe);
        height = Math.max(height, probe.getBoundingClientRect().height);
        probe.remove();
      }
      // While the lines for other ranges load, the room already kept at this width is held.
      const keep = held.current.width === width ? held.current.height : 0;
      held.current = { width, height: Math.max(keep, height) };
      setFitHeight(held.current.height);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
    // fitKey stands for fitLines.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, fitLines === undefined]);
  const style = {
    "--callout-lines": reserveLines,
    "--callout-lines-narrow": reserveLinesNarrow ?? reserveLines,
    ...(fitHeight != null ? { minHeight: Math.ceil(fitHeight) } : {}),
  } as CSSProperties;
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
