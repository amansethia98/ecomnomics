import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PartialMark } from "../blocks/chart";
import { TrendChart } from "../blocks/chart";
import { downloadXlsx, metricsSheet } from "../blocks/excel";
import type { MetricsFilter } from "../blocks/filter";
import { defaultFilter } from "../blocks/filter";
import { FilterBar } from "../blocks/filter-bar";
import { partialKind, periodLabel, seriesLines, shortDay } from "../blocks/format";
import { useGapText } from "../blocks/gap-text";
import { KpiGrid } from "../blocks/kpi-grid";
import { OwnerLoading, SalesSkeleton, useArrival } from "../blocks/loader";
import { canAnimate } from "../blocks/motion";
import { OverviewHeader } from "../blocks/overview-header";
import { PlatformCompare } from "../blocks/platform-compare";
import { byPlatform, usePlatformName } from "../blocks/platforms";
import type { MetricsSource } from "../blocks/source";
import type { BlockView } from "../blocks/view-switch";
import { ViewSwitch } from "../blocks/view-switch";
import { WeekTable } from "../blocks/week-table";
import { MetricState } from "../marks";
import "../owner.css";
import {
  comparableDeltas,
  fairDeltas,
  SALES_KEY,
  SALES_SHOWN_AS,
  settledReach,
  unevenCoverage,
} from "./sales-model";
import { useSalesData } from "./use-sales-data";

/**
 * The Sales screen's body: the Overview layout built from the shared blocks.
 * It takes a numbers source, so the real screen reads the service and the dev
 * page reads made-up numbers or a saved snapshot. It has no frame of its own.
 */
export function SalesScreen({ source }: { source: MetricsSource }) {
  const { t } = useLingui();
  if (source.context.outlets.length === 0) {
    return (
      <p className="py-4" data-testid="sales-empty">
        <MetricState kind="empty" />
        <span className="sr-only">{t`No outlets yet`}</span>
      </p>
    );
  }
  return <SalesBody source={source} />;
}

