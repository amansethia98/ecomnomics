import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";
import { useState } from "react";
import { OwnerSidebarNav } from "../frame";
import "../owner.css";
import { TrendChart } from "./chart";
import type { BlocksData } from "./data";
import { downloadXlsx, metricsSheet } from "./excel";
import type { MetricsFilter } from "./filter";
import { defaultFilter } from "./filter";
import { FilterBar } from "./filter-bar";
import { BLOCKS_FIXTURE } from "./fixtures";
import { periodLabel, seriesValues } from "./format";
import { MoneyWent } from "./money-went";
import { NumberCard } from "./number-card";
import type { BlockView } from "./view-switch";
import { ViewSwitch } from "./view-switch";
import { WeekTable } from "./week-table";

/**
 * Dev-only page that shows every shared block together, at desktop and phone
 * widths. It draws made-up fixtures unless a local look test hands it a
 * snapshot through window.__OWNER_BLOCKS_DATA__.
 */
export default function OwnerBlocksPage() {
  const { t } = useLingui();
  const data: BlocksData = window.__OWNER_BLOCKS_DATA__ ?? BLOCKS_FIXTURE;
  const [filter, setFilter] = useState<MetricsFilter>(() => ({
    ...defaultFilter(data.today),
    period: data.metrics.grain === "day" ? "daily" : "weekly",
    from: data.metrics.from,
    to: data.metrics.to,
  }));
  const [view, setView] = useState<BlockView>("table");
  const platform = filter.platform;
  const source = platform === "all" ? data.metrics : data.split[platform];
  const series = source?.series ?? [];
  const values = source?.values ?? [];
  const deltas = data.metrics.compare?.deltas ?? null;
  const splitValues = { zomato: data.split.zomato?.values, swiggy: data.split.swiggy?.values };
  const rows = [
    { key: "gross_sales_paise", label: t`Sales` },
    { key: "delivered_orders", label: t`Orders` },
    { key: "gross_aov_paise", label: t`Average order value` },
    { key: "ad_spend_paise", label: t`Ad spend` },
    { key: "effective_discount_pct", label: t`Discount %` },
    { key: "payout_pct", label: t`Payout %` },
    { key: "commission_pct", label: t`Commission %` },
  ];
  const labels = series.map((point) => periodLabel(point));
  const exportExcel = () =>
    downloadXlsx("ecomnomics-metrics.xlsx", [
      metricsSheet(t`Metrics`, rows, series, platform, {
        metric: t`Metric`,
        notes: t`Notes`,
        missing: t`Missing`,
        late: t`Late`,
        byPlatform: t`Shown per platform`,
      }),
    ]);

  return (
    <div
      className="ecomnomics owner-blocks flex min-h-svh max-w-full overflow-x-clip bg-muted text-foreground"
      data-theme="light"
    >
      <aside className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-background p-3 md:flex">
        <p className="px-2 py-3 text-body-lg font-medium">{t`Ecomnomics`}</p>
        <OwnerSidebarNav
          base="/owner-blocks"
          search=""
          outletCount={data.outlets.length}
          onNavigate={() => false}
        />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-4 md:px-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-heading3 font-medium">{data.restaurantName}</h1>
          <p className="text-body-sm text-muted-foreground">{t`Shared blocks test page`}</p>
        </header>
        {data.metrics.lagBanner ? (
          <p className="owner-banner" role="status">
            {t`Swiggy shares numbers about two days late. The latest days will fill in.`}
          </p>
        ) : null}
        <FilterBar
          value={filter}
          today={data.today}
          outlets={data.outlets}
          platforms={data.platforms}
          onApply={setFilter}
        />
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t`Headline figures`}>
          <NumberCard
            label={t`Sales`}
            metricKey="gross_sales_paise"
            values={values}
            platform={platform}
            deltas={deltas}
            split={splitValues}
            today={data.today}
          />
          <NumberCard
            label={t`Orders`}
            metricKey="delivered_orders"
            values={values}
            platform={platform}
            deltas={deltas}
            split={splitValues}
            today={data.today}
          />
          <NumberCard
            label={t`Payout %`}
            metricKey="payout_pct"
            values={values}
            platform={platform}
            deltas={deltas}
            split={splitValues}
            today={data.today}
          />
          <NumberCard
            label={t`Ad spend`}
            metricKey="ad_spend_paise"
            values={values}
            platform={platform}
            deltas={deltas}
            split={splitValues}
            today={data.today}
          />
        </section>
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
              rows={rows}
              series={series}
              platform={platform}
              platforms={data.platforms}
              today={data.today}
              split={{
                zomato: data.split.zomato?.series ?? undefined,
                swiggy: data.split.swiggy?.series ?? undefined,
              }}
            />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              <TrendChart
                title={t`Sales`}
                labels={labels}
                values={seriesValues(series, "gross_sales_paise", platform)}
                unit="paise"
                missingLabel={t`No figure for`}
              />
              <TrendChart
                title={t`Orders`}
                kind="line"
                labels={labels}
                values={seriesValues(series, "delivered_orders", platform)}
                unit="count"
                missingLabel={t`No figure for`}
              />
            </div>
          )}
        </section>
        {data.moneyWent ? (
          <MoneyWent
            title={t`Where each ₹100 went · ${data.moneyWent.cycleLabel}`}
            basePaise={data.moneyWent.basePaise}
            lines={data.moneyWent.lines}
          />
        ) : null}
      </main>
    </div>
  );
}
