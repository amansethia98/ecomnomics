import { useId, useRef, useState } from "react";

/**
 * A light grey dash for a figure that is not there. With a reason it is a
 * button: hover or focus shows the reason, a tap toggles it, and the reason is
 * also its accessible name, so it works with a keyboard and a screen reader.
 */
export function Dash({ reason }: { reason?: string }) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  if (!reason) {
    return (
      <span className="owner-dash" aria-hidden="true">
        —
      </span>
    );
  }
  const show = () => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setPlace({ x: box.left + box.width / 2, y: box.top });
  };
  const hide = () => setPlace(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="owner-dash owner-dash-reason"
        aria-label={`— ${reason}`}
        aria-describedby={place ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={() => (place ? hide() : show())}
        onKeyDown={(event) => event.key === "Escape" && hide()}
      >
        —
      </button>
      {place ? (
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
