import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { FilterCompare, FilterPeriod, MetricsFilter } from "./filter";
import { defaultFilter, periodFilter, sameFilter } from "./filter";
import type { BlockPlatform } from "./format";
import { shortDay } from "./format";

interface Outlet {
  id: string;
  name: string;
}

/**
 * Outlets, platform, period and compare-with. Changes wait for Apply; Reset
 * goes back to the defaults. Applied choices show as chips that can be removed.
 */
export function FilterBar({
  value,
  today,
  outlets,
  platforms,
  onApply,
}: {
  value: MetricsFilter;
  today: string;
  outlets: readonly Outlet[];
  platforms: ReadonlyArray<"zomato" | "swiggy">;
  onApply: (next: MetricsFilter) => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const defaults = defaultFilter(today);
  const dirty = !sameFilter(draft, value);
  const platformLabel: Record<BlockPlatform, string> = {
    all: t`All`,
    zomato: t`Zomato`,
    swiggy: t`Swiggy`,
  };
  const periodLabel: Record<FilterPeriod, string> = {
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    custom: t`Custom`,
  };
  const compareLabel: Record<FilterCompare, string> = {
    none: t`No comparison`,
    previous_period: t`Previous period`,
    same_weekday_last_week: t`Same weekday last week`,
    wow: t`Week before`,
    mom: t`Month before`,
  };
  const choosePeriod = (period: FilterPeriod) => {
    if (period === "custom") setDraft({ ...draft, period });
    else setDraft(periodFilter(period, today, draft));
  };
  const toggleOutlet = (id: string) => {
    const picked = draft.outletIds.includes(id)
      ? draft.outletIds.filter((item) => item !== id)
      : [...draft.outletIds, id];
    setDraft({ ...draft, outletIds: picked.length === outlets.length ? [] : picked });
  };
  const chips: Array<{ id: string; label: string; clear: () => MetricsFilter }> = [];
  if (value.outletIds.length > 0) {
    const names = outlets
      .filter((item) => value.outletIds.includes(item.id))
      .map((item) => item.name);
    chips.push({
      id: "outlets",
      label: names.join(", "),
      clear: () => ({ ...value, outletIds: [] }),
    });
  }
  if (value.platform !== "all") {
    chips.push({
      id: "platform",
      label: platformLabel[value.platform],
      clear: () => ({ ...value, platform: "all" }),
    });
  }
  chips.push({
    id: "period",
    label: `${periodLabel[value.period]} · ${shortDay(value.from)}–${shortDay(addIsoDays(value.to, -1))}`,
    clear: () => ({
      ...defaults,
      outletIds: value.outletIds,
      platform: value.platform,
      compare: value.compare,
    }),
  });
  if (value.compare !== "none") {
    chips.push({
      id: "compare",
      label: t`vs ${compareLabel[value.compare]}`,
      clear: () => ({ ...value, compare: "none" }),
    });
  }

  return (
    <section
      className="owner-filter flex flex-col gap-3 rounded-xl border border-border bg-background p-3"
      aria-label={t`Filters`}
    >
      <div className="flex flex-wrap items-end gap-3">
        {outlets.length > 1 ? (
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="mb-1 text-label text-muted-foreground">{t`Outlets`}</legend>
            {outlets.map((outlet) => (
              <label key={outlet.id} className="flex items-center gap-1 text-body-sm">
                <input
                  type="checkbox"
                  checked={draft.outletIds.length === 0 || draft.outletIds.includes(outlet.id)}
                  onChange={() =>
                    draft.outletIds.length === 0
                      ? setDraft({
                          ...draft,
                          outletIds: outlets
                            .filter((item) => item.id !== outlet.id)
                            .map((item) => item.id),
                        })
                      : toggleOutlet(outlet.id)
                  }
                />
                {outlet.name}
              </label>
            ))}
          </fieldset>
        ) : null}
        {platforms.length > 1 ? (
          <Segmented
            label={t`Platform`}
            options={(["all", "zomato", "swiggy"] as const).map((id) => ({
              id,
              label: platformLabel[id],
            }))}
            value={draft.platform}
            onChange={(platform) => setDraft({ ...draft, platform })}
          />
        ) : null}
        <Segmented
          label={t`Period`}
          options={(["daily", "weekly", "monthly", "custom"] as const).map((id) => ({
            id,
            label: periodLabel[id],
          }))}
          value={draft.period}
          onChange={choosePeriod}
        />
        {draft.period === "custom" ? (
          <div className="flex items-end gap-2">
            <label className="flex flex-col text-label text-muted-foreground">
              {t`From`}
              <input
                type="date"
                className="owner-input"
                value={draft.from}
                max={addIsoDays(today, -1)}
                onChange={(event) =>
                  event.target.value && setDraft({ ...draft, from: event.target.value })
                }
              />
            </label>
            <label className="flex flex-col text-label text-muted-foreground">
              {t`To`}
              <input
                type="date"
                className="owner-input"
                value={addIsoDays(draft.to, -1)}
                max={addIsoDays(today, -1)}
                onChange={(event) =>
                  event.target.value &&
                  setDraft({ ...draft, to: addIsoDays(event.target.value, 1) })
                }
              />
            </label>
          </div>
        ) : null}
        <label className="flex flex-col text-label text-muted-foreground">
          {t`Compare with`}
          <select
            className="owner-input"
            value={draft.compare}
            onChange={(event) =>
              setDraft({ ...draft, compare: event.target.value as FilterCompare })
            }
          >
            {(Object.keys(compareLabel) as FilterCompare[]).map((id) => (
              <option key={id} value={id}>
                {compareLabel[id]}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply(defaults)}>
            {t`Reset`}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!dirty || draft.from >= draft.to}
            onClick={() => onApply(draft)}
          >
            {t`Apply`}
          </Button>
        </div>
      </div>
      <ul className="flex flex-wrap gap-2" aria-label={t`Applied filters`}>
        {chips.map((chip) => (
          <li key={chip.id} className="owner-chip" data-chip={chip.id}>
            {chip.label}
            <button
              type="button"
              aria-label={t`Remove ${chip.label}`}
              onClick={() => onApply(chip.clear())}
            >
              <X aria-hidden="true" className="size-3" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset aria-label={label} className="flex flex-col gap-1">
      <legend className="mb-1 text-label text-muted-foreground">{label}</legend>
      <div className="owner-segmented">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
