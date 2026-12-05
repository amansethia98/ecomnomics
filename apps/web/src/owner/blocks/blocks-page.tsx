import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BrandLockup } from "../brand";
import { OwnerSidebarNav } from "../frame";
import "../owner.css";
import { TrendChart } from "./chart";
import type { BlocksData } from "./data";
import { downloadXlsx, metricsSheet } from "./excel";
import type { MetricsFilter } from "./filter";
import { defaultFilter } from "./filter";
import { FilterBar } from "./filter-bar";
import { fixtureSource } from "./fixture-source";
import { periodLabel, seriesLines, shortDay } from "./format";
import { useGapText } from "./gap-text";
import { KpiGrid } from "./kpi-grid";
import { OwnerLoading } from "./loader";
import { MoneyWent } from "./money-went";
import { OverviewHeader } from "./overview-header";
import { PlatformCompare } from "./platform-compare";
import type { MetricsSource } from "./source";
import { loadBlocksData, NotInSnapshotError, resolveSource } from "./source";
import type { BlockView } from "./view-switch";
import { ViewSwitch } from "./view-switch";
import { WeekTable } from "./week-table";

/** The numbers the blocks ask for; the real screens will ask for the same keys. */
const BLOCK_KEYS = [
  "gross_sales_paise",
  "delivered_orders",
  "gross_aov_paise",
  "ad_spend_paise",
  "effective_discount_pct",
  "payout_pct",
  "commission_pct",
];

/**
 * Dev-only page that shows every shared block together, at desktop and phone
 * widths. Numbers come from made-up fixtures by default; `?snapshot=<url>`
 * loads a saved bundle of real reads and `?api=<url>` reads a local copy of
 * the numbers service. It needs no sign-in and no API of its own.
 */
