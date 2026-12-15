import type { PayoutCardEstimate, PayoutEstimateApp, PayoutEstimateBlock } from "@rakazo/contracts";
import { formatOwnerDateRange } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { keepGapTogether, MetricLabel, usePhone } from "./metric-label";

/**
 * The shared payout-estimate pattern (METRIC-MAP kind H) for every page's payout figures.
 *
 * - exact: the number, nothing else.
 * - estimated (passes the backtest): the number and a small "≈ Estimated" tag.
 * - not-in-yet (fails the backtest): "Not in yet" as the value and a smaller
 *   "Estimated ≈ ₹X" line under it.
 * - none: "Not in yet" (nothing to estimate from).
 *
 * The second line always takes the same reserved slot, so a card or row is the same
 * height with or without it. The split, last actual payout and accuracy note live in the (i).
 */

const APP_NAME: Record<PayoutEstimateApp, string> = { zomato: "Zomato", swiggy: "Swiggy" };

export type PayoutUnit = "paise" | "pct" | "count";

export function payoutRupees(paise: number | null): string {
  if (paise == null) return "—";
  const rupees = Math.round(paise / 100);
  const sign = rupees < 0 ? "−" : "";
  return `${sign}₹${Math.abs(rupees).toLocaleString("en-IN")}`;
}

