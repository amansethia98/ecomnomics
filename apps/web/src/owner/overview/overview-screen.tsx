import type { OwnerDatePreset, PayoutCardMetric } from "@rakazo/contracts";
import {
  addIsoDays,
  comparisonRange,
  figureInfo,
  figureInfoByLabel,
  figureLabel,
  formatOwnerDateRange,
  isAdAffected,
  payoutCard,
} from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChipsRow } from "../blocks/chips-row";
import type { AppDataSpan } from "../blocks/data-callout";
import { buildDataCallout, DataCallout } from "../blocks/data-callout";
import { Segmented } from "../blocks/filter-bar";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerPageHeader } from "../blocks/page-header";
import {
  adChargeNotes,
  PayoutMetric,
  PayoutSecondLine,
  payoutFace,
  payoutTooltip,
} from "../blocks/payout-estimate";
import { InfoTooltip } from "./info-tooltip";
import { OverviewChart } from "./overview-chart";
import { overviewFixture } from "./overview-fixture";
import { grainShowsCompare, sliceDaily, trendGrainRange, trendSubtitle } from "./overview-labels";
import type {
  OverviewCard,
  OverviewCardKey,
  OverviewData,
  PlatformBlock,
  TrendGrain,
  TrendMetric,
} from "./overview-model";
import {
  changeArrow,
  changePct,
  changeTone,
  compareWords,
  compareWordsFull,
  formatChangePct,
  formatCount,
  formatPctCard,
  formatRupeeCard,
  lastUpdatedLabel,
  OVERVIEW_PRESET_LABELS,
  salesShare,
  TOP_ROW,
} from "./overview-model";
import type { OverviewPlatformFilter } from "./overview-scope";
import { scopeOverview } from "./overview-scope";

/**
 * Callout lines kept free under the chips: the two data lines plus room for the payout-days note and
 * the lag note, so they never push the cards down. On a phone the same lines wrap, so more are kept.
 */
const OVERVIEW_CALLOUT_LINES = 3;
const OVERVIEW_CALLOUT_LINES_NARROW = 8;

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

const MAIN_NAV = [
  "Briefing",
  "Overview",
  "Topline",
  "Payouts",
  "Advertisements",
  "Discounts",
  "Charges",
  "Refunds",
  "P&L",
  "Accounting Summary",
  "Compare",
];

function presetDates(
  preset: OwnerDatePreset,
  asOf: string,
  custom?: { from: string; toInclusive: string },
): string {
  if (preset === "custom" && !custom) return "Pick start and end";
  const range = comparisonRange({ preset, asOf, compare: "off", custom });
  return range.currentLabel;
}

const TREND_CARD_KEYS = ["sales", "orders", "aov"] as const;
type TrendCardKey = (typeof TREND_CARD_KEYS)[number];

function isTrendCard(key: OverviewCardKey): key is TrendCardKey {
  return (TREND_CARD_KEYS as readonly string[]).includes(key);
}

export { trendSubtitle } from "./overview-labels";

/** What the live Overview asks the API for. */
export type OverviewLiveQuery = {
  preset: OwnerDatePreset;
  custom?: { from: string; toInclusive: string };
  compare: "on" | "off";
  platform?: OverviewPlatformFilter;
  outletIds: string[] | null;
  grain: TrendGrain;
};

/** Present only when the screen shows real figures from the API. */
export type OverviewLiveState = {
  onQuery: (query: OverviewLiveQuery) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
};

/** Sidebar entries that go somewhere, by name. The rest are pages still to come and stay plain. */
export type OverviewSidebarLinks = Partial<Record<string, string>>;

