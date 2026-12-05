import { useLingui } from "@lingui/react/macro";
import { useEffect, useId, useRef, useState } from "react";
import { PlatformDot } from "../marks";
import type { NamedPlatform } from "./format";
import { formatNumber } from "./format";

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
 * across platforms. A y axis shows 0, the middle and the top; a missing bucket
 * leaves a gap and is named under the chart. Touch or hover shows the figures
 * of the nearest period. Colours come from the shared theme tokens.
 */
export function TrendChart({
  title,
  labels,
  lines,
  unit,
  kind = "bar",
  missingLabel,
  className = "",
  width = 640,
}: {
  title: string;
  labels: readonly string[];
  lines: readonly ChartLine[];
  unit: string;
  kind?: "bar" | "line" | "area";
  missingLabel: string;
  className?: string;
  /** Drawing width: a narrow chart is drawn narrow, so its text stays the same size. */
  width?: number;
}) {
  const { t } = useLingui();
  const gradient = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const height = 270;
  const pad = { top: 18, right: 16, bottom: 34, left: 90 };
  const known = lines.flatMap((line) =>
    line.values.filter((value): value is number => value != null),
  );
  const rawMin = Math.min(0, ...known);
  const top = known.length === 0 ? 1 : niceCeil(Math.max(...known, 0));
  const bottom = rawMin < 0 ? -niceCeil(-rawMin) : 0;
  const span = top - bottom || 1;
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const count = labels.length;
  const slot = count > 0 ? plotW / count : plotW;
  const y = (value: number) => pad.top + plotH - ((value - bottom) / span) * plotH;
  const x = (index: number) => pad.left + slot * index + slot / 2;
  const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
  const barWidth = Math.min(28, (slot * 0.62) / Math.max(1, lines.length));
  const missing = lines
    .map((line) => ({
      line,
      days: labels.filter((_, index) => line.values[index] == null),
    }))
    .filter((entry) => entry.days.length > 0);
  const named = lines.length > 1 || lines.some((line) => line.platform);
  const nameOf = (line: ChartLine) =>
    line.platform === "zomato" ? t`Zomato` : line.platform === "swiggy" ? t`Swiggy` : "";
  const moveTo = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || count === 0) return;
    const at = ((event.clientX - box.left) / box.width) * width;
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
  return (
    <figure className={`owner-card relative flex min-w-0 flex-col gap-2 ${className}`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-body font-medium">
        {title}
        {named ? (
          <span className="flex gap-3 font-normal">
            {lines.map((line) =>
              line.platform ? <PlatformDot key={line.id} platform={line.platform} /> : null,
            )}
          </span>
        ) : null}
      </figcaption>
      <svg
        ref={svgRef}
        role="img"
        aria-label={title}
        viewBox={`0 0 ${width} ${height}`}
        className="owner-chart h-auto w-full touch-pan-y"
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
              className={line.platform ? `owner-chart-${line.platform}` : ""}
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
            const tone = line.platform ? `owner-chart-${line.platform}` : "";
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
                    className={`owner-chart-bar ${tone}`}
                    style={{ "--i": index } as React.CSSProperties}
                    fill={`url(#${gradient}-${line.id})`}
                    opacity={tip == null || tip === index ? 1 : 0.55}
                  >
                    <title>
                      {`${nameOf(line)} ${labels[index]}: ${formatNumber(value, unit)}`.trim()}
                    </title>
                  </rect>
                ),
              );
            }
            const segments: Array<Array<readonly [number, number]>> = [];
            let run: Array<readonly [number, number]> = [];
            line.values.forEach((value, index) => {
              if (value == null) {
                if (run.length) segments.push(run);
                run = [];
              } else {
                run.push([x(index), y(value)] as const);
              }
            });
            if (run.length) segments.push(run);
            const base = y(Math.max(bottom, 0));
            return segments.map((segment) => {
              const path = smoothPath(segment);
              const [start] = segment;
              const end = segment[segment.length - 1];
              return (
                <g key={`${line.id}:${path}`}>
                  {kind === "area" && start && end && segment.length > 1 ? (
                    <path
                      d={`${path} L${end[0].toFixed(1)},${base.toFixed(1)} L${start[0].toFixed(1)},${base.toFixed(1)} Z`}
                      fill={`url(#${gradient}-${line.id})`}
                      className={`owner-chart-area ${tone}`}
                    />
                  ) : null}
                  <path d={path} className={`owner-chart-line ${tone}`} />
                </g>
              );
            });
          })}
        </g>
        {kind !== "bar" && tip != null
          ? lines.map((line) => {
              const value = line.values[tip];
              return value == null ? null : (
                <circle
                  key={line.id}
                  cx={x(tip)}
                  cy={y(value)}
                  r={4.5}
                  className={`owner-chart-dot ${line.platform ? `owner-chart-${line.platform}` : ""}`}
                />
              );
            })
          : null}
        {labelSlots(count, width > 500 ? 4 : 2).map((index) => (
          <text
            key={labels[index] ?? index}
            x={x(index)}
            y={height - 10}
            textAnchor="middle"
            className="owner-chart-tick"
          >
            {labels[index]}
          </text>
        ))}
      </svg>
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
          <dt>{labels[tip]}</dt>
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
