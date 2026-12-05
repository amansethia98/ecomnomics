import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Space kept between a tooltip and the screen's edge, and between it and its anchor. */
const EDGE = 8;
const GAP = 6;
const STAND_OFF = 8;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Small text (a label), which a tip should cover last. */
  label?: boolean;
}
export type TipSide = "below" | "above" | "right" | "left";

const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * Where a reason opens: under its dash first, then above, then beside it, taking the first
 * side that fits the window and covers none of the words around it (`obstacles`: figures and
 * labels alike). If no side is clear, it sits in the nearest open space in the window, often
 * just outside the packed card. It never lands on a figure or a label when any clear space exists.
 */
export function placeTip(
  anchor: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  obstacles: readonly Box[],
): { left: number; top: number; side: TipSide } {
  const clamp = (value: number, low: number, high: number) =>
    Math.min(Math.max(low, value), Math.max(low, high));
  const centreX = anchor.left + (anchor.right - anchor.left) / 2 - size.width / 2;
  const centreY = anchor.top + (anchor.bottom - anchor.top) / 2 - size.height / 2;
  const horizontal = clamp(centreX, EDGE, view.width - size.width - EDGE);
  const vertical = clamp(centreY, EDGE, view.height - size.height - EDGE);
  const spots: Array<{ side: TipSide; left: number; top: number; fits: boolean }> = [
    {
      side: "below",
      left: horizontal,
      top: anchor.bottom + GAP,
      fits: !view.height || anchor.bottom + GAP + size.height <= view.height - EDGE,
    },
    {
      side: "above",
      left: horizontal,
      top: anchor.top - GAP - size.height,
      fits: anchor.top - GAP - size.height >= EDGE,
    },
    {
      side: "right",
      left: anchor.right + GAP,
      top: vertical,
      fits: anchor.right + GAP + size.width <= view.width - EDGE,
    },
    {
      side: "left",
      left: anchor.left - GAP - size.width,
      top: vertical,
      fits: anchor.left - GAP - size.width >= EDGE,
    },
  ];
  const covered = (spot: { left: number; top: number }) => {
    const box = {
      left: spot.left,
      top: spot.top,
      right: spot.left + size.width,
      bottom: spot.top + size.height,
    };
    // Every word is a hard obstacle — a figure as much as a label. A tip that covers either
    // is worse than one that covers none, then by how much of them.
    return obstacles.reduce((sum, item) => {
      const area = overlapArea(box, item);
      return area > 0 ? sum + 1_000_000 + area : sum;
    }, 0);
  };
  const inView = (left: number, top: number) =>
    left >= EDGE &&
    top >= EDGE &&
    (!view.width || left + size.width <= view.width - EDGE) &&
    (!view.height || top + size.height <= view.height - EDGE);
  const clear = (left: number, top: number, side: TipSide) =>
    inView(left, top) && covered({ left, top }) === 0 ? { left, top, side } : null;

  for (const spot of spots) {
    if (!spot.fits) continue;
    const hit = clear(spot.left, spot.top, spot.side);
    if (hit) return hit;
  }
  // No side is clear: walk off the dash, then scan the window for the nearest open space
  // (often just outside the packed card).
  for (let away = STAND_OFF; away <= STAND_OFF * 16; away += STAND_OFF) {
    const tries: Array<{ side: TipSide; left: number; top: number }> = [
      { side: "above", left: horizontal, top: anchor.top - GAP - size.height - away },
      { side: "below", left: horizontal, top: anchor.bottom + GAP + away },
      { side: "left", left: anchor.left - GAP - size.width - away, top: vertical },
      { side: "right", left: anchor.right + GAP + away, top: vertical },
    ];
    for (const trySpot of tries) {
      const hit = clear(trySpot.left, trySpot.top, trySpot.side);
      if (hit) return hit;
    }
  }
  const anchorX = centreX;
  const anchorY = anchor.top - GAP - size.height;
  let nearest: { left: number; top: number; side: TipSide } | null = null;
  let nearestD = Number.POSITIVE_INFINITY;
  const maxX = Math.max(EDGE, view.width - size.width - EDGE);
  const maxY = Math.max(EDGE, view.height - size.height - EDGE);
  for (let top = EDGE; top <= maxY; top += STAND_OFF) {
    for (let left = EDGE; left <= maxX; left += STAND_OFF) {
      if (covered({ left, top }) !== 0) continue;
      const d = (left - anchorX) ** 2 + (top - anchorY) ** 2;
      if (d >= nearestD) continue;
      nearestD = d;
      const side: TipSide =
        top + size.height <= anchor.top
          ? "above"
          : top >= anchor.bottom
            ? "below"
            : left + size.width <= anchor.left
              ? "left"
              : "right";
      nearest = { left, top, side };
    }
  }
  if (nearest) return nearest;
  const fitting = spots.filter((spot) => spot.fits);
  const pool = fitting.length > 0 ? fitting : spots.slice(0, 1);
  const best = pool.reduce((pick, spot) => (covered(spot) < covered(pick) ? spot : pick));
  return { left: best.left, top: best.top, side: best.side };
}

/**
 * The rectangles of the words on screen around an anchor (its card's and its neighbours'
 * labels and figures, wherever they sit on the screen), so a tip can stay off them. A bare dash is
 * a placeholder, not a word, and is left out.
 */
