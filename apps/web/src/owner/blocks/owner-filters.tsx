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

/**
 * The Filters button and its dialog (platform, date range, custom dates, compare), as on Overview
 * and Topline. A preset closes the dialog; the other choices leave it open. Escape closes it.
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

  const applyCustom = (from: string, toInclusive: string) => {
    if (!from || !toInclusive || from > toInclusive) return;
    setPickingCustom(false);
    onCustom({ from, toInclusive });
    onOpenChange(false);
  };
  const choose = (item: OwnerDatePreset) => {
    if (item === "custom") {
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
                item === "custom" ? preset === "custom" || pickingCustom : preset === item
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
                  onChange={(event) => {
                    const next = { ...draft, from: event.target.value };
                    setDraft(next);
                    applyCustom(next.from, next.toInclusive);
                  }}
                />
              </label>
              <label>
                End
                <input
                  type="date"
                  aria-label="Custom end date"
                  value={draft.toInclusive}
                  onChange={(event) => {
                    const next = { ...draft, toInclusive: event.target.value };
                    setDraft(next);
                    applyCustom(next.from, next.toInclusive);
                  }}
                />
              </label>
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
