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

/** Which bucket `legendValue` reads: the scrubbed one, else the newest settled one with a value. */
export function legendIndex(
  values: ReadonlyArray<number | null>,
  index: number | null,
  settled?: (index: number) => boolean,
): number | null {
  if (index != null) return index;
  for (let at = values.length - 1; at >= 0; at -= 1) {
    if (values[at] != null && (settled?.(at) ?? true)) return at;
  }
  for (let at = values.length - 1; at >= 0; at -= 1) if (values[at] != null) return at;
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

export type ScrubRelease = "up" | "leave" | "cancel" | "blur";

/**
 * Whether a pointer event lets the scrub go. A mouse follows the pointer and lets go when it
 * leaves; a pen lets go on lift. A finger does not: the crosshair stays pinned after the lift,
 * after the browser takes over for a vertical scroll, and after focus moves on, until a tap
 * outside the chart or the next scrub (`scrubOutside`).
 */
export function scrubReleases(event: ScrubRelease, pointerType: string | undefined): boolean {
  if (pointerType === "touch") return false;
  if (event === "up") return pointerType === "pen";
  return true;
}

/** A tap outside the chart lets a pinned scrub go; a press inside it is the next scrub. */
export function scrubOutside(target: Node | null, chart: Element | null): boolean {
  return Boolean(chart && target && !chart.contains(target));
}

/**
 * Where the label over the crosshair is anchored so it never runs off the plot or over the
 * y axis: start-aligned at the left edge, end-aligned at the right edge, else centred.
 */
export function scrubLabelAnchor(
  x: number,
  textWidth: number,
  bounds: { left: number; right: number },
): "start" | "middle" | "end" {
  if (x - textWidth / 2 < bounds.left) return "start";
  if (x + textWidth / 2 > bounds.right) return "end";
  return "middle";
}
