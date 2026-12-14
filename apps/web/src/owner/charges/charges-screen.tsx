import { useLingui } from "@lingui/react/macro";
import type {
  ChargesData,
  ChargesDay,
  OwnerDatePreset,
  OwnerFigureKey,
  PayoutCardEstimate,
  PayoutCardMetric,
  PayoutEstimateApp,
} from "@rakazo/contracts";
import {
  addIsoDays,
  comparisonRange,
  figureInfo,
  figureLabel,
  figureShort,
  formatOwnerDateRange,
  payoutCard,
} from "@rakazo/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChipsRow } from "../blocks/chips-row";
import { CycleDetail } from "../blocks/cycle-detail";
import { CycleTable, pctText } from "../blocks/cycle-table";
import type { AppDataSpan } from "../blocks/data-callout";
import { DataCallout } from "../blocks/data-callout";
import { useReportFilters } from "../blocks/filter-carry";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import type { PartRow } from "../blocks/part-rows";
import { PartRows } from "../blocks/part-rows";
import {
  PayoutSecondLine,
  payoutFace,
  payoutRupees,
  payoutTooltip,
} from "../blocks/payout-estimate";
import type { SplitBarPart } from "../blocks/split-bar";
import { SplitBar } from "../blocks/split-bar";
import { InfoTooltip } from "../overview/info-tooltip";
import { OverviewChart } from "../overview/overview-chart";
import { bucketize, mondayOf } from "../overview/overview-chart-path";
import { trendGrainRange } from "../overview/overview-labels";
import type {
  OverviewPoint,
  PlatformBlock,
  TrendGrain,
  TrendMetric,
} from "../overview/overview-model";
import {
  changeArrow,
  changePct,
  formatChangePct,
  lastUpdatedLabel,
  OVERVIEW_PRESET_LABELS,
  roundedChangePct,
} from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { scopeOverview } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { ChargesFixtureOptions } from "./charges-fixture";
import { chargesFixture } from "./charges-fixture";

/** Callout lines kept free (data, payout, lag, the Swiggy split line), so nothing moves. */
const CHARGES_CALLOUT_LINES = 4;
const CHARGES_CALLOUT_LINES_NARROW = 8;
/** Daily is offered up to this many days. */
const DAILY_MAX_DAYS = 31;

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;

export type ChargesCardKey = "order_value" | "platform_charges" | "charges_pct" | "commission_pct";
export const CHARGES_CARD_KEYS: readonly ChargesCardKey[] = [
  "order_value",
  "platform_charges",
  "charges_pct",
  "commission_pct",
];
const CARD_UNIT: Record<ChargesCardKey, "paise" | "pct"> = {
  order_value: "paise",
  platform_charges: "paise",
  charges_pct: "pct",
  commission_pct: "pct",
};
const CARD_METRIC: Record<ChargesCardKey, TrendMetric> = {
  order_value: "charges",
  platform_charges: "charges",
  charges_pct: "charges_pct",
  commission_pct: "commission_pct",
};

/** The four parts, fixed order and colours (never the app colours). */
const PARTS: readonly {
  key: "commission" | "fees" | "taxes" | "tds_tcs";
  figure: OwnerFigureKey;
  color: string;
}[] = [
  { key: "commission", figure: "commission", color: "var(--ch-commission)" },
  { key: "fees", figure: "fees", color: "var(--ch-fees)" },
  { key: "taxes", figure: "tax_on_fees", color: "var(--ch-taxes)" },
  { key: "tds_tcs", figure: "tds_tcs", color: "var(--ch-tds)" },
];

export type ChargesLiveQuery = OverviewLiveQuery;

export type ChargesInitial = Partial<ChargesLiveQuery> & {
  card?: ChargesCardKey;
  cycle?: string;
};

