import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { expectedBy, isAwaitingArrival } from "./arrival";
import type { GapGroup, NamedPlatform } from "./format";
import { dayRange, shortDay } from "./format";

interface Clock {
  today?: string;
  hourIst?: number;
}

/**
 * The words for a gap, in plain sentences: one note for the whole page and a
 * reason for a single cell. Whether a day is late or missing comes from the
 * per-platform arrival rule (arrival.ts), so no date is written in here.
 */
export function useGapText() {
  const { t } = useLingui();
  const names: Record<NamedPlatform, string> = { zomato: t`Zomato`, swiggy: t`Swiggy` };

  const when = (platform: NamedPlatform, day: string, clock: Clock): string => {
    const { date } = expectedBy(platform, day);
    if (clock.today && date === addIsoDays(clock.today, 1)) return t`tomorrow morning`;
    if (clock.today && date === clock.today) return t`this morning`;
    return t`on ${shortDay(date)}`;
  };

  /** A sentence for one cell: who is behind and when it should land. */
  const reason = (
    groups: readonly GapGroup[],
    clock: Clock,
    /** How far each platform's figure reaches in this series (the newest day that has it). */
    reach?: Partial<Record<NamedPlatform, string | null>>,
  ): string =>
    groups
      .map((group) => {
        if (group.kind === "settling") {
          const many = group.platforms.length > 1;
          return group.platforms
            .map((name) => {
              const through = reach?.[name];
              if (many) {
                return through
                  ? t`${names[name]}: settled payouts so far cover up to ${shortDay(through)}`
                  : t`${names[name]}: no settled payouts for these dates yet`;
              }
              return through
                ? t`Settled payouts so far cover up to ${shortDay(through)}`
                : t`No settled payouts for these dates yet`;
            })
            .join(" · ");
        }
        const who = group.platforms.map((name) => names[name]).join(" & ");
        const days = dayRange(group.dates);
        const subject = [who, days].filter(Boolean).join(" ");
        if (group.kind === "late") {
          const first = group.dates[0] ?? addIsoDays(clock.today ?? "", -1);
          const platform = group.platforms[0] ?? "zomato";
          return t`${subject} arrives ${when(platform, first, clock)}`;
        }
        return t`${subject} is not in yet`;
      })
      .join(" · ");

  /**
   * The single note for the page: what is behind, per platform. A platform with
   * only days still due says when they arrive; one with older gaps says not in yet.
   */
  const note = (
    daysByPlatform: Partial<Record<NamedPlatform, readonly string[]>>,
    clock: Clock,
  ): string =>
    (["zomato", "swiggy"] as const)
      .flatMap((name) => {
        const days = [...(daysByPlatform[name] ?? [])].sort();
        if (days.length === 0) return [];
        const overdue = days.some(
          (day) => !(clock.today && isAwaitingArrival(name, day, clock.today, clock.hourIst)),
        );
        const range = dayRange(days);
        return [
          overdue
            ? t`${names[name]} ${range} not in yet`
            : t`${names[name]} ${range} arrives ${when(name, days[0] ?? "", clock)}`,
        ];
      })
      .join(" · ");

  return { reason, note, names };
}
