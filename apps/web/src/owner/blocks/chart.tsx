import { formatNumber } from "./format";

/**
 * One line or bar chart over the series buckets. Missing buckets leave a gap
 * and are named under the chart.
 */
export function TrendChart({
  title,
  labels,
  values,
  unit,
  kind = "bar",
  missingLabel,
}: {
  title: string;
  labels: readonly string[];
  values: ReadonlyArray<number | null>;
  unit: string;
  kind?: "bar" | "line";
  missingLabel: string;
}) {
  const width = 640;
  const height = 220;
  const pad = { top: 16, right: 12, bottom: 32, left: 64 };
  const known = values.filter((value): value is number => value != null);
  const max = Math.max(0, ...known);
  const min = Math.min(0, ...known);
  const span = max - min || 1;
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const slot = values.length > 0 ? plotW / values.length : plotW;
  const y = (value: number) => pad.top + plotH - ((value - min) / span) * plotH;
  const missing = labels.filter((_, index) => values[index] == null);
  const every = Math.max(1, Math.ceil(values.length / 7));
  const linePoints = values.map((value, index) =>
    value == null
      ? null
      : `${(pad.left + slot * index + slot / 2).toFixed(1)},${y(value).toFixed(1)}`,
  );
  const lineSegments: string[][] = [];
  let run: string[] = [];
  for (const point of linePoints) {
    if (point == null) {
      if (run.length) lineSegments.push(run);
      run = [];
    } else run.push(point);
  }
  if (run.length) lineSegments.push(run);
  return (
    <figure className="owner-card flex min-w-0 flex-col gap-2">
      <figcaption className="text-body-sm font-medium">{title}</figcaption>
      <svg
        role="img"
        aria-label={title}
        viewBox={`0 0 ${width} ${height}`}
        className="owner-chart h-auto w-full"
      >
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={y(0)}
          y2={y(0)}
          className="owner-chart-axis"
        />
        <text x={pad.left - 6} y={y(max) + 4} textAnchor="end" className="owner-chart-tick">
          {formatNumber(max, unit)}
        </text>
        {min < 0 ? (
          <text x={pad.left - 6} y={y(min) + 4} textAnchor="end" className="owner-chart-tick">
            {formatNumber(min, unit)}
          </text>
        ) : null}
        {kind === "bar"
          ? values.map((value, index) =>
              value == null ? null : (
                <rect
                  key={labels[index] ?? index}
                  x={pad.left + slot * index + slot * 0.15}
                  width={slot * 0.7}
                  y={Math.min(y(value), y(0))}
                  height={Math.max(1, Math.abs(y(0) - y(value)))}
                  className="owner-chart-bar"
                >
                  <title>{`${labels[index]}: ${formatNumber(value, unit)}`}</title>
                </rect>
              ),
            )
          : lineSegments.map((segment) => (
              <polyline
                key={segment.join(" ")}
                points={segment.join(" ")}
                fill="none"
                className="owner-chart-line"
              />
            ))}
        {labels.map((label, index) =>
          index % every === 0 ? (
            <text
              key={label}
              x={pad.left + slot * index + slot / 2}
              y={height - 10}
              textAnchor="middle"
              className="owner-chart-tick"
            >
              {label}
            </text>
          ) : null,
        )}
      </svg>
      {missing.length > 0 ? (
        <p className="text-body-sm text-muted-foreground" data-testid="chart-missing">
          {missingLabel}: {missing.join(", ")}
        </p>
      ) : null}
    </figure>
  );
}
