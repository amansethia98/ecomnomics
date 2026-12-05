import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Space kept between a tooltip and the screen's edge, and between it and its anchor. */
const EDGE = 8;
const GAP = 6;

/**
 * A reason opens under its dash, so it never covers the card's title or figure above it;
 * it goes above only when the window has no room below and does have room above.
 */
export function tipGoesBelow(
  box: { top: number; bottom: number },
  height: number,
  room: number,
): boolean {
  const fitsBelow = !room || box.bottom + GAP + height <= room - EDGE;
  return fitsBelow || box.top - GAP - height < EDGE;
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
  const [place, setPlace] = useState<{ left: number; top: number; below: boolean } | null>(null);
  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect();
    const own = tip.current?.getBoundingClientRect();
    if (!box || !own) return;
    const width = window.innerWidth;
    const left = Math.min(
      Math.max(EDGE, box.left + box.width / 2 - own.width / 2),
      Math.max(EDGE, width - own.width - EDGE),
    );
    const room = window.innerHeight || document.documentElement.clientHeight || 0;
    const below = tipGoesBelow(box, own.height, room);
    setPlace({ left, top: below ? box.bottom + GAP : box.top - GAP - own.height, below });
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
      data-side={place?.below ? "below" : "above"}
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
