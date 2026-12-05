import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricsSeriesPoint } from "@rakazo/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { PlatformDot } from "../marks";
import type { BlockPlatform } from "./format";
import { formatValue, periodLabel, pickValue, seriesValues, valueLabels } from "./format";
import { HealthLabels } from "./labels";
import { Sparkline } from "./sparkline";

export interface TableRow {
  key: string;
  label: string;
}

/**
 * Metrics down, periods across, newest last, with a sparkline. Tapping a row
 * opens its Zomato and Swiggy lines when both platforms are linked.
 */
export function WeekTable({
  rows,
  series,
  platform,
  split,
}: {
  rows: readonly TableRow[];
  series: readonly OwnerMetricsSeriesPoint[];
  platform: BlockPlatform;
  /** Same buckets read per platform, for the tap-to-split lines. */
  split?: Partial<Record<"zomato" | "swiggy", readonly OwnerMetricsSeriesPoint[]>>;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState<string | null>(null);
  const splitPlatforms =
    platform === "all" ? (["zomato", "swiggy"] as const).filter((name) => split?.[name]) : [];
  return (
    <div className="owner-card overflow-x-auto p-0">
      <table className="owner-table w-full min-w-max text-body-sm">
        <thead>
          <tr>
            <th scope="col" className="owner-sticky text-left">
              {t`Metric`}
            </th>
            <th scope="col">{t`Trend`}</th>
            {series.map((point) => (
              <th key={point.from} scope="col" className="text-right">
                {periodLabel(point)}
                {point.isPartialWeek ? (
                  <>
                    <br />
                    <HealthLabels kinds={["partial_week"]} />
                  </>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const expandable = splitPlatforms.length > 1;
            const expanded = expandable && open === row.key;
            return (
              <Fragment key={row.key}>
                <tr data-row={row.key}>
                  <th scope="row" className="owner-sticky text-left font-normal">
                    {expandable ? (
                      <button
                        type="button"
                        aria-expanded={expanded}
                        className="flex items-center gap-1"
                        onClick={() => setOpen(expanded ? null : row.key)}
                      >
                        {expanded ? (
                          <ChevronDown aria-hidden="true" className="size-3.5" />
                        ) : (
                          <ChevronRight aria-hidden="true" className="size-3.5" />
                        )}
                        {row.label}
                      </button>
                    ) : (
                      row.label
                    )}
                  </th>
                  <td>
                    <Sparkline
                      label={t`${row.label} trend`}
                      points={seriesValues(series, row.key, platform)}
                    />
                  </td>
                  {series.map((point) => (
                    <Cell key={point.from} point={point} metricKey={row.key} platform={platform} />
                  ))}
                </tr>
                {expanded
                  ? splitPlatforms.map((name) => (
                      <tr key={name} className="owner-split-row" data-split={name}>
                        <th scope="row" className="owner-sticky pl-6 text-left font-normal">
                          <PlatformDot platform={name} />
                        </th>
                        <td>
                          <Sparkline
                            label={t`${row.label} trend`}
                            points={seriesValues(split?.[name] ?? [], row.key, name)}
                          />
                        </td>
                        {series.map((point) => {
                          const match = split?.[name]?.find((item) => item.from === point.from);
                          return match ? (
                            <Cell
                              key={point.from}
                              point={match}
                              metricKey={row.key}
                              platform={name}
                            />
                          ) : (
                            <td key={point.from} className="text-right text-muted-foreground">
                              —
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Cell({
  point,
  metricKey,
  platform,
}: {
  point: OwnerMetricsSeriesPoint;
  metricKey: string;
  platform: BlockPlatform;
}) {
  const { t } = useLingui();
  const picked = pickValue(point.values, metricKey, platform);
  if (picked.perPlatform) {
    return (
      <td className="text-right text-muted-foreground" title={t`Shown per platform`}>
        {t`By platform`}
      </td>
    );
  }
  const labels = valueLabels(picked.value, { onlyPlatform: picked.onlyPlatform }).filter(
    (kind) => kind !== "not_available",
  );
  return (
    <td className="text-right tabular-nums" data-cell={`${metricKey}:${point.from}`}>
      {formatValue(picked.value)}
      {labels.length > 0 ? (
        <>
          <br />
          <HealthLabels kinds={labels} />
        </>
      ) : null}
    </td>
  );
}
