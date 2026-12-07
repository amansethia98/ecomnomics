import type { ToplineApp, ToplineCardKey, ToplineData, ToplineStats } from "@rakazo/contracts";
import {
  TOPLINE_BILL_SIZE_KEYS,
  TOPLINE_CARD_DEFS,
  TOPLINE_MEALTIME_KEYS,
  toplineStats,
  toplineStatValue,
} from "@rakazo/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "../blocks/filter-bar";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerPageHeader } from "../blocks/page-header";
import { InfoTooltip } from "../overview/info-tooltip";
import { OverviewChart } from "../overview/overview-chart";
import { sliceDaily, trendGrainRange } from "../overview/overview-labels";
import type { TrendMetric } from "../overview/overview-model";
import {
  changeArrow,
  changePct,
  formatChangePct,
  formatCount,
  formatPctCard,
  formatRupeeCard,
  lastUpdatedLabel,
} from "../overview/overview-model";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import {
  pairedWeekly,
  panelSubtitle,
  panelTotals,
  partialMonthNote,
  scopeTopline,
  sharePct,
  shortWeek,
  toplineNote,
  weekChip,
  weeklyPairingNote,
} from "./topline-model";

export type ToplinePlatform = "all" | ToplineApp;
export type ToplineLiveQuery = { platform: ToplinePlatform; outletIds: string[] | null };
export type ToplineLiveState = {
  onQuery: (query: ToplineLiveQuery) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
};

type ToplineGrain = "week" | "month";
const TOP_ROW: ToplineCardKey[] = ["gov", "orders", "aov", "max"];
const SECOND_ROW: ToplineCardKey[] = ["min", "median", "packaging", "packaging_pct"];
const TREND_CARDS: Partial<Record<ToplineCardKey, TrendMetric>> = {
  gov: "sales",
  orders: "orders",
  aov: "aov",
};
const METRIC_NAME: Record<TrendMetric, string> = {
  sales: "Gross order value",
  orders: "Orders",
  aov: "AOV",
  platform: "Gross order value by platform",
  outlet: "Gross order value by outlet",
};
const MEALTIME_LABELS = ["Breakfast", "Lunch", "Snacks", "Dinner", "Late night"];
const BILL_LABELS = ["Under ₹250", "₹250–450", "₹450–650", "₹650–850", "Over ₹850"];

function cardText(stats: ToplineStats, key: ToplineCardKey): string {
  const value = toplineStatValue(stats, key);
  const def = TOPLINE_CARD_DEFS.find((item) => item.key === key);
  if (def?.unit === "count") return formatCount(value);
  if (def?.unit === "pct") return formatPctCard(value);
  return formatRupeeCard(value);
}