export function OverviewScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
  calloutReserve,
}: {
  data: OverviewData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  /** Filters to open on (the dev page's URL); later changes are the screen's own. */
  initial?: Partial<OverviewLiveQuery>;
  /**
   * Live Overview: the answers for every range with the same apps, outlets and compare, so the
   * callout can keep room for every line any range shows. Undefined while they load.
   */
  calloutReserve?: readonly OverviewData[];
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
  const [selected, setSelected] = useState<OverviewCardKey>("sales");
  const [grain, setGrain] = useState<TrendGrain>("day");
  const [metric, setMetric] = useState<TrendMetric>("sales");
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const update = () => setNarrow(window.innerWidth <= 700);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    if (isTrendCard(selected)) setMetric(selected);
  }, [selected]);

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare, custom }),
    [preset, data.asOf, compare, custom],
  );

  const isLive = Boolean(live);
  const scopedNow = useMemo(
    () => scopeOverview(data, { platform, outletIds }, { live: isLive }),
    [data, platform, outletIds, isLive],
  );
  // Switching the app filter shows the old answer cut to an app it has no block for, until the new
  // answer lands. Keep the app blocks and callout apps that were on screen so the page holds its
  // shape (the cards still show a dash, never another app's figures under this app's name).
  const heldApps = useRef<{
    data: OverviewData;
    platforms: PlatformBlock[];
    apps: AppDataSpan[];
  } | null>(null);
  // Still the same answer that had app blocks, now cut to an app it has none for: the new answer
  // has not landed yet. Once any other answer arrives, even an empty one, show it as it is.
  const waitingForApp =
    isLive &&
    scopedNow.platforms.length === 0 &&
    heldApps.current !== null &&
    heldApps.current.data === data;
  useEffect(() => {
    if (scopedNow.platforms.length > 0) {
      heldApps.current = { data, platforms: scopedNow.platforms, apps: scopedNow.apps };
    }
  }, [data, scopedNow]);
  const scoped =
    waitingForApp && heldApps.current
      ? { ...scopedNow, platforms: heldApps.current.platforms, apps: heldApps.current.apps }
      : scopedNow;

  const onQuery = live?.onQuery;
  useEffect(() => {
    if (!onQuery) return;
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

  const share = salesShare(scoped.platforms);
  const shareLabel = `${Math.round(share.zomato)}/${Math.round(share.swiggy)}`;
  const outletCount = data.outlets.length;
  const rangeEnd = addIsoDays(range.current.to, -1);
  const grainRange =
    grain === "day"
      ? { from: range.current.from, toInclusive: rangeEnd }
      : trendGrainRange(grain, rangeEnd);
  // Daily, Weekly and Monthly all read the same history, cut to the window each one owns.
  const hasHistory = Boolean(scoped.historyDaily && scoped.historyDaily.length > 0);
  const trendDaily = sliceDaily(
    hasHistory ? (scoped.historyDaily ?? []) : scoped.daily,
    grainRange.from,
    grainRange.toInclusive,
  );
  // The last-period line is cut to the comparison window, the same way as the current one.
  const compareWindow = range.compare
    ? {
        from: range.compare.from,
        toInclusive: addIsoDays(range.compare.to, -1),
      }
    : null;
  const trendCompare = compareWindow
    ? sliceDaily(
        hasHistory ? (scoped.historyDaily ?? []) : scoped.compareDaily,
        compareWindow.from,
        compareWindow.toInclusive,
      )
    : [];
  const grainCompareOff = !grainShowsCompare(grain, compare === "off" || range.compareOff);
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
  });

  // Live data: an app with no daily rows or no paid week shows "—", never ₹0.
  const dayValOf = (block: PlatformBlock, value: number) =>
    isLive && !block.latestDaily ? null : value;
  const weekVal = (block: PlatformBlock, value: number) =>
    isLive && !block.latestPaidWeek ? null : value;
  // Kind H rows: one app's own verdict, same rule as the cards.
  const payoutRow = (block: PlatformBlock, metric: PayoutCardMetric) => {
    // No outlet picked: a dash, like every other figure.
    if (block.payoutEstimate === null) return { value: null, estimate: undefined };
    const result = payoutCard(metric, [block], { shown: true });
    return { value: result.value, estimate: result.estimate };
  };

  const onCard = (card: OverviewCard) => {
    if (!isTrendCard(card.key)) return;
    setSelected(card.key);
    setMetric(card.key);
  };

  return (
    <div
      className="owner-dash ecomnomics"
      data-theme="light"
      data-testid="owner-overview"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Overview" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader title="Overview" subtitle="Business performance overview">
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
                  aria-controls="overview-filters"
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
                    id="overview-filters"
                    className="filter-panel"
                    role="dialog"
                    aria-label="Filters"
                  >
                    {new Set(data.outlets.flatMap((outlet) => outlet.platforms)).size > 1 ? (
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
                              const from = event.target.value;
                              const next = { ...customDraft, from };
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
                              const toInclusive = event.target.value;
                              const next = { ...customDraft, toInclusive };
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
            <ChipsRow
              apps={scoped.apps}
              fallbackDaily={data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}
              presetLabel={OVERVIEW_PRESET_LABELS[preset]}
              rangeLabel={range.currentLabel}
              compareLabel={
                !range.compareOff && range.compareLabel
                  ? range.compareLabel.replace(/^vs\s/, "")
                  : null
              }
              platformLabel={scoped.platformLabel}
            />
            <DataCallout
              apps={scoped.apps}
              showPayoutWeek
              notes={[
                ...(live ? [data.lagNote, data.note] : []),
                ...adChargeNotes(scoped.platforms),
              ]}
              reserveLines={OVERVIEW_CALLOUT_LINES}
              reserveLinesNarrow={OVERVIEW_CALLOUT_LINES_NARROW}
              fitLines={
                live
                  ? calloutReserve
                    ? calloutFitLines([data, ...calloutReserve], { platform, outletIds }, [
                        ...(live ? [data.lagNote, data.note] : []),
                        ...adChargeNotes(scoped.platforms),
                      ])
                    : undefined
                  : undefined
              }
            />
            {live?.loading ? (
              // Screen readers hear it; the page keeps its layout and old figures meanwhile.
              <p className="sr-only" data-testid="overview-updating" aria-live="polite">
                Updating figures…
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="overview-error" role="alert">
                Couldn't update your figures.{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  Try again
                </button>
              </p>
            ) : null}
            <div className="grid g4">
              {scoped.cards
                .filter((card) => TOP_ROW.includes(card.key))
                .map((card) => (
                  <OverviewCardView
                    key={card.key}
                    card={card}
                    selected={isTrendCard(card.key) && selected === card.key}
                    compareOff={compare === "off" || range.compareOff}
                    noEarlier={range.compareLabel === "No earlier data to compare"}
                    onSelect={() => onCard(card)}
                  />
                ))}
            </div>
            <div className="grid g6">
              {scoped.cards
                .filter((card) => !TOP_ROW.includes(card.key))
                .map((card) => (
                  <OverviewCardView
                    key={card.key}
                    card={card}
                    selected={isTrendCard(card.key) && selected === card.key}
                    compareOff={compare === "off" || range.compareOff}
                    noEarlier={range.compareLabel === "No earlier data to compare"}
                    onSelect={() => onCard(card)}
                  />
                ))}
            </div>
            {scoped.platforms.length > 0 ? (
              <div className="panel">
                <div className="ph">
                  <div>
                    <div className="pt">Platform Comparison</div>
                  </div>
                  {scoped.platforms.length === 2 ? (
                    <div className="share">
                      <span className="bar">
                        <i
                          style={{ width: `${share.zomato}%`, background: "var(--owner-zomato)" }}
                        />
                        <i
                          style={{ width: `${share.swiggy}%`, background: "var(--owner-swiggy)" }}
                        />
                      </span>
                      {shareLabel}
                    </div>
                  ) : null}
                </div>
                <div className={scoped.platforms.length === 1 ? "plats single" : "plats"}>
                  {scoped.platforms.map((block) => (
                    <div key={block.platform} className="plat">
                      <div className="top">
                        <span className={block.platform === "zomato" ? "pill pz" : "pill ps2"}>
                          <span className="lg">{block.platform === "zomato" ? "Z" : "S"}</span>
                          {block.platform === "zomato" ? "Zomato" : "Swiggy"}
                        </span>
                        <span className="sh">
                          {Math.round(block.platform === "zomato" ? share.zomato : share.swiggy)}%
                          share
                        </span>
                      </div>
                      <div className="mg">
                        <Metric
                          label={figureLabel("sales")}
                          value={formatRupeeCard(dayValOf(block, block.salesPaise))}
                        />
                        <Metric
                          label={figureLabel("orders")}
                          value={formatCount(dayValOf(block, block.orders))}
                        />
                        {block.adsWeekly && block.payoutEstimate !== undefined ? (
                          <PayoutMetric
                            label={figureLabel("ads_payout")}
                            {...payoutRow(block, "ads")}
                            help={figureInfo("ads_payout")}
                          />
                        ) : (
                          <Metric
                            label={figureLabel(block.adsWeekly ? "ads_payout" : "ad_spend_daily")}
                            value={formatRupeeCard(
                              block.adsWeekly
                                ? weekVal(block, block.adsPaise)
                                : dayValOf(block, block.adsPaise),
                            )}
                          />
                        )}
                        {block.payoutEstimate !== undefined ? (
                          <PayoutMetric
                            label={figureLabel("platform_charges")}
                            {...payoutRow(block, "platform_charges")}
                            help={figureInfo("platform_charges")}
                          />
                        ) : (
                          <Metric
                            label={figureLabel("platform_charges")}
                            value={formatRupeeCard(weekVal(block, block.chargesPaise))}
                          />
                        )}
                        <Metric
                          label={figureLabel("discounts_daily")}
                          value={formatRupeeCard(dayValOf(block, block.discountsPaise))}
                        />
                        {block.payoutEstimate !== undefined ? (
                          <>
                            <PayoutMetric
                              label={figureLabel("refunds")}
                              {...payoutRow(block, "refunds")}
                              help={figureInfo("refunds")}
                            />
                            <PayoutMetric
                              label={figureLabel("net_payout")}
                              {...payoutRow(block, "net_payout")}
                              emphasis
                              adAffected
                              help={figureInfo("net_payout")}
                            />
                            <PayoutMetric
                              label={figureLabel("payout_pct")}
                              {...payoutRow(block, "payout_pct")}
                              unit="pct"
                              adAffected
                              help={figureInfo("payout_pct")}
                            />
                          </>
                        ) : (
                          <>
                            <Metric
                              label={figureLabel("refunds")}
                              value={formatRupeeCard(weekVal(block, block.refundsPaise))}
                            />
                            <Metric
                              label={figureLabel("net_payout")}
                              value={formatRupeeCard(weekVal(block, block.netPayoutPaise))}
                              emphasis
                            />
                            <Metric
                              label={figureLabel("payout_pct")}
                              value={formatPctCard(weekVal(block, block.payoutPct))}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="panel">
              <div className="ph ph-trends">
                <div>
                  <div className="pt">
                    Trends
                    <InfoTooltip label="Trends weeks" className="i week-i">
                      {
                        "Daily follows the selected date range and can compare with the previous period. Weekly shows the last 8 weeks ending at this range, Monday to Sunday (the Zomato week used for Last week). Monthly shows the last 6 months ending at this range. Weekly and Monthly have no last-period line, because earlier buckets are already on the line."
                      }
                    </InfoTooltip>
                  </div>
                  <div className="ps">{subtitle}</div>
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
                        onClick={() => {
                          setMetric(item);
                          if (item === "sales" || item === "orders" || item === "aov")
                            setSelected(item);
                        }}
                      >
                        {item === "aov" ? "AOV" : item[0]?.toUpperCase() + item.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <OverviewChart
                daily={trendDaily}
                compareDaily={grainCompareOff ? [] : trendCompare}
                apps={scoped.platforms.map((item) =>
                  item.name === "Swiggy" ? "swiggy" : "zomato",
                )}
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
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function OverviewCardView({
  card,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  card: OverviewCard;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const tone = changeTone(card);
  const rawPct = changePct(card.value, card.previous);
  const pct = formatChangePct(rawPct);
  const vs = compareWords(compareOff, noEarlier);
  const empty = card.empty === "no-payout" || card.empty === "add-in-settings";
  const face = payoutFace(card.estimate, card.value, card.unit);
  const state = card.estimate?.state;
  const estimated = state === "estimated" || state === "not-in-yet";
  const fullChange =
    !compareOff && !noEarlier && pct ? `${pct} ${compareWordsFull(card.basis)}` : null;
  const tooltip = payoutTooltip({
    base: card.tooltip,
    estimate: card.estimate,
    unit: card.unit,
    change: estimated ? fullChange : null,
    adAffected: isAdAffected(card.key),
  });
  const toneClass = tone === "bad" ? "dn" : tone === "good" ? "up" : "flat";
  // Estimated cards keep the change in the (i): the reserved line carries the tag instead.
  const changeLine =
    estimated || !face.showsChange ? null : !compareOff && !noEarlier && pct && vs ? (
      <span title={fullChange ?? undefined}>
        <span className={toneClass}>
          {changeArrow(rawPct)} {pct}
        </span>{" "}
        {vs}
      </span>
    ) : noEarlier && !compareOff ? (
      <span title="No earlier data to compare">No earlier data</span>
    ) : null;
  return (
    <div
      className={`card${selected ? " sel" : ""}`}
      data-card={card.key}
      data-estimate-state={state}
    >
      {isTrendCard(card.key) ? (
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
      </div>
      {empty ? (
        <>
          <div className="v nyi">
            {card.empty === "add-in-settings" ? "Add in settings" : "Not in yet"}
          </div>
          <div className="ch" data-estimate="none" />
        </>
      ) : (
        <>
          <div className={face.main === "Not in yet" ? "v nyi" : "v"}>{face.main}</div>
          <PayoutSecondLine face={face} className="ch">
            {changeLine}
          </PayoutSecondLine>
        </>
      )}
      <InfoTooltip label={card.label}>{tooltip}</InfoTooltip>
    </div>
  );
}

function Metric({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div title={figureInfoByLabel(label)}>
      <div className="l">{label}</div>
      <div className={emphasis ? "n g" : "n"}>{value}</div>
    </div>
  );
}

export function OverviewSidebar({
  current,
  links,
}: {
  current: string;
  links?: OverviewSidebarLinks;
}) {
  const entry = (item: string) => {
    const to = links?.[item];
    const className = item === current ? "it on" : "it";
    return to ? (
      <Link
        key={item}
        to={to}
        className={className}
        aria-current={item === current ? "page" : undefined}
      >
        {item}
      </Link>
    ) : (
      <div key={item} className={className}>
        {item}
      </div>
    );
  };
  return (
    <div className="side">
      <div className="brand">
        <i />
        Ecomnomics
      </div>
      <div className="cap">MAIN</div>
      {MAIN_NAV.map(entry)}
      <div className="cap">ACCOUNT</div>
      {entry("Settings")}
    </div>
  );
}

/**
 * The approved page frame (sidebar + content column) around a message, for the states before
 * there are figures to show, so the sidebar does not vanish while loading or after a failure.
 */
export function OverviewChrome({
  links,
  current = "Overview",
  children,
}: {
  links?: OverviewSidebarLinks;
  /** The sidebar entry to mark as the current page. */
  current?: string;
  children: ReactNode;
}) {
  return (
    <div className="owner-dash ecomnomics" data-theme="light" data-testid="owner-overview-chrome">
      <div className="app">
        <OverviewSidebar current={current} links={links} />
        <main>
          <div className="wrap">{children}</div>
        </main>
      </div>
    </div>
  );
}

/** Used so later pages can reuse the empty state without inventing a number. */
export function AddInSettings({ input }: { input: string }) {
  return (
    <div className="empty" title={`Needs your ${input}. Add it in Settings and this fills in.`}>
      Add in settings
      <i className="odot" />
    </div>
  );
}

export function overviewDataFromSearch(search: string): OverviewData {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const named = platforms
    ? (platforms.split(",").filter((item) => item === "zomato" || item === "swiggy") as Array<
        "zomato" | "swiggy"
      >)
    : undefined;
  return overviewFixture({
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: named,
    emptyPayout: params.get("empty") === "payout",
    settled: params.get("settled") === "all",
    lakhAxis: params.get("axis") === "lakh",
  });
}

/**
 * Every line the Overview callout shows for any of `answers` (each range, same apps and outlets),
 * plus `shown` (the lines on screen now): the room the callout keeps, whatever the range.
 */
/**
 * The lines the Overview callout shows for each of `answers` (each range, same apps and outlets),
 * plus `shown` (the lines on screen now): the callout keeps room for the tallest of them.
 */
export function calloutFitLines(
  answers: readonly OverviewData[],
  scope: { platform: OverviewPlatformFilter; outletIds: string[] | null },
  shown: readonly (string | undefined)[],
): string[][] {
  const groups = answers.map((answer) => {
    const scoped = scopeOverview(answer, scope, { live: true });
    const { metricsLine, payoutLine } = buildDataCallout(scoped.apps);
    return [
      ...(scoped.apps.length > 0 ? [metricsLine, payoutLine] : []),
      answer.lagNote ?? "",
      answer.note,
      ...adChargeNotes(scoped.platforms),
    ].filter((line) => Boolean(line));
  });
  return [...groups, shown.filter((line): line is string => Boolean(line))];
}
