import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { InfoTooltipPlace } from "./info-tooltip-place";
import { placeInfoTooltip } from "./info-tooltip-place";

function isMouse(event: ReactPointerEvent): boolean {
  return event.pointerType !== "touch" && event.pointerType !== "pen";
}

/**
 * The Overview (i) help control. The tooltip is portaled to document.body so
 * a card's overflow or glass cannot clip it, and it flips to stay in view.
 */
export function InfoTooltip({
  label,
  children,
  className = "i",
}: {
  label: string;
  children: string;
  className?: string;
}) {
  const tipId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const ignoreFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<InfoTooltipPlace | null>(null);

  const close = () => {
    pinned.current = false;
    setOpen(false);
    setPlace(null);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const tip = tipRef.current;
      if (!trigger || !tip) return;
      setPlace(
        placeInfoTooltip(
          trigger,
          { width: tip.offsetWidth, height: tip.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, children]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || tipRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-label={`About ${label}`}
        aria-describedby={open ? tipId : undefined}
        onPointerDown={() => {
          ignoreFocus.current = true;
        }}
        onPointerEnter={(event) => {
          if (!isMouse(event)) return;
          setOpen(true);
        }}
        onPointerLeave={(event) => {
          if (!isMouse(event) || pinned.current) return;
          close();
        }}
        onFocus={() => {
          if (ignoreFocus.current) {
            ignoreFocus.current = false;
            return;
          }
          setOpen(true);
        }}
        onBlur={() => {
          if (pinned.current) return;
          close();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          pinned.current = !pinned.current;
          if (pinned.current) setOpen(true);
          else close();
        }}
      >
        i
      </button>
      {open
        ? createPortal(
            <div
              ref={tipRef}
              id={tipId}
              role="tooltip"
              data-testid="info-tooltip"
              className="owner-info-tooltip"
              style={
                place
                  ? { top: place.top, left: place.left }
                  : { top: 0, left: 0, visibility: "hidden" }
              }
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
