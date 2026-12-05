import { useLingui } from "@lingui/react/macro";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { PlatformDot } from "../marks";
import type { NamedPlatform } from "./format";
import { formatNumber } from "./format";
import { toneClass, usePlatformName } from "./platforms";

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
}: {
  title: string;
  labels: readonly string[];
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
  const known = lines.flatMap((line) =>
    line.values.filter((value): value is number => value != null),
  );
  const rawMin = Math.min(0, ...known);
  const top = known.length === 0 ? 1 : niceCeil(Math.max(...known, 0));
  const bottom = rawMin < 0 ? -niceCeil(-rawMin) : 0;
  const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
  // Room on the left for the longest tick label at its real size, not a fixed guess.
  const longestTick = Math.max(...ticks.map((tick) => formatNumber(tick, unit).length));
  const pad = {
    top: 22,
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
  const moveTo = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || count === 0) return;
    const at = ((event.clientX - rect.left) / rect.width) * width;
    setHover(Math.min(count - 1, Math.max(0, Math.floor((at - pad.left) / slot))));
  };
  const tip = hover == null ? null : hover;
  // A finger lifts as soon as the tap ends, so the tooltip stays until a tap lands elsewhere.
  useEffect(() => {
    if (hover == null) return;
    const away = (event: PointerEvent) => {
      if (!svgRef.current?.contains(event.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [hover]);
  const legend = lines.filter((line) => line.platform);
  return (
    <figure className={`owner-card relative flex min-w-0 flex-col gap-2 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-body font-medium">
        {title}
        {named && legend.length > 0 ? (
          <span
            className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 font-normal"
            data-testid="chart-legend"
          >
            {legend
              .slice(0, LEGEND_CAP)
              .map((line) =>
                line.platform ? (
                  <PlatformDot key={line.id} platform={line.platform} platforms={linePlatforms} />
                ) : null,
              )}
            {legend.length > LEGEND_CAP ? (
              <span
                className="text-body-sm owner-quiet"
                title={legend.slice(LEGEND_CAP).map(nameOf).join(", ")}
                data-testid="legend-more"
              >
                {t`+${legend.length - LEGEND_CAP} more`}
              </span>
            ) : null}
          </span>
        ) : null}
      </figcaption>
      <div ref={box} className="owner-chart-box min-w-0">
        <svg
          ref={svgRef}
          role="img"
          aria-label={title}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="owner-chart block h-auto w-full touch-pan-y"
          data-draw-width={width}
          onPointerMove={moveTo}
          onPointerDown={moveTo}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setHover(null);
          }}
          onPointerCancel={() => setHover(null)}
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
          {tip != null ? (
            <line
              x1={x(tip)}
              x2={x(tip)}
              y1={pad.top}
              y2={pad.top + plotH}
              className="owner-chart-cursor"
            />
          ) : null}
          <g clipPath={kind === "bar" ? undefined : `url(#${gradient}-reveal)`}>
            {lines.map((line, lineIndex) => {
              const lineTone = tone("owner-chart", line);
              if (kind === "bar") {
                return line.values.map((value, index) =>
                  value == null ? null : (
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
              // Whole buckets make the solid line; a part bucket is left out of it.
              const segments: Array<Array<readonly [number, number]>> = [];
              let run: Array<readonly [number, number]> = [];
              line.values.forEach((value, index) => {
                if (value == null || isPart(index)) {
                  if (run.length) segments.push(run);
                  run = [];
                } else {
                  run.push([x(index), y(value)] as const);
                }
              });
              if (run.length) segments.push(run);
              const base = y(Math.max(bottom, 0));
              // Each part bucket is joined to its whole neighbour by a faded dashed stroke.
              const partLinks = line.values.flatMap((value, index) => {
                if (value == null || !isPart(index)) return [];
                const neighbour = [index - 1, index + 1].find(
                  (other) => line.values[other] != null && !isPart(other),
                );
                const end = [x(index), y(value)] as const;
                if (neighbour == null) return [{ index, from: end, to: end }];
                const from = [x(neighbour), y(line.values[neighbour] as number)] as const;
                return [{ index, from, to: end }];
              });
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
                      </g>
                    );
                  })}
                  {partLinks.map((link) => (
                    <g key={`part:${link.index}`} data-part={partial?.[link.index] ?? undefined}>
                      <line
                        x1={link.from[0]}
                        y1={link.from[1]}
                        x2={link.to[0]}
                        y2={link.to[1]}
                        className={`owner-chart-line owner-chart-line-part ${lineTone}`}
                      />
                      <circle
                        cx={link.to[0]}
                        cy={link.to[1]}
                        r={3.5}
                        className={`owner-chart-dot owner-chart-dot-part ${lineTone}`}
                      />
                    </g>
                  ))}
                </g>
              );
            })}
          </g>
          {/* One label per part bucket, at the top of the plot so it never sits on a line. */}
          {partialWords
            ? (partial ?? []).map((mark, index) =>
                mark ? (
                  <text
                    key={`part-label:${index}`}
                    x={Math.min(width - pad.right, Math.max(pad.left, x(index)))}
                    y={pad.top - 8}
                    textAnchor={index === count - 1 ? "end" : index === 0 ? "start" : "middle"}
                    className="owner-chart-tick owner-chart-part-label"
                    data-testid="chart-part-label"
                  >
                    {mark === "so_far" ? partialWords.soFar : partialWords.part}
                  </text>
                ) : null,
              )
            : null}
          {kind !== "bar" && tip != null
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
          {labelSlots(count, Math.max(2, Math.floor(plotW / 84))).map((index) => (
            <text
              key={labels[index] ?? index}
              x={x(index)}
              y={height - 9}
              textAnchor={index === count - 1 && count > 1 ? "end" : "middle"}
              className="owner-chart-tick"
              data-testid="chart-x-label"
            >
              {labels[index]}
            </text>
          ))}
        </svg>
      </div>
      {tip != null ? (
        <dl
          className="owner-chart-tip"
          style={{
            // Kept inside the chart's edges so it is never cut off on a narrow screen.
            left: `clamp(5rem, ${(x(tip) / width) * 100}%, calc(100% - 5rem))`,
            top: "3rem",
          }}
          data-testid="chart-tip"
        >
          <dt>
            {labels[tip]}
            {isPart(tip) && partWord(tip) ? ` · ${partWord(tip)}` : ""}
          </dt>
          {lines.map((line) => (
            <dd key={line.id}>
              {nameOf(line) ? `${nameOf(line)} ` : ""}
              {line.values[tip] == null ? "—" : formatNumber(line.values[tip], unit)}
            </dd>
          ))}
        </dl>
      ) : null}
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
