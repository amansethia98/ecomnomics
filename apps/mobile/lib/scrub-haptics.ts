import * as Haptics from "expo-haptics";

/**
 * The tick a chart gives when its crosshair moves to another period. The app does not draw
 * the Sales charts yet; when it does (natively or in a web view that calls
 * `setScrubHaptic`), this is the haptic to use: a light selection tick.
 */
export function scrubTick(): void {
  void Haptics.selectionAsync();
}
