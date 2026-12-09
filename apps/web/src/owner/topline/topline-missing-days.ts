import type { OverviewPoint } from "../overview/overview-model";

export type ToplineTrendPoint = OverviewPoint & { missing?: boolean };

function addDays(iso: string, days: number): string {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function emptyPoint(date: string): ToplineTrendPoint {
  return {
    date,
    salesPaise: 0,
    orders: 0,
    zomato: { salesPaise: 0, orders: 0 },
    swiggy: { salesPaise: 0, orders: 0 },
    missing: true,
  };
}

/**
 * Every calendar day from `from` to `toInclusive`, with a "missing" placeholder for each day
 * that has no stored point. The compare window lists one point per stored current day, so it
 * gets a placeholder in the same slot as a missing current day and stays aligned.
 */
export function fillMissingDays(
  points: readonly OverviewPoint[],
  from: string,
  toInclusive: string,
  compare?: readonly OverviewPoint[],
): { current: ToplineTrendPoint[]; compare: ToplineTrendPoint[]; missing: string[] } {
  const byDate = new Map(points.map((point) => [point.date, point]));
  const current: ToplineTrendPoint[] = [];
  const compareOut: ToplineTrendPoint[] = [];
  const missing: string[] = [];
  let compareAt = 0;
  for (let day = from; day <= toInclusive; day = addDays(day, 1)) {
    const point = byDate.get(day);
    if (point) current.push(point);
    else {
      current.push(emptyPoint(day));
      missing.push(day);
    }
    if (compare && point) {
      const comparePoint = compare[compareAt];
      if (comparePoint) compareOut.push(comparePoint);
      compareAt += 1;
    } else if (compare) {
      compareOut.push(emptyPoint(compare[compareAt]?.date ?? day));
    }
  }
  return { current, compare: compareOut, missing };
}

/** "20 Nov" / "20 and 22 Nov" / "3 Oct, 20 Nov and 22 Nov". */
export function missingDaysText(days: readonly string[]): string {
  const short = days.map((day) => {
    const [, month = "1", date = "1"] = day.split("-");
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return `${Number(date)} ${months[Number(month) - 1]}`;
  });
  if (short.length <= 1) return short.join("");
  return `${short.slice(0, -1).join(", ")} and ${short[short.length - 1]}`;
}