export function ToplineScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
}: {
  data: ToplineData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: ToplineLiveState;
}) {
  const [platform, setPlatform] = useState<ToplinePlatform>("all");
  const [outletIds, setOutletIds] = useState<string[] | null>(null);
  const [compare, setCompare] = useState<"on" | "off">(compareDefault);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const filtersBtnRef = useRef<HTMLButtonElement>(null);
  const [grain, setGrain] = useState<ToplineGrain>("week");
  const [metric, setMetric] = useState<TrendMetric>("sales");
  // Read the width up front so a phone's first paint already has the narrow chart (no jump).
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth <= 700,
  );

  useEffect(() => {
    const update = () => setNarrow(window.innerWidth <= 700);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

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

  const onQuery = live?.onQuery;
  useEffect(() => {
    if (!onQuery) return;
    if (outletIds !== null && outletIds.length === 0) return;
    onQuery({ platform, outletIds });
  }, [onQuery, platform, outletIds]);

  // While the picker is cleared (nothing picked yet), keep showing the last real selection.
  const lastPicked = useRef<string[] | null>(null);
  if (outletIds === null || outletIds.length > 0) lastPicked.current = outletIds;
  const shownOutletIds =
    outletIds !== null && outletIds.length === 0 ? lastPicked.current : outletIds;
  const scoped = useMemo(
    () => scopeTopline(data, { platform, outletIds: shownOutletIds }),
    [data, platform, shownOutletIds],
  );
  const now = useMemo(() => toplineStats(scoped.current), [scoped.current]);
  const before = useMemo(() => toplineStats(scoped.previous), [scoped.previous]);
  const anyPaid = scoped.apps.some((app) => app.latestPaidWeek);
  const anyPrevious = scoped.apps.some((app) => app.previousPaidWeek);
  const compareOff = compare === "off" || !anyPrevious;
  const packagingMissing = now.orders > 0 && now.packagingPaise == null;
  const selectedOutlets =
    shownOutletIds === null
      ? data.outlets
      : data.outlets.filter((item) => shownOutletIds.includes(item.id));
  const appsShown = scoped.apps.map((app) => app.platform);
  const weekly = useMemo(
    () => pairedWeekly(scoped.history, scoped.apps),
    [scoped.history, scoped.apps],
  );
  const through = grain === "week" ? weekly.end : data.historyThrough;
  const grainRange = through && grain === "month" ? trendGrainRange(grain, through) : null;
  const trendDaily =
    grain === "week"
      ? weekly.daily
      : grainRange
        ? sliceDaily(scoped.history, grainRange.from, grainRange.toInclusive)
        : [];
  const partial = grain === "month" ? partialMonthNote(through) : null;
  const pairingNote = grain === "week" && weekly.paired ? weeklyPairingNote(scoped.apps) : null;
  const subtitle = [
    METRIC_NAME[metric],
    grain === "week" ? "Weekly view · payout weeks" : "Monthly view",
    ...(partial ? [partial] : []),
  ].join(" · ");
  const latestChip = weekChip(scoped.apps, "latestPaidWeek");
  const previousChip = weekChip(scoped.apps, "previousPaidWeek");

  const renderCard = (key: ToplineCardKey) => {
    const def = TOPLINE_CARD_DEFS.find((item) => item.key === key);
    if (!def) return null;
    const trend = TREND_CARDS[key];
    const value = toplineStatValue(now, key);
    const previous = toplineStatValue(before, key);
    const pct = changePct(value, previous);
    const pctText = formatChangePct(pct);
    const rounded = pct == null ? null : Math.round(pct * 10) / 10;
    const tone = rounded == null ? null : rounded === 0 ? "flat" : rounded > 0 ? "up" : "dn";
    const packagingKey = key === "packaging" || key === "packaging_pct";
    const notIn = !anyPaid
      ? "First payout not in yet"
      : packagingKey && packagingMissing
        ? "Packaging not in yet"
        : null;
    return (
      <div key={key} className={`card${trend && trend === metric ? " sel" : ""}`} data-card={key}>
        {trend ? (
          <button
            type="button"
            className="card-hit"
            aria-pressed={trend === metric}
            aria-label={def.label}
            onClick={() => setMetric(trend)}
          />
        ) : null}
        <div className="t">{def.label}</div>
        {notIn ? (
          <div className="empty">
            {notIn}
            <i className="odot" />
          </div>
        ) : (
          <>
            <div className="v">{cardText(now, key)}</div>
            {!compareOff && pctText && tone ? (
              <div className="ch">
                <span className={tone}>
                  {changeArrow(pct)} {pctText}
                </span>{" "}
                vs last week
              </div>
            ) : !compareOff && value != null && previous == null ? (
              <div className="ch">No earlier week to compare</div>
            ) : null}
          </>
        )}
        <InfoTooltip label={def.label}>{def.tooltip}</InfoTooltip>
      </div>
    );
  };

  const appBlock = (app: ToplineApp) => {
    const week = scoped.apps.find((item) => item.platform === app)?.latestPaidWeek;
    const orders = scoped.current.filter((order) => order.platform === app);
    const stats = toplineStats(orders);
    return (
      <div key={app} className="plat" data-platform={app}>
        <div className="top">
          <span className={app === "zomato" ? "pill pz" : "pill ps2"}>
            <span className="lg">{app === "zomato" ? "Z" : "S"}</span>
            {app === "zomato" ? "Zomato" : "Swiggy"}
          </span>
          {week ? (
            <span className="sh">{Math.round(sharePct(scoped.current, app))}% share</span>
          ) : null}
        </div>
        {week ? (
          <div className="mg">
            <Metric label="Order value" value={formatRupeeCard(stats.govPaise)} />
            <Metric label="Orders" value={formatCount(stats.orders)} />
            <Metric label="AOV" value={formatRupeeCard(stats.aovPaise)} emphasis />
            <Metric label="Median" value={formatRupeeCard(stats.medianPaise)} />
            <Metric label="Max" value={formatRupeeCard(stats.maxPaise)} />
            <Metric label="Min" value={formatRupeeCard(stats.minPaise)} />
          </div>
        ) : (
          <div className="empty">
            First payout not in yet
            <i className="odot" />
          </div>
        )}
      </div>
    );
  };

  const splitSubtitle = scoped.apps
    .map((app) =>
      app.latestPaidWeek
        ? `${app.platform === "zomato" ? "Zomato" : "Swiggy"} ${shortWeek(app.latestPaidWeek)}`
        : `${app.platform === "zomato" ? "Zomato" : "Swiggy"} not in yet`,
    )
    .join(" · ");

  return (
    <div
      className="owner-dash ecomnomics"
      data-theme="light"
      data-testid="owner-topline"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Topline" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title="Topline Dashboard"
              subtitle="Order value, orders & order size analysis"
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
              <div className="filters">
                <button
                  type="button"
                  ref={filtersBtnRef}
                  className="btn"
                  data-testid="filters-btn"
                  aria-expanded={filtersOpen}
                  aria-controls="topline-filters"
                  onClick={() =>
                    setFiltersOpen((open) => {
                      if (!open) setOutletPickerOpen(false);
                      return !open;
                    })
                  }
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
                    <h2>Period</h2>
                    <p className="filter-note" data-testid="topline-period-note">
                      Topline always shows the latest paid week. Date presets don’t apply on this
                      page.
                    </p>
                    <label className="filter-toggle">
                      <input
                        type="checkbox"
                        checked={compare === "on"}
                        onChange={(event) => setCompare(event.target.checked ? "on" : "off")}
                      />{" "}
                      Compare with last week
                    </label>
                  </div>
                ) : null}
              </div>
            </OwnerPageHeader>
            <div className="chipsrow">
              <span className="c">
                <i className="live" />
                Last updated <b>{data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}</b>
              </span>
              {latestChip ? (
                <span className="c" data-testid="week-chip">
                  <CalendarIcon />
                  <b>Latest Paid Week</b>
                  <span className="dates">· {latestChip}</span>
                </span>
              ) : null}
              {!compareOff && previousChip ? (
                <span className="c" data-compare-chip>
                  <CompareIcon />
                  Last Period · <span className="dates">{previousChip}</span>
                </span>
              ) : null}
            </div>
            <div className="gap" data-testid="topline-note">
              <span className="i-note" aria-hidden="true">
                i
              </span>
              <span>{toplineNote(scoped.apps, packagingMissing)}</span>
            </div>
            {live?.loading ? (
              <p className="sr-only" data-testid="topline-updating" aria-live="polite">
                Updating figures…
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="topline-error" role="alert">
                Couldn't update your figures.{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  Try again
                </button>
              </p>
            ) : null}
            <div className="grid g4">{TOP_ROW.map(renderCard)}</div>
            <div className="grid g4">{SECOND_ROW.map(renderCard)}</div>
            <div className="panel">
              <div className="ph">
                <div>
                  <div className="pt">
                    Trends
                    <InfoTooltip label="Trends weeks" className="i week-i">
                      {
                        "Weekly shows the last 8 weeks up to the latest paid week, Monday to Sunday by order date. Monthly shows the last 6 months by order date; a month the paid weeks don't cover yet is partial. Built from delivered orders in the payout files only."
                      }
                    </InfoTooltip>
                  </div>
                  <div className="ps" data-testid="trend-subtitle">
                    {subtitle}
                  </div>
                </div>
                <div className="tools">
                  <div className="seg">
                    {(["week", "month"] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={grain === item ? "on" : ""}
                        aria-pressed={grain === item}
                        onClick={() => setGrain(item)}
                      >
                        {item === "week" ? "Weekly" : "Monthly"}
                      </button>
                    ))}
                  </div>
                  <div className="seg big">
                    {(["sales", "orders", "aov", "platform", "outlet"] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={metric === item ? "on" : ""}
                        aria-pressed={metric === item}
                        disabled={item === "outlet" && selectedOutlets.length < 2}
                        title={
                          item === "outlet" && selectedOutlets.length < 2
                            ? "You have 1 outlet"
                            : undefined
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
              {through ? (
                <OverviewChart
                  daily={trendDaily}
                  compareDaily={[]}
                  apps={appsShown}
                  outlets={selectedOutlets}
                  metric={metric}
                  grain={grain}
                  narrow={narrow}
                  asOf={through}
                  compareOff
                  platform={platform}
                  weekLabelShiftDays={weekly.labelShiftDays}
                  leadingGaps={weekly.gaps}
                />
              ) : (
                <div className="empty" data-testid="trend-empty">
                  First payout not in yet
                  <i className="odot" />
                </div>
              )}
              {pairingNote ? (
                <p className="tl-pairing-note" data-testid="trend-pairing-note">
                  {pairingNote}
                </p>
              ) : null}
            </div>
            {scoped.apps.length > 0 ? (
              <div className="panel" data-testid="platform-split">
                <div className="ph">
                  <div>
                    <div className="pt">Platform Split</div>
                    <div className="ps">{splitSubtitle}</div>
                  </div>
                </div>
                <div className={scoped.apps.length === 1 ? "plats single" : "plats"}>
                  {scoped.apps.map((app) => appBlock(app.platform))}
                </div>
              </div>
            ) : null}
            <div className="tl-pair">
              {data.mealtime && appsShown.includes("zomato") ? (
                <BarsPanel
                  title="Orders by Mealtime"
                  testId="mealtime"
                  subtitle={panelSubtitle(data.mealtime)}
                  app="zomato"
                  labels={MEALTIME_LABELS}
                  values={TOPLINE_MEALTIME_KEYS.map(
                    (key) =>
                      panelTotals(data.mealtime!, TOPLINE_MEALTIME_KEYS, shownOutletIds)[key] ??
                      null,
                  )}
                />
              ) : null}
              {data.billSize && appsShown.includes("swiggy") ? (
                <BarsPanel
                  title="Orders by Bill Size"
                  testId="bill-size"
                  subtitle={panelSubtitle(data.billSize)}
                  app="swiggy"
                  labels={BILL_LABELS}
                  values={TOPLINE_BILL_SIZE_KEYS.map(
                    (key) =>
                      panelTotals(data.billSize!, TOPLINE_BILL_SIZE_KEYS, shownOutletIds)[key] ??
                      null,
                  )}
                />
              ) : null}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function BarsPanel({
  title,
  subtitle,
  app,
  labels,
  values,
  testId,
}: {
  title: string;
  subtitle: string;
  app: ToplineApp;
  labels: readonly string[];
  values: readonly (number | null)[];
  testId: string;
}) {
  const max = Math.max(1, ...values.map((value) => value ?? 0));
  const colour = app === "zomato" ? "var(--owner-accent)" : "var(--owner-swiggy)";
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
      {labels.map((label, index) => {
        const value = values[index] ?? null;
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