export default function OwnerBlocksPage() {
  const [source, setSource] = useState<MetricsSource | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    resolveSource(window.location.search, fixtureSource).then(
      (found) => live && setSource(found),
      (error: unknown) =>
        live && setFailure(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, []);
  if (failure) {
    return (
      <p className="m-6 text-body" role="alert">
        {failure}
      </p>
    );
  }
  if (!source) return <p className="m-6 text-body-sm text-muted-foreground">Loading…</p>;
  return <BlocksScreen source={source} />;
}

export function BlocksScreen({ source }: { source: MetricsSource }) {
  const { t } = useLingui();
  const { today } = source.context;
  const [filter, setFilter] = useState<MetricsFilter>(() => defaultFilter(today));
  const [view, setView] = useState<BlockView>("table");
  const [resets, setResets] = useState(0);
  const [data, setData] = useState<BlocksData | null>(null);
  const [problem, setProblem] = useState<"snapshot" | "read" | null>(null);
  // The last filter that read fine: a choice the source cannot answer goes back to it, with a note.
  const good = useRef(filter);
  const keepNotice = useRef(false);
  useEffect(() => {
    let live = true;
    loadBlocksData(filter, BLOCK_KEYS, source).then(
      (loaded) => {
        if (!live) return;
        setData(loaded);
        good.current = filter;
        if (keepNotice.current) keepNotice.current = false;
        else setProblem(null);
      },
      (error: unknown) => {
        if (!live) return;
        setProblem(error instanceof NotInSnapshotError ? "snapshot" : "read");
        if (good.current !== filter) {
          keepNotice.current = true;
          setFilter(good.current);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [filter, source]);
  const notice =
    problem === "snapshot"
      ? t`This snapshot has no numbers for that choice. Pick a preset period, or read the local API instead.`
      : problem === "read"
        ? t`The numbers could not be read.`
        : null;
  const { note } = useGapText();
  const reset = () => {
    setFilter(defaultFilter(today));
    setView("table");
    setResets((count) => count + 1);
  };
  if (!data) {
    return notice ? (
      <p className="m-6 text-body-sm text-muted-foreground" role="status">
        {notice}
      </p>
    ) : (
      <OwnerLoading page />
    );
  }
  const platform = filter.platform;
  const read = platform === "all" ? data.metrics : data.split[platform];
  const series = read?.series ?? [];
  const values = read?.values ?? [];
  const deltas = read?.compare?.deltas ?? null;
  const compare = read?.compare ?? null;
  const splitValues = { zomato: data.split.zomato?.values, swiggy: data.split.swiggy?.values };
  const splitSeries = {
    zomato: data.split.zomato?.series ?? undefined,
    swiggy: data.split.swiggy?.series ?? undefined,
  };
  const rows = [
    { key: "gross_sales_paise", label: t`Sales` },
    { key: "delivered_orders", label: t`Orders` },
    { key: "gross_aov_paise", label: t`Average order value` },
    { key: "ad_spend_paise", label: t`Ad spend` },
    { key: "effective_discount_pct", label: t`Discount %` },
    { key: "payout_pct", label: t`Payout %` },
    { key: "commission_pct", label: t`Commission %` },
  ];
  // One quiet line about what is behind, from each platform's own read.
  const behind = Object.fromEntries(
    data.platforms
      .filter((name) => platform === "all" || platform === name)
      .map((name) => [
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
    downloadXlsx("ecomnomics-metrics.xlsx", [
      metricsSheet(
        t`Metrics`,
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
  const cycle = data.moneyWent;
  const cycleRange = cycle ? `${shortDay(cycle.from)}–${shortDay(addIsoDays(cycle.to, -1))}` : "";

  return (
    <div
      className="ecomnomics owner-blocks flex min-h-svh max-w-full overflow-x-clip bg-muted text-foreground"
      data-theme="light"
    >
      <aside className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-background p-3 md:flex">
        <BrandLockup />
        <OwnerSidebarNav
          base="/owner-blocks"
          search=""
          outletCount={data.outlets.length}
          onNavigate={() => false}
        />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-4 py-5 md:px-10 md:py-8">
        <header className="flex flex-col gap-1">
          <h1 className="owner-title">{data.restaurantName}</h1>
          <p className="text-body-sm text-muted-foreground">{t`Shared blocks test page`}</p>
        </header>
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
          onReset={reset}
        />
        <KpiGrid
          label={t`Headline figures`}
          rows={[
            [
              { key: "gross_sales_paise", label: t`Sales` },
              { key: "delivered_orders", label: t`Orders` },
              { key: "gross_aov_paise", label: t`Average order value` },
            ],
            [
              { key: "ad_spend_paise", label: t`Ad spend` },
              { key: "charges_paise", label: t`Platform charges` },
              { key: "discount_paise", label: t`Discounts` },
              { key: "payout_pct", label: t`Payout %` },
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
            share={{ key: "gross_sales_paise", label: t`Sales` }}
            metrics={[
              { key: "gross_sales_paise", label: t`Sales` },
              { key: "delivered_orders", label: t`Orders` },
              { key: "ad_spend_paise", label: t`Ads` },
              { key: "charges_paise", label: t`Charges` },
              { key: "discount_paise", label: t`Discounts` },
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
            <div className="grid gap-3 lg:grid-cols-2">
              <TrendChart
                title={t`Sales`}
                labels={labels}
                lines={seriesLines(
                  series,
                  "gross_sales_paise",
                  platform,
                  data.platforms,
                  splitSeries,
                )}
                unit="paise"
                missingLabel={t`No figure for`}
              />
              <TrendChart
                title={t`Orders`}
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
        </section>
        {cycle ? (
          <MoneyWent
            title={t`Where each ₹100 went · Latest settled payout week (${cycleRange})`}
            note={t`From the latest payout that has settled, so it does not follow the dates above.`}
            basePaise={cycle.basePaise}
            lines={cycle.lines}
          />
        ) : null}
      </main>
    </div>
  );
}
