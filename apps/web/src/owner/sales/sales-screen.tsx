import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PartialMark } from "../blocks/chart";
import { TrendChart } from "../blocks/chart";
import { downloadXlsx, metricsSheet } from "../blocks/excel";
import type { MetricsFilter } from "../blocks/filter";
import { defaultFilter } from "../blocks/filter";
import { FilterBar } from "../blocks/filter-bar";
import {
  partialKind,
  periodLabel,
  periodShortLabel,
  seriesLines,
  shortDay,
} from "../blocks/format";
import { useGapText } from "../blocks/gap-text";
import { KpiGrid } from "../blocks/kpi-grid";
import { OwnerLoading, SalesStageSkeleton, useArrival } from "../blocks/loader";
import { OverviewHeader } from "../blocks/overview-header";
import { blockIn, canEnter, moduleIn, OwnerMotion } from "../blocks/owner-motion";
import { PlatformCompare } from "../blocks/platform-compare";
import { byPlatform, usePlatformName } from "../blocks/platforms";
import { Tip } from "../blocks/reason";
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
  // Charts/Table keeps the page still: the stage never gets shorter than the screen
  // below its top while switching, so the page cannot shrink under the reader.
  const periodRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageMin, setStageMin] = useState(0);
  const switchView = (next: BlockView) => {
    const stage = stageRef.current;
    if (stage && typeof window !== "undefined") {
      const top = stage.getBoundingClientRect().top;
      setStageMin(Math.max(stage.offsetHeight, Math.round(window.innerHeight - top)));
    }
    setView(next);
  };
  const { exiting, setExiting, arrivedNow } = useSkeletonExit(data != null);
  const nameOf = usePlatformName();
  const enter = canEnter();
  const periodNames = {
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    custom: t`Custom`,
  };
  const reset = () => {
    setFilter(defaultFilter(today));
    setView("table");
    setResets((count) => count + 1);
  };
  /*
   * The header, the data note's line and the filters are the same elements
   * while the numbers load and after, so nothing above the cards moves. Below
   * them, the skeleton (same card sizes, the bot's panel) and the figures share
   * one grid cell and crossfade: the figures are in the page the moment they
   * arrive and the skeleton fades off over them.
   */
  if (!data) {
    return (
      <OwnerMotion>
        <div
          className="owner-blocks flex flex-col gap-5 pt-2"
          data-testid="sales-screen"
          data-state="loading"
        >
          {notice ? (
            <p className="owner-banner" role="status">
              {notice}
            </p>
          ) : null}
          <OverviewHeader
            loading
            periodName={periodNames[filter.period]}
            from={filter.from}
            to={filter.to}
            compare={
              filter.compare === "none" ? null : { name: t`Compared with`, from: "", to: "" }
            }
            outlets={source.context.outlets}
            pickedOutlets={filter.outletIds}
          />
          <DataNote text={null} loading />
          <FilterBar
            value={filter}
            today={today}
            outlets={source.context.outlets}
            platforms={source.context.platforms}
            onChange={setFilter}
            onReset={reset}
          />
          <div className="owner-stage">
            <AnimatePresence initial={false}>
              {notice ? null : (
                <m.div
                  key="skeleton"
                  className="owner-stage-layer"
                  exit={{ opacity: 0, transition: { duration: 0.32 } }}
                >
                  <OwnerLoading skeleton={<SalesStageSkeleton />} />
                </m.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </OwnerMotion>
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
  /** The header says plainly what the figures are compared with ("Previous 90 days"). */
  const compareHeading = (kind: string, from: string, to: string) => {
    // `to` is the day after the range (exclusive).
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
    if (kind === "previous_period") return t`Previous ${days} days`;
    if (kind === "mom") return t`Same ${days} days, a month earlier`;
    if (kind === "wow") return t`Same ${days} days, a week earlier`;
    if (kind === "same_weekday_last_week") return t`Same weekday last week`;
    return t`Compared with`;
  };
  const compareName = {
    none: "",
    previous_period: t`vs last period`,
    same_weekday_last_week: t`vs same weekday last week`,
    wow: t`vs week before`,
    mom: t`vs month before`,
  }[filter.compare];
  const labels = series.map((point) => periodLabel(point));
  // Short axis labels ("Nov", "23 Nov"); the full range is in the tooltip.
  const shortLabels = series.map((point) => periodShortLabel(point, data.metrics.grain));
  // The running month or week (and one the range cuts) is marked, not drawn as a dip.
  const partial: PartialMark[] = series.map(
    (point, index) =>
      partialKind(point, data.metrics.grain, {
        newest: index === series.length - 1,
        today: data.today,
      }) ??
      (index === series.length - 1 && endsEarly(point, data.metrics.lastCompleteDay)
        ? "so_far"
        : null) ??
      (point.isPartialWeek ? "part" : null),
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
    <OwnerMotion>
      <div
        className="owner-blocks flex flex-col gap-5 pt-2"
        data-testid="sales-screen"
        data-state="ready"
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
          compare={
            compare
              ? {
                  name: compareHeading(filter.compare, compare.from, compare.to),
                  from: compare.from,
                  to: compare.to,
                }
              : null
          }
          outlets={data.outlets}
          pickedOutlets={filter.outletIds}
        />
        <DataNote text={dataNote} />
        <FilterBar
          value={filter}
          today={data.today}
          outlets={data.outlets}
          platforms={data.platforms}
          onChange={setFilter}
          onReset={reset}
        />
        <div className="owner-stage">
          <AnimatePresence initial={false}>
            {exiting ? (
              <m.div
                key="skeleton"
                className="owner-stage-layer owner-stage-over"
                aria-hidden="true"
                data-testid="skeleton-exit"
                initial={{ opacity: 1 }}
                animate={{ opacity: 0, transition: { duration: 0.32 } }}
                onAnimationComplete={() => setExiting(false)}
              >
                <SalesStageSkeleton />
              </m.div>
            ) : null}
          </AnimatePresence>
          <m.div
            className="owner-stage-layer flex flex-col gap-5"
            initial={enter && arrivedNow ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
          >
            <LayoutGroup>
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
                stagger={enter && arrivedNow}
              />
              <AnimatePresence initial={false}>
                {platform === "all" && data.platforms.length > 1 ? (
                  <m.div
                    key="platforms"
                    className="owner-module"
                    variants={moduleIn}
                    initial="hidden"
                    animate="shown"
                    exit="gone"
                    data-testid="platforms-module"
                  >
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
                  </m.div>
                ) : null}
              </AnimatePresence>
              <section
                ref={periodRef}
                className="flex flex-col gap-3"
                aria-label={t`By period`}
                data-testid="period-module"
              >
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <ViewSwitch value={view} onChange={switchView} />
                  <Button type="button" size="sm" variant="outline" onClick={exportExcel}>
                    <Download aria-hidden="true" className="size-4" />
                    {t`Download Excel`}
                  </Button>
                </div>
                <div
                  className="owner-stage"
                  ref={stageRef}
                  style={stageMin ? { minHeight: stageMin } : undefined}
                >
                  <AnimatePresence initial={false}>
                    <m.div
                      key={`${view}-${arrival}`}
                      className="owner-stage-layer"
                      variants={blockIn}
                      initial="hidden"
                      animate="shown"
                      exit="gone"
                      data-view={view}
                    >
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
                            shortLabels={shortLabels}
                            lines={seriesLines(
                              series,
                              SALES_KEY,
                              platform,
                              data.platforms,
                              splitSeries,
                            )}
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
                            shortLabels={shortLabels}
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
                    </m.div>
                  </AnimatePresence>
                </div>
              </section>
            </LayoutGroup>
          </m.div>
        </div>
      </div>
    </OwnerMotion>
  );
}

/** How long the skeleton takes to fade off the figures. */
export const SKELETON_EXIT_MS = 320;

/**
 * True from the moment the figures replace the skeleton until the skeleton has
 * faded off over them. The figures are already in the page underneath: nothing waits.
 */
function useSkeletonExit(hasData: boolean) {
  const waited = useRef(!hasData);
  const [exiting, setExiting] = useState(false);
  const [arrivedNow, setArrivedNow] = useState(false);
  if (!hasData) waited.current = true;
  useLayoutEffect(() => {
    if (!hasData || !waited.current) return;
    waited.current = false;
    setArrivedNow(true);
    if (!canEnter()) return;
    setExiting(true);
    // A clean-up in case the fade never reports its end (a hidden tab).
    const timer = window.setTimeout(() => setExiting(false), SKELETON_EXIT_MS + 400);
    return () => window.clearTimeout(timer);
  }, [hasData]);
  return { exiting, setExiting, arrivedNow };
}

/**
 * The page's one data note, on a line of its own that is always there (loading
 * or not), so the filters and cards below never move. Long text is clamped; a
 * tap or hover shows all of it.
 */
function DataNote({
  text,
  loading = false,
}: {
  text: string | null | undefined;
  loading?: boolean;
}) {
  return (
    <div className="owner-note-slot" data-testid="data-note-slot">
      {loading ? (
        <span className="owner-skel owner-note-bone" aria-hidden="true" />
      ) : text ? (
        <p
          className="owner-note flex items-center gap-2 text-body-sm text-muted-foreground"
          role="status"
          data-testid="data-note"
        >
          <span className="owner-note-dot" aria-hidden="true" />
          <Tip text={text} className="owner-note-text">
            {text}
          </Tip>
        </p>
      ) : null}
    </div>
  );
}

/** The newest bucket's figures stop before its end (the data is in up to an earlier day). */
export function endsEarly(
  point: { from: string; to: string },
  lastCompleteDay: string | null | undefined,
): boolean {
  if (!lastCompleteDay || lastCompleteDay < point.from) return false;
  return addIsoDays(lastCompleteDay, 1) < point.to;
}
