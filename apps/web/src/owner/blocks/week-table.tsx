import { useLingui } from "@lingui/react/macro";
import type { OwnerMetricsSeriesPoint, OwnerMetricValue } from "@rakazo/contracts";
import { isSettledPayoutKey } from "@rakazo/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PlatformDot } from "../marks";
import type { BlockPlatform, GapGroup, NamedPlatform, SplitSeries } from "./format";
import {
  figureReach,
  formatValue,
  gapGroups,
  lastDayWithFigure,
  okNumber,
  partialKind,
  periodLabel,
  pickValue,
  platformFigure,
  shortDay,
} from "./format";
import { useGapText } from "./gap-text";
import { isNamedPlatform } from "./platforms";
import { Dash } from "./reason";
import { MIN_POINTS, Sparkline } from "./sparkline";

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
  /** Linked platforms, any number. */
  platforms: readonly NamedPlatform[];
}

function cellInfo(line: Line, point: OwnerMetricsSeriesPoint, context: TableContext): CellInfo {
  const { split, today, hourIst } = context;
  const name = isNamedPlatform(line.platform) ? line.platform : null;
  const picked = name
    ? { value: platformFigure(point, line.rowKey, name, split), onlyPlatform: undefined }
    : pickValue(point.values, line.rowKey, line.platform);
  const perPlatform = "perPlatform" in picked && Boolean(picked.perPlatform);
  const value = picked.value;
  const oneDay = new Date(`${point.from}T00:00:00Z`);
  oneDay.setUTCDate(oneDay.getUTCDate() + 1);
  const day = oneDay.toISOString().slice(0, 10) === point.to ? point.from : undefined;
  const splitValues = Object.fromEntries(
    context.platforms.map((each) => [each, platformFigure(point, line.rowKey, each, split)]),
  );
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

/**
 * A settled-payout row stops where the payouts stop. When two or more cells at
 * the end have no figure, they get one quiet label ("Settled up to 21 Nov")
 * instead of a row of dashes. `start` is the index in `points` where the run
 * begins; the date is the newest day any earlier cell has a figure for.
 */
function trailingGap(
  line: Line,
  points: readonly OwnerMetricsSeriesPoint[],
  context: TableContext,
): { start: number; through: string } | null {
  if (line.kind === "head" || !isSettledPayoutKey(line.rowKey)) return null;
  const figure = (point: OwnerMetricsSeriesPoint) => cellInfo(line, point, context).value;
  let start = points.length;
  while (start > 0 && okNumber(figure(points[start - 1] as OwnerMetricsSeriesPoint)) == null) {
    start -= 1;
  }
  if (points.length - start < 2) return null;
  // The day the figures stop is found over the whole series, so a phone's short list agrees.
  let through: string | null = null;
  for (const point of context.series) {
    const day = lastDayWithFigure(figure(point), point.from, point.to);
    if (day && (through == null || day > through)) through = day;
  }
  return through ? { start, through } : null;
}

function TrailingNote({ through }: { through: string }) {
  const { t } = useLingui();
  return <span className="owner-trail-note">{t`Settled up to ${shortDay(through)}`}</span>;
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
  platforms: linkedPlatforms,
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
  const platforms = linkedPlatforms ?? Object.keys(split ?? {});
  const context: TableContext = { series, split, today, hourIst, grain, platforms };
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

function PlatformName({
  name,
  platforms,
}: {
  name: NamedPlatform;
  platforms: readonly NamedPlatform[];
}) {
  return <PlatformDot platform={name} platforms={platforms} />;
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
  const trend = series.length >= MIN_POINTS;
  // A few periods keep a capped column width instead of stretching across the card.
  const few = series.length <= FEW_PERIODS;
  return (
    <ScrollArea deps={series.length}>
      <table className={`owner-table text-body-lg ${few ? "" : "w-full min-w-max"}`} data-few={few}>
        <thead>
          <tr>
            <th scope="col" className="owner-sticky owner-col-metric text-left">
              {t`Metric`}
            </th>
            {trend ? (
              <th scope="col" className="owner-sticky owner-col-trend">
                {t`Trend`}
              </th>
            ) : null}
            {series.map((point) => (
              <th key={point.from} scope="col" className="owner-col-period text-right">
                {/* Two set lines: the range, then its qualifier (an empty line keeps its height, so every heading lines up). */}
                <span className="owner-period-range" data-testid="period-range">
                  {periodLabel(point)}
                </span>
                <span
                  className="owner-period-qualifier owner-part-week text-label font-normal"
                  data-testid="period-qualifier"
                >
                  {partLabel(point)}
                </span>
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
                    <PlatformName
                      name={line.platform as NamedPlatform}
                      platforms={context.platforms}
                    />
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
              {trend ? (
                <td className="owner-sticky owner-col-trend">
                  {line.kind === "head" ? null : (
                    <Sparkline label={t`${line.label} trend`} points={lineValues(line, context)} />
                  )}
                </td>
              ) : null}
              {(() => {
                const gap = trailingGap(line, series, context);
                const cells = gap ? series.slice(0, gap.start) : series;
                return (
                  <>
                    {cells.map((point) =>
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
                    {gap ? (
                      <td
                        colSpan={series.length - gap.start}
                        className="text-right"
                        data-trailing-gap={line.rowKey}
                      >
                        <TrailingNote through={gap.through} />
                      </td>
                    ) : null}
                  </>
                );
              })()}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

const RECENT = 7;
/** At or below this many periods the table is not stretched to the card width. */
const FEW_PERIODS = 6;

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
  const trend = series.length >= MIN_POINTS;
  const gaps = new Map<string, { start: number; through: string }>();
  for (const line of lines) {
    const gap = trailingGap(line, shown, context);
    if (gap) gaps.set(line.id, gap);
  }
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
                {trend || line.kind === "sub" ? (
                  // The trend line has a column of its own, apart from the figures below it.
                  <div className="owner-card-trend" data-testid="card-trend">
                    {line.kind === "sub" ? (
                      <PlatformName
                        name={line.platform as NamedPlatform}
                        platforms={context.platforms}
                      />
                    ) : (
                      <span className="text-label owner-quiet">{t`Trend`}</span>
                    )}
                    <span className="owner-card-spark">
                      <Sparkline
                        label={t`${first.label} trend`}
                        points={lineValues(line, context)}
                      />
                    </span>
                  </div>
                ) : null}
                <ul className="flex flex-col text-body-lg">
                  {shown.slice(0, gaps.get(line.id)?.start ?? shown.length).map((point) => (
                    <li
                      key={point.from}
                      className="owner-card-row border-t border-border py-2"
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
                  {gaps.get(line.id) ? (
                    <li className="border-t border-border py-2" data-trailing-gap={line.rowKey}>
                      <TrailingNote through={gaps.get(line.id)?.through ?? ""} />
                    </li>
                  ) : null}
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
