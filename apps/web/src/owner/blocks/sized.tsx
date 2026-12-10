import type { ReactNode } from "react";

/**
 * Shows `children` and keeps the width of `space` (drawn invisibly by CSS, so it is never read
 * out or copied), whichever is wider. A text that changes while the page is used (a date range,
 * a scrubbed day) then never moves its neighbours. With no children it only holds the space.
 */
export function Sized({ children, space }: { children?: ReactNode; space: string }) {
  return (
    <span className="sized" data-space={space}>
      <span>{children}</span>
    </span>
  );
}