function payoutPctText(value: number | null): string {
  if (value == null) return "—";
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

export function payoutValueText(value: number | null, unit: PayoutUnit): string {
  if (unit === "pct") return payoutPctText(value);
  if (unit === "count") return value == null ? "—" : value.toLocaleString("en-IN");
  return payoutRupees(value);
}

function day(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

export type PayoutFace = {
  /** The big value: a number or "Not in yet". */
  main: string;
  /** The reserved second line: "≈ Estimated" tag, "Estimated ≈ ₹X", or nothing. */
  second: { kind: "tag"; text: string } | { kind: "estimate"; text: string } | null;
  /** True when the face shows a figure the change line can follow. */
  showsChange: boolean;
};

/** What the face shows for a payout figure. */
export function payoutFace(
  estimate: PayoutCardEstimate | undefined,
  value: number | null,
  unit: PayoutUnit,
): PayoutFace {
  const text = payoutValueText(value, unit);
  if (!estimate) return { main: text, second: null, showsChange: true };
  if (estimate.state === "none" || value == null) {
    // Days before the first payout file will never have a payout: say so, not "Not in yet".
    if (estimate.noFiles) {
      return { main: "No payout files for these days", second: null, showsChange: false };
    }
    return { main: "Not in yet", second: null, showsChange: false };
  }
  if ((estimate.adsMissingCycles ?? []).length > 0) {
    // A cycle's ad charge is missing and can't be worked out: no figure to show, not even ≈.
    return { main: "Not in yet", second: null, showsChange: false };
  }
  if (estimate.state === "not-in-yet" && (estimate.pending ?? []).length > 0) {
    // An app has days it can't work out yet: the figure is only what is known so far.
    return {
      main: "Not in yet",
      second: { kind: "estimate", text: soFarText(estimate, text) },
      showsChange: false,
    };
  }
  if (estimate.state === "not-in-yet") {
    return {
      main: "Not in yet",
      second: { kind: "estimate", text: `Estimated ≈ ${text}` },
      showsChange: false,
    };
  }
  if (estimate.state === "estimated") {
    return { main: text, second: { kind: "tag", text: "≈ Estimated" }, showsChange: true };
  }
  return { main: text, second: null, showsChange: true };
}

/** "₹2,94,990 so far · Swiggy missing 2 – 12 Dec" (the app is named unless it is the only one). */
export function soFarText(estimate: PayoutCardEstimate, text: string): string {
  const pending = estimate.pending ?? [];
  // Name the app unless it is the only app on the card.
  const named = (app: PayoutEstimateApp) =>
    !(estimate.lastActual.length === 1 && estimate.lastActual[0]?.app === app);
  const gaps = pending.map(
    (item) =>
      (named(item.app) ? APP_NAME[item.app] + " " : "") +
      "missing " +
      (item.from === item.to ? day(item.from) : formatOwnerDateRange(item.from, item.to, "never")),
  );
  return [text + " so far", ...gaps].join(" · ");
}

/** "Last actual payout: Zomato 29 Nov · Swiggy 21 Nov" (only the apps shown). */
export function lastActualLine(estimate: PayoutCardEstimate): string {
  const parts = estimate.lastActual.map(
    (item) => `${APP_NAME[item.app]} ${item.date ? day(item.date) : "not in yet"}`,
  );
  return `Last actual payout: ${parts.join(" · ")}`;
}

function confirmedSpan(estimate: PayoutCardEstimate): string {
  const spans = estimate.confirmedSpans ?? [];
  if (estimate.confirmed === 0 || spans.length === 0) return "";
  if (estimate.lastActual.length === 1 && spans[0]) {
    return ` (${formatOwnerDateRange(spans[0].from, spans[0].to, "never")})`;
  }
  return ` (${spans.map((item) => `${APP_NAME[item.app]} to ${day(item.to)}`).join(", ")})`;
}

/** One line per shown app that has no confirmed day in the range: "Swiggy: none confirmed in this range (last payout 21 Nov)". */
export function noneConfirmedLines(estimate: PayoutCardEstimate): string[] {
  const confirmedApps = new Set((estimate.confirmedSpans ?? []).map((item) => item.app));
  return estimate.lastActual
    .filter((item) => !confirmedApps.has(item.app))
    .map(
      (item) =>
        `${APP_NAME[item.app]}: none confirmed in this range (${item.date ? `last payout ${day(item.date)}` : "no payout yet"})`,
    );
}

/** The estimated days, per app when the apps estimate different days ("Zomato 30 Nov – 1 Dec · Swiggy 22 Nov – 1 Dec"). */
function estimatedSpan(estimate: PayoutCardEstimate): string {
  if (!estimate.estimatedFrom || !estimate.estimatedTo) return "";
  const spans = estimate.estimatedSpans ?? [];
  const same = spans.every((item) => item.from === spans[0]?.from && item.to === spans[0]?.to);
  if (spans.length > 1 && !same) {
    const each = spans
      .map((item) => `${APP_NAME[item.app]} ${formatOwnerDateRange(item.from, item.to, "never")}`)
      .join(" · ");
    return ` (${each})`;
  }
  return ` (${formatOwnerDateRange(estimate.estimatedFrom, estimate.estimatedTo, "never")})`;
}

/** What a cross-cycle gap says: "Zomato took ₹10,355 less ad charge in its 23 – 29 Nov payout". */
export function carryoverSentence(item: {
  app: PayoutEstimateApp;
  from: string;
  to: string;
  paise: number;
}): string {
  const span = formatOwnerDateRange(item.from, item.to, "never");
  const amount = payoutRupees(Math.abs(item.paise));
  return `${APP_NAME[item.app]} took ${amount} ${item.paise > 0 ? "less" : "more"} ad charge in its ${span} payout`;
}

function ratioText(ratio: number): string {
  return (Math.round(ratio * 100) / 100).toFixed(2);
}

/** "Zomato's ad charge for 30 Nov – 6 Dec isn't in its payout file yet, so it is worked out as ad spend × 1.18" */
export function adEstimateSentence(item: {
  app: PayoutEstimateApp;
  from: string;
  to: string;
  ratio: number;
}): string {
  const span = formatOwnerDateRange(item.from, item.to, "never");
  return `${APP_NAME[item.app]}'s ad charge for ${span} isn't in its payout file yet, so it is worked out as ad spend × ${ratioText(item.ratio)}`;
}

/** A cycle with no ad line and too few earlier ad lines to work one out. */
export function adMissingSentence(item: {
  app: PayoutEstimateApp;
  from: string;
  to: string;
}): string {
  const span = formatOwnerDateRange(item.from, item.to, "never");
  return `${APP_NAME[item.app]}'s ad charge for ${span} isn't in its payout file yet, and there aren't enough earlier payouts with an ad charge to work it out`;
}

function adCycleLines(estimate: PayoutCardEstimate): string[] {
  return [
    ...(estimate.adsEstimatedCycles ?? []).map((item) => `${adEstimateSentence(item)}.`),
    ...(estimate.adsMissingCycles ?? []).map((item) => `${adMissingSentence(item)}.`),
  ];
}

/**
 * Callout notes for the shown apps: one line per cycle whose ad charge is worked out (or can't be).
 * Names, dates and the ratio come from the answer. Empty when nothing applies.
 */
export function adChargeNotes(
  blocks: ReadonlyArray<{
    platform: PayoutEstimateApp;
    payoutEstimate?: PayoutEstimateBlock | null;
  }>,
): string[] {
  const lines = blocks.flatMap((block) => {
    const estimate = block.payoutEstimate;
    if (!estimate || estimate.days === 0) return [];
    return [
      ...(estimate.adsEstimatedCycles ?? []).map(
        (item) => `${adEstimateSentence({ app: block.platform, ...item })}.`,
      ),
      ...(estimate.adsMissingCycles ?? []).map(
        (item) =>
          `${adMissingSentence({ app: block.platform, ...item })}, so Net Payout and Ads show Not in yet.`,
      ),
    ];
  });
  return [...new Set(lines)];
}

/** Lines for cycles whose bank payment doesn't match orders minus ad invoices (max 3 shown). */
export function carryoverLines(estimate: PayoutCardEstimate): string[] {
  const items = estimate.carryovers ?? [];
  const lines = items
    .slice(0, 3)
    .map((item) => `${carryoverSentence(item)}. It isn't part of the figure above.`);
  if (items.length > 3) lines.push(`And ${items.length - 3} more payouts like this.`);
  return lines;
}

/**
 * The accuracy note for a figure that fails the backtest. The ~10% Swiggy ad-budget wording only
 * goes on rows an ad change moves (Net Payout, Payout %, Total Deductions only).
 */
export function accuracyNote(failing: readonly PayoutEstimateApp[], adAffected: boolean): string {
  if (adAffected && failing.includes("swiggy")) {
    return "Swiggy part can be off by up to ~10% if your Swiggy ad budget changed recently.";
  }
  const names = failing.map((app) => APP_NAME[app]).join(" and ");
  return `${names} part can be off by more than our usual accuracy, so it isn't shown as a number yet.`;
}

/**
 * The (i) text for a payout figure: the card's own help line, then the confirmed /
 * estimated split, the last actual payout per app and, when shown, the change.
 */
export function payoutTooltip(options: {
  base: string;
  estimate: PayoutCardEstimate | undefined;
  unit: PayoutUnit;
  /** e.g. "+2.2% vs last period", when the face doesn't show it. */
  change?: string | null;
  /** True for Net Payout, Payout % and Total Deductions: the ~10% Swiggy ad-budget note applies. */
  adAffected?: boolean;
}): string {
  const { base, estimate, unit } = options;
  if (!estimate) return base;
  const lines = [base];
  if (estimate.state === "none") {
    lines.push("No payout files for these dates, so this can't be worked out.");
    if (estimate.lastActual.some((item) => item.date)) lines.push(lastActualLine(estimate));
  } else if (estimate.state === "exact") {
    // A fully settled range keeps the plain help line.
  } else {
    const what = unit === "pct" ? "Net payout: " : "";
    const weeks =
      estimate.weeks > 0 ? `, worked out from the last ${estimate.weeks} settled payout weeks` : "";
    if ((estimate.adsMissingCycles ?? []).length === 0) {
      lines.push(
        `${what}${payoutRupees(estimate.confirmed)} confirmed${confirmedSpan(estimate)} ${estimate.estimated < 0 ? "−" : "+"} ${payoutRupees(Math.abs(estimate.estimated))} estimated${estimatedSpan(estimate)}${weeks}.`,
      );
    }
    lines.push(...adCycleLines(estimate));
    lines.push(...noneConfirmedLines(estimate));
    lines.push(lastActualLine(estimate));
    if (estimate.state === "not-in-yet" && estimate.failing.length > 0) {
      lines.push(accuracyNote(estimate.failing, options.adAffected ?? false));
    }
    if (options.change) {
      lines.push(
        `Change: ${options.change}. Days are compared like-for-like: estimate with estimate, actual with actual.`,
      );
    }
  }
  lines.push(...carryoverLines(estimate));
  if (estimate.leftOutOutlets.length > 0) {
    lines.push(`Not included (no payout files yet): ${estimate.leftOutOutlets.join(", ")}.`);
  }
  return lines.join("\n");
}

/** The reserved second line under a payout value. Always rendered, empty when there is nothing to say. */
export function PayoutSecondLine({
  face,
  className = "est",
  children,
}: {
  face: PayoutFace;
  className?: string;
  /** Shown in the slot when the face has no second line (e.g. the change line). */
  children?: ReactNode;
}) {
  const phone = usePhone();
  if (face.second?.kind === "estimate") {
    return (
      <div
        // A "so far" line names the missing app and days: it wraps instead of being cut.
        className={`${className} est-line${face.second.text.includes(" so far") ? " est-wrap" : ""}`}
        data-estimate="line"
        title={face.second.text}
      >
        <span className="est-text">
          {phone && className.includes("mg-est")
            ? keepGapTogether(face.second.text)
            : face.second.text}
        </span>
      </div>
    );
  }
  if (face.second?.kind === "tag") {
    return (
      <div className={className} data-estimate="tag">
        <span className="est-tag">{face.second.text}</span>
        {children}
      </div>
    );
  }
  return (
    <div className={className} data-estimate="none">
      {children}
    </div>
  );
}

/** One payout row in a platform panel: label, value and the reserved second line. */
export function PayoutMetric({
  label,
  value,
  unit = "paise",
  estimate,
  emphasis,
  help,
  adAffected,
}: {
  label: string;
  value: number | null;
  unit?: PayoutUnit;
  estimate: PayoutCardEstimate | undefined;
  emphasis?: boolean;
  /** Help line for the hover text. */
  help?: string;
  /** True for Net Payout, Payout % and Total Deductions: the ~10% Swiggy ad-budget note applies. */
  adAffected?: boolean;
}) {
  const face = payoutFace(estimate, value, unit);
  const title = payoutTooltip({ base: help ?? label, estimate, unit, adAffected });
  return (
    <div data-payout-metric={label} title={title}>
      <div className="l">
        <MetricLabel label={label} />
      </div>
      <div
        className={`${emphasis && face.main !== "Not in yet" ? "n g" : "n"}${face.main.startsWith("No payout files") ? " n-words" : ""}`}
      >
        {face.main}
      </div>
      <PayoutSecondLine face={face} className="est mg-est" />
    </div>
  );
}

/** Callout line 2: where each app's actual payout data ends, and that later days are estimated. */
export function payoutCalloutLine(
  apps: ReadonlyArray<{ name: string; lastActual: string | null; estimated: boolean }>,
): string {
  const parts = apps.map((app) =>
    app.lastActual ? `${app.name} actual to ${day(app.lastActual)}` : `${app.name} not in yet`,
  );
  const later = apps.some((app) => app.estimated) ? "; later days are estimated" : "";
  return `Payout figures: ${parts.join(", ")}${later}.`;
}
