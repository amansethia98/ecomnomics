import { addIsoDays } from "@rakazo/contracts";
import type { BlockPlatform, NamedPlatform } from "./format";

/**
 * When a platform's figures for a day normally land. The nightly fetch reads
 * each platform's finished days: day D arrives in the morning run `lagDays`
 * after D, which is `runHourIst` o'clock Indian time. Until that run has had a
 * chance to land, an empty day is Late; after it, an empty day is Missing.
 * Per platform, so one platform can change without the other.
 */
export const PLATFORM_ARRIVAL: Record<NamedPlatform, { lagDays: number; runHourIst: number }> = {
  zomato: { lagDays: 2, runHourIst: 8 },
  swiggy: { lagDays: 2, runHourIst: 8 },
};

/** The day and hour (IST) a platform's figures for `day` should have landed by. */
export function expectedBy(
  platform: NamedPlatform,
  day: string,
): { date: string; hourIst: number } {
  const rule = PLATFORM_ARRIVAL[platform];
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
): boolean {
  const names: NamedPlatform[] = platform === "all" ? ["zomato", "swiggy"] : [platform];
  return names.every((name) => {
    const expected = expectedBy(name, day);
    if (today < expected.date) return true;
    return today === expected.date && hourIst != null && hourIst < expected.hourIst;
  });
}
