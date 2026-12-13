/**
 * Y-axis domains for charts. Additive metrics (sales, orders) start at zero; a non-additive one
 * (average order value, a rate) is fitted to its own data with padding, so a line that moves
 * by a few rupees is not flattened against a zero baseline.
 */

export type AxisDomain = { min: number; max: number; ticks: number[] };

/** A round step (1, 2, 5 × a power of ten) at or above `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const mult of [1, 2, 5, 10]) {
    if (mult * pow >= raw * 0.999999) return mult * pow;
  }
  return 10 * pow;
}

function clean(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * A fitted "nice" domain: the data's min and max padded by `pad` of the spread (never to a
 * negative minimum when the data is not negative), snapped outward to round tick steps, with
 * about `intervals` gaps between ticks. Flat data gets a band around its value.
 */
export function fittedDomain(
  values: readonly number[],
  options: { intervals?: number; pad?: number } = {},
): AxisDomain {
  const intervals = options.intervals ?? 4;
  const pad = options.pad ?? 0.15;
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return { min: 0, max: 1, ticks: [0, 1] };
  const lo = Math.min(...finite);
  const hi = Math.max(...finite);
  const spread = hi - lo > 0 ? hi - lo : Math.max(Math.abs(hi) * 0.1, 1);
  let low = lo - (hi - lo > 0 ? spread * pad : spread);
  const high = hi + (hi - lo > 0 ? spread * pad : spread);
  if (lo >= 0 && low < 0) low = 0;
  const step = niceStep((high - low) / intervals);
  const min = clean(Math.floor(low / step + 1e-9) * step);
  const max = clean(Math.ceil(high / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let at = min; at <= max + step / 2; at += step) ticks.push(clean(at));
  return { min, max: max > min ? max : clean(min + step), ticks };
}

/** Zero-based domain for additive metrics: `max` rounded as the chart always has. */
export function zeroBasedDomain(max: number, intervals = 4): AxisDomain {
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => clean((max * i) / intervals));
  return { min: 0, max, ticks };
}

/** Headroom so the highest point and its label do not sit on the top gridline. */
export const ZERO_BASED_HEADROOM = 1.1;

/**
 * Step for a zero-based axis: `niceStep`, or 2.5 × a power of ten when that is closer and at
 * least 25 (so ₹25K steps are allowed, while small count axes keep whole steps of 1, 2 or 5).
 */
export function axisStep(raw: number): number {
  const nice = niceStep(raw);
  if (!(raw > 0) || !Number.isFinite(raw)) return nice;
  const quarter = 2.5 * 10 ** Math.floor(Math.log10(raw));
  if (quarter >= 25 && quarter >= raw * 0.999999 && quarter < nice) return quarter;
  return nice;
}

/**
 * Zero-based domain for Sales, Orders and stacked columns: 1-2-5 steps plus 2.5 (`axisStep`),
 * 4–6 gridlines, and a max of at least 1.1 × the data max. Picks the tightest
 * such max. The step is at least 1 so count and rupee labels stay exact.
 */
export function zeroBasedNiceDomain(dataMax: number): AxisDomain {
  const target = Math.max(0, dataMax) * ZERO_BASED_HEADROOM;
  if (!(target > 0) || !Number.isFinite(target)) {
    return { min: 0, max: 4, ticks: [0, 1, 2, 3, 4] };
  }
  let best: AxisDomain | null = null;
  for (let intervals = 3; intervals <= 5; intervals += 1) {
    const step = axisStep(Math.max(1, target / intervals));
    const max = clean(step * intervals);
    if (max < target) continue;
    const ticks = Array.from({ length: intervals + 1 }, (_, i) => clean(step * i));
    const candidate = { min: 0, max, ticks };
    if (
      !best ||
      max < best.max - 1e-9 ||
      (Math.abs(max - best.max) < 1e-9 && ticks.length > best.ticks.length)
    ) {
      best = candidate;
    }
  }
  return best ?? { min: 0, max: axisStep(target), ticks: [0, axisStep(target)] };
}

function trim(value: number, decimals: number): string {
  return String(Number.parseFloat(value.toFixed(decimals)));
}

/**
 * A rupee tick label that shows exactly the tick (no rounding two neighbours to the same text):
 * ₹420, ₹1.25K, ₹1.5L. `step` is the gap between ticks, which sets how many decimals it needs.
 */
export function rupeeTick(value: number, step: number): string {
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs === 0) return "₹0";
  if (abs >= 100_000) {
    const decimals = step % 100_000 === 0 ? 0 : step % 10_000 === 0 ? 1 : 2;
    return `${sign}₹${trim(abs / 100_000, decimals)}L`;
  }
  if (abs >= 1000) {
    const decimals = step % 1000 === 0 ? 0 : step % 100 === 0 ? 1 : 2;
    return `${sign}₹${trim(abs / 1000, decimals)}K`;
  }
  return `${sign}₹${trim(abs, step < 1 ? 2 : 0)}`;
}
