import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useCompareWords, windowDays } from "./compare-words";
import type { FilterCompare, FilterPeriod, MetricsFilter } from "./filter";
import { periodFilter } from "./filter";
import type { NamedPlatform } from "./platforms";
import { usePlatformName } from "./platforms";
import { OutletPicker } from "./scope";

interface Outlet {
  id: string;
  name: string;
}

/** Up to this many platforms are buttons; more become one list. */
const MAX_PLATFORM_BUTTONS = 4;

const COMPARE_KINDS: FilterCompare[] = [
  "none",
  "previous_period",
  "same_weekday_last_week",
  "wow",
  "mom",
];

/**
 * Outlets, platform, period and compare-with. Every pick applies at once; only
 * a Custom date pair waits for its own confirm button, so a half-chosen range
 * never reads the numbers. The page header already says
 * what is applied, so there are no chips; Reset puts every filter back to its default.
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
  platforms: readonly NamedPlatform[];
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
  const nameOf = usePlatformName();
  const platformLabel = (id: string) => (id === "all" ? t`All` : nameOf(id));
  const periodLabel: Record<FilterPeriod, string> = {
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    custom: t`Custom`,
  };
  const compareWords = useCompareWords();
  const rangeDays = windowDays(value.from, value.to);
  const compareLabel = (kind: FilterCompare) => compareWords(kind, rangeDays).name;
  const choosePeriod = (period: FilterPeriod) => {
    if (period === "custom") {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    onChange(periodFilter(period, today, value));
  };
  const customActive = customOpen || value.period === "custom";
  return (
    <section className="owner-filter flex flex-col" aria-label={t`Filters`}>
      <div className="flex flex-wrap items-end gap-3">
        {outlets.length > 1 ? (
          <OutletPicker
            outlets={outlets}
            picked={value.outletIds}
            onChange={(outletIds) => onChange({ ...value, outletIds })}
          />
        ) : null}
        {platforms.length > 1 && platforms.length <= MAX_PLATFORM_BUTTONS ? (
          <Segmented
            label={t`Platform`}
            options={["all", ...platforms].map((id) => ({ id, label: platformLabel(id) }))}
            value={value.platform}
            onChange={(platform) => onChange({ ...value, platform })}
          />
        ) : platforms.length > MAX_PLATFORM_BUTTONS ? (
          // Many platforms: one list instead of a row of buttons that would wrap.
          <label className="flex flex-col text-label text-muted-foreground">
            {t`Platform`}
            <select
              className="owner-input"
              data-testid="platform-select"
              value={value.platform}
              onChange={(event) => onChange({ ...value, platform: event.target.value })}
            >
              {["all", ...platforms].map((id) => (
                <option key={id} value={id}>
                  {platformLabel(id)}
                </option>
              ))}
            </select>
          </label>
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
            {COMPARE_KINDS.map((id) => (
              <option key={id} value={id}>
                {compareLabel(id)}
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
            title={option.label}
            onClick={() => onChange(option.id)}
          >
            <span className="owner-truncate">{option.label}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