function textBoxesAround(anchor: HTMLElement): Box[] {
  const card =
    anchor.closest<HTMLElement>("[data-testid='sales-screen']") ??
    anchor.closest<HTMLElement>(".ecomnomics") ??
    anchor.closest<HTMLElement>(".owner-kpi, tr, li, article");
  if (!card || typeof document.createRange !== "function") return [];
  const boxes: Box[] = [];
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const words = node.nodeValue?.trim();
    if (!words || words === "—" || anchor.contains(node)) continue;
    const owner = node.parentElement;
    const labelSize = owner ? Number.parseFloat(getComputedStyle(owner).fontSize) <= 14.5 : false;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (typeof range.getClientRects !== "function") return [];
    for (const rect of range.getClientRects()) {
      const onScreen =
        rect.bottom > 0 && rect.top < (window.innerHeight || Number.MAX_SAFE_INTEGER);
      if (rect.width > 1 && rect.height > 1 && onScreen) {
        boxes.push({
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          label: labelSize,
        });
      }
    }
  }
  return boxes;
}

function pointerIsMouse(event: ReactPointerEvent): boolean {
  return event.pointerType !== "touch" && event.pointerType !== "pen";
}

function keyboardFocus(element: HTMLElement): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

/**
 * A light grey dash (or a short grey label such as "No data yet") for a figure that is not there. With a reason it is a
 * button: a mouse hover or keyboard focus shows the reason, a tap toggles it
 * (touch has no hover), and the reason is also its accessible name, so it works
 * with a keyboard and a screen reader. An outside tap, a scroll or Escape closes it.
 */
export function Dash({ reason, label }: { reason?: string; label?: string }) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  // `pinned` is a tap or click; hover and keyboard focus show it without pinning.
  const [pinned, setPinned] = useState(false);
  const [passing, setPassing] = useState(false);
  const visible = pinned || passing;
  useEffect(() => {
    if (!pinned) return;
    const close = () => setPinned(false);
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", close, { capture: true });
    };
  }, [pinned]);
  // Escape closes it wherever the focus is, as a hovered tooltip has no focus to hear it.
  useEffect(() => {
    if (!visible) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPassing(false);
      setPinned(false);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [visible]);
  if (!reason) {
    return (
      <span className={label ? "owner-dash-text" : "owner-dash"} aria-hidden={!label}>
        {label ?? "—"}
      </span>
    );
  }
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`${label ? "owner-dash-text" : "owner-dash"} owner-dash-reason`}
        aria-label={`${label ?? "—"}. ${reason}`}
        aria-describedby={visible ? id : undefined}
        aria-expanded={visible}
        onPointerEnter={(event) => {
          if (!pointerIsMouse(event)) return;
          setPassing(true);
        }}
        onPointerLeave={() => setPassing(false)}
        onFocus={(event) => {
          if (!keyboardFocus(event.currentTarget)) return;
          setPassing(true);
        }}
        onBlur={() => {
          setPassing(false);
          setPinned(false);
        }}
        onClick={() => {
          setPinned((current) => !current);
        }}
      >
        {label ?? "—"}
      </button>
      {visible ? <FloatingTip id={id} anchor={ref} text={reason} /> : null}
    </>
  );
}

/**
 * The tooltip itself: drawn in a layer at the page's root (so no card's
 * transform, blur or overflow can squeeze or clip it), at a readable width, on
 * a solid background, above its anchor or below it when there is no room, and
 * always inside the screen.
 */
export function FloatingTip({
  id,
  anchor,
  text,
}: {
  id: string;
  anchor: React.RefObject<HTMLElement | null>;
  text: string;
}) {
  const tip = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; side: TipSide } | null>(null);
  useLayoutEffect(() => {
    const element = anchor.current;
    const box = element?.getBoundingClientRect();
    const own = tip.current?.getBoundingClientRect();
    if (!element || !box || !own) return;
    const view = {
      width: window.innerWidth,
      height: window.innerHeight || document.documentElement.clientHeight || 0,
    };
    setPlace(placeTip(box, own, view, textBoxesAround(element)));
  }, [anchor, text]);
  if (typeof document === "undefined") return null;
  const host = anchor.current?.closest<HTMLElement>(".ecomnomics") ?? document.body;
  return createPortal(
    <span
      ref={tip}
      id={id}
      role="tooltip"
      className="owner-tooltip"
      data-testid="owner-tooltip"
      data-side={place?.side ?? "below"}
      style={
        place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      {text}
    </span>,
    host,
  );
}

/**
 * Text that may be cut short (a clamped note, a footer): hover, keyboard focus
 * or a tap shows all of it in the same tooltip.
 */
export function Tip({
  text,
  className = "",
  children,
}: {
  text: string;
  className?: string;
  children: React.ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const [pinned, setPinned] = useState(false);
  const [passing, setPassing] = useState(false);
  const visible = pinned || passing;
  useEffect(() => {
    if (!visible) return;
    const close = () => {
      setPinned(false);
      setPassing(false);
    };
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onEscape);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onEscape);
      window.removeEventListener("scroll", close, { capture: true });
    };
  }, [visible]);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`owner-tip ${className}`}
        aria-describedby={visible ? id : undefined}
        onPointerEnter={(event) => {
          if (pointerIsMouse(event)) setPassing(true);
        }}
        onPointerLeave={() => setPassing(false)}
        onFocus={(event) => {
          if (keyboardFocus(event.currentTarget)) setPassing(true);
        }}
        onBlur={() => {
          setPassing(false);
          setPinned(false);
        }}
        onClick={() => setPinned((current) => !current)}
      >
        {children}
      </button>
      {visible ? <FloatingTip id={id} anchor={ref} text={text} /> : null}
    </>
  );
}
