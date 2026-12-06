import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { ScrubPointer } from "./scrub";
import {
  pointerKind,
  scrubFeedback,
  scrubHaptic,
  scrubKey,
  scrubOutside,
  scrubReleases,
  snapIndex,
} from "./scrub";

/** True when the visitor asked for less motion. Read once, and kept current. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setReduced(query.matches);
    read();
    query.addEventListener?.("change", read);
    return () => query.removeEventListener?.("change", read);
  }, []);
  return reduced;
}

export type ChartScrubInput = {
  /** Number of periods on the x axis. */
  count: number;
  /** Drawing width (the svg viewBox width). */
  width: number;
  /** The x of each period, in drawing units. */
  xs: readonly number[];
  /** Plot bounds in drawing units. */
  left: number;
  right: number;
  /** Number of lines that get a dot on the crosshair. */
  lines: number;
  /** Where the crosshair crosses a line (drawing y), or null when the line has no value there. */
  lineYAt: (line: number, at: number) => number | null;
};

/**
 * Shared chart scrub (ported from the Stage 5 Sales chart). The crosshair follows the pointer
 * one to one (a CSS transform set in the next frame, never through React); the dots, the label
 * and the legend figures snap to the nearest period. A mouse lets go when it leaves; a finger
 * stays pinned until a tap outside the chart or the next scrub. Arrow keys, Home, End and
 * Escape work on the focused chart.
 */
export function useChartScrub(input: ChartScrubInput) {
  const { count, width, xs, left, right } = input;
  const reduced = usePrefersReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const [pulse, setPulse] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const crossRef = useRef<SVGGElement>(null);
  const dotRefs = useRef<Array<SVGGElement | null>>([]);
  const frame = useRef(0);
  const lastIndex = useRef<number | null>(null);
  const lastAt = useRef(0);
  const lastType = useRef<string | undefined>(undefined);
  const live = useRef(input);
  live.current = input;

  const step = count > 1 ? ((xs[count - 1] ?? 0) - (xs[0] ?? 0)) / (count - 1) : right - left;
  const snap = (at: number) => snapIndex(at, (xs[0] ?? left) - step / 2, step, count);

  const place = (atRaw: number) => {
    const cross = crossRef.current;
    if (!cross) return;
    const at = Math.min(right, Math.max(left, atRaw));
    lastAt.current = at;
    cross.style.transform = `translateX(${at.toFixed(2)}px)`;
    for (let index = 0; index < live.current.lines; index += 1) {
      const dot = dotRefs.current[index];
      if (!dot) continue;
      const y = live.current.lineYAt(index, at);
      dot.style.opacity = y == null ? "0" : "1";
      if (y != null) dot.style.transform = `translateY(${y.toFixed(2)}px)`;
    }
  };

  const go = (next: number | null, at?: number, pointer: ScrubPointer = "fine") => {
    if (next != null) place(at ?? xs[next] ?? left);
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

  const moveTo = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || count === 0) return;
    const clientX = event.clientX;
    lastType.current = event.pointerType;
    const pointer = pointerKind(event.pointerType);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const at = ((clientX - rect.left) / rect.width) * width;
      go(snap(at), at, pointer);
    });
  };

  const letGo = () => {
    cancelAnimationFrame(frame.current);
    if (lastIndex.current == null) return;
    go(null);
  };

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // A pinned scrub (a finger lifted) lets go on the next tap outside the chart.
  useEffect(() => {
    if (hover == null) return;
    const onDown = (event: PointerEvent) => {
      if (scrubOutside(event.target as Node | null, boxRef.current)) letGo();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [hover]);

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = scrubKey(event.key, hover, count);
    if (next === undefined) return;
    event.preventDefault();
    lastType.current = "keyboard";
    go(next);
  };

  const svgProps = {
    style: { touchAction: "pan-y" as const },
    onPointerMove: moveTo,
    onPointerDown: moveTo,
    onPointerUp: (event: ReactPointerEvent<SVGSVGElement>) => {
      if (scrubReleases("up", event.pointerType)) letGo();
    },
    onPointerLeave: (event: ReactPointerEvent<SVGSVGElement>) => {
      if (scrubReleases("leave", event.pointerType)) letGo();
    },
    onPointerCancel: (event: ReactPointerEvent<SVGSVGElement>) => {
      if (scrubReleases("cancel", event.pointerType)) letGo();
    },
  };

  const boxProps = (aria: { label: string; valueText?: string }) => ({
    ref: boxRef,
    tabIndex: count > 0 ? 0 : undefined,
    role: "slider" as const,
    "aria-label": aria.label,
    "aria-orientation": "horizontal" as const,
    "aria-valuemin": 0,
    "aria-valuemax": Math.max(0, count - 1),
    "aria-valuenow": hover ?? Math.max(0, count - 1),
    "aria-valuetext": aria.valueText,
    onKeyDown: onKey,
    onBlur: () => {
      if (scrubReleases("blur", lastType.current)) letGo();
    },
  });

  return { hover, pulse, svgProps, boxProps, crossRef, dotRefs, lastAt, release: letGo };
}

export type ScrubScrub = ReturnType<typeof useChartScrub>;

/** The crosshair, its period label, and a dot per line. Draw it last inside the chart svg. */
export function ScrubCrosshair({
  scrub,
  top,
  bottom,
  label,
  labelAnchor,
  lines,
  lineYAt,
}: {
  scrub: ScrubScrub;
  top: number;
  bottom: number;
  label: string | null;
  labelAnchor: "start" | "middle" | "end";
  lines: ReadonlyArray<{ id: string; color: string }>;
  lineYAt: (line: number, at: number) => number | null;
}) {
  const { hover, pulse, crossRef, dotRefs, lastAt } = scrub;
  return (
    <g
      ref={crossRef}
      className="owner-scrub-cross"
      data-on={hover != null ? "true" : "false"}
      data-testid="chart-crosshair"
    >
      <line x1={0} x2={0} y1={top} y2={bottom} className="owner-scrub-line" />
      {hover != null && label ? (
        <text
          x={0}
          y={top - 4}
          textAnchor={labelAnchor}
          className="ax owner-scrub-label"
          data-testid="chart-scrub-label"
        >
          {label}
        </text>
      ) : null}
      <g
        className="owner-scrub-dots"
        data-pulse={pulse > 0 ? "true" : undefined}
        data-testid="chart-scrub-dots"
      >
        {lines.map((line, index) => {
          const y = hover == null ? null : lineYAt(index, lastAt.current);
          return (
            <g
              key={line.id}
              ref={(element) => {
                dotRefs.current[index] = element;
              }}
              style={{
                opacity: hover == null || y == null ? 0 : 1,
                transform: y == null ? undefined : `translateY(${y.toFixed(2)}px)`,
              }}
            >
              <circle
                key={pulse}
                cx={0}
                cy={0}
                r={4}
                fill={line.color}
                className="owner-scrub-dot"
                data-testid={hover == null ? undefined : "chart-scrub-dot"}
              />
            </g>
          );
        })}
      </g>
    </g>
  );
}
