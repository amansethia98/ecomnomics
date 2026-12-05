import { useLingui } from "@lingui/react/macro";

export type CompareKind = "none" | "previous_period" | "same_weekday_last_week" | "wow" | "mom";

/** The days in a range whose end is the day after it (exclusive), the way every window here is held. */
export function windowDays(from: string, to: string): number {
  return Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));
}

/**
 * What a figure is compared with, named once: the filter's option, the header line and
 * the "vs ..." on every card all read from here, so the three can never disagree.
 * `days` is the length of the range being shown ("Previous 28 days").
 */
export function useCompareWords() {
  const { t } = useLingui();
  return (kind: CompareKind, days: number): { name: string; vs: string } => {
    switch (kind) {
      case "previous_period":
        return { name: t`Previous ${days} days`, vs: t`vs previous ${days} days` };
      case "same_weekday_last_week":
        return { name: t`Same weekday last week`, vs: t`vs same weekday last week` };
      case "wow":
        return { name: t`Same dates, a week earlier`, vs: t`vs same dates, a week earlier` };
      case "mom":
        return { name: t`Same dates, a month earlier`, vs: t`vs same dates, a month earlier` };
      default:
        return { name: t`No comparison`, vs: "" };
    }
  };
}
