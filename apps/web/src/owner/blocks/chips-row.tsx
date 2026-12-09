import type { ReactNode } from "react";
import type { AppDataSpan } from "./data-callout";
import { dailyReportsText } from "./data-callout";
import { Sized } from "./sized";

function CalendarIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
    </svg>
  );
}

function CompareIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.6h2.6M8 5v3.2l2 1.3" />
    </svg>
  );
}

/** What a hidden slot is sized by, so the row keeps the same lines whether or not the chip shows. */
const COMPARE_SPACE = "30 Mar – 30 Sep";
const COMPARE_SPACE_OFF = `Last Period · ${COMPARE_SPACE}`;
const PLATFORM_SPACE = "Swiggy only";
/** The widest each of the first two chips gets, so a shorter text never pulls the next chip left. */
const DAILY_SPACE = "Zomato 30 Mar · Swiggy 30 Mar";
const PRESET_SPACE = "This month so far";
const RANGE_SPACE = "· 30 Mar – 30 Sep 2026";

/**
 * The chips under the page header, shared by Overview and Topline: daily reports per app, the
 * date range, the compare range and the single-app filter.
 *
 * The compare and app chips always take their place. When off they are invisible but still sized,
 * so switching the range, compare or app never changes the row's height or moves what follows.
 * The first chip reads the same dates as the callout's "All metrics: data till" line, because both
 * come from the same `apps`.
 */
export function ChipsRow({
  apps,
  fallbackDaily,
  presetLabel,
  rangeLabel,
  compareLabel,
  platformLabel,
}: {
  apps: readonly AppDataSpan[];
  /** Shown when no app is linked yet. */
  fallbackDaily: string;
  presetLabel: string;
  rangeLabel: string;
  /** The previous period's dates, or null when compare is off. */
  compareLabel: string | null;
  /** "Zomato only" / "Swiggy only", or null for both apps. */
  platformLabel: string | null;
}) {
  const slot = (on: boolean): { className: string; "aria-hidden"?: true } =>
    on ? { className: "c" } : { className: "c c-off", "aria-hidden": true };
  const chip = (children: ReactNode, on: boolean, extra?: Record<string, string>) => (
    <span {...slot(on)} {...extra}>
      {children}
    </span>
  );
  const compareOn = compareLabel !== null;
  return (
    <div className="chipsrow" data-testid="chips-row">
      <span className="c" data-chip="daily">
        <i className="live" />
        Daily reports till{" "}
        <Sized space={DAILY_SPACE}>
          <b>{apps.length > 0 ? dailyReportsText(apps) : fallbackDaily}</b>
        </Sized>
      </span>
      <span className="c" data-chip="range">
        <CalendarIcon />
        <Sized space={PRESET_SPACE}>
          <b>{presetLabel}</b>
        </Sized>
        <Sized space={RANGE_SPACE}>
          <span className="dates">· {rangeLabel}</span>
        </Sized>
      </span>
      {chip(
        <>
          <CompareIcon />
          {compareOn ? (
            <>
              Last Period ·{" "}
              <Sized space={COMPARE_SPACE}>
                <span className="dates">{compareLabel}</span>
              </Sized>
            </>
          ) : (
            <Sized space={COMPARE_SPACE_OFF} />
          )}
        </>,
        compareOn,
        compareOn ? { "data-compare-chip": "" } : { "data-chip": "compare-space" },
      )}
      {chip(
        platformLabel !== null ? platformLabel : <Sized space={PLATFORM_SPACE} />,
        platformLabel !== null,
        platformLabel !== null ? { "data-platform-chip": "" } : { "data-chip": "platform-space" },
      )}
    </div>
  );
}