function SalesBody({ source }: { source: MetricsSource }) {
  const { t } = useLingui();
  const { today } = source.context;
  const [filter, setFilterState] = useState<MetricsFilter>(() => defaultFilter(today));
  const setFilter = useCallback((next: MetricsFilter) => setFilterState(next), []);
  const [view, setView] = useState<BlockView>("table");
  const [resets, setResets] = useState(0);
  const { data, problem } = useSalesData(source, filter, setFilter);
  const { note } = useGapText();
  const notice =
    problem === "snapshot"
      ? t`This snapshot has no numbers for that choice. Pick a preset period, or read the local API instead.`
      : problem === "read"
        ? t`The numbers could not be read.`
        : null;
  const arrival = useArrival(data);
  const nameOf = usePlatformName();
  const exiting = useSkeletonExit(data != null);
  const flipRef = useFlip([data, filter.platform, filter.period, view]);
  if (!data) {
    // No data yet: the skeleton and the waking bot. The moment there is data this is gone.
    return notice ? (
      <p className="py-4 text-body-sm text-muted-foreground" role="status">
        {notice}
      </p>
    ) : (
      <OwnerLoading skeleton={<SalesSkeleton />} />
    );
  }

  const platform = filter.platform;
  const read = platform === "all" ? data.metrics : data.split[platform];
  const series = read?.series ?? [];
  const values = read?.values ?? [];
  const compare = read?.compare ?? null;
  // Every linked platform, however many: never a fixed Zomato/Swiggy pair.
  const splitValues = byPlatform(data.platforms, (name) => data.split[name]?.values);
  const splitSeries = byPlatform(data.platforms, (name) => data.split[name]?.series ?? undefined);
  const shown = data.platforms.filter((name) => platform === "all" || platform === name);
  const reach = settledReach(series, shown, splitSeries);
  // A summed figure whose earlier window has far fewer days of data has no fair change.
  const uneven = filter.compare === "none" ? [] : unevenCoverage(values, compare?.values);
  const deltas = fairDeltas(
    comparableDeltas(compare?.deltas ?? null, reach, filter, shown),
    uneven,
  );
  const through = shown.filter((name) => reach[name]);
  const firstReach = through[0] ? (reach[through[0]] ?? "") : "";
  const sameDay = through.every((name) => reach[name] === firstReach);
  const payoutNote =
    through.length === 0
      ? undefined
      : sameDay
        ? t`Settled through ${shortDay(firstReach)}`
        : through
            .map((name) => t`${nameOf(name)} through ${shortDay(reach[name] ?? "")}`)
            .join(" · ");
  const salesNote =
    SALES_SHOWN_AS === "total_with_note" && platform === "all" && data.platforms.length > 1
      ? data.platforms.length === 2 &&
        data.platforms.includes("zomato") &&
        data.platforms.includes("swiggy")
        ? t`Zomato ops sales + Swiggy net sales`
        : t`Each platform's own sales figure, added up`
      : undefined;
  const unevenFor = (key: string) =>
    uneven.find((item) => item.key === key && (platform === "all" || item.platform === platform));
  /** The change row's quiet words: an uneven comparison first, then anything the card brings. */
  const fair = <T extends { key: string; changeNote?: string }>(card: T) => {
    const gap = unevenFor(card.key);
    return gap
      ? {
          ...card,
          changeNote: t`Not like for like`,
          changeReason: t`The earlier period has figures for ${gap.before} days and this one for ${gap.now}, so a change would mostly show the missing days. It is left out.`,
        }
      : card;
  };

  // The change on settled payouts waits until every platform has settled the whole window.
  const settling =
    filter.compare !== "none" &&
    compare != null &&
    !(deltas ?? []).some((delta) => delta.key === "net_payout_paise");
  const combinedAov = values.some((value) => value.key === "aov_paise" && value.platform === "all");
  const aovNote = combinedAov ? t`Total sales ÷ orders` : undefined;

  const rows = [
    { key: SALES_KEY, label: t`Sales` },
    { key: "delivered_orders", label: t`Orders` },
    { key: "aov_paise", label: t`Average order value` },
    { key: "ad_spend_paise", label: t`Ad spend` },
    { key: "net_payout_paise", label: t`Payout` },
    { key: "payout_pct", label: t`Payout %` },
    { key: "effective_discount_pct", label: t`Discount %` },
    { key: "avg_discount_per_order_paise", label: t`Discount per order` },
    { key: "charges_pct", label: t`Platform charges %` },
    { key: "commission_pct", label: t`Commission %` },
  ];
  const behind = Object.fromEntries(
    shown.map((name) => [
      name,
      data.split[name]?.values.find((value) => value.key === "delivered_orders")?.missingDates ??
        [],
    ]),
  );
  const dataNote = note(behind, { today: data.today, hourIst: data.hourIst });
  const compareName = {
    none: "",
    previous_period: t`vs last period`,
    same_weekday_last_week: t`vs same weekday last week`,
    wow: t`vs week before`,
    mom: t`vs month before`,
  }[filter.compare];
  const periodNames = {
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    custom: t`Custom`,
  };
  const labels = series.map((point) => periodLabel(point));
  // The running month or week (and one the range cuts) is marked, not drawn as a dip.
  const partial: PartialMark[] = series.map(
    (point, index) =>
      partialKind(point, data.metrics.grain, {
        newest: index === series.length - 1,
        today: data.today,
      }) ?? (point.isPartialWeek ? "part" : null),
  );
  const partialWords = {
    soFar: t`so far`,
    part: data.metrics.grain === "month" ? t`part month` : t`part week`,
  };
  const exportExcel = () =>
    downloadXlsx("ecomnomics-sales.xlsx", [
      metricsSheet(
        t`Sales`,
        rows,
        series,
        platform,
        data.platforms,
        splitSeries,
        {
          metric: t`Metric`,
          notes: t`Notes`,
          missing: t`Missing`,
          late: t`Late`,
          platformName: nameOf,
          soFar: t`so far`,
          partWeek: t`part week`,
          partMonth: t`part month`,
          settled: (date) => t`Settled payouts so far cover up to ${date}`,
        },
        { today: data.today, hourIst: data.hourIst, grain: data.metrics.grain },
      ),
    ]);

  return (
    <div className="owner-crossfade">
      <div
        ref={flipRef}
        className="owner-blocks flex flex-col gap-5 pt-2"
        data-testid="sales-screen"
        data-arrived={exiting ? "" : undefined}
      >
        {notice ? (
          <p className="owner-banner" role="alert">
            {notice}
          </p>
        ) : null}
        <OverviewHeader
          dataUpTo={data.metrics.lastCompleteDay}
          periodName={periodNames[filter.period]}
          from={data.metrics.from}
          to={data.metrics.to}
          compare={compare ? { name: t`Compared with`, from: compare.from, to: compare.to } : null}
          outlets={data.outlets}
          pickedOutlets={filter.outletIds}
        />
        {dataNote ? (
          <p
            className="owner-note flex items-center gap-2 text-body-sm text-muted-foreground"
            role="status"
            data-testid="data-note"
          >
            <span className="owner-note-dot" aria-hidden="true" />
            <span className="owner-note-text" title={dataNote}>
              {dataNote}
            </span>
          </p>
        ) : null}
        <FilterBar
          value={filter}
          today={data.today}
          outlets={data.outlets}
          platforms={data.platforms}
          onChange={setFilter}
          onReset={() => {
            setFilter(defaultFilter(today));
            setView("table");
            setResets((count) => count + 1);
          }}
        />
        <div data-flip="kpis">
          <KpiGrid
            label={t`Headline figures`}
            rows={[
              [
                fair({ key: SALES_KEY, label: t`Sales`, note: salesNote, share: true }),
                fair({ key: "delivered_orders", label: t`Orders`, share: true }),
                fair({ key: "aov_paise", label: t`Average order value`, note: aovNote }),
                fair({ key: "ad_spend_paise", label: t`Ad spend`, share: true }),
              ],
              [
                fair({
                  key: "net_payout_paise",
                  label: t`Payout`,
                  note: payoutNote,
                  changeNote: settling ? t`Still settling` : undefined,
                }),
                fair({ key: "avg_discount_per_order_paise", label: t`Discount per order` }),
                fair({ key: "charges_pct", label: t`Platform charges %` }),
                fair({ key: "commission_pct", label: t`Commission %` }),
              ],
            ]}
            values={values}
            split={splitValues}
            platform={platform}
            deltas={deltas}
            compareName={compareName}
          />
        </div>
        {platform === "all" && data.platforms.length > 1 ? (
          <div data-flip="platforms" className="owner-module-in">
            <PlatformCompare
              title={t`Platform comparison`}
              byPlatform={splitValues}
              platforms={data.platforms}
              share={{ key: SALES_KEY, label: t`Sales` }}
              metrics={[
                { key: SALES_KEY, label: t`Sales` },
                { key: "delivered_orders", label: t`Orders` },
                { key: "ad_spend_paise", label: t`Ads` },
                { key: "net_payout_paise", label: t`Payout` },
                { key: "charges_pct", label: t`Charges %` },
                { key: "commission_pct", label: t`Commission %` },
                { key: "payout_pct", label: t`Payout %` },
              ]}
            />
          </div>
        ) : null}
        <section className="flex flex-col gap-3" aria-label={t`By period`} data-flip="period">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <ViewSwitch value={view} onChange={setView} />
            <Button type="button" size="sm" variant="outline" onClick={exportExcel}>
              <Download aria-hidden="true" className="size-4" />
              {t`Download Excel`}
            </Button>
          </div>
          <div key={`${view}-${arrival}`} className="owner-enter">
            {view === "table" ? (
              <WeekTable
                key={resets}
                rows={rows}
                series={series}
                platform={platform}
                platforms={data.platforms}
                split={splitSeries}
                today={data.today}
                hourIst={data.hourIst}
                grain={data.metrics.grain}
              />
            ) : (
              <div className="grid gap-3 lg:grid-cols-3">
                <TrendChart
                  className="lg:col-span-2"
                  title={t`Sales`}
                  kind="area"
                  labels={labels}
                  lines={seriesLines(series, SALES_KEY, platform, data.platforms, splitSeries)}
                  unit="paise"
                  missingLabel={t`No figure for`}
                  partial={partial}
                  partialWords={partialWords}
                />
                <TrendChart
                  title={t`Orders`}
                  width={360}
                  partial={partial}
                  partialWords={partialWords}
                  kind="line"
                  labels={labels}
                  lines={seriesLines(
                    series,
                    "delivered_orders",
                    platform,
                    data.platforms,
                    splitSeries,
                  )}
                  unit="count"
                  missingLabel={t`No figure for`}
                />
              </div>
            )}
          </div>
        </section>
      </div>
      {exiting ? (
        <div className="owner-skel-exit" aria-hidden="true" data-testid="skeleton-exit">
          <SalesSkeleton />
        </div>
      ) : null}
    </div>
  );
}

