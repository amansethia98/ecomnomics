import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { FilterOutlet } from "./filter-bar";

/** null = every outlet. An empty array = none. Otherwise the selected ids. */
export type OutletPickerSelection = string[] | null;

export function allOutletsSelected(
  outlets: readonly FilterOutlet[],
  selectedIds: OutletPickerSelection,
): boolean {
  return selectedIds === null || selectedIds.length === outlets.length;
}

export function pickedOutlets(
  outlets: readonly FilterOutlet[],
  selectedIds: OutletPickerSelection,
): FilterOutlet[] {
  if (selectedIds === null) return [...outlets];
  const wanted = new Set(selectedIds);
  return outlets.filter((item) => wanted.has(item.id));
}

/** Closed button: never more than one name. */
export function outletPickerLabel(
  outlets: readonly FilterOutlet[],
  selectedIds: OutletPickerSelection,
): string {
  if (allOutletsSelected(outlets, selectedIds)) return `All outlets (${outlets.length})`;
  const picked = pickedOutlets(outlets, selectedIds);
  if (picked.length === 0) return "Select outlets";
  if (picked.length === 1) return picked[0]?.name ?? "Select outlets";
  return `${picked[0]?.name} + ${picked.length - 1} more`;
}

export function toggleOutletSelection(
  outlets: readonly FilterOutlet[],
  selectedIds: OutletPickerSelection,
  id: string,
): OutletPickerSelection {
  const current = selectedIds === null ? outlets.map((item) => item.id) : [...selectedIds];
  const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  if (next.length === 0) return [];
  if (next.length === outlets.length) return null;
  return next;
}

export type OutletGroup = { area: string | null; outlets: FilterOutlet[] };

export function groupOutletsByArea(outlets: readonly FilterOutlet[]): OutletGroup[] {
  const hasArea = outlets.some((item) => item.area);
  if (!hasArea) return [{ area: null, outlets: [...outlets] }];
  const byArea = new Map<string, FilterOutlet[]>();
  const ungrouped: FilterOutlet[] = [];
  for (const item of outlets) {
    if (!item.area) {
      ungrouped.push(item);
      continue;
    }
    const list = byArea.get(item.area) ?? [];
    list.push(item);
    byArea.set(item.area, list);
  }
  const groups: OutletGroup[] = [...byArea.entries()].map(([area, list]) => ({
    area,
    outlets: list,
  }));
  if (ungrouped.length) groups.push({ area: null, outlets: ungrouped });
  return groups;
}

function matchesQuery(outlet: FilterOutlet, query: string): boolean {
  if (!query) return true;
  const hay = `${outlet.name} ${outlet.area ?? ""}`.toLowerCase();
  return hay.includes(query);
}

function useBottomSheet(): boolean {
  const read = () =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 700px)").matches;
  const [sheet, setSheet] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 700px)");
    const onChange = () => setSheet(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return sheet;
}

export function OutletPicker({
  outlets,
  selectedIds,
  onChange,
  open: openProp,
  onOpenChange,
}: {
  outlets: readonly FilterOutlet[];
  selectedIds: OutletPickerSelection;
  onChange: (ids: OutletPickerSelection) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState("");
  const sheet = useBottomSheet();
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : internalOpen;
  const setOpen = (next: boolean) => {
    if (!controlled) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const close = () => {
    setOpen(false);
    setQuery("");
    buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    const onPointer = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const needle = query.trim().toLowerCase();
  const visible = outlets.filter((item) => matchesQuery(item, needle));
  const groups = groupOutletsByArea(visible);
  const allOn = allOutletsSelected(outlets, selectedIds);
  const noneOn = selectedIds !== null && selectedIds.length === 0;
  const label = outletPickerLabel(outlets, selectedIds);
  const checked = (id: string) =>
    selectedIds === null || selectedIds.length === outlets.length || selectedIds.includes(id);

  return (
    <div className="outlet-picker" ref={rootRef} data-testid="outlet-picker">
      <button
        ref={buttonRef}
        type="button"
        className="btn outlet-picker-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        data-testid="outlet-picker-btn"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span>{label}</span>
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </button>
      {open ? (
        <>
          {sheet ? (
            <button
              type="button"
              className="outlet-picker-back"
              aria-label="Close"
              tabIndex={-1}
              onClick={close}
            />
          ) : null}
          <div
            id={menuId}
            className="outlet-picker-menu"
            role="dialog"
            aria-modal={sheet}
            aria-label="Outlets"
            data-testid="outlet-picker-menu"
            data-sheet={sheet ? "true" : "false"}
          >
            <input
              ref={searchRef}
              type="search"
              className="owner-input outlet-picker-search"
              placeholder="Search outlets"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Search outlets"
            />
            <div className="outlet-picker-actions">
              <button
                type="button"
                className="outlet-picker-link"
                disabled={allOn}
                onClick={() => onChange(null)}
              >
                Select all
              </button>
              <button
                type="button"
                className="outlet-picker-link"
                disabled={noneOn}
                onClick={() => onChange([])}
              >
                Clear
              </button>
            </div>
            <fieldset className="outlet-picker-list">
              <legend className="sr-only">Outlets</legend>
              {visible.length === 0 ? (
                <div className="outlet-picker-empty">No outlets match</div>
              ) : (
                groups.map((group) => (
                  <div
                    key={group.area ?? "flat"}
                    className="outlet-picker-group"
                    data-outlet-area={group.area ?? ""}
                  >
                    {group.area ? <div className="outlet-picker-area">{group.area}</div> : null}
                    {group.outlets.map((outlet) => (
                      <label
                        key={outlet.id}
                        className="outlet-picker-row"
                        data-outlet-row={outlet.id}
                      >
                        <input
                          type="checkbox"
                          checked={checked(outlet.id)}
                          onChange={() =>
                            onChange(toggleOutletSelection(outlets, selectedIds, outlet.id))
                          }
                        />
                        <span className="outlet-picker-name">{outlet.name}</span>
                        <span className="outlet-picker-apps">
                          {(outlet.platforms ?? ["zomato", "swiggy"]).includes("zomato") ? (
                            <i data-app="zomato" title="Zomato">
                              Z
                            </i>
                          ) : null}
                          {(outlet.platforms ?? ["zomato", "swiggy"]).includes("swiggy") ? (
                            <i data-app="swiggy" title="Swiggy">
                              S
                            </i>
                          ) : null}
                        </span>
                      </label>
                    ))}
                  </div>
                ))
              )}
            </fieldset>
          </div>
        </>
      ) : null}
    </div>
  );
}
