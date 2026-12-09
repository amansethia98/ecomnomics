import type {
  OwnerDatePreset,
  ToplineApp,
  ToplineCard,
  ToplineCardKey,
  ToplineData,
  ToplinePanel,
} from "@rakazo/contracts";
import {
  addIsoDays,
  comparisonRange,
  formatOwnerDateRange,
  TOPLINE_CARD_DEFS,
  TOPLINE_TOP_ROW,
} from "@rakazo/contracts";
import { assembleTopline } from "@rakazo/db/topline-assemble";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataCallout } from "../blocks/data-callout";
import { Segmented } from "../blocks/filter-bar";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerPageHeader } from "../blocks/page-header";
import { InfoTooltip } from "../overview/info-tooltip";
import { OverviewChart } from "../overview/overview-chart";
import {
  grainShowsCompare,
  platformOnlyLabel,
  sliceDaily,
  trendGrainRange,
  trendSubtitle,
} from "../overview/overview-labels";
import type { TrendGrain, TrendMetric } from "../overview/overview-model";
import {
  changeArrow,
  changePct,
  formatChangePct,
  formatCount,
  formatPctCard,
  formatRupeeCard,
  lastUpdatedLabel,
  OVERVIEW_PRESET_LABELS,
  roundedChangePct,
} from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { ToplineFixtureOptions } from "./topline-fixture";
import { toplineFixtureInput } from "./topline-fixture";
import { fillMissingDays, missingDaysText } from "./topline-missing-days";

const PRESETS: OwnerDatePreset[] = [
  "latest_day",
  "last_7",
  "last_30",
  "last_week",
  "last_month",
  "this_month",
  "last_90",
  "custom",
];

/** Same breakpoint as the CSS: at or under 700px the card grids have two columns. */
const NARROW_PX = 700;

const TREND_CARDS = ["gov", "orders", "aov"] as const;
type TrendCard = (typeof TREND_CARDS)[number];
const METRIC_OF: Record<TrendCard, TrendMetric> = { gov: "sales", orders: "orders", aov: "aov" };

/** Short names for the note that stands in for hidden per-order cards. */
const NOTE_NAMES: Partial<Record<ToplineCardKey, string>> = {
  max: "Max",
  min: "Min",
  median: "Median",
  packaging: "Total Packaging",
  packaging_pct: "Packaging %",
};

export type ToplineLiveQuery = OverviewLiveQuery;
export type ToplineLiveState = OverviewLiveState;

function presetDates(
  preset: OwnerDatePreset,
  asOf: string,
  custom?: { from: string; toInclusive: string },
): string {
  if (preset === "custom" && !custom) return "Pick start and end";
  return comparisonRange({ preset, asOf, compare: "off", custom }).currentLabel;
}

function isNarrow(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= NARROW_PX;
}

function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function cardValue(card: ToplineCard): string {
  if (card.unit === "count") return formatCount(card.value);
  if (card.unit === "pct") return formatPctCard(card.value);
  return formatRupeeCard(card.value);
}

type Cell = { kind: "card"; card: ToplineCard } | { kind: "note"; cards: ToplineCard[] };

/**
 * The two card rows. Hidden per-order cards never leave a hole and never repeat a note: the
 * first hidden slot holds one note naming every hidden card, the other hidden cards are left
 * out, and a row with nothing left to show is dropped.
 */
export function toplineRows(cards: readonly ToplineCard[]): Cell[][] {
  const hidden = cards.filter((card) => card.state === "hidden");
  const rows = [
    cards.filter((card) => TOPLINE_TOP_ROW.includes(card.key)),
    cards.filter((card) => !TOPLINE_TOP_ROW.includes(card.key)),
  ];
  let noted = false;
  return rows
    .map((row) => {
      const cells: Cell[] = [];
      for (const card of row) {
        if (card.state !== "hidden") cells.push({ kind: "card", card });
        else if (!noted) {
          noted = true;
          cells.push({ kind: "note", cards: hidden });
        }
      }
      return cells;
    })
    .filter((cells) => cells.length > 0);
}

