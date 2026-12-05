import { useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

export interface ScopeOutlet {
  id: string;
  name: string;
}

/** Lists longer than this show the first few and a "Show all (N)" button. */
export const LIST_CAP = 8;

/**
 * Which outlets a figure covers, as a person reads it: every outlet, the named
 * one or two, or "N of M". Empty `picked` means every outlet. With one outlet
 * there is nothing to say, so the scope is hidden (null).
 */
export function scopeSummary(
  outlets: readonly ScopeOutlet[],
  picked: readonly string[],
): { kind: "all" | "named" | "some"; names: string[]; count: number; total: number } | null {
  if (outlets.length <= 1) return null;
  const chosen =
    picked.length === 0 ? outlets : outlets.filter((outlet) => picked.includes(outlet.id));
  if (chosen.length === outlets.length) {
    return {
      kind: "all",
      names: chosen.map((o) => o.name),
      count: chosen.length,
      total: outlets.length,
    };
  }
  return {
    kind: chosen.length <= 2 ? "named" : "some",
    names: chosen.map((o) => o.name),
    count: chosen.length,
    total: outlets.length,
  };
}

function useScopeWords() {
  const { t } = useLingui();
  return (summary: NonNullable<ReturnType<typeof scopeSummary>>) =>
    summary.kind === "all"
      ? t`All outlets`
      : summary.kind === "named"
        ? summary.names.join(", ")
        : t`${summary.count} of ${summary.total} outlets`;
}

/** A capped list: the first `cap` items, and a button for the rest. */
export function CappedList<T>({
  items,
  cap = LIST_CAP,
  render,
  className = "",
  testId,
}: {
  items: readonly T[];
  cap?: number;
  render: (item: T) => React.ReactNode;
  className?: string;
  testId?: string;
}) {
  const { t } = useLingui();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, cap);
  return (
    <>
      <ul className={className} data-testid={testId}>
        {shown.map(render)}
      </ul>
      {items.length > cap ? (
        <button
          type="button"
          className="owner-show-all self-start text-body-sm font-medium text-primary"
          aria-expanded={all}
          onClick={() => setAll((current) => !current)}
        >
          {all ? t`Show fewer` : t`Show all (${items.length})`}
        </button>
      ) : null}
    </>
  );
}

/**
 * The scope of every figure on the page, said once under the title: "All
 * outlets", the outlet names, or "3 of 12 outlets", with a drill-down to which
 * ones. Hidden for a restaurant with one outlet.
 */
export function OutletScope({
  outlets,
  picked,
}: {
  outlets: readonly ScopeOutlet[];
  picked: readonly string[];
}) {
  const words = useScopeWords();
  const summary = scopeSummary(outlets, picked);
  if (!summary) return null;
  const text = words(summary);
  return (
    <details className="owner-scope" data-testid="outlet-scope" data-scope={summary.kind}>
      <summary className="owner-scope-summary" title={summary.names.join(", ")}>
        <span className="owner-truncate">{text}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </summary>
      <div className="owner-scope-panel">
        <CappedList
          items={summary.names}
          className="flex flex-col gap-1"
          testId="outlet-scope-list"
          render={(name) => (
            <li key={name} className="owner-truncate text-body-sm" title={name}>
              {name}
            </li>
          )}
        />
      </div>
    </details>
  );
}

/**
 * Pick outlets: one button that says the current scope, opening a list of
 * every outlet with a tick box, a search when the list is long, and the first
 * few shown with "Show all (N)". At least one outlet stays ticked.
 */
export function OutletPicker({
  outlets,
  picked,
  onChange,
}: {
  outlets: readonly ScopeOutlet[];
  picked: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useLingui();
  const words = useScopeWords();
  const [query, setQuery] = useState("");
  const labelId = useId();
  const summary = scopeSummary(outlets, picked);
  if (!summary) return null;
  const ticked = (id: string) => picked.length === 0 || picked.includes(id);
  const toggle = (id: string) => {
    const shown = picked.length === 0 ? outlets.map((item) => item.id) : [...picked];
    const next = shown.includes(id) ? shown.filter((item) => item !== id) : [...shown, id];
    // Nothing ticked is not a filter; keep at least one outlet.
    if (next.length === 0) return;
    onChange(next.length === outlets.length ? [] : next);
  };
  const needle = query.trim().toLowerCase();
  const found = needle
    ? outlets.filter((outlet) => outlet.name.toLowerCase().includes(needle))
    : outlets;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-label text-muted-foreground" id={labelId}>
        {t`Outlets`}
      </span>
      <details className="owner-scope owner-picker" data-testid="outlet-picker">
        <summary
          className="owner-input owner-scope-summary"
          aria-labelledby={labelId}
          title={summary.names.join(", ")}
        >
          <span className="owner-truncate">{words(summary)}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </summary>
        <div className="owner-scope-panel flex flex-col gap-2">
          <label className="flex items-center gap-2 text-body-sm font-medium">
            <input type="checkbox" checked={summary.kind === "all"} onChange={() => onChange([])} />
            {t`All outlets (${outlets.length})`}
          </label>
          {outlets.length > LIST_CAP ? (
            <input
              type="search"
              className="owner-input"
              placeholder={t`Find an outlet`}
              aria-label={t`Find an outlet`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          <CappedList
            key={needle}
            items={found}
            className="flex flex-col gap-1"
            testId="outlet-picker-list"
            render={(outlet) => (
              <li key={outlet.id}>
                <label className="flex min-w-0 items-center gap-2 text-body-sm" title={outlet.name}>
                  <input
                    type="checkbox"
                    checked={ticked(outlet.id)}
                    onChange={() => toggle(outlet.id)}
                  />
                  <span className="owner-truncate">{outlet.name}</span>
                </label>
              </li>
            )}
          />
        </div>
      </details>
    </div>
  );
}
