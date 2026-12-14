import type { OwnerDatePreset } from "@rakazo/contracts";
import { comparisonRange } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";
import { OVERVIEW_PRESET_LABELS } from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { Segmented } from "./filter-bar";

export const OWNER_PRESETS: OwnerDatePreset[] = [
  "latest_day",
  "last_7",
  "last_30",
  "last_week",
  "last_month",
  "this_month",
  "last_90",
  "custom",
];

function presetDates(
  preset: OwnerDatePreset,
  asOf: string,
  custom?: { from: string; toInclusive: string },
): string {
  if (preset === "custom" && !custom) return "Pick start and end";
  return comparisonRange({ preset, asOf, compare: "off", custom }).currentLabel;
}

/** Why Apply is off for a backwards range (the one line under the dates). */
export const BACKWARDS_REASON = "The start date must be on or before the end date.";

/**
 * The Filters button and its dialog (platform, date range, custom dates, compare), the one panel
 * all nine pages use. A preset closes the dialog; the other choices leave it open. Custom dates are
 * only a draft until Apply, so typing a start date never loads a half-changed range. While Custom is
 * being picked, only Custom looks pressed. Escape closes the dialog and drops the draft.
 */
export function OwnerFilters({
  id,
  asOf,
  showPlatform,
  preset,
  custom,
  compare,
  platform,
  open,
  onOpenChange,
  onPreset,
  onCustom,
  onCompare,
  onPlatform,
  showCompare = true,
}: {
  /** Off where the page has one period only (Accounting Summary). */
  showCompare?: boolean;
  id: string;
  asOf: string;
  showPlatform: boolean;
  preset: OwnerDatePreset;
  custom: { from: string; toInclusive: string } | undefined;
  compare: "on" | "off";
  platform: OverviewPlatformFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPreset: (preset: OwnerDatePreset) => void;
  onCustom: (range: { from: string; toInclusive: string }) => void;
  onCompare: (compare: "on" | "off") => void;
  onPlatform: (platform: OverviewPlatformFilter) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [pickingCustom, setPickingCustom] = useState(false);
  const [draft, setDraft] = useState({ from: "", toInclusive: "" });
  const backwards = Boolean(draft.from && draft.toInclusive && draft.from > draft.toInclusive);
  const complete = Boolean(draft.from && draft.toInclusive) && !backwards;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onOpenChange(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  // Closing the dialog any way (Escape, the Filters button, another menu) drops an unapplied draft.
  useEffect(() => {
    if (!open) setPickingCustom(false);
  }, [open]);

  const applyCustom = () => {
    if (!complete) return;
    setPickingCustom(false);
    onCustom({ from: draft.from, toInclusive: draft.toInclusive });
    onOpenChange(false);
  };
  const choose = (item: OwnerDatePreset) => {
    if (item === "custom") {
      // Start from the range already in use, so a change is one date at a time and then Apply.
      setDraft(custom ?? { from: "", toInclusive: "" });
      setPickingCustom(true);
      return;
    }
    setPickingCustom(false);
    onPreset(item);
    onOpenChange(false);
  };

  return (
    <div className="filters">
      <button
        type="button"
        ref={buttonRef}
        className="btn"
        data-testid="filters-btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
      >
        ⚲ Filters
      </button>
      {open ? (
        <div id={id} className="filter-panel" role="dialog" aria-label="Filters">
          {showPlatform ? (
            <Segmented
              label="Platform"
              options={[
                { id: "all" as const, label: "All" },
                { id: "zomato" as const, label: "Zomato" },
                { id: "swiggy" as const, label: "Swiggy" },
              ]}
              value={platform}
              onChange={onPlatform}
            />
          ) : null}
          <h2>Date range</h2>
          {OWNER_PRESETS.map((item) => (
            <button
              key={item}
              type="button"
              className="filter-choice"
              aria-pressed={
                item === "custom"
                  ? pickingCustom || preset === "custom"
                  : !pickingCustom && preset === item
              }
              onClick={() => choose(item)}
            >
              {OVERVIEW_PRESET_LABELS[item]}
              <span className="dates">{presetDates(item, asOf, custom)}</span>
            </button>
          ))}
          {pickingCustom ? (
            <div className="filter-custom">
              <label>
                Start
                <input
                  type="date"
                  aria-label="Custom start date"
                  value={draft.from}
                  onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                />
              </label>
              <label>
                End
                <input
                  type="date"
                  aria-label="Custom end date"
                  value={draft.toInclusive}
                  onChange={(event) => setDraft({ ...draft, toInclusive: event.target.value })}
                />
              </label>
              {backwards ? (
                <p className="filter-custom-note" id={id + "-reason"} role="status">
                  {BACKWARDS_REASON}
                </p>
              ) : null}
              <button
                type="button"
                className="btn filter-apply"
                data-testid="filters-apply"
                disabled={!complete}
                aria-describedby={backwards ? id + "-reason" : undefined}
                onClick={applyCustom}
              >
                Apply
              </button>
            </div>
          ) : null}
          {showCompare ? (
            <label className="filter-toggle">
              <input
                type="checkbox"
                checked={compare === "on"}
                onChange={(event) => onCompare(event.target.checked ? "on" : "off")}
              />{" "}
              Compare with last period
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
