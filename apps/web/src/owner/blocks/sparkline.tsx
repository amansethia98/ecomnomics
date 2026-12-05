/** The fewest periods a trend line is drawn for. */
export const MIN_POINTS = 4;

/** Tiny trend line. A missing point leaves a gap; it is never drawn as zero. */
export function Sparkline({
  points,
  width = 96,
  height = 24,
  label,
}: {
  points: ReadonlyArray<number | null>;
  width?: number;
  height?: number;
  label: string;
}) {
  // Fewer than four points is not a trend worth drawing: hide it.
  if (points.length < MIN_POINTS) return null;
  const known = points.filter((value): value is number => value != null);
  // Fewer than two figures is not a trend: leave the cell quiet rather than draw a lone dot.
  if (known.length < 2) return <svg role="img" aria-label={label} width={width} height={height} />;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const flat = max === min;
  const span = max - min || 1;
  // The line keeps clear of the drawing's edges, so it never touches its column.
  const inset = 3;
  const step = points.length > 1 ? (width - inset * 2) / (points.length - 1) : 0;
  const segments: string[][] = [];
  let current: string[] = [];
  points.forEach((value, index) => {
    if (value == null) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    const x = points.length > 1 ? inset + index * step : width / 2;
    const y = flat ? height / 2 : height - 2 - ((value - min) / span) * (height - 4);
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length) segments.push(current);
  // A point cut off from the rest by gaps is not a trend: leave it out.
  const drawn = segments.filter((segment) => segment.length > 1);
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="owner-spark"
    >
      {drawn.map((segment) => (
        <polyline
          key={segment.join(" ")}
          points={segment.join(" ")}
          fill="none"
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}