/** How long the skeleton takes to fade off the data (the CSS runs 300 ms; this is the clean-up). */
export const SKELETON_EXIT_MS = 360;

/**
 * True for a moment after the data replaces the skeleton, so the skeleton can
 * fade off over the data. The data is already in the page underneath: nothing waits.
 */
function useSkeletonExit(hasData: boolean): boolean {
  const waited = useRef(!hasData);
  const [exiting, setExiting] = useState(false);
  if (!hasData) waited.current = true;
  useLayoutEffect(() => {
    if (!hasData || !waited.current) return;
    waited.current = false;
    setExiting(true);
    const timer = window.setTimeout(() => setExiting(false), SKELETON_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [hasData]);
  return exiting;
}

/**
 * Smooth module moves: when a filter adds or removes a module (Platform
 * comparison goes on a single platform), the modules that stay slide from their
 * old place to the new one with a transform (FLIP), so the page does not jump.
 * It reads offsets once per change and writes only `transform` through the Web
 * Animations API: no height animation and no layout thrash. Off under reduced motion.
 */
function useFlip(deps: readonly unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const next = new Map<string, number>();
    const moving: Array<[HTMLElement, number]> = [];
    for (const element of root.querySelectorAll<HTMLElement>(":scope > [data-flip]")) {
      const id = element.dataset.flip ?? "";
      const top = element.offsetTop;
      next.set(id, top);
      const before = last.current.get(id);
      if (before != null && Math.abs(before - top) > 1) moving.push([element, before - top]);
    }
    last.current = next;
    if (!canAnimate() || typeof Element.prototype.animate !== "function") return;
    for (const [element, shift] of moving) {
      element.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], {
        duration: 320,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      });
    }
  }, deps);
  return ref;
}
