function fmt(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** Trends path helpers. Curves use monotone-X (Steffen / d3 curveMonotoneX); control y is clamped to the baseline. */

export type OverviewBucket = {
  label: string;
  value: number;
  /** Inclusive first and last day in this bucket. */
  start: string;
  end: string;
  part: false | "week" | "month";
  /** A calendar day with no stored data: the line breaks here and the axis says "no data". */
  missing?: boolean;
  /** Charges metrics: any day in the bucket is estimated (dashed into it, hollow dot). */
  estimated?: boolean;
  /** Charges metrics: estimated days and days with figures in the bucket. */
  estimatedDays?: number;
  days?: number;
  /** Per-app metrics: calendar days the bucket covers in the window (days ≤ slots). */
  slots?: number;
};

type ChargePointFlags = { missing?: boolean; estimated?: boolean };

/** A per-app bucket's value: ₹ for "charges", a plain sum for "count", else a share; NaN when there is none. */
function chargeValue(metric: string, num: number, den: number): number {
  if (
    metric === "charges" ||
    metric === "discounts" ||
    metric === "ad_spend" ||
    metric === "ad_sales"
  )
    return num / 100;
  if (metric === "ad_orders") return num;
  // Return on Ads: ad sales over ad spend, a plain ratio (×). No spend: no figure, never ∞.
  if (metric === "ad_return") return den > 0 ? num / den : Number.NaN;
  if (metric === "count") return num;
  // Discount per order in ₹: paise over orders.
  if (metric === "discount_avg") return den > 0 ? num / den / 100 : Number.NaN;
  return den > 0 ? (num / den) * 100 : Number.NaN;
}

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
): { line: string; fill: string } {
  const segments = areaSegments(xs, ys, baseline);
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

function sign(value: number): number {
  return value < 0 ? -1 : 1;
}

/**
 * Tangent at (x1, y1) given the previous and next points.
 * Steffen 1990, the same formula as d3-shape curveMonotoneX.
 */
function slope3(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): number {
  const h0 = x1 - x0;
  const h1 = x2 - x1;
  const s0 = (y1 - y0) / (h0 || (h1 < 0 ? -0 : 0));
  const s1 = (y2 - y1) / (h1 || (h0 < 0 ? -0 : 0));
  const p = (s0 * h1 + s1 * h0) / (h0 + h1);
  return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
}

/** End tangent when there is no neighbouring point on that side. */
function slope2(x0: number, y0: number, x1: number, y1: number, t: number): number {
  const h = x1 - x0;
  return h ? ((3 * (y1 - y0)) / h - t) / 2 : t;
}

function controlsFor(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  t0: number,
  t1: number,
  baseline: number,
): { c1x: number; c1y: number; c2x: number; c2y: number } {
  const dx = (x1 - x0) / 3;
  return {
    c1x: x0 + dx,
    c1y: Math.min(y0 + dx * t0, baseline),
    c2x: x1 - dx,
    c2y: Math.min(y1 - dx * t1, baseline),
  };
}

/** Cubic y at t in [0, 1] for a path segment, used to prove the curve does not overshoot. */
export function sampleCubicY(segment: AreaSegment, t: number): number {
  const u = 1 - t;
  return (
    u * u * u * segment.y1 +
    3 * u * u * t * segment.c1y +
    3 * u * t * t * segment.c2y +
    t * t * t * segment.y2
  );
}

/**
 * One cubic per consecutive pair, monotone-X (Fritsch–Carlson / d3 curveMonotoneX).
 * The curve between two points stays within those points' min/max; control y is clamped to the baseline.
 * Replaces the earlier Catmull-Rom tension 0.18 (Engineer's QC decision).
 */
export function areaSegments(
  xs: number[],
  ys: number[],
  baseline: number,
  part: readonly boolean[] = [],
): AreaSegment[] {
  const points = xs.map((x, i) => ({ x, y: ys[i] ?? baseline }));
  const n = points.length;
  if (n < 2) return [];
  const tangents = new Array<number>(n).fill(0);
  if (n === 2) {
    const h = (points[1]?.x ?? 0) - (points[0]?.x ?? 0);
    const s = h ? ((points[1]?.y ?? 0) - (points[0]?.y ?? 0)) / h : 0;
    tangents[0] = s;
    tangents[1] = s;
  } else {
    for (let i = 1; i < n - 1; i++) {
      const prev = points[i - 1];
      const cur = points[i];
      const next = points[i + 1];
      if (!prev || !cur || !next) continue;
      tangents[i] = slope3(prev.x, prev.y, cur.x, cur.y, next.x, next.y);
    }
    const first = points[0];
    const second = points[1];
    const last = points[n - 1];
    const before = points[n - 2];
    if (first && second)
      tangents[0] = slope2(first.x, first.y, second.x, second.y, tangents[1] ?? 0);
    if (before && last)
      tangents[n - 1] = slope2(before.x, before.y, last.x, last.y, tangents[n - 2] ?? 0);
  }
  const segments: AreaSegment[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2) continue;
    let { c1x, c1y, c2x, c2y } = controlsFor(
      p1.x,
      p1.y,
      p2.x,
      p2.y,
      tangents[i] ?? 0,
      tangents[i + 1] ?? 0,
      baseline,
    );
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
  metric:
    | "sales"
    | "orders"
    | "aov"
    | "platform"
    | "outlet"
    | "charges"
    | "charges_pct"
    | "commission_pct"
    | "count"
    | "complaints_pct"
    | "discounts"
    | "discount_per100"
    | "discount_orders_pct"
    | "discount_avg"
    | "ad_spend"
    | "ad_sales"
    | "ad_orders"
    | "ad_return",
): OverviewBucket[] {
  const present = new Set(daily.map((point) => point.date));
  if (
    metric === "charges" ||
    metric === "charges_pct" ||
    metric === "commission_pct" ||
    metric === "count" ||
    metric === "complaints_pct" ||
    metric === "discounts" ||
    metric === "discount_per100" ||
    metric === "discount_orders_pct" ||
    metric === "discount_avg" ||
    metric === "ad_spend" ||
    metric === "ad_sales" ||
    metric === "ad_orders" ||
    metric === "ad_return"
  ) {
    // Charges: salesPaise carries the part, orders the order value (paise). A share is rebuilt
    // from the summed parts of the bucket, never averaged.
    const groups = new Map<
      string,
      {
        num: number;
        den: number;
        start: string;
        end: string;
        days: number;
        est: number;
        slots: number;
      }
    >();
    for (const point of daily) {
      const flags = point as ChargePointFlags;
      const key =
        grain === "day"
          ? point.date
          : grain === "month"
            ? point.date.slice(0, 7)
            : mondayOf(point.date);
      const group = groups.get(key) ?? {
        num: 0,
        den: 0,
        start: point.date,
        end: point.date,
        days: 0,
        est: 0,
        slots: 0,
      };
      group.end = point.date;
      group.slots += 1;
      if (!flags.missing) {
        group.num += point.salesPaise;
        group.den += point.orders;
        group.days += 1;
        if (flags.estimated) group.est += 1;
      }
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, group]) => {
      const value = group.days > 0 ? chargeValue(metric, group.num, group.den) : Number.NaN;
      return {
        label: group.start,
        value,
        start: group.start,
        end: group.end,
        part:
          grain === "day"
            ? (false as const)
            : grain === "month"
              ? isPartMonth(key, present)
                ? ("month" as const)
                : false
              : isPartWeek(key, present)
                ? ("week" as const)
                : false,
        missing: !Number.isFinite(value),
        estimated: group.est > 0,
        estimatedDays: group.est,
        days: group.days,
        slots: group.slots,
      };
    });
  }
  if (grain === "day") {
    return daily.map((point) => ({
      missing: (point as { missing?: boolean }).missing === true,
      label: point.date,
      // A missing day has no value: it is a gap, left out of the y axis, and reads "No data".
      value: (point as { missing?: boolean }).missing
        ? Number.NaN
        : metric === "orders"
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

export type PlotPoint = { x: number; y: number; part: boolean };

/**
 * Points for one line. A line never has more points than the x axis has slots: when the
 * buckets and the slots differ in length (a last-period window shorter or longer than the
 * current one) only the first min(lengths) are plotted. Nothing falls back to x = 0.
 */
export function alignedPoints(
  buckets: readonly { value: number; part: false | "week" | "month" }[],
  xs: readonly number[],
  yOf: (value: number) => number,
): PlotPoint[] {
  const count = Math.min(buckets.length, xs.length);
  const out: PlotPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const bucket = buckets[index];
    const x = xs[index];
    if (!bucket || x === undefined) continue;
    out.push({ x, y: yOf(bucket.value), part: bucket.part !== false });
  }
  return out;
}

/**
 * Where a drawn line is at x: the same monotone cubic that is painted, so a hover dot sits on
 * the line and not on the straight chord between two points. x is linear along a segment (the
 * x controls sit at thirds), so t follows directly from x. Null outside the line.
 */
export function curveYAt(
  points: readonly { x: number; y: number }[],
  segments: readonly AreaSegment[],
  x: number,
): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  if (points.length === 1) return first.y;
  if (x < first.x - 0.001 || x > last.x + 0.001) return null;
  for (const segment of segments) {
    if (x <= segment.x2 + 0.001) {
      const span = segment.x2 - segment.x1;
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, (x - segment.x1) / span));
      return sampleCubicY(segment, t);
    }
  }
  return last.y;
}
