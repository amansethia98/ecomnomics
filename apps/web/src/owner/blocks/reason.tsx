import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

/** Half the tooltip's widest size (16rem), so a clamped centre keeps it on screen. */
const HALF_WIDTH = 136;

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
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  // `pinned` is a tap or click; hover and keyboard focus show it without pinning.
  const [pinned, setPinned] = useState(false);
  const [passing, setPassing] = useState(false);
  const visible = pinned || passing;
  const locate = () => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const centre = box.left + box.width / 2;
    const max = Math.max(HALF_WIDTH, window.innerWidth - HALF_WIDTH);
    setPlace({ x: Math.min(Math.max(centre, HALF_WIDTH), max), y: box.top });
  };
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
          locate();
          setPassing(true);
        }}
        onPointerLeave={() => setPassing(false)}
        onFocus={(event) => {
          if (!keyboardFocus(event.currentTarget)) return;
          locate();
          setPassing(true);
        }}
        onBlur={() => {
          setPassing(false);
          setPinned(false);
        }}
        onClick={() => {
          locate();
          setPinned((current) => !current);
        }}
      >
        {label ?? "—"}
      </button>
      {visible && place ? (
        <span
          id={id}
          role="tooltip"
          className="owner-tooltip"
          style={{ left: place.x, top: place.y }}
        >
          {reason}
        </span>
      ) : null}
    </>
  );
}
