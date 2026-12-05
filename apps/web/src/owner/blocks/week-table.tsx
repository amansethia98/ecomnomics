import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricsSeriesPoint, OwnerMetricValue } from "@rakazo/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PlatformDot } from "../marks";
import type { BlockPlatform, GapGroup, NamedPlatform, SplitSeries } from "./format";
import {
  figureReach,
  formatValue,
  gapGroups,
  okNumber,
  partialKind,
  periodLabel,
  pickValue,
  platformFigure,
} from "./format";
import { useGapText } from "./gap-text";
import { Dash } from "./reason";
import { Sparkline } from "./sparkline";

export interface TableRow {
  key: string;
  label: string;
}

interface Line {
  /** Row key for a plain row, `key:platform` for a platform line. */
  id: string;
  kind: "row" | "head" | "sub";
  rowKey: string;
  label: string;
  platform: BlockPlatform;
  expandable?: boolean;
  expanded?: boolean;
}

const PHONE = "(max-width: 767px)";

function subscribePhone(onChange: () => void) {
  const media = window.matchMedia?.(PHONE);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

/** Phones get a stacked card per metric; wider screens get the table. */
function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia?.(PHONE).matches ?? false,
    () => false,
  );
}

/**
 * A row is per-platform when the numbers service only returns Zomato and
 * Swiggy figures for it (ratios and averages). Those are never added, so they
 * get one line per platform instead of one combined line.
 */
function isPerPlatform(series: readonly OwnerMetricsSeriesPoint[], key: string): boolean {
  const rows = series.flatMap((point) => point.values.filter((value) => value.key === key));
  return rows.length > 0 && rows.every((value) => value.platform !== "all");
}

function buildLines(
  rows: readonly TableRow[],
  series: readonly OwnerMetricsSeriesPoint[],
  platform: BlockPlatform,
  platforms: readonly NamedPlatform[],
  open: string | null,
): Line[] {
  return rows.flatMap((row): Line[] => {
    if (platform !== "all" || platforms.length < 2) {
      return [{ id: row.key, kind: "row", rowKey: row.key, label: row.label, platform }];
    }
    if (isPerPlatform(series, row.key)) {
      return [
        { id: row.key, kind: "head", rowKey: row.key, label: row.label, platform },
        ...platforms.map(
          (name): Line => ({
            id: `${row.key}:${name}`,
            kind: "sub",
            rowKey: row.key,
            label: name,
            platform: name,
          }),
        ),
      ];
    }
    const expanded = open === row.key;
    return [
      {
        id: row.key,
        kind: "row",
        rowKey: row.key,
        label: row.label,
        platform,
        expandable: true,
        expanded,
      },
      ...(expanded
        ? platforms.map(
            (name): Line => ({
              id: `${row.key}:${name}`,
              kind: "sub",
              rowKey: row.key,
              label: name,
              platform: name,
            }),
          )
        : []),
    ];
  });
}

interface CellInfo {
  value: OwnerMetricValue | null;
  text: string;
  /** Why part of the figure is not in, when some days are behind. */
  groups: GapGroup[];
  clock: { today?: string; hourIst?: number };
  /** How far each platform's settled-payout figure reaches in the whole table. */
  reach: Partial<Record<NamedPlatform, string | null>>;
  perPlatform: boolean;
}

/** What a cell needs to know about the table around it. */
interface TableContext {
  series: readonly OwnerMetricsSeriesPoint[];
  split?: SplitSeries;
  today?: string;
  hourIst?: number;
  grain?: string | null;
}

function cellInfo(line: Line, point: OwnerMetricsSeriesPoint, context: TableContext): CellInfo {
  const { split, today, hourIst } = context;
  const name = line.platform === "zomato" || line.platform === "swiggy" ? line.platform : null;
  const picked = name
    ? { value: platformFigure(point, line.rowKey, name, split), onlyPlatform: undefined }
    : pickValue(point.values, line.rowKey, line.platform);
  const perPlatform = "perPlatform" in picked && Boolean(picked.perPlatform);
  const value = picked.value;
  const oneDay = new Date(`${point.from}T00:00:00Z`);
  oneDay.setUTCDate(oneDay.getUTCDate() + 1);
  const day = oneDay.toISOString().slice(0, 10) === point.to ? point.from : undefined;
  const splitValues = {
    zomato: platformFigure(point, line.rowKey, "zomato", split),
    swiggy: platformFigure(point, line.rowKey, "swiggy", split),
  };
  const groups = gapGroups(value, { split: splitValues, day, today, hourIst });
  const reach: CellInfo["reach"] = {};
  for (const group of groups) {
    if (group.kind !== "settling") continue;
    for (const platform of group.platforms) {
      reach[platform] = figureReach(context.series, line.rowKey, platform, split);
    }
  }
  return {
    value,
    text: formatValue(value),
    groups,
    clock: { today, hourIst },
    reach,
    perPlatform,
  };
}

