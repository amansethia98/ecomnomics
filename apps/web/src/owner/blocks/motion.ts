import { useEffect, useLayoutEffect, useState } from "react";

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
 * The figure a card should start from: the one it showed last time (so a
 * redrawn card rolls old → new, never from 0), then the real value on the next
 * frame. The first time a figure is ever shown it is simply shown. The target is
 * always the real value: nothing is held back.
 */
export function useRollFrom(target: number | null, memo: string | undefined): number | null {
  const [shown, setShown] = useState<number | null>(() => {
    if (target == null || !canAnimate() || !memo) return target;
    return lastShown.get(memo) ?? target;
  });
  useIsoLayoutEffect(() => {
    if (memo && target != null) lastShown.set(memo, target);
    if (shown === target) return;
    if (!canAnimate()) {
      setShown(target);
      return;
    }
    const id = window.requestAnimationFrame(() => setShown(target));
    return () => window.cancelAnimationFrame(id);
  }, [target, memo]);
  return shown;
}
