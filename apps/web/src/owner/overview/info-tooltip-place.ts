/** Viewport margin so a tooltip never sits flush with the screen edge. */
export const INFO_TOOLTIP_MARGIN = 8;
/** Gap between the (i) trigger and the tooltip. */
export const INFO_TOOLTIP_GAP = 8;

export type InfoTooltipBox = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type InfoTooltipPlace = {
  top: number;
  left: number;
  side: "below" | "above";
  align: "start" | "end";
};

/**
 * Place a tooltip next to its trigger, flipping above/below and start/end so
 * it stays inside the viewport.
 */
export function placeInfoTooltip(
  trigger: InfoTooltipBox,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = INFO_TOOLTIP_MARGIN,
  gap = INFO_TOOLTIP_GAP,
): InfoTooltipPlace {
  const maxTop = Math.max(margin, viewport.height - tip.height - margin);
  const spaceBelow = viewport.height - trigger.bottom - gap - margin;
  const spaceAbove = trigger.top - gap - margin;
  const side: "below" | "above" =
    spaceBelow >= tip.height || spaceBelow >= spaceAbove ? "below" : "above";
  let top = side === "below" ? trigger.bottom + gap : trigger.top - gap - tip.height;
  top = Math.min(Math.max(top, margin), maxTop);

  const preferEnd = trigger.left + trigger.width / 2 > viewport.width / 2;
  const startLeft = trigger.left;
  const endLeft = trigger.right - tip.width;
  const fits = (left: number) => left >= margin && left + tip.width <= viewport.width - margin;
  let align: "start" | "end";
  let left: number;
  if (preferEnd) {
    align = fits(endLeft) || !fits(startLeft) ? "end" : "start";
  } else {
    align = fits(startLeft) || !fits(endLeft) ? "start" : "end";
  }
  left = align === "end" ? endLeft : startLeft;
  const maxLeft = Math.max(margin, viewport.width - tip.width - margin);
  left = Math.min(Math.max(left, margin), maxLeft);
  return { top, left, side, align };
}
