import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { FilterCompare, FilterPeriod, MetricsFilter } from "./filter";
import { defaultFilter, periodFilter } from "./filter";
import type { BlockPlatform } from "./format";
import { shortDay } from "./format";

interface Outlet {
  id: string;
  name: string;
}

/**
 * Outlets, platform, period and compare-with. Every pick applies at once; only
 * a Custom date pair waits for its own confirm button, so a half-chosen range
 * never reads the numbers. Applied choices show as chips that can be removed;
 * Reset puts every filter back to its default.
 */
export function FilterBar({
  value,
  today,
  outlets,
  platforms,
  onChange,
  onReset,
}: {
  value: MetricsFilter;
  today: string;
  outlets: readonly Outlet[];
  platforms: ReadonlyArray<"zomato" | "swiggy">;
  onChange: (next: MetricsFilter) => void;
  onReset: () => void;
}) {
  const { t } = useLingui();
  const [customOpen, setCustomOpen] = useState(value.period === "custom");
  const [dates, setDates] = useState({ from: value.from, to: value.to });
  useEffect(() => {
    setDates({ from: value.from, to: value.to });
    if (value.period !== "custom") setCustomOpen(false);
  }, [value.from, value.to, value.period]);
  const defaults = defaultFilter(today);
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
    if (period === "custom") {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    onChange(periodFilter(period, today, value));
  };
  const toggleOutlet = (id: string) => {
    const shown = value.outletIds.length === 0 ? outlets.map((item) => item.id) : value.outletIds;
    const picked = shown.includes(id) ? shown.filter((item) => item !== id) : [...shown, id];
    // Nothing ticked is not a filter; keep at least one outlet.
    if (picked.length === 0) return;
    onChange({ ...value, outletIds: picked.length === outlets.length ? [] : picked });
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

  const customActive = customOpen || value.period === "custom";
  return (
    <section className="owner-filter flex flex-col" aria-label={t`Filters`}>
      <div className="flex flex-wrap items-end gap-3">
        {outlets.length > 1 ? (
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="mb-1 text-label text-muted-foreground">{t`Outlets`}</legend>
            {outlets.map((outlet) => (
              <label key={outlet.id} className="flex items-center gap-1 text-body-sm">
                <input
                  type="checkbox"
                  checked={value.outletIds.length === 0 || value.outletIds.includes(outlet.id)}
                  onChange={() => toggleOutlet(outlet.id)}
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
            value={value.platform}
            onChange={(platform) => onChange({ ...value, platform })}
          />
        ) : null}
        <Segmented
          label={t`Period`}
          options={(["daily", "weekly", "monthly", "custom"] as const).map((id) => ({
            id,
            label: periodLabel[id],
          }))}
          value={customActive ? "custom" : value.period}
          onChange={choosePeriod}
        />
        {customActive ? (
          <div className="flex items-end gap-2" data-testid="custom-dates">
            <label className="flex flex-col text-label text-muted-foreground">
              {t`From`}
              <input
                type="date"
                className="owner-input"
                value={dates.from}
                max={addIsoDays(today, -1)}
                onChange={(event) =>
                  event.target.value && setDates({ ...dates, from: event.target.value })
                }
              />
            </label>
            <label className="flex flex-col text-label text-muted-foreground">
              {t`To`}
              <input
                type="date"
                className="owner-input"
                value={addIsoDays(dates.to, -1)}
                max={addIsoDays(today, -1)}
                onChange={(event) =>
                  event.target.value &&
                  setDates({ ...dates, to: addIsoDays(event.target.value, 1) })
                }
              />
            </label>
            <Button
              type="button"
              size="sm"
              disabled={
                dates.from >= dates.to ||
                (value.period === "custom" && dates.from === value.from && dates.to === value.to)
              }
              onClick={() =>
                onChange({ ...value, period: "custom", from: dates.from, to: dates.to })
              }
            >
              {t`Show these dates`}
            </Button>
          </div>
        ) : null}
        <label className="flex flex-col text-label text-muted-foreground">
          {t`Compare with`}
          <select
            className="owner-input"
            value={value.compare}
            onChange={(event) =>
              onChange({ ...value, compare: event.target.value as FilterCompare })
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
          <Button type="button" size="sm" variant="ghost" onClick={onReset}>
            <RotateCcw aria-hidden="true" className="size-3.5" />
            {t`Reset`}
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
              onClick={() => onChange(chip.clear())}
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
