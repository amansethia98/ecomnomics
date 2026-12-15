import { createContext, useContext, useEffect, useRef } from "react";
import type { CarriedFilters } from "./url-dates";

/**
 * The page frame listens here for a page's filter changes, so it can write them into the address
 * and every nav link (sidebar, phone tab bar, More menu) carries the range and the app to the next
 * page. Outside the frame (tests, dev pages) nobody listens and nothing happens.
 */
export const FilterCarryContext = createContext<((filters: CarriedFilters) => void) | null>(null);

/**
 * Tell the frame when the user changes this page's filters. The first values (from the address or
 * the page's own default) are not a change, so a page that was only opened never rewrites the address.
 */
export function useReportFilters(filters: CarriedFilters) {
  const report = useContext(FilterCarryContext);
  const keyOf = (value: CarriedFilters) =>
    [
      value.preset,
      value.preset === "custom" ? value.custom?.from : "",
      value.preset === "custom" ? value.custom?.toInclusive : "",
      value.platform ?? "all",
      value.compare ?? "",
    ].join("|");
  const key = keyOf(filters);
  const last = useRef(key);
  const latest = useRef(filters);
  latest.current = filters;
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    // Custom without both dates is still being picked: nothing to carry yet.
    if (latest.current.preset === "custom" && !latest.current.custom) return;
    report?.(latest.current);
  }, [key, report]);
}
