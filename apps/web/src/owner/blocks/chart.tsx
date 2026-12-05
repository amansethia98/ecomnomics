import { useLingui } from "@lingui/react/macro";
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

/**
 * One line or bar chart over the series buckets, with one line per platform
 * when a figure cannot be added across platforms. A y axis shows 0, the middle
 * and the top; a missing bucket leaves a gap and is named under the chart.
 */
export function TrendChart({
  title,
  labels,
  lines,
  unit,
  kind = "bar",
  missingLabel,
}: {
  title: string;
  labels: readonly string[];
  lines: readonly ChartLine[];
  unit: string;
  kind?: "bar" | "line";
  missingLabel: string;
}) {
  const { t } = useLingui();
  const width = 640;
  const height = 230;
  const pad = { top: 14, right: 12, bottom: 30, left: 64 };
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
  const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
  const barWidth = (slot * 0.7) / Math.max(1, lines.length);
  const missing = lines
    .map((line) => ({
      line,
      days: labels.filter((_, index) => line.values[index] == null),
    }))
    .filter((entry) => entry.days.length > 0);
  const named = lines.length > 1 || lines.some((line) => line.platform);
  const nameOf = (line: ChartLine) =>
    line.platform === "zomato" ? t`Zomato` : line.platform === "swiggy" ? t`Swiggy` : "";
  return (
    <figure className="owner-card flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-body-sm font-medium">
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
        role="img"
        aria-label={title}
        viewBox={`0 0 ${width} ${height}`}
        className="owner-chart h-auto w-full"
      >
        {ticks.map((tick) => (
          <g key={tick} data-tick={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              className={tick === 0 ? "owner-chart-axis" : "owner-chart-grid"}
            />
            <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" className="owner-chart-tick">
              {formatNumber(tick, unit)}
            </text>
          </g>
        ))}
        {lines.map((line, lineIndex) => {
          const tone = line.platform ? `owner-chart-${line.platform}` : "";
          if (kind === "bar") {
            return line.values.map((value, index) =>
              value == null ? null : (
                <rect
                  key={`${line.id}:${labels[index] ?? index}`}
                  x={pad.left + slot * index + slot * 0.15 + barWidth * lineIndex}
                  width={barWidth}
                  y={Math.min(y(value), y(0))}
                  height={Math.max(1, Math.abs(y(0) - y(value)))}
                  className={`owner-chart-bar ${tone}`}
                >
                  <title>
                    {`${nameOf(line)} ${labels[index]}: ${formatNumber(value, unit)}`.trim()}
                  </title>
                </rect>
              ),
            );
          }
          const segments: string[][] = [];
          let run: string[] = [];
          line.values.forEach((value, index) => {
            if (value == null) {
              if (run.length) segments.push(run);
              run = [];
            } else {
              run.push(`${(pad.left + slot * index + slot / 2).toFixed(1)},${y(value).toFixed(1)}`);
            }
          });
          if (run.length) segments.push(run);
          return segments.map((segment) => (
            <polyline
              key={`${line.id}:${segment.join(" ")}`}
              points={segment.join(" ")}
              fill="none"
              className={`owner-chart-line ${tone}`}
            />
          ));
        })}
        {labelSlots(count).map((index) => (
          <text
            key={labels[index] ?? index}
            x={pad.left + slot * index + slot / 2}
            y={height - 10}
            textAnchor="middle"
            className="owner-chart-tick"
          >
            {labels[index]}
          </text>
        ))}
      </svg>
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
