import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Motion is on only where the browser can run it and the person has not asked for
 * less. In tests (no matchMedia) and under "reduce motion" it is off, and every
 * figure is simply its final value.
 */
export function canAnimate(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia !== "function") return false;
  if (typeof window.requestAnimationFrame !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Exponential ease-out: quick start, long gentle landing. */
export const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Every frame of a rolling figure is a figure the card could really show:
 * whole orders, whole rupees, one decimal for a percentage.
 */
export function roundForUnit(value: number, unit: string | undefined): number {
  if (unit === "count") return Math.round(value);
  if (unit === "paise") return Math.round(value / 100) * 100;
  return Math.round(value * 10) / 10;
}

/**
 * The last figure each card showed, so a card that is drawn again (another
 * screen, a filter that redraws the grid) rolls from the old figure to the new
 * one, never from 0. Only the first time a figure is ever shown does it roll up from 0.
 */
const lastShown = new Map<string, number>();
export function forgetShownFigures() {
  lastShown.clear();
}

/**
 * A number that rolls to its target. The target is always the real value: the
 * hook never holds data back, a new target mid-roll restarts from where the roll
 * is, and `rolling` says whether the shown number is still on its way (so the
 * caller can give a screen reader the final value at once).
 */
export function useCountUp(
  target: number | null,
  duration = 400,
  options: { unit?: string; memo?: string } = {},
): { value: number | null; rolling: boolean } {
  const { unit, memo } = options;
  const round = (value: number) => roundForUnit(value, unit);
  const [shown, setShown] = useState<number | null>(() => {
    if (target == null || !canAnimate()) return target;
    const before = memo ? lastShown.get(memo) : undefined;
    return before ?? 0;
  });
  const current = useRef<number | null>(shown);
  const frame = useRef(0);
  useIsoLayoutEffect(() => {
    cancelAnimationFrameSafe(frame.current);
    if (memo && target != null) lastShown.set(memo, target);
    if (target == null || !canAnimate()) {
      current.current = target;
      setShown(target);
      return;
    }
    const from = current.current ?? 0;
    if (from === target) {
      setShown(target);
      return;
    }
    const began = performance.now();
    // The clock is read here, not taken from the frame callback: some engines pass a different origin.
    const step = () => {
      const t = Math.min(1, Math.max(0, (performance.now() - began) / duration));
      const exact = from + (target - from) * easeOutExpo(t);
      current.current = exact;
      setShown(t >= 1 ? target : round(exact));
      if (t < 1) frame.current = window.requestAnimationFrame(step);
    };
    frame.current = window.requestAnimationFrame(step);
    return () => cancelAnimationFrameSafe(frame.current);
  }, [target]);
  return { value: shown, rolling: shown !== target };
}

function cancelAnimationFrameSafe(id: number) {
  if (id && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
    window.cancelAnimationFrame(id);
  }
}
