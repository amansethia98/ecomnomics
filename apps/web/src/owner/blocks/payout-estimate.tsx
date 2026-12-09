import type { PayoutCardEstimate, PayoutEstimateApp } from "@rakazo/contracts";
import { formatOwnerDateRange } from "@rakazo/contracts";
import type { ReactNode } from "react";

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
    return { main: "Not in yet", second: null, showsChange: false };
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

/** "Last actual payout: Zomato 29 Nov · Swiggy 21 Nov" (only the apps shown). */
export function lastActualLine(estimate: PayoutCardEstimate): string {
  const parts = estimate.lastActual.map(
    (item) => `${APP_NAME[item.app]} ${item.date ? day(item.date) : "not in yet"}`,
  );
  return `Last actual payout: ${parts.join(" · ")}`;
}

function confirmedSpan(estimate: PayoutCardEstimate): string {
  const dated = estimate.lastActual.filter((item) => item.date);
  if (estimate.confirmed === 0 || dated.length === 0 || !estimate.confirmedFrom) return "";
  if (estimate.lastActual.length === 1 && dated[0]?.date) {
    const to = dated[0].date;
    return to >= estimate.confirmedFrom
      ? ` (${formatOwnerDateRange(estimate.confirmedFrom, to, "never")})`
      : "";
  }
  return ` (${dated.map((item) => `${APP_NAME[item.app]} to ${day(item.date ?? "")}`).join(", ")})`;
}

function estimatedSpan(estimate: PayoutCardEstimate): string {
  if (!estimate.estimatedFrom || !estimate.estimatedTo) return "";
  return ` (${formatOwnerDateRange(estimate.estimatedFrom, estimate.estimatedTo, "never")})`;
}

/** The accuracy note for a figure that fails the backtest. */
export function accuracyNote(failing: readonly PayoutEstimateApp[]): string {
  if (failing.includes("swiggy")) {
    return "Swiggy part can be off by up to ~10% if your Swiggy ad budget changed recently.";
  }
  const names = failing.map((app) => APP_NAME[app]).join(" and ");
  return `${names} part can be off by more than our usual accuracy.`;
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
}): string {
  const { base, estimate, unit } = options;
  if (!estimate) return base;
  const lines = [base];
  if (estimate.state === "none") {
    lines.push("No payout file is in yet for these dates, so this can't be worked out.");
    if (estimate.lastActual.some((item) => item.date)) lines.push(lastActualLine(estimate));
  } else if (estimate.state === "exact") {
    // A fully settled range keeps the plain help line.
  } else {
    const what = unit === "pct" ? "Net payout: " : "";
    const weeks =
      estimate.weeks > 0 ? `, worked out from the last ${estimate.weeks} settled payout weeks` : "";
    lines.push(
      `${what}${payoutRupees(estimate.confirmed)} confirmed${confirmedSpan(estimate)} + ${payoutRupees(estimate.estimated)} estimated${estimatedSpan(estimate)}${weeks}.`,
    );
    lines.push(lastActualLine(estimate));
    if (estimate.state === "not-in-yet") lines.push(accuracyNote(estimate.failing));
    if (options.change) {
      lines.push(
        `Change: ${options.change}. Days are compared like-for-like: estimate with estimate, actual with actual.`,
      );
    }
  }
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
  if (face.second?.kind === "estimate") {
    return (
      <div
        className={`${className} est-line`}
        data-estimate="line"
        title={face.second.text}
      >
        <span className="est-text">{face.second.text}</span>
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
}: {
  label: string;
  value: number | null;
  unit?: PayoutUnit;
  estimate: PayoutCardEstimate | undefined;
  emphasis?: boolean;
  /** Help line for the hover text. */
  help?: string;
}) {
  const face = payoutFace(estimate, value, unit);
  const title = payoutTooltip({ base: help ?? label, estimate, unit });
  return (
    <div data-payout-metric={label} title={title}>
      <div className="l">{label}</div>
      <div className={emphasis && face.main !== "Not in yet" ? "n g" : "n"}>{face.main}</div>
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