function day(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

function isCardKey(value: string | null): value is ChargesCardKey {
  return value != null && (CHARGES_CARD_KEYS as readonly string[]).includes(value);
}

/** ?card= and ?cycle= on the current address (no router needed). */
function readUrl(): { card?: ChargesCardKey; cycle?: string } {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  const card = params.get("card");
  const cycle = params.get("cycle");
  return { ...(isCardKey(card) ? { card } : {}), ...(cycle ? { cycle } : {}) };
}
function writeUrl(key: "card" | "cycle", value: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/** The chart's days for one card: the part over order value per app, and the Total. */
export function chargesChartPoints(input: {
  days: readonly ChargesDay[];
  apps: readonly PayoutEstimateApp[];
  card: ChargesCardKey;
  from: string;
  toInclusive: string;
  /** Apps whose estimated days can't be drawn for this card (they fail the part). */
  failing?: readonly PayoutEstimateApp[];
}): OverviewPoint[] {
  const by = new Map<string, ChargesDay>();
  for (const row of input.days) by.set(row.app + "|" + row.date, row);
  const numOf = (row: ChargesDay) =>
    input.card === "order_value"
      ? row.orderValuePaise
      : input.card === "commission_pct"
        ? row.commissionPaise
        : row.chargesPaise;
  const points: OverviewPoint[] = [];
  for (let date = input.from; date <= input.toInclusive; date = addIsoDays(date, 1)) {
    const part = (app: PayoutEstimateApp) => {
      const row = input.apps.includes(app) ? by.get(app + "|" + date) : undefined;
      const unusable = row && row.kind === "estimate" && input.failing?.includes(app);
      if (!row || unusable) return { salesPaise: 0, orders: 0, missing: true, estimated: false };
      return {
        salesPaise: numOf(row),
        orders: row.orderValuePaise,
        missing: false,
        estimated: row.kind === "estimate",
      };
    };
    const zomato = part("zomato");
    const swiggy = part("swiggy");
    const shown = [zomato, swiggy].filter((item) => !item.missing);
    points.push({
      date,
      salesPaise: shown.reduce((sum, item) => sum + item.salesPaise, 0),
      orders: shown.reduce((sum, item) => sum + item.orders, 0),
      missing: shown.length === 0,
      estimated: shown.some((item) => item.estimated),
      zomato,
      swiggy,
    } as OverviewPoint);
  }
  // Leading days with no figures at all are trimmed (history starts mid-window).
  const first = points.findIndex((point) => !(point as { missing?: boolean }).missing);
  return first <= 0 ? points : points.slice(first);
}

export function ChargesScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: ChargesData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: ChargesInitial;
}) {
  const { t } = useLingui();
  const fromUrl = useMemo(readUrl, []);
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  useReportFilters({ preset, custom, platform, compare });
  const [outletIds, setOutletIds] = useState<string[] | null>(initial?.outletIds ?? null);
  const [grain, setGrain] = useState<TrendGrain>(initial?.grain ?? "week");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [selected, setSelected] = useState<ChargesCardKey>(
    initial?.card ?? fromUrl.card ?? "charges_pct",
  );
  const [openCycle, setOpenCycle] = useState<string | null>(
    initial?.cycle ?? fromUrl.cycle ?? null,
  );
  const [activePart, setActivePart] = useState<Record<string, string | null>>({});
  // Media width, not innerWidth: on a phone a wide first paint can stretch innerWidth past the
  // breakpoint and keep the desktop table. Read it before the first paint so nothing swaps.
  const narrowQuery = "(max-width: 700px)";
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.(narrowQuery).matches),
  );
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const media = window.matchMedia?.(narrowQuery);
    if (!media) return;
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare, custom }),
    [preset, data.asOf, compare, custom],
  );
  const rangeDays =
    Math.round(
      (Date.parse(data.charges.toInclusive) - Date.parse(data.charges.from)) / 86_400_000,
    ) + 1;
  const dailyOk = rangeDays <= DAILY_MAX_DAYS;
  const shownGrain: TrendGrain = grain === "day" && !dailyOk ? "week" : grain;

  const isLive = Boolean(live);
  const scopedNow = useMemo(
    () => scopeOverview(data, { platform, outletIds }, { live: isLive }),
    [data, platform, outletIds, isLive],
  );
  // Same hold as Payouts: while an app switch waits for its answer, keep the blocks on screen.
  const held = useRef<{
    data: ChargesData;
    platforms: PlatformBlock[];
    apps: AppDataSpan[];
  } | null>(null);
  const waiting =
    isLive &&
    scopedNow.platforms.length === 0 &&
    held.current !== null &&
    held.current.data === data;
  useEffect(() => {
    if (scopedNow.platforms.length > 0) {
      held.current = { data, platforms: scopedNow.platforms, apps: scopedNow.apps };
    }
  }, [data, scopedNow]);
  const platforms = waiting && held.current ? held.current.platforms : scopedNow.platforms;
  const apps = waiting && held.current ? held.current.apps : scopedNow.apps;
  // An app left out of the range (its figures stop before the range starts) is not drawn or split.
  const isLeftOut = (block: PlatformBlock) =>
    Boolean(block.payoutEstimate?.lastActual) && block.payoutEstimate?.days === 0;
  const shownApps = platforms.filter((block) => !isLeftOut(block)).map((block) => block.platform);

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
      grain: shownGrain,
    });
  }, [onQuery, preset, custom, compare, platform, outletIds, shownGrain]);

  const selectCard = (key: ChargesCardKey) => {
    setSelected(key);
    writeUrl("card", key);
  };
  const openDetail = useCallback((id: string, from: HTMLElement) => {
    opener.current = from;
    setOpenCycle(id);
    writeUrl("cycle", id);
  }, []);
  const closeDetail = useCallback(() => {
    const id = openCycle;
    setOpenCycle(null);
    writeUrl("cycle", null);
    // Focus goes back to the row that opened it (or the row of that cycle after a reload).
    requestAnimationFrame(() => {
      const back =
        opener.current && document.contains(opener.current)
          ? opener.current
          : id
            ? document.querySelector<HTMLElement>(
                '[data-cycle="' + id + '"] button, button[data-cycle="' + id + '"]',
              )
            : null;
      back?.focus();
    });
  }, [openCycle]);

  const compareOff = compare === "off" || range.compareOff;
  // The server names the earlier days the change really uses (fewer when some have no data).
  const shownCompareLabel = data.compareLabel ?? range.compareLabel;
  const noEarlier = range.compareLabel === "No earlier data to compare";
  const cards = CHARGES_CARD_KEYS.map((key) => ({
    key,
    // Whole rupees per app first, then added: Both is exactly Zomato + Swiggy, as on Overview.
    ...payoutCard(key as PayoutCardMetric, platforms, { shown: true }),
  }));
  const multiOutlet = data.outlets.length > 1 && (outletIds === null ? true : outletIds.length > 1);
  const cycles = data.charges.cycles.filter((cycle) => shownApps.includes(cycle.app));
  const notInYet = data.charges.notInYet.filter((item) => shownApps.includes(item.app));
  const cycle = openCycle ? (cycles.find((item) => item.id === openCycle) ?? null) : null;

  // Chart window: the range (Daily), the 8 weeks ending at it, or the 6 months ending at it.
  const end = data.charges.toInclusive;
  const windowFrom =
    shownGrain === "day"
      ? data.charges.from
      : shownGrain === "week"
        ? addIsoDays(mondayOf(end), -49)
        : trendGrainRange("month", end).from;
  const failingCommission = platforms
    .filter((block) => block.payoutEstimate && block.payoutEstimate.passes.commission === false)
    .map((block) => block.platform);
  const metric = CARD_METRIC[selected];
  const points = useMemo(
    () =>
      chargesChartPoints({
        days: data.charges.days,
        apps: shownApps,
        card: selected,
        from: windowFrom,
        toInclusive: end,
        failing: selected === "commission_pct" ? failingCommission : [],
      }),
    // shownApps / failingCommission are derived from platforms each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.charges.days, shownApps.join(), selected, windowFrom, end, failingCommission.join()],
  );
  const cardLabel = (key: ChargesCardKey) =>
    key === "order_value" ? figureLabel("order_value") : figureShort(key);
  const windowLabel =
    shownGrain === "day"
      ? formatOwnerDateRange(data.charges.from, end, "always")
      : shownGrain === "week"
        ? t`last 8 weeks to ${day(end)}`
        : t`last 6 months to ${day(end)}`;
  const grainLabel =
    shownGrain === "day" ? t`Daily` : shownGrain === "week" ? t`Weekly` : t`Monthly`;
  const summary = useMemo(() => {
    const parts = shownApps.map((app) => {
      const buckets = bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        metric,
      ).filter((bucket) => !bucket.missing);
      const last = buckets.at(-1);
      if (!last) return APP_NAME[app] + " —";
      const value =
        metric === "charges"
          ? payoutRupees(Math.round(last.value * 100))
          : last.value.toFixed(1) + "%";
      return APP_NAME[app] + " " + value + (last.estimated ? ", estimated" : "");
    });
    return cardLabel(selected) + ", newest " + grainLabel.toLowerCase() + ": " + parts.join("; ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, shownGrain, metric, selected, shownApps.join(), grainLabel]);

  // Callout: data, payout and lag lines, plus the split line when an app's parts fail.
  const splitFails = platforms.filter((block) => {
    const pe = block.payoutEstimate;
    return (
      pe &&
      pe.estimatedDays > 0 &&
      (pe.passes.commission === false || pe.passes.fees === false || pe.passes.tds_tcs === false)
    );
  });
  const splitNote =
    splitFails.length > 0
      ? t`${splitFails.map((block) => APP_NAME[block.platform]).join(" and ")}'s commission, fees and TDS can't be estimated reliably, so they show Not in yet until its payout file arrives.`
      : undefined;
  const leftOut = [
    ...new Set(platforms.flatMap((block) => block.payoutEstimate?.leftOutOutlets ?? [])),
  ];
  const leftOutNote =
    leftOut.length > 0 ? t`${leftOut.join(", ")}: no payout files yet, not included.` : undefined;
  const noPayout =
    platforms.length > 0 && platforms.every((block) => !block.payoutEstimate?.lastActual);

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  return (
    <div
      className="owner-dash ecomnomics ch-page"
      data-theme="light"
      data-testid="owner-charges"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Charges" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`Charges`}
              subtitle={t`What Zomato and Swiggy take out of every order`}
            >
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
              <OwnerFilters
                id="charges-filters"
                asOf={data.asOf}
                showPlatform={
                  new Set(data.outlets.flatMap((outlet) => outlet.platforms ?? [])).size > 1
                }
                preset={preset}
                custom={custom}
                compare={compare}
                platform={platform}
                open={filtersOpen}
                onOpenChange={onOpenFilters}
                onPreset={setPreset}
                onCustom={(next) => {
                  setCustom(next);
                  setPreset("custom");
                }}
                onCompare={setCompare}
                onPlatform={setPlatform}
              />
            </OwnerPageHeader>
            <ChipsRow
              apps={apps}
              fallbackDaily={data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}
              presetLabel={OVERVIEW_PRESET_LABELS[preset]}
              rangeLabel={range.currentLabel}
              compareLabel={
                !range.compareOff && shownCompareLabel
                  ? shownCompareLabel.replace(/^vs\s/, "")
                  : null
              }
              platformLabel={scopedNow.platformLabel}
            />
            <DataCallout
              apps={apps}
              showPayoutWeek
              notes={
                live ? [data.lagNote, data.note, splitNote, leftOutNote] : [splitNote, leftOutNote]
              }
              reserveLines={CHARGES_CALLOUT_LINES}
              reserveLinesNarrow={CHARGES_CALLOUT_LINES_NARROW}
            />
            {live?.loading ? (
              <p className="sr-only" data-testid="charges-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="charges-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            <div className="grid g4" data-testid="charges-cards">
              {cards.map((card) => (
                <ChargesCardView
                  key={card.key}
                  cardKey={card.key}
                  label={cardLabel(card.key)}
                  value={card.value}
                  previous={card.previous}
                  matched={card.matched}
                  estimate={card.estimate}
                  selected={selected === card.key}
                  compareOff={compareOff}
                  noEarlier={noEarlier}
                  onSelect={() => selectCard(card.key)}
                />
              ))}
            </div>
            <div className="panel" data-testid="charges-trend">
              <div className="ph ph-trends">
                <div>
                  <div className="pt">
                    {t`Charges Trend`}
                    <InfoTooltip label={t`Charges Trend`} className="i week-i">
                      {t`One line per app, by order day. Weeks start Monday. Dashed and a hollow dot mean estimated: the same rate as the last 4 settled payout weeks, not in the payout file yet. A gap means no data that day, never zero.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {cardLabel(selected)} · {grainLabel} · {windowLabel}
                  </div>
                </div>
                <div className="tools">
                  <div className="seg">
                    {(["day", "week", "month"] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={shownGrain === item ? "on" : ""}
                        aria-pressed={shownGrain === item}
                        disabled={item === "day" && !dailyOk}
                        title={
                          item === "day" && !dailyOk ? t`Daily is shown up to 31 days` : undefined
                        }
                        onClick={() => setGrain(item)}
                      >
                        {item === "day" ? t`Daily` : item === "week" ? t`Weekly` : t`Monthly`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <OverviewChart
                daily={points}
                metric={metric}
                grain={shownGrain}
                narrow={narrow}
                asOf={data.asOf}
                compareOff
                platform={platform}
                apps={shownApps}
                legendKey={t`Dashed = estimated`}
                inlineLegend
                summary={summary}
                estimateNote={(estimated, days) =>
                  estimated > 0 ? t`≈ estimated, ${estimated} of ${days} days` : t`all days settled`
                }
              />
            </div>
            <div className="panel" data-testid="charges-split">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Where the charges go`}
                    <InfoTooltip label={t`Where the charges go`} className="i week-i">
                      {t`Each app's Platform Charges split into Commission, Fees, Tax on Fees and TDS + TCS, with each part's share of that app's order value. A part that can't be estimated reliably shows Not in yet with the estimate under it.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`Share of order value`} ·{" "}
                    {formatOwnerDateRange(data.charges.from, end, "always")}
                  </div>
                </div>
              </div>
              {noPayout ? (
                <p className="ch-note">{t`Your first payout file arrives after the first settled week.`}</p>
              ) : null}
              <div className={platforms.length === 1 ? "plats single" : "plats"}>
                {platforms
                  .filter((block) => !isLeftOut(block))
                  .map((block) => (
                    <AppSplit
                      key={block.platform}
                      block={block}
                      rangeEnd={data.charges.toInclusive}
                      active={activePart[block.platform] ?? null}
                      onActive={(key) =>
                        setActivePart((current) => ({ ...current, [block.platform]: key }))
                      }
                    />
                  ))}
              </div>
            </div>
            <div className="panel" data-testid="charges-cycles-panel">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Payout cycles in this range`}
                    <InfoTooltip label={t`Payout cycles in this range`} className="i week-i">
                      {t`Each payout cycle that touches these dates, newest first, with its totals from the payout file's order rows. Zomato cycles run Monday to Sunday, Swiggy cycles Sunday to Saturday. Paid / due is the bank amount; one payment can cover an earlier week, see Payouts for the difference.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`Tap a row for every line`} ·{" "}
                    {formatOwnerDateRange(data.charges.from, end, "always")}
                  </div>
                </div>
              </div>
              <CycleTable
                cycles={cycles}
                notInYet={notInYet}
                multiOutlet={multiOutlet}
                narrow={narrow}
                onOpen={openDetail}
              />
            </div>
          </div>
        </main>
      </div>
      {cycle ? (
        <CycleDetail
          cycle={cycle}
          multiOutlet={multiOutlet}
          narrow={narrow}
          onClose={closeDetail}
        />
      ) : null}
    </div>
  );
}

function ChargesCardView({
  cardKey,
  label,
  value,
  previous,
  matched,
  estimate,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  cardKey: ChargesCardKey;
  label: string;
  value: number | null;
  previous: number | null;
  /** Compare on: the figure over only the paired days (the change % base). */
  matched?: number | null;
  estimate: PayoutCardEstimate;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const unit = CARD_UNIT[cardKey];
  const face = payoutFace(estimate, value, unit);
  const state = estimate.state;
  const estimated = state === "estimated" || state === "not-in-yet";
  const pct = changePct(matched ?? null, previous);
  const rawText = formatChangePct(pct);
  // The mock keeps one decimal on a flat change too ("0.0%").
  const text = rawText === "0%" ? "0.0%" : rawText;
  const rounded = pct == null ? null : roundedChangePct(pct);
  // Costs falling is good; Order Value rising is good.
  const good = cardKey === "order_value" ? (rounded ?? 0) > 0 : (rounded ?? 0) < 0;
  const tone = rounded == null || rounded === 0 ? "flat" : good ? "up" : "dn";
  const fullChange = !compareOff && !noEarlier && text ? text + " vs last period" : null;
  const figure: OwnerFigureKey = cardKey;
  const tooltip = payoutTooltip({
    base: figureInfo(figure),
    estimate,
    unit,
    change: estimated ? fullChange : null,
  });
  const changeLine =
    estimated || !face.showsChange ? null : !compareOff && !noEarlier && text ? (
      <span title={fullChange ?? undefined}>
        <span className={tone}>
          {changeArrow(pct)} {text}
        </span>{" "}
        {t`vs prev`}
      </span>
    ) : noEarlier && !compareOff ? (
      <span title={t`No earlier data to compare`}>{t`No earlier data`}</span>
    ) : null;
  return (
    <div
      className={"card" + (selected ? " sel" : "")}
      data-card={cardKey}
      data-estimate-state={state}
    >
      <button
        type="button"
        className="card-hit"
        title={label}
        aria-pressed={selected}
        aria-label={label}
        onClick={onSelect}
      />
      <div className="t" title={label}>
        {label}
      </div>
      <div
        className={
          face.main === "Not in yet"
            ? "v nyi"
            : face.main.startsWith("No payout files")
              ? "v v-words"
              : "v"
        }
      >
        {face.main}
      </div>
      <PayoutSecondLine face={face} className="ch">
        {changeLine}
      </PayoutSecondLine>
      <InfoTooltip label={label}>{tooltip}</InfoTooltip>
    </div>
  );
}

/** Charges on made-up figures (dev page and tests). App filters slice the same answer. */
export function ChargesFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
}: {
  fixture: ChargesFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
}) {
  const key = JSON.stringify(fixture);
  const data = useMemo(() => chargesFixture(JSON.parse(key) as ChargesFixtureOptions), [key]);
  return <ChargesScreen data={data} showSidebar={showSidebar} compareDefault={compareDefault} />;
}

/** One app's column in "Where the charges go". */
function AppSplit({
  block,
  active,
  onActive,
  rangeEnd,
}: {
  block: PlatformBlock;
  /** Last day of the range: a payout file newer than the range reads as the range's end. */
  rangeEnd: string;
  active: string | null;
  onActive: (key: string | null) => void;
}) {
  const { t } = useLingui();
  const one = [block];
  const pctCard = payoutCard("charges_pct", one, { shown: true });
  const charges = payoutCard("platform_charges", one, { shown: true });
  const orderValue = payoutCard("order_value", one, { shown: true });
  const headline = payoutFace(pctCard.estimate, pctCard.value, "pct");
  const parts = PARTS.map((part) => ({ part, card: payoutCard(part.key, one, { shown: true }) }));
  const split: SplitBarPart[] | null = parts.every(
    (item) => item.card.estimate.state !== "not-in-yet" && item.card.estimate.state !== "none",
  )
    ? parts.map((item) => ({
        key: item.part.key,
        label: figureShort(item.part.figure),
        color: item.part.color,
        paise: item.card.value ?? 0,
      }))
    : null;
  const rows: PartRow[] = parts.map((item) => ({
    key: item.part.key,
    label: figureShort(item.part.figure),
    color: item.part.color,
    info: figureInfo(item.part.figure),
    face: payoutFace(item.card.estimate, item.card.value, "paise"),
    share: pctText(item.card.value ?? 0, orderValue.value ?? 0),
  }));
  const actual = block.payoutEstimate?.lastActual;
  const last = actual && actual > rangeEnd ? rangeEnd : actual;
  return (
    <div className="plat" data-plat={block.platform}>
      <div className="top">
        <span className={block.platform === "zomato" ? "pill pz" : "pill ps2"}>
          <span className="lg">{block.platform === "zomato" ? "Z" : "S"}</span>
          {APP_NAME[block.platform]}
        </span>
        <span className="sh">
          {last ? t`Last actual payout ${day(last)}` : t`No payout file yet`}
        </span>
      </div>
      <div className="ch-top">
        <span className={headline.main === "Not in yet" ? "ch-big nyi" : "ch-big"}>
          {headline.main}
        </span>
        {headline.second?.kind === "tag" ? (
          <span className="est-tag">{headline.second.text}</span>
        ) : null}
      </div>
      <div className="ch-sub">
        {charges.value != null && orderValue.value != null
          ? t`${payoutRupees(charges.value)} of ${payoutRupees(orderValue.value)} order value`
          : "—"}
      </div>
      <SplitBar parts={split} highlight={active} />
      <PartRows rows={rows} active={active} onActive={onActive} />
    </div>
  );
}