function lineValues(line: Line, context: TableContext) {
  return context.series.map((point) => okNumber(cellInfo(line, point, context).value));
}

/**
 * Drops rows that have no figure anywhere in the range: no empty rows, and no
 * "not available" text. A platform line with nothing goes too, and a heading
 * with no platform lines left.
 */
function visibleLines(lines: readonly Line[], context: TableContext): Line[] {
  const has = (line: Line) => lineValues(line, context).some((value) => value != null);
  const kept = lines.filter((line) => line.kind === "head" || has(line));
  return kept.filter(
    (line) =>
      line.kind !== "head" ||
      kept.some((other) => other.kind === "sub" && other.rowKey === line.rowKey),
  );
}

/**
 * Metrics down, periods across, newest last, with a sparkline. On wide screens
 * the metric and trend columns stay put while the periods scroll, with a fade
 * at the edges that still hide more. On phones each metric is a stacked card.
 */
export function WeekTable({
  rows,
  series,
  platform,
  split,
  platforms = ["zomato", "swiggy"],
  today,
  hourIst,
  grain,
}: {
  rows: readonly TableRow[];
  series: readonly OwnerMetricsSeriesPoint[];
  platform: BlockPlatform;
  /** Same buckets read per platform, for the platform lines and gap labels. */
  split?: SplitSeries;
  /** Platforms the restaurant has linked. */
  platforms?: readonly NamedPlatform[];
  /** Civil today, for telling a late day from a missing one. */
  today?: string;
  /** Clock hour (IST) when read; before a platform's morning run its latest day is Late. */
  hourIst?: number;
  /** The series' period (`day`, `week_mon_sun`, `month`), to label a part period. */
  grain?: string | null;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState<string | null>(null);
  const context: TableContext = { series, split, today, hourIst, grain };
  const lines = visibleLines(buildLines(rows, series, platform, platforms, open), context);
  const toggle = (key: string) => setOpen((current) => (current === key ? null : key));
  return phone ? (
    <MetricCards lines={lines} context={context} />
  ) : (
    <DesktopTable lines={lines} context={context} onToggle={toggle} />
  );
}

/** "so far" for the running period, "part week" or "part month" for any other cut one. */
function usePartLabel(context: TableContext) {
  const { t } = useLingui();
  return (point: OwnerMetricsSeriesPoint): string | null => {
    const kind = partialKind(point, context.grain, {
      newest: point === context.series.at(-1),
      today: context.today,
    });
    if (kind === "so_far") return t`so far`;
    if (kind === "part" || point.isPartialWeek) {
      return context.grain === "month" ? t`part month` : t`part week`;
    }
    return null;
  };
}

function PlatformName({ name }: { name: NamedPlatform }) {
  return <PlatformDot platform={name} />;
}

function Cell({ info }: { info: CellInfo }) {
  const { t } = useLingui();
  const { reason } = useGapText();
  if (info.perPlatform) return <span className="text-muted-foreground">{t`By platform`}</span>;
  if (okNumber(info.value) == null) {
    // Nothing to show: a light dash; hover or tap says why, when we know.
    const why =
      info.groups.length > 0
        ? reason(info.groups, info.clock, info.reach)
        : t`Not reported for this day`;
    return <Dash reason={why} />;
  }
  // Part of the figure is still to come: the figure stands, its tooltip says what is behind.
  const behind = info.groups.length > 0 ? reason(info.groups, info.clock, info.reach) : undefined;
  return behind ? <span title={behind}>{info.text}</span> : info.text;
}

function ScrollArea({ children, deps }: { children: React.ReactNode; deps: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () =>
      setEdge({
        left: el.scrollLeft > 4,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      });
    // Start on the newest periods; the fade on the left says there is more.
    el.scrollLeft = el.scrollWidth;
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [deps]);
  return (
    <div className="owner-card relative overflow-hidden p-0">
      <div
        ref={ref}
        className="owner-scroll overflow-x-auto"
        data-more-left={edge.left}
        data-more-right={edge.right}
      >
        {children}
      </div>
      <div className="owner-fade owner-fade-left" data-visible={edge.left} aria-hidden="true" />
      <div className="owner-fade owner-fade-right" data-visible={edge.right} aria-hidden="true" />
    </div>
  );
}

function DesktopTable({
  lines,
  context,
  onToggle,
}: {
  lines: readonly Line[];
  context: TableContext;
  onToggle: (key: string) => void;
}) {
  const { t } = useLingui();
  const { series } = context;
  const partLabel = usePartLabel(context);
  return (
    <ScrollArea deps={series.length}>
      <table className="owner-table w-full min-w-max text-body">
        <thead>
          <tr>
            <th scope="col" className="owner-sticky owner-col-metric text-left">
              {t`Metric`}
            </th>
            <th scope="col" className="owner-sticky owner-col-trend">
              {t`Trend`}
            </th>
            {series.map((point) => (
              <th key={point.from} scope="col" className="owner-col-period text-right">
                {periodLabel(point)}
                {partLabel(point) ? (
                  <span className="owner-part-week block text-label font-normal">
                    {partLabel(point)}
                  </span>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr
              key={line.id}
              data-line={line.id}
              data-row={line.kind === "sub" ? undefined : line.rowKey}
              data-split={
                line.kind === "sub" && line.expanded === undefined ? line.platform : undefined
              }
              className={line.kind === "sub" ? "owner-split-row" : undefined}
            >
              <th
                scope="row"
                className={`owner-sticky owner-col-metric text-left ${line.kind === "sub" ? "font-normal" : "owner-row-label"}`}
              >
                {line.kind === "sub" ? (
                  <span className="pl-4">
                    <PlatformName name={line.platform as NamedPlatform} />
                  </span>
                ) : line.expandable ? (
                  <button
                    type="button"
                    aria-expanded={line.expanded}
                    className="flex items-center gap-1 text-left"
                    onClick={() => onToggle(line.rowKey)}
                  >
                    {line.expanded ? (
                      <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
                    )}
                    {line.label}
                  </button>
                ) : (
                  line.label
                )}
              </th>
              <td className="owner-sticky owner-col-trend">
                {line.kind === "head" ? null : (
                  <Sparkline label={t`${line.label} trend`} points={lineValues(line, context)} />
                )}
              </td>
              {series.map((point) =>
                line.kind === "head" ? (
                  <td key={point.from} className="owner-col-period" />
                ) : (
                  <td
                    key={point.from}
                    className="owner-col-period text-right tabular-nums"
                    data-cell={`${line.rowKey}:${point.from}`}
                  >
                    <Cell info={cellInfo(line, point, context)} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

const RECENT = 7;

function MetricCards({ lines, context }: { lines: readonly Line[]; context: TableContext }) {
  const { t } = useLingui();
  const { series } = context;
  const partLabel = usePartLabel(context);
  // One control for the whole table: every card shows the same periods.
  const [all, setAll] = useState(false);
  // Group a head line with its platform lines so they share one card.
  const cards: Line[][] = [];
  for (const line of lines) {
    if (line.kind === "sub" && cards.at(-1)) cards.at(-1)?.push(line);
    else cards.push([line]);
  }
  const shown = all ? series : series.slice(-RECENT);
  return (
    <div className="flex flex-col gap-3" data-testid="metric-cards">
      {series.length > RECENT ? (
        <button
          type="button"
          className="self-start text-body font-medium text-primary"
          aria-expanded={all}
          onClick={() => setAll((current) => !current)}
        >
          {all ? t`Show fewer periods` : t`Show earlier periods (${series.length - RECENT})`}
        </button>
      ) : null}
      {cards.map((card) => {
        const first = card[0];
        if (!first) return null;
        const lineList = first.kind === "head" ? card.slice(1) : card;
        return (
          <article
            key={first.rowKey}
            className="owner-card flex flex-col gap-3"
            data-row={first.rowKey}
          >
            <h3 className="text-body font-medium">{first.label}</h3>
            {lineList.map((line) => (
              <div key={line.id} className="flex flex-col gap-1" data-line={line.id}>
                <div className="flex items-center justify-between gap-2">
                  {line.kind === "sub" ? (
                    <PlatformName name={line.platform as NamedPlatform} />
                  ) : (
                    <span className="text-label owner-quiet">{t`Trend`}</span>
                  )}
                  <Sparkline label={t`${first.label} trend`} points={lineValues(line, context)} />
                </div>
                <ul className="flex flex-col text-body">
                  {shown.map((point) => (
                    <li
                      key={point.from}
                      className="flex items-start justify-between gap-3 border-t border-border py-2"
                      data-cell={`${line.rowKey}:${point.from}`}
                    >
                      <span className="owner-quiet">
                        {periodLabel(point)}
                        {partLabel(point) ? (
                          <span className="owner-part-week text-label"> · {partLabel(point)}</span>
                        ) : null}
                      </span>
                      <span className="flex flex-col items-end text-right tabular-nums">
                        <CardCell info={cellInfo(line, point, context)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </article>
        );
      })}
    </div>
  );
}

function CardCell({ info }: { info: CellInfo }) {
  const { t } = useLingui();
  if (info.perPlatform) return <span className="text-muted-foreground">{t`By platform`}</span>;
  return <Cell info={info} />;
}
