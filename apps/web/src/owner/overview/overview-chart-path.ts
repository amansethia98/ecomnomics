function fmt(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** Catmull-Rom → cubic bezier, matching section 1 and components.py: tension 0.18, controls clamped to the baseline. */

export type OverviewBucket = {
  label: string;
  value: number;
  /** Inclusive first and last day in this bucket. */
  start: string;
  end: string;
  part: false | "week" | "month";
};

function addDays(iso: string, days: number): string {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysInMonth(ym: string): string[] {
  const [year = 0, month = 1] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out: string[] = [];
  for (let day = 1; day <= last; day++) {
    out.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  return out;
}

function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function mondayOf(iso: string): string {
  const weekday = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(iso, -weekday);
}

export function isPartWeek(monday: string, present: ReadonlySet<string>): boolean {
  return weekDays(monday).some((day) => !present.has(day));
}

export function isPartMonth(ym: string, present: ReadonlySet<string>): boolean {
  return daysInMonth(ym).some((day) => !present.has(day));
}

/** Buckets that can be compared with another series: drop part weeks and part months. */
export function comparableBuckets<T extends { part: false | "week" | "month" }>(
  buckets: readonly T[],
): T[] {
  return buckets.filter((bucket) => bucket.part === false);
}

export function areaPath(
  xs: number[],
  ys: number[],
  baseline: number,
  tension = 0.18,
): { line: string; fill: string } {
  const segments = areaSegments(xs, ys, baseline, tension);
  if (xs.length === 0 || segments.length === 0) {
    if (xs.length === 1) {
      const x = xs[0] ?? 0;
      const y = ys[0] ?? baseline;
      return {
        line: `M${fmt(x)},${fmt(y)}`,
        fill: `M${fmt(x)},${fmt(y)} L${fmt(x)},${fmt(baseline)} Z`,
      };
    }
    return { line: "", fill: "" };
  }
  const firstX = xs[0] ?? 0;
  const firstY = ys[0] ?? baseline;
  const lastX = xs[xs.length - 1] ?? firstX;
  let line = `M${fmt(firstX)},${fmt(firstY)}`;
  for (const segment of segments) {
    line += ` C${fmt(segment.c1x)},${fmt(segment.c1y)} ${fmt(segment.c2x)},${fmt(segment.c2y)} ${fmt(segment.x2)},${fmt(segment.y2)}`;
  }
  return {
    line,
    fill: `${line} L${fmt(lastX)},${fmt(baseline)} L${fmt(firstX)},${fmt(baseline)} Z`,
  };
}

export type AreaSegment = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  part: boolean;
};

/** One cubic per consecutive pair, with the reference tension (not halved) and baseline clamp. */
export function areaSegments(
  xs: number[],
  ys: number[],
  baseline: number,
  tension = 0.18,
  part: readonly boolean[] = [],
): AreaSegment[] {
  const points = xs.map((x, i) => ({ x, y: ys[i] ?? baseline }));
  const segments: AreaSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    if (!p0 || !p1 || !p2 || !p3) continue;
    const c1x = p1.x + (p2.x - p0.x) * tension;
    let c1y = Math.min(p1.y + (p2.y - p0.y) * tension, baseline);
    const c2x = p2.x - (p3.x - p1.x) * tension;
    let c2y = Math.min(p2.y - (p3.y - p1.y) * tension, baseline);
    if (p1.y === p2.y) {
      c1y = p1.y;
      c2y = p2.y;
    }
    segments.push({
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      c1x,
      c1y,
      c2x,
      c2y,
      part: Boolean(part[i] || part[i + 1]),
    });
  }
  return segments;
}

export function pathsForSegments(
  segments: readonly AreaSegment[],
  baseline: number,
): { line: string; fill: string; part: boolean }[] {
  const groups: { line: string; fill: string; part: boolean }[] = [];
  let i = 0;
  while (i < segments.length) {
    const part = segments[i]?.part ?? false;
    const first = segments[i];
    if (!first) break;
    let line = `M${fmt(first.x1)},${fmt(first.y1)}`;
    let last = first;
    while (i < segments.length && (segments[i]?.part ?? false) === part) {
      const segment = segments[i];
      if (!segment) break;
      line += ` C${fmt(segment.c1x)},${fmt(segment.c1y)} ${fmt(segment.c2x)},${fmt(segment.c2y)} ${fmt(segment.x2)},${fmt(segment.y2)}`;
      last = segment;
      i += 1;
    }
    groups.push({
      line,
      fill: `${line} L${fmt(last.x2)},${fmt(baseline)} L${fmt(first.x1)},${fmt(baseline)} Z`,
      part,
    });
  }
  return groups;
}

export function bucketize(
  daily: readonly { date: string; salesPaise: number; orders: number }[],
  grain: "day" | "week" | "month",
  metric: "sales" | "orders" | "aov" | "platform" | "outlet",
): OverviewBucket[] {
  const present = new Set(daily.map((point) => point.date));
  if (grain === "day") {
    return daily.map((point) => ({
      label: point.date,
      value:
        metric === "orders"
          ? point.orders
          : metric === "aov"
            ? point.orders === 0
              ? 0
              : Math.round(point.salesPaise / point.orders) / 100
            : point.salesPaise / 100,
      start: point.date,
      end: point.date,
      part: false as const,
    }));
  }
  const buckets = new Map<string, { sales: number; orders: number; start: string; end: string }>();
  for (const point of daily) {
    const key = grain === "month" ? point.date.slice(0, 7) : mondayOf(point.date);
    const current = buckets.get(key) ?? {
      sales: 0,
      orders: 0,
      start: point.date,
      end: point.date,
    };
    current.sales += point.salesPaise;
    current.orders += point.orders;
    current.end = point.date;
    buckets.set(key, current);
  }
  return [...buckets.entries()].map(([key, bucket]) => ({
    label: bucket.start,
    value:
      metric === "orders"
        ? bucket.orders
        : metric === "aov"
          ? bucket.orders === 0
            ? 0
            : Math.round(bucket.sales / bucket.orders) / 100
          : bucket.sales / 100,
    start: bucket.start,
    end: bucket.end,
    part:
      grain === "month"
        ? isPartMonth(key, present)
          ? "month"
          : false
        : isPartWeek(key, present)
          ? "week"
          : false,
  }));
}
