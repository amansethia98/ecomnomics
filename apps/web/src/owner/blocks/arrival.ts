import { addIsoDays } from "@rakazo/contracts";
import type { BlockPlatform, NamedPlatform } from "./platforms";

/**
 * When a platform's figures for a day normally land. The nightly fetch reads
 * each platform's finished days: day D arrives in the morning run `lagDays`
 * after D, which is `runHourIst` o'clock Indian time. Until that run has had a
 * chance to land, an empty day is Late; after it, an empty day is Missing.
 * Per platform, so one platform can change without the other.
 */
type ArrivalRule = { lagDays: number; runHourIst: number };
export const PLATFORM_ARRIVAL: { zomato: ArrivalRule; swiggy: ArrivalRule } & Partial<
  Record<NamedPlatform, ArrivalRule>
> = {
  zomato: { lagDays: 2, runHourIst: 8 },
  swiggy: { lagDays: 2, runHourIst: 8 },
};
/** A platform with no rule of its own yet follows the usual nightly run. */
const DEFAULT_ARRIVAL: ArrivalRule = { lagDays: 2, runHourIst: 8 };

/** The day and hour (IST) a platform's figures for `day` should have landed by. */
export function expectedBy(
  platform: NamedPlatform,
  day: string,
): { date: string; hourIst: number } {
  const rule = PLATFORM_ARRIVAL[platform] ?? DEFAULT_ARRIVAL;
  return { date: addIsoDays(day, rule.lagDays), hourIst: rule.runHourIst };
}

/**
 * True while the run that should bring `day` has not landed yet. A combined
 * (All) figure is only awaiting when every platform is still inside its window.
 * With no clock hour given, the run on its expected day counts as landed.
 */
export function isAwaitingArrival(
  platform: BlockPlatform,
  day: string,
  today: string,
  hourIst?: number,
  /** The linked platforms, for an All figure. */
  platforms: readonly NamedPlatform[] = Object.keys(PLATFORM_ARRIVAL),
): boolean {
  const names: readonly NamedPlatform[] = platform === "all" ? platforms : [platform];
  return names.every((name) => {
    const expected = expectedBy(name, day);
    if (today < expected.date) return true;
    return today === expected.date && hourIst != null && hourIst < expected.hourIst;
  });
}
