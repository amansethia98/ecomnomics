import { useLingui } from "@lingui/react/macro";
import type { Format } from "@number-flow/react";
import NumberFlow from "@number-flow/react";
import { useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { NamedPlatform } from "./format";
import { formatNumber } from "./format";
import { canAnimate } from "./motion";
import { toneClass, usePlatformName } from "./platforms";
import type { ScrubPointer } from "./scrub";
import {
  legendAnimated,
  legendValue,
  pointerKind,
  scrubFeedback,
  scrubHaptic,
  scrubKey,
  snapIndex,
} from "./scrub";

/** One fixed format per unit for the live legend figure, so a scrub never changes its shape. */
function flowFigure(value: number, unit: string): { value: number; format: Format } {
  if (unit === "paise")
    return {
      value: value / 100,
      format: {
        style: "currency",
        currency: "INR",
        currencyDisplay: "narrowSymbol",
        maximumFractionDigits: 0,
      },
    };
  if (unit === "pct")
    return {
      value: value / 100,
      format: { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 },
    };
  return { value, format: { maximumFractionDigits: 1 } };
}

/** Platforms named in a chart's legend before "+N more". */
const LEGEND_CAP = 4;

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The chart is drawn at the width it is shown at, one drawing unit to one screen
 * pixel, so its axis text is always its real 11–12px and never scaled down on a
 * phone. Until the box is measured (first paint, tests) the given width is used.
 */
export function useDrawWidth(fallback: number) {
  const box = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useIsoLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const read = () => {
      const width = Math.round(element.getBoundingClientRect().width);
      if (width > 0) setMeasured((current) => (current === width ? current : width));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return { box, width: measured ?? fallback, measured: measured != null };
}

/** A partial bucket: the running one ("so far") or one cut by the range ("part"). */
export type PartialMark = "so_far" | "part" | null;

export interface ChartLine {
  id: string;
  /** Set for a platform's own line: it is drawn in that platform's colour and named in the legend. */
  platform?: NamedPlatform;
  values: ReadonlyArray<number | null>;
}

/** A round number at or above `value`: 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= value) return step * power;
  }
  return 10 * power;
}

/** Which label slots to print: about `limit` of them, always including the newest. */
export function labelSlots(count: number, limit = 6): number[] {
  if (count <= 0) return [];
  const every = Math.max(1, Math.ceil(count / limit));
  const slots: number[] = [];
  for (let index = count - 1; index >= 0; index -= every) slots.unshift(index);
  return slots;
}

/** About how wide a 12px axis label is, when the page cannot measure it (tests). */
const CHAR_WIDTH = 6.8;
/** Space kept between two axis labels. */
const LABEL_GAP = 10;

let measureContext: CanvasRenderingContext2D | null | undefined;
/** The width of an axis label at its real size (12px Figtree). */
export function labelWidth(text: string): number {
  if (measureContext === undefined) {
    try {
      measureContext =
        typeof document === "undefined" ||
        typeof navigator === "undefined" ||
        /jsdom/i.test(navigator.userAgent)
          ? null
          : (document.createElement("canvas").getContext("2d") ?? null);
    } catch {
      measureContext = null;
    }
  }
  if (measureContext) {
    measureContext.font = '500 12px "Figtree Variable", Figtree, system-ui, sans-serif';
    return Math.ceil(measureContext.measureText(text).width);
  }
  return Math.ceil(text.length * CHAR_WIDTH);
}

export interface AxisLabel {
  index: number;
  x: number;
  anchor: "start" | "middle" | "end";
  /** Left and right edge of the drawn text. */
  left: number;
  right: number;
}

/**
 * Which period labels to print on the x axis, and where, so that no two ever
 * touch: the newest is always kept, then older ones walking back, each only if
 * it clears the last one kept by a gap. A label at an edge is anchored inward so
 * it stays inside the drawing. Works for any number of periods at any width.
 */
export function axisLabels(
  labels: readonly string[],
  centre: (index: number) => number,
  bounds: { left: number; right: number },
  measure: (text: string) => number = labelWidth,
): AxisLabel[] {
  const kept: AxisLabel[] = [];
  for (let index = labels.length - 1; index >= 0; index -= 1) {
    const width = measure(labels[index] ?? "");
    const x = centre(index);
    let left = x - width / 2;
    let anchor: AxisLabel["anchor"] = "middle";
    if (left + width > bounds.right) {
      anchor = "end";
      left = Math.min(bounds.right, x + width / 2) - width;
    }
    if (left < bounds.left) {
      anchor = "start";
      left = Math.max(bounds.left, x - width / 2);
    }
    const right = left + width;
    const textX = anchor === "middle" ? x : anchor === "end" ? right : left;
    const previous = kept[0];
    if (previous && right + LABEL_GAP > previous.left) continue;
    kept.unshift({ index, x: textX, anchor, left, right });
  }
  return kept;
}

/**
 * The words over part buckets ("so far · ₹4,20,000", "part month"), placed like the
 * axis labels so they never touch: with their figures if all fit, else the words
 * alone, else the newest ones that fit.
 */
export function partLabels(
  items: ReadonlyArray<{ index: number; full: string; word: string }>,
  centre: (index: number) => number,
  bounds: { left: number; right: number },
  measure: (text: string) => number = labelWidth,
): Array<AxisLabel & { text: string }> {
  const place = (texts: string[]) =>
    axisLabels(texts, (at) => centre(items[at]?.index ?? 0), bounds, measure).map((label) => ({
      ...label,
      text: texts[label.index] ?? "",
      index: items[label.index]?.index ?? 0,
    }));
  const full = place(items.map((item) => item.full));
  if (full.length === items.length) return full;
  return place(items.map((item) => item.word));
}

/** A smooth path through the points (monotone cubic, so it never overshoots a peak or dips below a trough). */
export function smoothPath(points: ReadonlyArray<readonly [number, number]>): string {
  const n = points.length;
  const first = points[0];
  if (!first) return "";
  if (n === 1) return `M${first[0].toFixed(1)},${first[1].toFixed(1)}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i] as readonly [number, number];
    const b = points[i + 1] as readonly [number, number];
    dx.push(b[0] - a[0]);
    slope.push((b[1] - a[1]) / (b[0] - a[0] || 1));
  }
  const tangent: number[] = [slope[0] ?? 0];
  for (let i = 1; i < n - 1; i += 1) {
    const before = slope[i - 1] ?? 0;
    const after = slope[i] ?? 0;
    tangent.push(before * after <= 0 ? 0 : (before + after) / 2);
  }
  tangent.push(slope[n - 2] ?? 0);
  for (let i = 0; i < n - 1; i += 1) {
    const m = slope[i] ?? 0;
    if (m === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = (tangent[i] ?? 0) / m;
    const b = (tangent[i + 1] ?? 0) / m;
    const size = a * a + b * b;
    if (size > 9) {
      const scale = 3 / Math.sqrt(size);
      tangent[i] = scale * a * m;
      tangent[i + 1] = scale * b * m;
    }
  }
  let path = `M${first[0].toFixed(1)},${first[1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i] as readonly [number, number];
    const b = points[i + 1] as readonly [number, number];
    const step = (dx[i] ?? 0) / 3;
    path += ` C${(a[0] + step).toFixed(1)},${(a[1] + step * (tangent[i] ?? 0)).toFixed(1)} ${(b[0] - step).toFixed(1)},${(b[1] - step * (tangent[i + 1] ?? 0)).toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)}`;
  }
  return path;
}

/**
 * One chart over the series buckets: smooth lines with a soft gradient area,
 * or rounded bars, with one line per platform when a figure cannot be added
 * across platforms (any number of platforms). A y axis shows 0, the middle and
 * the top; a missing bucket leaves a gap and is named under the chart. A part
 * bucket (the month so far, or a month the range cuts) is never drawn as a dip
 * on the line: it is joined by a faded dashed stroke, marked with an open dot,
 * and labelled. Touch or hover shows the figures of the nearest period.
 */
export function TrendChart({
  title,
  labels,
  lines,
  unit,
  kind = "bar",
  missingLabel,
  className = "",
  width: fallbackWidth = 640,
  partial,
  partialWords,
  shortLabels,
}: {
  title: string;
  labels: readonly string[];
  /** Short axis labels ("Nov", "23 Nov"); the full labels stay in the tooltip. */
  shortLabels?: readonly string[];
  lines: readonly ChartLine[];
  unit: string;
  kind?: "bar" | "line" | "area";
  missingLabel: string;
  className?: string;
  /** Width used before the chart is measured. */
  width?: number;
  /** Per bucket: "so_far" or "part" for a bucket that does not cover its whole period. */
  partial?: ReadonlyArray<PartialMark>;
  /** Words for a part bucket, e.g. "so far" and "part month". */
  partialWords?: { soFar: string; part: string };
}) {
  const { t } = useLingui();
  const nameOfPlatform = usePlatformName();
  const gradient = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const { box, width } = useDrawWidth(fallbackWidth);
  const narrow = width < 480;
  const height = narrow ? 220 : 270;
  // A part bucket (the month so far) is never put on the value scale next to whole
  // ones: it would only ever read as a dip. It gets a marker of its own instead.
  const hasWhole = labels.some((_, index) => !partial?.[index]);
  const offLine = (index: number) => Boolean(partial?.[index]) && hasWhole;
  const known = lines.flatMap((line) =>
    line.values.filter((value, index): value is number => value != null && !offLine(index)),
  );
  const rawMin = Math.min(0, ...known);
  const top = known.length === 0 ? 1 : niceCeil(Math.max(...known, 0));
  const bottom = rawMin < 0 ? -niceCeil(-rawMin) : 0;
  const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
  // Room on the left for the longest tick label at its real size, not a fixed guess.
  const longestTick = Math.max(...ticks.map((tick) => formatNumber(tick, unit).length));
  const pad = {
    top: partialWords && (partial ?? []).some(Boolean) ? 30 : 22,
    right: 14,
    bottom: 30,
    left: Math.max(36, Math.round(longestTick * 7) + 12),
  };
  const span = top - bottom || 1;
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const count = labels.length;
  const slot = count > 0 ? plotW / count : plotW;
  const y = (value: number) => pad.top + plotH - ((value - bottom) / span) * plotH;
  const x = (index: number) => pad.left + slot * index + slot / 2;
  const barWidth = Math.min(28, (slot * 0.62) / Math.max(1, lines.length));
  const isPart = (index: number) => Boolean(partial?.[index]);
  const partWord = (index: number) =>
    partial?.[index] === "so_far" ? partialWords?.soFar : partialWords?.part;
  const missing = lines
    .map((line) => ({
      line,
      days: labels.filter((_, index) => line.values[index] == null),
    }))
    .filter((entry) => entry.days.length > 0);
  const linePlatforms = lines.flatMap((line) => (line.platform ? [line.platform] : []));
  const named = lines.length > 1 || lines.some((line) => line.platform);
  const nameOf = (line: ChartLine) => (line.platform ? nameOfPlatform(line.platform) : "");
  const tone = (prefix: string, line: ChartLine) =>
    line.platform ? toneClass(prefix, line.platform, linePlatforms) : "";
  // Scrubbing: the crosshair follows the pointer one to one (a transform set in the next
  // frame, never through React), while the dots, label and legend snap to the nearest period.
  const reduced = Boolean(useReducedMotion());
  // The legend figure rolls only where motion is on; reduced motion swaps it at once.
  const rolls = !reduced && canAnimate();
  const crossRef = useRef<SVGGElement>(null);
  const frame = useRef(0);
  const lastIndex = useRef<number | null>(null);
  const [pulse, setPulse] = useState(0);
  const [releasing, setReleasing] = useState(false);
  const dotRefs = useRef<Array<SVGGElement | null>>([]);
  const lastAt = useRef(0);
  // Where the crosshair crosses a line: between two whole periods it follows the line;
  // next to a gap or a part period it holds the nearest period's figure.
  const lineY = (line: ChartLine, at: number): number | null => {
    const f = (at - pad.left - slot / 2) / slot;
    const i0 = Math.floor(f);
    const whole = (i: number) =>
      i >= 0 && i < count && line.values[i] != null && !offLine(i)
        ? (line.values[i] as number)
        : null;
    const a = whole(i0);
    const b = whole(i0 + 1);
    if (a != null && b != null) return y(a + (b - a) * (f - i0));
    const near = snapIndex(at, pad.left, slot, count);
    const value = near == null ? null : line.values[near];
    return value == null ? null : y(value);
  };
  const place = (at: number) => {
    const cross = crossRef.current;
    if (!cross) return;
    const clamped = Math.min(width - pad.right, Math.max(pad.left, at));
    lastAt.current = clamped;
    cross.style.transform = `translateX(${clamped.toFixed(2)}px)`;
    lines.forEach((line, index) => {
      const dot = dotRefs.current[index];
      if (!dot) return;
      const at = lineY(line, clamped);
      dot.style.opacity = at == null ? "0" : "1";
      if (at != null) dot.style.transform = `translateY(${at.toFixed(2)}px)`;
    });
  };
  const go = (next: number | null, at?: number, pointer: ScrubPointer = "fine") => {
    if (next != null) place(at ?? x(next));
    const haptic = pointer === "touch" ? scrubHaptic() : null;
    const feedback = scrubFeedback(lastIndex.current, next, {
      canVibrate: haptic != null,
      reducedMotion: reduced,
    });
    lastIndex.current = next;
    if (feedback === "vibrate") haptic?.();
    if (feedback === "pulse") setPulse((value) => value + 1);
    setHover(next);
  };
  const moveTo = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || count === 0) return;
    const clientX = event.clientX;
    const pointer = pointerKind(event.pointerType);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const at = ((clientX - rect.left) / rect.width) * width;
      go(snapIndex(at, pad.left, slot, count), at, pointer);
    });
  };
  const letGo = () => {
    cancelAnimationFrame(frame.current);
    // Turn the roll on first, then (next frame) return to the latest figure, so NumberFlow
    // does not apply the new value while `animated` is still off and snap.
    if (lastIndex.current == null) return;
    setReleasing(true);
    frame.current = requestAnimationFrame(() => {
      setReleasing(false);
      go(null);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = scrubKey(event.key, hover, count);
    if (next === undefined) return;
    event.preventDefault();
    go(next);
  };
  const tip = hover;
  const settled = (index: number) => !offLine(index);
  const shownLines = lines.slice(0, LEGEND_CAP);
  const legend = lines.filter((line) => line.platform);
  const heard =
    tip == null
      ? ""
      : `${labels[tip] ?? ""}${isPart(tip) && partWord(tip) ? ` (${partWord(tip)})` : ""}: ${lines
          .map((line) => `${nameOf(line) || t`Total`} ${formatNumber(line.values[tip], unit)}`)
          .join(", ")}`;
  return (
    <figure className={`owner-card relative flex min-w-0 flex-col gap-2 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-body font-medium">
        {title}
      </figcaption>
      <div className="owner-scrub-legend" data-testid="chart-legend">
        {shownLines.map((line) => {
          const value = legendValue(line.values, tip, settled);
          const figure = value == null ? null : flowFigure(value, unit);
          const shown = figure
            ? new Intl.NumberFormat("en-IN", figure.format).format(figure.value)
            : "—";
          return (
            <div key={line.id} className="owner-scrub-item" data-testid="scrub-legend-item">
              <span className="owner-scrub-name">
                <span
                  className={`owner-scrub-swatch ${tone("owner-chart", line)}`}
                  aria-hidden="true"
                />
                {nameOf(line) || t`Total`}
              </span>
              {figure && !rolls ? (
                <span className="owner-scrub-value" data-testid="scrub-value" data-value={shown}>
                  {shown}
                </span>
              ) : figure ? (
                <NumberFlow
                  className="owner-scrub-value"
                  data-testid="scrub-value"
                  data-value={shown}
                  value={figure.value}
                  format={figure.format}
                  locales="en-IN"
                  // Instant while a period is held; rolls back to the latest on release or reset.
                  animated={legendAnimated(tip, releasing, { reduced, canAnimate: rolls })}
                  // Quick enough to follow a scrub; one fixed format, so the shape never jumps.
                  transformTiming={{ duration: 220, easing: "ease-out" }}
                  spinTiming={{ duration: 220, easing: "ease-out" }}
                  opacityTiming={{ duration: 120, easing: "ease-out" }}
                />
              ) : (
                <span className="owner-scrub-value" data-testid="scrub-value" data-value="—">
                  —
                </span>
              )}
            </div>
          );
        })}
        {legend.length > LEGEND_CAP ? (
          <span
            className="text-body-sm owner-quiet self-end"
            title={legend.slice(LEGEND_CAP).map(nameOf).join(", ")}
            data-testid="legend-more"
          >
            {t`+${legend.length - LEGEND_CAP} more`}
          </span>
        ) : null}
      </div>
      <span className="sr-only" aria-live="polite" data-testid="chart-live">
        {heard}
      </span>
      <div
        ref={box}
        className="owner-chart-box min-w-0"
        tabIndex={0}
        role="slider"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, count - 1)}
        aria-valuenow={tip ?? Math.max(0, count - 1)}
        aria-valuetext={heard || labels[count - 1] || title}
        aria-label={t`${title}: use the left and right arrow keys to read each period`}
        onKeyDown={onKey}
        onBlur={letGo}
        data-testid="chart-scrub"
      >
        <svg
          ref={svgRef}
          role="img"
          aria-label={title}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="owner-chart block h-auto w-full touch-pan-y"
          data-draw-width={width}
          data-scrubbing={tip != null ? "true" : undefined}
          onPointerMove={moveTo}
          onPointerDown={moveTo}
          onPointerUp={(event) => {
            if (event.pointerType !== "mouse") letGo();
          }}
          onPointerLeave={letGo}
          onPointerCancel={letGo}
        >
          <defs>
            {/* The line and area are revealed left to right: a clip rectangle that scales in (transform only). */}
            <clipPath id={`${gradient}-reveal`}>
              <rect className="owner-chart-reveal" x={0} y={0} width={width} height={height} />
            </clipPath>
            {lines.map((line) => (
              <linearGradient
                key={line.id}
                id={`${gradient}-${line.id}`}
                x1="0"
                x2="0"
                y1="0"
                y2="1"
                className={tone("owner-chart", line)}
              >
                <stop
                  offset="0%"
                  className="owner-chart-area-stop"
                  stopOpacity={kind === "bar" ? 0.95 : 0.3}
                />
                <stop
                  offset="100%"
                  className="owner-chart-area-stop"
                  stopOpacity={kind === "bar" ? 0.55 : 0}
                />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((tick) => (
            <g key={tick} data-tick={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y(tick)}
                y2={y(tick)}
                className={tick === 0 ? "owner-chart-axis" : "owner-chart-grid"}
              />
              <text x={pad.left - 8} y={y(tick) + 4} textAnchor="end" className="owner-chart-tick">
                {formatNumber(tick, unit)}
              </text>
            </g>
          ))}
          <g clipPath={kind === "bar" ? undefined : `url(#${gradient}-reveal)`}>
            {lines.map((line, lineIndex) => {
              const lineTone = tone("owner-chart", line);
              if (kind === "bar") {
                return line.values.map((value, index) =>
                  value == null || offLine(index) ? null : (
                    <rect
                      key={`${line.id}:${labels[index] ?? index}`}
                      x={
                        pad.left +
                        slot * index +
                        (slot - barWidth * lines.length) / 2 +
                        barWidth * lineIndex
                      }
                      width={barWidth}
                      y={Math.min(y(value), y(0))}
                      height={Math.max(1, Math.abs(y(0) - y(value)))}
                      rx={Math.min(6, barWidth / 2)}
                      className={`owner-chart-bar ${lineTone} ${isPart(index) ? "owner-chart-bar-part" : ""}`}
                      data-part={partial?.[index] ?? undefined}
                      style={{ "--i": index } as React.CSSProperties}
                      fill={`url(#${gradient}-${line.id})`}
                      opacity={tip == null || tip === index ? 1 : 0.55}
                    >
                      <title>
                        {`${nameOf(line)} ${labels[index]}: ${formatNumber(value, unit)}${isPart(index) ? ` (${partWord(index) ?? ""})` : ""}`.trim()}
                      </title>
                    </rect>
                  ),
                );
              }
              // Whole buckets make the line; a part bucket is never on it (it would read as a dip).
              const segments: Array<Array<readonly [number, number]>> = [];
              let run: Array<readonly [number, number]> = [];
              line.values.forEach((value, index) => {
                if (value == null || offLine(index)) {
                  if (run.length) segments.push(run);
                  run = [];
                } else {
                  run.push([x(index), y(value)] as const);
                }
              });
              if (run.length) segments.push(run);
              const base = y(Math.max(bottom, 0));
              return (
                <g key={line.id}>
                  {segments.map((segment) => {
                    const path = smoothPath(segment);
                    const [start] = segment;
                    const end = segment[segment.length - 1];
                    return (
                      <g key={`${line.id}:${path}`}>
                        {kind === "area" && start && end && segment.length > 1 ? (
                          <path
                            d={`${path} L${end[0].toFixed(1)},${base.toFixed(1)} L${start[0].toFixed(1)},${base.toFixed(1)} Z`}
                            fill={`url(#${gradient}-${line.id})`}
                            className={`owner-chart-area ${lineTone}`}
                          />
                        ) : null}
                        <path d={path} className={`owner-chart-line ${lineTone}`} />
                        {segment.length === 1 && start ? (
                          <circle
                            cx={start[0]}
                            cy={start[1]}
                            r={3}
                            className={`owner-chart-dot ${lineTone}`}
                          />
                        ) : null}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>
          {/*
            A part bucket (the month so far, or one the range cuts) gets its own marker off the
            line: a faint dashed guide through its slot, under its word and (one line) its figure
            so far. It is never drawn as a point on the line, so it can never look like a dip.
          */}
          {(partial ?? []).map((mark, index) =>
            mark && offLine(index) ? (
              <g
                key={`part:${labels[index] ?? index}`}
                data-part={mark}
                data-testid="chart-part-marker"
                className="owner-chart-part"
              >
                <line
                  x1={x(index)}
                  x2={x(index)}
                  y1={pad.top}
                  y2={pad.top + plotH}
                  className="owner-chart-part-guide"
                  data-active={tip === index || undefined}
                />
              </g>
            ) : null,
          )}
          {/* One word per part bucket, at the top of the plot so it never sits on a line. */}
          {partialWords
            ? partLabels(
                (partial ?? []).flatMap((mark, index) => {
                  if (!mark) return [];
                  const word = mark === "so_far" ? partialWords.soFar : partialWords.part;
                  const value = lines[0]?.values[index];
                  const full =
                    offLine(index) && lines.length === 1 && value != null
                      ? `${word} · ${formatNumber(value, unit)}`
                      : word;
                  return [{ index, full, word }];
                }),
                x,
                // Inside the plot's width, clear of the value labels on the left.
                { left: pad.left, right: width - 2 },
              ).map((label) => (
                <text
                  key={`part-label:${labels[label.index] ?? label.index}`}
                  x={label.x}
                  y={pad.top - 12}
                  textAnchor={label.anchor}
                  className="owner-chart-tick owner-chart-part-label"
                  data-testid="chart-part-label"
                >
                  {label.text}
                </text>
              ))
            : null}
          {kind !== "bar" && tip != null && !offLine(tip)
            ? lines.map((line) => {
                const value = line.values[tip];
                return value == null ? null : (
                  <circle
                    key={line.id}
                    cx={x(tip)}
                    cy={y(value)}
                    r={4.5}
                    className={`owner-chart-dot ${tone("owner-chart", line)}`}
                  />
                );
              })
            : null}
          {axisLabels(shortLabels ?? labels, x, { left: 2, right: width - 2 }).map((label) => (
            <text
              key={labels[label.index] ?? label.index}
              x={label.x}
              y={height - 9}
              textAnchor={label.anchor}
              className="owner-chart-tick"
              data-testid="chart-x-label"
            >
              {(shortLabels ?? labels)[label.index]}
            </text>
          ))}
          <g
            ref={crossRef}
            className="owner-scrub-cross"
            data-on={tip != null ? "true" : "false"}
            data-testid="chart-crosshair"
          >
            <line x1={0} x2={0} y1={pad.top} y2={pad.top + plotH} className="owner-chart-cursor" />
            {tip != null ? (
              <text
                x={0}
                y={11}
                textAnchor={
                  x(tip) < pad.left + 40
                    ? "start"
                    : x(tip) > width - pad.right - 40
                      ? "end"
                      : "middle"
                }
                className="owner-chart-tick owner-scrub-label"
                data-testid="chart-scrub-label"
              >
                {(shortLabels ?? labels)[tip]}
              </text>
            ) : null}
            {kind !== "bar" ? (
              <g
                className="owner-scrub-dots"
                data-pulse={pulse > 0 ? "true" : undefined}
                data-testid="chart-scrub-dots"
              >
                {lines.map((line, index) => {
                  const at = tip == null ? null : lineY(line, lastAt.current);
                  return (
                    <g
                      key={line.id}
                      ref={(element) => {
                        dotRefs.current[index] = element;
                      }}
                      style={{
                        opacity: tip == null || at == null ? 0 : 1,
                        transform: at == null ? undefined : `translateY(${at.toFixed(2)}px)`,
                      }}
                    >
                      <circle
                        key={pulse}
                        cx={0}
                        cy={0}
                        r={4}
                        className={`owner-scrub-dot ${tone("owner-chart", line)}`}
                        data-testid={tip == null ? undefined : "chart-scrub-dot"}
                      />
                    </g>
                  );
                })}
              </g>
            ) : null}
          </g>
          {tip != null && kind === "bar" ? (
            <g
              key={pulse}
              className="owner-scrub-dots"
              data-pulse={pulse > 0 ? "true" : undefined}
              data-testid="chart-scrub-dots"
            >
              {lines.map((line, lineIndex) => {
                const value = line.values[tip];
                if (value == null) return null;
                const cx =
                  kind === "bar"
                    ? pad.left +
                      slot * tip +
                      (slot - barWidth * lines.length) / 2 +
                      barWidth * lineIndex +
                      barWidth / 2
                    : x(tip);
                return (
                  <circle
                    key={line.id}
                    cx={cx}
                    cy={y(value)}
                    r={4}
                    className={`owner-scrub-dot ${tone("owner-chart", line)}`}
                    data-testid="chart-scrub-dot"
                  />
                );
              })}
            </g>
          ) : null}
        </svg>
      </div>
      {missing.length > 0 ? (
        <p className="text-body-sm text-muted-foreground" data-testid="chart-missing">
          {missingLabel}:{" "}
          {missing
            .map(
              ({ line, days }) =>
                `${named && line.platform ? `${nameOf(line)} ` : ""}${days.join(", ")}`,
            )
            .join(" · ")}
        </p>
      ) : null}
    </figure>
  );
}
