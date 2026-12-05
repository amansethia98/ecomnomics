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
  const known = points.filter((value): value is number => value != null);
  if (known.length === 0)
    return <svg role="img" aria-label={label} width={width} height={height} />;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const flat = max === min;
  const span = max - min || 1;
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  const segments: string[][] = [];
  let current: string[] = [];
  points.forEach((value, index) => {
    if (value == null) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    const x = points.length > 1 ? index * step : width / 2;
    const y = flat ? height / 2 : height - 2 - ((value - min) / span) * (height - 4);
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length) segments.push(current);
  // A point cut off from the rest by gaps is not a trend: leave it out. A lone
  // point is only drawn, as a small marker, when it is all there is.
  const drawn = segments.filter((segment) => segment.length > 1 || segments.length === 1);
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="owner-spark"
    >
      {drawn.map((segment) =>
        segment.length === 1 ? (
          <circle
            key={segment[0]}
            cx={segment[0]?.split(",")[0]}
            cy={segment[0]?.split(",")[1]}
            r={2}
          />
        ) : (
          <polyline
            key={segment.join(" ")}
            points={segment.join(" ")}
            fill="none"
            strokeWidth={1.5}
          />
        ),
      )}
    </svg>
  );
}
