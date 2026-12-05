import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";
import { useCallback, useState } from "react";
import { TrendChart } from "../blocks/chart";
import { downloadXlsx, metricsSheet } from "../blocks/excel";
import type { MetricsFilter } from "../blocks/filter";
import { defaultFilter } from "../blocks/filter";
import { FilterBar } from "../blocks/filter-bar";
import { periodLabel, seriesLines, shortDay } from "../blocks/format";
import { useGapText } from "../blocks/gap-text";
import { KpiGrid } from "../blocks/kpi-grid";
import { OwnerLoading, SalesSkeleton, useArrival } from "../blocks/loader";
import { OverviewHeader } from "../blocks/overview-header";
import { PlatformCompare } from "../blocks/platform-compare";
import type { MetricsSource } from "../blocks/source";
import type { BlockView } from "../blocks/view-switch";
import { ViewSwitch } from "../blocks/view-switch";
import { WeekTable } from "../blocks/week-table";
import { MetricState } from "../marks";
import "../owner.css";
import { comparableDeltas, SALES_KEY, SALES_SHOWN_AS, settledReach } from "./sales-model";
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
  const splitValues = { zomato: data.split.zomato?.values, swiggy: data.split.swiggy?.values };
  const splitSeries = {
    zomato: data.split.zomato?.series ?? undefined,
    swiggy: data.split.swiggy?.series ?? undefined,
  };
  const shown = data.platforms.filter((name) => platform === "all" || platform === name);
  const reach = settledReach(series, shown, splitSeries);
  const deltas = comparableDeltas(compare?.deltas ?? null, reach, filter, shown);
  const names = { zomato: t`Zomato`, swiggy: t`Swiggy` };
  const through = shown.filter((name) => reach[name]);
  const sameDay = through.every((name) => reach[name] === reach[through[0] ?? "zomato"]);
  const payoutNote =
    through.length === 0
      ? undefined
      : sameDay
        ? t`Settled through ${shortDay(reach[through[0] ?? "zomato"] ?? "")}`
        : through
            .map((name) => t`${names[name]} through ${shortDay(reach[name] ?? "")}`)
            .join(" · ");
  const salesNote =
    SALES_SHOWN_AS === "total_with_note" && platform === "all" && data.platforms.length > 1
      ? t`Zomato ops sales + Swiggy net sales`
      : undefined;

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
          zomato: t`Zomato`,
          swiggy: t`Swiggy`,
          soFar: t`so far`,
          partWeek: t`part week`,
          partMonth: t`part month`,
          settled: (date) => t`Settled payouts so far cover up to ${date}`,
        },
        { today: data.today, hourIst: data.hourIst, grain: data.metrics.grain },
      ),
    ]);

  return (
    <div className="owner-blocks flex flex-col gap-5 pt-2" data-testid="sales-screen">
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
      />
      {dataNote ? (
        <p
          className="owner-note flex items-center gap-2 text-body-sm text-muted-foreground"
          role="status"
          data-testid="data-note"
        >
          <span className="owner-note-dot" aria-hidden="true" />
          {dataNote}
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
      <KpiGrid
        label={t`Headline figures`}
        rows={[
          [
            { key: SALES_KEY, label: t`Sales`, note: salesNote, share: true },
            { key: "delivered_orders", label: t`Orders`, share: true },
            { key: "aov_paise", label: t`Average order value`, note: aovNote },
            { key: "ad_spend_paise", label: t`Ad spend`, share: true },
          ],
          [
            {
              key: "net_payout_paise",
              label: t`Payout`,
              note: payoutNote,
              changeNote: settling ? t`Still settling` : undefined,
            },
            { key: "avg_discount_per_order_paise", label: t`Discount per order` },
            { key: "charges_pct", label: t`Platform charges %` },
            { key: "commission_pct", label: t`Commission %` },
          ],
        ]}
        values={values}
        split={splitValues}
        platform={platform}
        deltas={deltas}
        compareName={compareName}
      />
      {platform === "all" ? (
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
      ) : null}
      <section className="flex flex-col gap-3" aria-label={t`By period`}>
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
              />
              <TrendChart
                title={t`Orders`}
                width={360}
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
  );
}