export function ToplineScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: ToplineData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live: ToplineLiveState;
  /** Filters to open on (the dev page's URL); later changes are the screen's own. */
  initial?: Partial<ToplineLiveQuery>;
}) {
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [customDraft, setCustomDraft] = useState({ from: "", toInclusive: "" });
  const [pickingCustom, setPickingCustom] = useState(false);
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  const [outletIds, setOutletIds] = useState<string[] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersBtnRef = useRef<HTMLButtonElement>(null);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [grain, setGrain] = useState<TrendGrain>("day");
  const [metric, setMetric] = useState<TrendMetric>("sales");
  const [narrow, setNarrow] = useState(isNarrow);

  useEffect(() => {
    const update = () => setNarrow(isNarrow());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare, custom }),
    [preset, data.asOf, compare, custom],
  );

  const onQuery = live.onQuery;
  useEffect(() => {
    if (preset === "custom" && !custom) return;
    if (outletIds !== null && outletIds.length === 0) return;
    onQuery({
      preset,
      custom: preset === "custom" ? custom : undefined,
      compare,
      platform,
      outletIds,
      grain,
    });
  }, [onQuery, preset, custom, compare, platform, outletIds, grain]);

  const applyCustom = (from: string, toInclusive: string) => {
    if (!from || !toInclusive || from > toInclusive) return;
    setCustom({ from, toInclusive });
    setPreset("custom");
    setPickingCustom(false);
    setFiltersOpen(false);
  };

  const onPresetClick = (item: OwnerDatePreset) => {
    if (item === "custom") {
      setPickingCustom(true);
      return;
    }
    setPreset(item);
    setPickingCustom(false);
    setFiltersOpen(false);
  };

  const viewSettled = () => {
    const view = data.gate.settledView;
    if (!view) return;
    setCustomDraft({ from: view.from, toInclusive: view.toInclusive });
    applyCustom(view.from, view.toInclusive);
  };

  useEffect(() => {
    if (!filtersOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setFiltersOpen(false);
      filtersBtnRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [filtersOpen]);

  const apps: ToplineApp[] = data.platforms.map((block) => block.platform);
  const govTotal = data.platforms.reduce((total, block) => total + (block.govPaise ?? 0), 0);
  const shareOf = (app: ToplineApp) => {
    const block = data.platforms.find((item) => item.platform === app);
    return govTotal > 0 && block?.govPaise ? (block.govPaise / govTotal) * 100 : 0;
  };
  const rangeEnd = addIsoDays(range.current.to, -1);
  const grainRange =
    grain === "day"
      ? { from: range.current.from, toInclusive: rangeEnd }
      : trendGrainRange(grain, rangeEnd);
  const slicedDaily = sliceDaily(data.historyDaily, grainRange.from, grainRange.toInclusive);
  const compareWindow = range.compare
    ? { from: range.compare.from, toInclusive: addIsoDays(range.compare.to, -1) }
    : null;
  const slicedCompare = compareWindow
    ? sliceDaily(data.historyDaily, compareWindow.from, compareWindow.toInclusive)
    : [];
  const filled =
    grain === "day"
      ? fillMissingDays(
          slicedDaily,
          grainRange.from,
          grainRange.toInclusive,
          compareWindow ? slicedCompare : undefined,
        )
      : { current: slicedDaily, compare: slicedCompare, missing: [] as string[] };
  const trendDaily = filled.current;
  const trendCompare = filled.compare;
  const missingNote =
    filled.missing.length > 0
      ? `No data for ${missingDaysText(filled.missing)} in this chart range; the trend line breaks there.`
      : undefined;
  const compareOff = compare === "off" || range.compareOff;
  const grainCompareOff = !grainShowsCompare(grain, compareOff);
  const subtitle = trendSubtitle({
    metric,
    grain,
    currentLabel:
      grain === "day"
        ? range.currentLabel
        : formatOwnerDateRange(grainRange.from, grainRange.toInclusive, "always"),
    compareLabel: range.compareLabel,
    compareOff: grainCompareOff,
    platform,
  })
    .replace(/^Sales/, "Gross order value ≈ estimate")
    .replace(/^AOV/, "AOV ≈ estimate");
  const noEarlier = range.compareLabel === "No earlier data to compare";
  const outletCount = data.outlets.length;
  const noteText = (cards: readonly ToplineCard[]) => {
    const names = cards.map((card) => NOTE_NAMES[card.key] ?? card.label);
    return `${listWords(names)} ${names.length === 1 ? "shows" : "show"} once payout files cover this range.`;
  };
  const filesLine = `Payout files cover: ${data.platforms
    .map((block) =>
      block.settledThrough
        ? `${block.name} to ${formatOwnerDateRange(block.settledThrough, block.settledThrough, "never")}`
        : `${block.name} not in yet`,
    )
    .join(" · ")}`;

  const renderGrid = (cells: readonly Cell[], testId: string) => (
    <div key={testId} className="grid g4 tl-grid" data-testid={testId}>
      {cells.map((cell) =>
        cell.kind === "card" ? (
          <ToplineCardView
            key={cell.card.key}
            card={cell.card}
            selected={
              (TREND_CARDS as readonly string[]).includes(cell.card.key) &&
              METRIC_OF[cell.card.key as TrendCard] === metric
            }
            compareOff={compareOff}
            noEarlier={noEarlier}
            onSelect={
              (TREND_CARDS as readonly string[]).includes(cell.card.key)
                ? () => setMetric(METRIC_OF[cell.card.key as TrendCard])
                : undefined
            }
          />
        ) : (
          <div
            key={cell.cards.map((card) => card.key).join(",")}
            className="card tl-note"
            data-note={cell.cards.map((card) => card.key).join(",")}
          >
            {/* Same parts as a card, invisible, so the note is exactly one card tall. */}
            <div className="tl-ghost" aria-hidden="true">
              <div className="t">&nbsp;</div>
              <div className="v">&nbsp;</div>
              <div className="ch">&nbsp;</div>
            </div>
            <div className="tl-note-body">
              <p>{noteText(cell.cards)}</p>
              {data.gate.settledView ? (
                <button type="button" className="tl-note-link" onClick={viewSettled}>
                  View settled period ›
                </button>
              ) : null}
            </div>
          </div>
        ),
      )}
    </div>
  );

  return (
    <div
      className="owner-dash ecomnomics"
      data-theme="light"
      data-testid="owner-topline"
      data-updating={live.loading ? "" : undefined}
      aria-busy={live.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Topline" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader title="Topline" subtitle="Order value, order count and order size">
              <OutletPicker
                outlets={data.outlets}
                selectedIds={outletIds}
                onChange={setOutletIds}
                open={outletPickerOpen}
                onOpenChange={(open) => {
                  setOutletPickerOpen(open);
                  if (open) setFiltersOpen(false);
                }}
              />
              <div className="filters">
                <button
                  type="button"
                  ref={filtersBtnRef}
                  className="btn"
                  data-testid="filters-btn"
                  aria-expanded={filtersOpen}
                  aria-controls="topline-filters"
                  onClick={() => {
                    setFiltersOpen((open) => {
                      const next = !open;
                      if (next) setOutletPickerOpen(false);
                      return next;
                    });
                  }}
                >
                  ⚲ Filters
                </button>
                {filtersOpen ? (
                  <div
                    id="topline-filters"
                    className="filter-panel"
                    role="dialog"
                    aria-label="Filters"
                  >
                    {new Set(data.outlets.flatMap((outlet) => outlet.platforms ?? [])).size > 1 ? (
                      <Segmented
                        label="Platform"
                        options={[
                          { id: "all" as const, label: "All" },
                          { id: "zomato" as const, label: "Zomato" },
                          { id: "swiggy" as const, label: "Swiggy" },
                        ]}
                        value={platform}
                        onChange={setPlatform}
                      />
                    ) : null}
                    <h2>Date range</h2>
                    {PRESETS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className="filter-choice"
                        aria-pressed={
                          item === "custom" ? preset === "custom" || pickingCustom : preset === item
                        }
                        onClick={() => onPresetClick(item)}
                      >
                        {OVERVIEW_PRESET_LABELS[item]}
                        <span className="dates">{presetDates(item, data.asOf, custom)}</span>
                      </button>
                    ))}
                    {pickingCustom ? (
                      <div className="filter-custom">
                        <label>
                          Start
                          <input
                            type="date"
                            aria-label="Custom start date"
                            value={customDraft.from}
                            onChange={(event) => {
                              const next = { ...customDraft, from: event.target.value };
                              setCustomDraft(next);
                              applyCustom(next.from, next.toInclusive);
                            }}
                          />
                        </label>
                        <label>
                          End
                          <input
                            type="date"
                            aria-label="Custom end date"
                            value={customDraft.toInclusive}
                            onChange={(event) => {
                              const next = { ...customDraft, toInclusive: event.target.value };
                              setCustomDraft(next);
                              applyCustom(next.from, next.toInclusive);
                            }}
                          />
                        </label>
                      </div>
                    ) : null}
                    <label className="filter-toggle">
                      <input
                        type="checkbox"
                        checked={compare === "on"}
                        onChange={(event) => setCompare(event.target.checked ? "on" : "off")}
                      />{" "}
                      Compare with last period
                    </label>
                  </div>
                ) : null}
              </div>
            </OwnerPageHeader>
            <div className="chipsrow">
              <span className="c">
                <i className="live" />
                Daily reports till{" "}
                <b>
                  {data.platforms.length > 0
                    ? data.platforms
                        .map((block) =>
                          block.latestDaily
                            ? `${block.name} ${formatOwnerDateRange(block.latestDaily, block.latestDaily, "never")}`
                            : `${block.name} not in yet`,
                        )
                        .join(" · ")
                    : data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}
                </b>
              </span>
              <span className="c">
                <CalendarIcon />
                <b>{OVERVIEW_PRESET_LABELS[preset]}</b>
                <span className="dates">· {range.currentLabel}</span>
              </span>
              {!range.compareOff && range.compareLabel ? (
                <span className="c" data-compare-chip>
                  <CompareIcon />
                  Last Period ·{" "}
                  <span className="dates">{range.compareLabel.replace(/^vs\s/, "")}</span>
                </span>
              ) : null}
              {platformOnlyLabel(platform) ? (
                <span className="c" data-platform-chip>
                  {platformOnlyLabel(platform)}
                </span>
              ) : null}
            </div>
            <DataCallout
              apps={data.platforms.map((block) => ({
                name: block.name,
                latestDaily: block.latestDaily,
              }))}
              notes={
                data.platforms.length > 0 ? [filesLine, data.lagNote, missingNote, data.note] : []
              }
            />
            {live.loading ? (
              <p className="sr-only" data-testid="topline-updating" aria-live="polite">
                Updating figures…
              </p>
            ) : null}
            {live.error ? (
              <p className="owner-live-status" data-testid="topline-error" role="alert">
                Couldn't update your figures.{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  Try again
                </button>
              </p>
            ) : null}
            {toplineRows(data.cards).map((cells, index) =>
              renderGrid(cells, `topline-row-${index + 1}`),
            )}
            {data.platforms.length > 0 ? (
              <div className="panel" data-testid="platform-split">
                <div className="ph">
                  <div>
                    <div className="pt">Platform Split</div>
                  </div>
                  {data.platforms.length === 2 ? (
                    <div className="share">
                      <span className="bar">
                        <i
                          style={{
                            width: `${shareOf("zomato")}%`,
                            background: "var(--owner-zomato)",
                          }}
                        />
                        <i
                          style={{
                            width: `${shareOf("swiggy")}%`,
                            background: "var(--owner-swiggy)",
                          }}
                        />
                      </span>
                      {Math.round(shareOf("zomato"))}/{Math.round(shareOf("swiggy"))}
                    </div>
                  ) : null}
                </div>
                <div className={data.platforms.length === 1 ? "plats single" : "plats"}>
                  {data.platforms.map((block) => (
                    <div key={block.platform} className="plat" data-plat={block.platform}>
                      <div className="top">
                        <span className={block.platform === "zomato" ? "pill pz" : "pill ps2"}>
                          <span className="lg">{block.platform === "zomato" ? "Z" : "S"}</span>
                          {block.name}
                        </span>
                        <span className="sh">{Math.round(shareOf(block.platform))}% share</span>
                      </div>
                      <div className="mg">
                        <Metric label="GOV ≈" value={formatRupeeCard(block.govPaise)} emphasis />
                        <Metric label="Orders" value={formatCount(block.orders)} />
                        <Metric label="AOV ≈" value={formatRupeeCard(block.aovPaise)} />
                        <Metric label="Median" value={formatRupeeCard(block.medianPaise)} />
                        <Metric label="Max" value={formatRupeeCard(block.maxPaise)} />
                        <Metric label="Min" value={formatRupeeCard(block.minPaise)} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="panel" data-testid="trends">
              <div className="ph">
                <div>
                  <div className="pt">
                    Trends
                    <InfoTooltip label="Trends weeks" className="i week-i tl-info">
                      {
                        "Daily follows the selected date range and can compare with the previous period. Weekly shows the last 8 weeks ending at this range, Monday to Sunday. Monthly shows the last 6 months ending at this range. Gross order value and AOV are estimates from the daily reports."
                      }
                    </InfoTooltip>
                  </div>
                  <div className="ps" data-testid="trend-subtitle">
                    {subtitle}
                  </div>
                </div>
                <div className="tools">
                  <div className="seg">
                    {(["day", "week", "month"] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={grain === item ? "on" : ""}
                        onClick={() => setGrain(item)}
                      >
                        {item === "day" ? "Daily" : item === "week" ? "Weekly" : "Monthly"}
                      </button>
                    ))}
                  </div>
                  <div className="seg big">
                    {(["sales", "orders", "aov", "platform", "outlet"] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={metric === item ? "on" : ""}
                        disabled={item === "outlet" && outletCount < 2}
                        title={
                          item === "outlet" && outletCount < 2 ? "You have 1 outlet" : undefined
                        }
                        onClick={() => setMetric(item)}
                      >
                        {item === "sales"
                          ? "GOV"
                          : item === "aov"
                            ? "AOV"
                            : item[0]?.toUpperCase() + item.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <OverviewChart
                daily={trendDaily}
                compareDaily={grainCompareOff ? [] : trendCompare}
                apps={apps}
                outlets={
                  outletIds === null
                    ? data.outlets
                    : data.outlets.filter((item) => outletIds.includes(item.id))
                }
                metric={metric}
                grain={grain}
                narrow={narrow}
                asOf={data.asOf}
                compareOff={grainCompareOff}
                platform={platform}
                compareRangeLabel={range.compareLabel}
                showLegendDay
                keepAllDayLabels
              />
            </div>
            {data.mealtime || data.billSize ? (
              <div className="tl-pair">
                {data.mealtime ? (
                  <BarsPanel
                    title="Mealtime"
                    subtitle={`Orders by time of day · ${range.currentLabel}`}
                    app="zomato"
                    panel={data.mealtime}
                    testId="mealtime"
                  />
                ) : null}
                {data.billSize ? (
                  <BarsPanel
                    title="Bill Size"
                    subtitle={`Orders by bill size · ${range.currentLabel}`}
                    app="swiggy"
                    panel={data.billSize}
                    testId="bill-size"
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function ToplineCardView({
  card,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  card: ToplineCard;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect?: () => void;
}) {
  const pct = changePct(card.value, card.previous);
  const shownPct = formatChangePct(pct);
  const rounded = pct == null ? null : roundedChangePct(pct);
  const packaging = card.key === "packaging" || card.key === "packaging_pct";
  const tone = rounded == null || rounded === 0 || packaging ? "flat" : rounded > 0 ? "up" : "dn";
  const estimate = card.kind === "estimate";
  const def = TOPLINE_CARD_DEFS.find((item) => item.key === card.key);
  let change: ReactNode = "\u00a0";
  let changeTitle: string | undefined;
  if (!compareOff && card.state === "shown") {
    if (noEarlier) {
      change = "No earlier data";
      changeTitle = "No earlier data to compare";
    } else if (shownPct && card.value != null) {
      change = (
        <>
          <span className={tone}>
            {changeArrow(pct)} {shownPct}
          </span>{" "}
          vs prev
        </>
      );
      changeTitle = `${shownPct} vs last period`;
    }
  }
  return (
    <div className={`card${selected ? " sel" : ""}`} data-card={card.key} data-state={card.state}>
      {onSelect ? (
        <button
          type="button"
          className="card-hit"
          title={card.label}
          aria-pressed={selected}
          aria-label={card.label}
          onClick={onSelect}
        />
      ) : null}
      <div className="t" title={card.label}>
        {card.label}
        {estimate ? <span className="tl-est">≈ estimate</span> : null}
      </div>
      {card.state === "not-in" ? (
        <div className="v tl-na" title="Payout files do not carry packaging for this range yet.">
          Not in yet
        </div>
      ) : (
        <div className="v">{cardValue(card)}</div>
      )}
      <div className="ch" title={changeTitle}>
        {change}
      </div>
      <InfoTooltip label={card.label}>{def?.tooltip ?? card.tooltip}</InfoTooltip>
    </div>
  );
}

function BarsPanel({
  title,
  subtitle,
  app,
  panel,
  testId,
}: {
  title: string;
  subtitle: string;
  app: ToplineApp;
  panel: ToplinePanel;
  testId: string;
}) {
  const max = Math.max(1, ...panel.counts.map((value) => value ?? 0));
  const colour = app === "zomato" ? "var(--owner-zomato)" : "var(--owner-swiggy)";
  return (
    <div className="panel" data-testid={testId}>
      <div className="ph">
        <div>
          <div className="pt">{title}</div>
          <div className="ps">{subtitle}</div>
        </div>
        <span className={app === "zomato" ? "pill pz" : "pill ps2"}>
          <span className="lg">{app === "zomato" ? "Z" : "S"}</span>
          {app === "zomato" ? "Zomato" : "Swiggy"}
        </span>
      </div>
      {panel.labels.map((label, index) => {
        const value = panel.counts[index] ?? null;
        return (
          <div key={label} className="hb">
            <span>{label}</span>
            <span className="tr">
              <i style={{ width: `${((value ?? 0) / max) * 100}%`, background: colour }} />
            </span>
            <b>{value == null ? "—" : value.toLocaleString("en-IN")}</b>
          </div>
        );
      })}
    </div>
  );
}

function Metric({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div>
      <div className="l">{label}</div>
      <div className={emphasis ? "n g" : "n"}>{value}</div>
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
    </svg>
  );
}

function CompareIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.6h2.6M8 5v3.2l2 1.3" />
    </svg>
  );
}

/**
 * Topline on made-up rows: every filter change runs the same assembler as the API, so the date
 * picker and the settled gate behave like the live page. Dev page and dev fallback only.
 */
export function ToplineFixtureScreen({
  fixture,
  showSidebar = true,
  sidebarLinks,
  compareDefault = "on",
}: {
  fixture: ToplineFixtureOptions;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
}) {
  const [query, setQuery] = useState<ToplineLiveQuery>({
    preset: "last_7",
    compare: compareDefault,
    platform: "all",
    outletIds: null,
    grain: "day",
  });
  const fixtureKey = JSON.stringify(fixture);
  const input = useMemo(
    () => toplineFixtureInput(JSON.parse(fixtureKey) as ToplineFixtureOptions),
    [fixtureKey],
  );
  const data = useMemo(
    () =>
      assembleTopline({
        ...input,
        request: {
          preset: query.preset,
          custom: query.custom,
          compare: query.compare,
          grain: query.grain,
          platform: query.platform ?? "all",
        },
        selectedOutletIds: query.outletIds ?? input.outlets.map((outlet) => outlet.id),
      }),
    [input, query],
  );
  const onQuery = useCallback((next: ToplineLiveQuery) => setQuery(next), []);
  const onRetry = useCallback(() => undefined, []);
  return (
    <ToplineScreen
      data={data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      compareDefault={compareDefault}
      live={{ onQuery, loading: false, error: false, onRetry }}
    />
  );
}
