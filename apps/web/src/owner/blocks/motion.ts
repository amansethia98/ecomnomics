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
 * A number that rolls to its target. The target is always the real value: the
 * hook never holds data back, a new target mid-roll restarts from where the roll
 * is, and `rolling` says whether the shown number is still on its way (so the
 * caller can give a screen reader the final value at once).
 */
export function useCountUp(
  target: number | null,
  duration = 420,
): { value: number | null; rolling: boolean } {
  const [shown, setShown] = useState<number | null>(() =>
    target != null && canAnimate() ? 0 : target,
  );
  const current = useRef<number | null>(shown);
  const frame = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `duration` is a constant per call site
  useIsoLayoutEffect(() => {
    cancelAnimationFrameSafe(frame.current);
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
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / duration);
      const next = from + (target - from) * easeOutExpo(t);
      current.current = next;
      setShown(next);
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
