/**
 * Chart scrubbing: the pure rules behind the crosshair, so each can be tested on its own.
 * The crosshair follows the pointer one to one; the dots, the label and the legend figures
 * snap to the nearest period.
 */

/** The period under a point on the plot (in drawing units), clamped to the ends. */
export function snapIndex(at: number, left: number, slot: number, count: number): number | null {
  if (count <= 0 || !(slot > 0)) return null;
  return Math.min(count - 1, Math.max(0, Math.floor((at - left) / slot)));
}

/**
 * Whether the legend figure rolls: never under reduced motion, never while a period is held
 * (the digits must stay with the label in the same frame), and yes once the scrub lets go or
 * resets, so the figure rolls back to the latest.
 */
export function legendAnimated(
  tip: number | null,
  releasing: boolean,
  motion: { reduced: boolean; canAnimate: boolean },
): boolean {
  if (!motion.canAnimate || motion.reduced) return false;
  return tip == null || releasing;
}

/** The figure a legend shows: the scrubbed period's, or the latest one when nothing is scrubbed. */
export function legendValue(
  values: ReadonlyArray<number | null>,
  index: number | null,
  settled?: (index: number) => boolean,
): number | null {
  if (index != null) return values[index] ?? null;
  for (let at = values.length - 1; at >= 0; at -= 1) {
    const value = values[at];
    if (value != null && (settled?.(at) ?? true)) return value;
  }
  for (let at = values.length - 1; at >= 0; at -= 1)
    if (values[at] != null) return values[at] ?? null;
  return null;
}

/**
 * A key on a focused chart: the period it moves to, `null` to let go (Escape), or
 * `undefined` for a key the chart leaves alone.
 */
export function scrubKey(
  key: string,
  current: number | null,
  count: number,
): number | null | undefined {
  if (count <= 0) return undefined;
  const last = count - 1;
  switch (key) {
    case "ArrowLeft":
      return current == null ? last : Math.max(0, current - 1);
    case "ArrowRight":
      return current == null ? last : Math.min(last, current + 1);
    case "Home":
      return 0;
    case "End":
      return last;
    case "Escape":
      return null;
    default:
      return undefined;
  }
}

export type ScrubPointer = "touch" | "fine";

/**
 * A haptic tick goes to a finger only. Desktop Chrome and Edge also have `navigator.vibrate`,
 * but a mouse or pen gets the dot pulse instead (a keyboard counts as fine, too).
 */
export function pointerKind(pointerType: string | undefined): ScrubPointer {
  return pointerType === "touch" ? "touch" : "fine";
}

export type ScrubFeedback = "vibrate" | "pulse" | null;

/**
 * What a move to another period gives back: a haptic tick where the device has one
 * (Android's `navigator.vibrate`, or the native app's adapter), otherwise a small pulse of
 * the dots; nothing when the period is the same, and no pulse under reduced motion.
 * iOS Safari has no web vibration, so it gets the pulse.
 */
export function scrubFeedback(
  previous: number | null,
  next: number | null,
  device: { canVibrate: boolean; reducedMotion: boolean },
): ScrubFeedback {
  if (next == null || next === previous) return null;
  if (device.canVibrate) return "vibrate";
  return device.reducedMotion ? null : "pulse";
}

/** A haptic tick. The web uses `navigator.vibrate`; a native shell can register its own. */
export type ScrubHaptic = () => void;
let nativeHaptic: ScrubHaptic | null = null;

/** Lets a native shell (expo-haptics `selectionAsync`) give the tick instead of the web API. */
export function setScrubHaptic(haptic: ScrubHaptic | null): void {
  nativeHaptic = haptic;
}

export function scrubHaptic(): ScrubHaptic | null {
  if (nativeHaptic) return nativeHaptic;
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function")
    return () => navigator.vibrate(5);
  return null;
}
