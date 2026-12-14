import { useLingui } from "@lingui/react/macro";
import type {
  OwnerDatePreset,
  OwnerFigureKey,
  PayoutCardEstimate,
  PayoutEstimateApp,
  RefundsApp,
  RefundsCancelledDay,
  RefundsData,
  RefundsDay,
  RefundsDayField,
  RefundsTotals,
} from "@rakazo/contracts";
import {
  addIsoDays,
  addRefundsTotals,
  comparisonRange,
  figureInfo,
  figureShort,
  formatOwnerDateRange,
  payoutCard,
  refundsAppTotals,
  refundsCardValues,
  refundsShare,
} from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChipsRow } from "../blocks/chips-row";
import type { AppDataSpan } from "../blocks/data-callout";
import { DataCallout } from "../blocks/data-callout";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import { payoutRupees } from "../blocks/payout-estimate";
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
import type { RefundsFixtureOptions } from "./refunds-fixture";
import { refundsFixture } from "./refunds-fixture";

/** Callout lines kept free (data, money, lag and compare, the Swiggy money line), so nothing moves. */
const REFUNDS_CALLOUT_LINES = 4;
const REFUNDS_CALLOUT_LINES_NARROW = 5;
/** Daily is offered up to this many days (the same as Charges). */
const DAILY_MAX_DAYS = 31;

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;
const APPS: readonly RefundsApp[] = ["zomato", "swiggy"];

export type RefundsCardKey = "complaints" | "complaints_pct" | "refunded_complaints" | "orders";
export const REFUNDS_CARD_KEYS: readonly RefundsCardKey[] = [
  "complaints",
  "complaints_pct",
  "refunded_complaints",
  "orders",
];
/** Which day field each card charts (the % card charts complaints over orders). */
const CARD_FIELD: Record<RefundsCardKey, RefundsDayField | "orders"> = {
  complaints: "complaints",
  complaints_pct: "complaints",
  refunded_complaints: "refunded",
  orders: "orders",
};

/** Reasons in a fixed order and colours (never the app colours). Quantity is Swiggy only. */
const REASONS: readonly { field: RefundsDayField; color: string; apps: readonly RefundsApp[] }[] = [
  { field: "missing", color: "var(--rf-missing)", apps: ["zomato", "swiggy"] },
  { field: "quality", color: "var(--rf-quality)", apps: ["zomato", "swiggy"] },
  { field: "wrong", color: "var(--rf-wrong)", apps: ["zomato", "swiggy"] },
  { field: "packaging", color: "var(--rf-packaging)", apps: ["zomato", "swiggy"] },
  { field: "quantity", color: "var(--rf-quantity)", apps: ["swiggy"] },
];

export type RefundsLiveQuery = OverviewLiveQuery;
export type RefundsInitial = Partial<RefundsLiveQuery> & { card?: RefundsCardKey };

function day(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}
function span(from: string, to: string): string {
  return formatOwnerDateRange(from, to, "never");
}
function count(value: number | null): string {
  return value == null ? "—" : Math.round(value).toLocaleString("en-IN");
}
function pct(value: number | null, decimals: number): string {
  return value == null ? "—" : value.toFixed(decimals) + "%";
}

function isCardKey(value: string | null): value is RefundsCardKey {
  return value != null && (REFUNDS_CARD_KEYS as readonly string[]).includes(value);
}
function readUrlCard(): RefundsCardKey | undefined {
  if (typeof window === "undefined") return undefined;
  const card = new URLSearchParams(window.location.search).get("card");
  return isCardKey(card) ? card : undefined;
}
function writeUrlCard(value: RefundsCardKey) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("card", value);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/** The change line's colour: green when it moved the good way, red the bad way, grey when flat or neutral. */
export function toneOf(change: number | null, good: "down" | "up" | "neutral"): string {
  const rounded = change == null ? null : roundedChangePct(change);
  if (rounded == null || rounded === 0 || good === "neutral") return "flat";
  return (good === "down" ? rounded < 0 : rounded > 0) ? "up" : "dn";
}

/** "-56.7%" with its arrow, or null when there is nothing to compare. */
export function changeParts(
  value: number | null,
  previous: number | null,
  /** Compare on: the figure over only the paired days; the change uses it instead of value. */
  matched?: number | null,
) {
  const change = changePct(matched ?? value, previous);
  const raw = formatChangePct(change);
  if (raw == null) return null;
  return { change, text: raw === "0%" ? "0.0%" : raw, arrow: changeArrow(change) };
}

/** Chart days for one card and app: the field over orders, a gap where the app has no figure. */
export function refundsChartPoints(input: {
  days: readonly RefundsDay[];
  apps: readonly RefundsApp[];
  card: RefundsCardKey;
  from: string;
  toInclusive: string;
}): OverviewPoint[] {
  const by = new Map<string, RefundsDay>();
  for (const row of input.days) by.set(row.app + "|" + row.date, row);
  const field = CARD_FIELD[input.card];
  const points: OverviewPoint[] = [];
  for (let date = input.from; date <= input.toInclusive; date = addIsoDays(date, 1)) {
    const part = (app: RefundsApp) => {
      const row = input.apps.includes(app) ? by.get(app + "|" + date) : undefined;
      const value = row ? (field === "orders" ? row.orders : row[field]) : null;
      if (!row || value == null)
        return { salesPaise: 0, orders: 0, missing: true, estimated: false };
      return { salesPaise: value, orders: row.orders, missing: false, estimated: false };
    };
    const zomato = part("zomato");
    const swiggy = part("swiggy");
    const shown = [zomato, swiggy].filter((item) => !item.missing);
    points.push({
      date,
      salesPaise: shown.reduce((sum, item) => sum + item.salesPaise, 0),
      orders: shown.reduce((sum, item) => sum + item.orders, 0),
      missing: shown.length === 0,
      estimated: false,
      zomato,
      swiggy,
    } as OverviewPoint);
  }
  const first = points.findIndex((point) => !(point as { missing?: boolean }).missing);
  return first <= 0 ? points : points.slice(first);
}

/**
 * The line under the chart: which columns are only part of a period for an app ("Swiggy sent
 * 2 of 7 days for the week of 30 Nov and none after 1 Dec. The week of 7 Dec is Zomato only,
 * 4 days so far."). Empty when every column is whole.
 */
export function refundsChartNote(input: {
  points: readonly OverviewPoint[];
  apps: readonly RefundsApp[];
  grain: TrendGrain;
  latestDaily: ReadonlyMap<RefundsApp, string | null>;
}): string {
  if (input.apps.length === 0) return "";
  const byApp = new Map(
    input.apps.map((app) => [
      app,
      bucketize(
        input.points.map((point) => ({ ...point, ...point[app] })),
        input.grain,
        "count",
      ),
    ]),
  );
  const periodName = (start: string) =>
    input.grain === "week"
      ? "the week of " + day(mondayOf(start))
      : input.grain === "month"
        ? formatOwnerDateRange(start, start, "always").split(" ").slice(1).join(" ")
        : day(start);
  const sentences: string[] = [];
  for (const app of input.apps) {
    const buckets = byApp.get(app) ?? [];
    const partial = buckets.filter(
      (bucket) => (bucket.days ?? 0) > 0 && (bucket.days ?? 0) < (bucket.slots ?? 0),
    );
    // Trailing columns with none of this app's days (its reports stop before the window ends).
    let trailing = 0;
    for (let index = buckets.length - 1; index >= 0; index -= 1) {
      if ((buckets[index]?.days ?? 0) > 0) break;
      trailing += 1;
    }
    const latest = input.latestDaily.get(app) ?? null;
    const parts: string[] = [];
    if (input.grain !== "day") {
      // The newest column filling up for every app is just "so far", not a gap.
      const newest = buckets.at(-1);
      const othersWhole = input.apps.every((other) => {
        const item = byApp.get(other)?.at(-1);
        return item ? (item.days ?? 0) === (item.slots ?? 0) : true;
      });
      for (const bucket of partial.slice(0, 2)) {
        if (bucket === newest && othersWhole) continue;
        parts.push(
          APP_NAME[app] +
            " sent " +
            bucket.days +
            " of " +
            bucket.slots +
            " days for " +
            periodName(bucket.start),
        );
      }
      if (partial.length > 2) parts.push("and " + (partial.length - 2) + " more");
    }
    if (trailing > 0 && latest) {
      parts.push(
        parts.length > 0
          ? "none after " + day(latest)
          : APP_NAME[app] + " has no days after " + day(latest),
      );
    }
    if (parts.length > 0) sentences.push(parts.join(" and ") + ".");
  }
  if (input.grain !== "day" && input.apps.length === 2) {
    const z = byApp.get("zomato")?.at(-1);
    const s = byApp.get("swiggy")?.at(-1);
    const only = (one?: typeof z, other?: typeof z) =>
      one && other && (one.days ?? 0) > 0 && (other.days ?? 0) === 0;
    const newest = only(z, s) ? z : only(s, z) ? s : null;
    if (newest) {
      const app = newest === z ? "Zomato" : "Swiggy";
      const label = periodName(newest.start);
      const so = newest.part ? ", " + newest.days + " days so far" : "";
      sentences.push(
        label.charAt(0).toUpperCase() + label.slice(1) + " is " + app + " only" + so + ".",
      );
    }
  }
  return sentences.join(" ");
}

export type MoneyCell = {
  main: string;
  nyi: boolean;
  tag: boolean;
  change: { text: string; arrow: string; tone: string } | null;
  sub: string | null;
};

const NO_DAYS = "No days in this range";

/** The Cancelled Orders Still Paid figure for some app blocks. Never estimated. */
function cancelledCount(input: {
  blocks: readonly PlatformBlock[];
  cancelled: readonly RefundsCancelledDay[];
  from: string;
  toInclusive: string;
  compare: { from: string; toInclusive: string } | null;
}): {
  value: number | null;
  previous: number | null;
  confirmed: number;
  exact: boolean;
  to: string | null;
} {
  let confirmed = 0;
  let previous = 0;
  let exact = input.blocks.length > 0;
  let to: string | null = null;
  let prevKnown = Boolean(input.compare);
  for (const block of input.blocks) {
    const pe = block.payoutEstimate;
    if (!pe || pe.days === 0) {
      exact = false;
      continue;
    }
    if (pe.estimatedDays > 0) exact = false;
    if (pe.previousEstimatedDays > 0) prevKnown = false;
    if (pe.confirmedFrom && pe.confirmedTo) {
      const lo = pe.confirmedFrom > input.from ? pe.confirmedFrom : input.from;
      const hi = pe.confirmedTo < input.toInclusive ? pe.confirmedTo : input.toInclusive;
      for (const item of input.cancelled) {
        if (item.app === block.platform && item.date >= lo && item.date <= hi)
          confirmed += item.count;
      }
      if (!to || hi > to) to = hi;
    }
    if (input.compare) {
      for (const item of input.cancelled) {
        if (
          item.app === block.platform &&
          item.date >= input.compare.from &&
          item.date <= input.compare.toInclusive
        )
          previous += item.count;
      }
    }
  }
  return {
    value: exact ? confirmed : null,
    previous: exact && prevKnown ? previous : null,
    confirmed,
    exact,
    to,
  };
}

export function RefundsScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: RefundsData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: RefundsInitial;
}) {
  const { t } = useLingui();
  const urlCard = useMemo(readUrlCard, []);
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  const [outletIds, setOutletIds] = useState<string[] | null>(initial?.outletIds ?? null);
  const [grain, setGrain] = useState<TrendGrain>(initial?.grain ?? "week");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [selected, setSelected] = useState<RefundsCardKey>(
    initial?.card ?? urlCard ?? "complaints",
  );
  const narrowQuery = "(max-width: 700px)";
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.(narrowQuery).matches),
  );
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
  const block = data.refunds;
  // The range the filters ask for (the API answers the same one); fixtures slice their days by it.
  const cur = { from: range.current.from, toInclusive: addIsoDays(range.current.to, -1) };
  const cmp = range.compare
    ? { from: range.compare.from, toInclusive: addIsoDays(range.compare.to, -1) }
    : null;
  const rangeDays =
    Math.round((Date.parse(cur.toInclusive) - Date.parse(cur.from)) / 86_400_000) + 1;
  const dailyOk = rangeDays <= DAILY_MAX_DAYS;
  const shownGrain: TrendGrain = grain === "day" && !dailyOk ? "week" : grain;

  const isLive = Boolean(live);
  const scopedNow = useMemo(
    () => scopeOverview(data, { platform, outletIds }, { live: isLive }),
    [data, platform, outletIds, isLive],
  );
  // Same hold as Charges: while an app switch waits for its answer, keep the blocks on screen.
  const held = useRef<{
    data: RefundsData;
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
  const linkedApps = APPS.filter((app) => platforms.some((item) => item.platform === app));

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

  const compareOff = compare === "off" || range.compareOff;
  // The server names the earlier days the change really uses (fewer when some have no data).
  const shownCompareLabel = data.compareLabel ?? range.compareLabel;
  const noEarlier = range.compareLabel === "No earlier data to compare";
  const compareWindow = !compareOff && !noEarlier && cmp ? cmp : null;
  const perApp = useMemo(
    () =>
      new Map(
        linkedApps.map((app) => [
          app,
          refundsAppTotals({ days: block.days, app, current: cur, compare: compareWindow }),
        ]),
      ),
    // current / compareWindow are rebuilt from their parts each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, linkedApps.join(), cur.from, cur.toInclusive, compareWindow?.from],
  );
  const appsWithDays = linkedApps.filter((app) => (perApp.get(app)?.used.length ?? 0) > 0);
  const nowTotals = addRefundsTotals(
    appsWithDays.map((app) => perApp.get(app)?.current).filter(Boolean) as RefundsTotals[],
  );
  const beforeTotals = compareWindow
    ? addRefundsTotals(
        appsWithDays.map((app) => perApp.get(app)?.previous).filter(Boolean) as RefundsTotals[],
      )
    : null;
  const matchedTotals = compareWindow
    ? addRefundsTotals(
        appsWithDays.map((app) => perApp.get(app)?.matched).filter(Boolean) as RefundsTotals[],
      )
    : null;
  const nowCards = refundsCardValues(nowTotals);
  const beforeCards = beforeTotals ? refundsCardValues(beforeTotals) : null;
  const matchedCards = matchedTotals ? refundsCardValues(matchedTotals) : null;
  const refundedGaps = nowTotals.refundedGapDays.length;
  const latestDaily = new Map(block.latestDaily.map((item) => [item.app, item.date] as const));

  const selectCard = (key: RefundsCardKey) => {
    setSelected(key);
    writeUrlCard(key);
  };

  // Chart window: the range (Daily), the 8 weeks ending at it, or the 6 months ending at it.
  const end = cur.toInclusive;
  const windowFrom =
    shownGrain === "day"
      ? cur.from
      : shownGrain === "week"
        ? addIsoDays(mondayOf(end), -49)
        : trendGrainRange("month", end).from;
  const metric: TrendMetric = selected === "complaints_pct" ? "complaints_pct" : "count";
  const points = useMemo(
    () =>
      refundsChartPoints({
        days: block.days,
        apps: linkedApps,
        card: selected,
        from: windowFrom,
        toInclusive: end,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, linkedApps.join(), selected, windowFrom, end],
  );
  const chartNote = useMemo(
    () => refundsChartNote({ points, apps: linkedApps, grain: shownGrain, latestDaily }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, linkedApps.join(), shownGrain, block.latestDaily],
  );
  const capApps = useMemo(() => {
    if (metric !== "count") return [] as RefundsApp[];
    return linkedApps.filter((app) =>
      bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        "count",
      ).some((bucket) => (bucket.days ?? 0) < (bucket.slots ?? 0)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, linkedApps.join(), shownGrain, metric]);
  const cardLabel = (key: RefundsCardKey) => figureShort(key as OwnerFigureKey);
  const windowLabel =
    shownGrain === "day"
      ? formatOwnerDateRange(cur.from, end, "always")
      : shownGrain === "week"
        ? t`last 8 weeks to ${day(end)}`
        : t`last 6 months to ${day(end)}`;
  const grainLabel =
    shownGrain === "day" ? t`Daily` : shownGrain === "week" ? t`Weekly` : t`Monthly`;
  const summary = useMemo(() => {
    const parts = linkedApps.map((app) => {
      const buckets = bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        metric,
      );
      const last = buckets.at(-1);
      if (!last || last.missing) return APP_NAME[app] + " —";
      const value = metric === "count" ? count(last.value) : pct(last.value, 2);
      const so = last.part ? ", " + last.days + " days so far" : "";
      return APP_NAME[app] + " " + value + so;
    });
    return cardLabel(selected) + ", newest " + grainLabel.toLowerCase() + ": " + parts.join("; ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, shownGrain, metric, selected, linkedApps.join(), grainLabel]);

  // Callout: data line, money line, lag and compare lines, and the Swiggy money line.
  const moneyBlocks = platforms.filter((item) => linkedApps.includes(item.platform));
  const shownMoney = moneyBlocks.filter(
    (item) =>
      item.payoutEstimate &&
      (perApp.get(item.platform)?.used.length ?? 0) > 0 &&
      !(item.payoutEstimate.days === 0 && item.payoutEstimate.lastActual),
  );
  const moneyLine = (() => {
    const withFile = moneyBlocks.filter((item) => item.payoutEstimate?.lastActual);
    if (moneyBlocks.length === 0) return undefined;
    if (withFile.length === 0)
      return t`Money figures will appear once the first payout file is in.`;
    const parts = (shownMoney.length > 0 ? shownMoney : moneyBlocks)
      .map((item) => {
        const last = item.payoutEstimate?.lastActual;
        return last
          ? APP_NAME[item.platform] + " actual to " + day(last)
          : APP_NAME[item.platform] + " not in yet";
      })
      .join(", ");
    const estimated = shownMoney.filter(
      (item) =>
        (item.payoutEstimate?.estimatedDays ?? 0) > 0 && item.payoutEstimate?.passes.refunds,
    );
    if (estimated.length === 0) return t`Money figures: ${parts}.`;
    const first = estimated[0]?.payoutEstimate;
    if (shownMoney.length === 1 && first?.estimatedFrom && first.estimatedTo) {
      const days = span(first.estimatedFrom, first.estimatedTo);
      return t`Money figures: ${parts}; ${days} are estimated.`;
    }
    const names = estimated.map((item) => APP_NAME[item.platform]).join(" and ");
    return t`Money figures: ${parts}; ${names}'s later days are estimated.`;
  })();
  const lagLines: string[] = [];
  for (const app of linkedApps) {
    const totals = perApp.get(app);
    const latest = latestDaily.get(app) ?? null;
    if (!totals) continue;
    if (totals.used.length === 0) {
      lagLines.push(
        latest
          ? t`${APP_NAME[app]} has no days in ${span(cur.from, end)} (its newest day is ${day(latest)}), so it is left out of every figure on this page.`
          : t`${APP_NAME[app]} has no daily reports yet, so it is left out of every figure on this page.`,
      );
    } else if (latest && latest < end) {
      lagLines.push(t`${APP_NAME[app]} figures after ${day(latest)} haven't come in yet.`);
    }
  }
  const compareSentence = (() => {
    if (!compareWindow || appsWithDays.length === 0) return undefined;
    const pieces = appsWithDays.map((app) => {
      const item = perApp.get(app);
      const now = item?.matched;
      const before = item?.previous;
      if (!now?.first || !now.last || !before?.first || !before.last) return "";
      return (
        APP_NAME[app] +
        " " +
        span(now.first, now.last) +
        (appsWithDays.length > 1 ? " against " : " with ") +
        span(before.first, before.last)
      );
    });
    const whole = appsWithDays.every((app) => {
      const item = perApp.get(app);
      return item?.current.first === cur.from && item.current.last === end;
    });
    if (whole && (appsWithDays.length > 1 || lagLines.length === 0)) return undefined;
    const lagging = appsWithDays.filter((app) => {
      const item = perApp.get(app);
      return !(item?.current.first === cur.from && item?.current.last === end);
    });
    if (appsWithDays.length === 1) return t`Changes compare ${pieces[0]}.`;
    return t`Changes compare the same days on both sides (${lagging.map((app) => pieces[appsWithDays.indexOf(app)]).join("; ")}).`;
  })();
  const lagNote = [lagLines.join(" "), appsWithDays.length > 1 ? compareSentence : undefined]
    .filter(Boolean)
    .join(" ");
  const failingMoney = shownMoney.filter(
    (item) =>
      (item.payoutEstimate?.estimatedDays ?? 0) > 0 &&
      (item.payoutEstimate?.passes.refunds === false ||
        item.payoutEstimate?.passes.cancelled_payout === false),
  );
  const failNote =
    failingMoney.length > 0
      ? t`${failingMoney.map((item) => APP_NAME[item.platform]).join(" and ")}'s refund and cancelled-order money can't be estimated reliably, so it shows Not in yet until its payout file arrives.`
      : undefined;
  const leftOut = [
    ...new Set(platforms.flatMap((item) => item.payoutEstimate?.leftOutOutlets ?? [])),
  ];
  const leftOutNote =
    leftOut.length > 0
      ? t`${leftOut.join(", ")}: no payout files yet, not in the money rows.`
      : undefined;
  const calloutNotes = [
    moneyLine,
    lagNote || undefined,
    appsWithDays.length === 1 ? compareSentence : undefined,
    failNote,
    leftOutNote,
    live ? data.note : undefined,
  ];

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  const cards = REFUNDS_CARD_KEYS.map((key) => ({
    key,
    value: nowCards[key],
    previous: beforeCards ? beforeCards[key] : null,
    matched: matchedCards ? matchedCards[key] : null,
  }));
  const multiOutlet = data.outlets.length > 1 && (outletIds === null ? true : outletIds.length > 1);
  const outletCount =
    outletIds === null ? data.outlets.length : Math.min(outletIds.length, data.outlets.length);
  const trendInfo = t`Complaints per period from the daily reports, Zomato at the bottom and Swiggy on top, the total above each column. Weeks start Monday. A hatched cap means some of that app's days in the column aren't in yet, so the column is only part of the period (for example a week where Swiggy sent 2 of 7 days); it is never drawn as zero. Only the newest column says "so far" while its period is still running; the note under the chart names any other part column.`;

  return (
    <div
      className="owner-dash ecomnomics ch-page rf-page"
      data-theme="light"
      data-testid="owner-refunds"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Refunds" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`Refunds`}
              subtitle={t`What went wrong with orders, and what it cost you`}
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
                id="refunds-filters"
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
              notes={calloutNotes}
              reserveLines={REFUNDS_CALLOUT_LINES}
              reserveLinesNarrow={REFUNDS_CALLOUT_LINES_NARROW}
            />
            {live?.loading ? (
              <p className="sr-only" data-testid="refunds-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="refunds-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            <div className="grid g4" data-testid="refunds-cards">
              {cards.map((card) => (
                <RefundsCardView
                  key={card.key}
                  cardKey={card.key}
                  label={cardLabel(card.key)}
                  value={card.value}
                  previous={card.previous}
                  matched={card.matched}
                  refundedGaps={refundedGaps}
                  selected={selected === card.key}
                  compareOff={compareOff}
                  noEarlier={noEarlier}
                  onSelect={() => selectCard(card.key)}
                />
              ))}
            </div>
            <div className="panel" data-testid="refunds-trend">
              <div className="ph ph-trends">
                <div>
                  <div className="pt">
                    {t`Complaints Trend`}
                    <InfoTooltip label={t`Complaints Trend`} className="i week-i">
                      {trendInfo}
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
                apps={linkedApps}
                legendKey={
                  capApps.length > 0
                    ? t`Hatched = ${capApps.map((app) => APP_NAME[app]).join(" and ")} days not in yet`
                    : undefined
                }
                legendKeyHatch
                inlineLegend
                summary={summary}
                columnNote={(parts) =>
                  parts
                    .filter((part) => part.days < part.slots)
                    .map((part) =>
                      part.days === 0
                        ? t`${APP_NAME[part.app]}: no days yet`
                        : t`${APP_NAME[part.app]}: ${part.days} of ${part.slots} days so far`,
                    )
                    .join(" · ")
                }
              />
              {chartNote ? (
                <p className="ch-note" style={{ marginTop: 6 }} data-testid="refunds-chart-note">
                  {chartNote}
                </p>
              ) : null}
            </div>
            <MoneyPanel
              blocks={moneyBlocks}
              cancelled={block.cancelled}
              from={cur.from}
              toInclusive={end}
              compare={compareWindow}
              narrow={narrow}
              leftOutApps={linkedApps.filter((app) => (perApp.get(app)?.used.length ?? 0) === 0)}
              latestDaily={latestDaily}
            />
            <div className="panel" data-testid="refunds-reasons">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`What went wrong, by app`}
                    <InfoTooltip label={t`What went wrong, by app`} className="i week-i">
                      {t`Each app's complaints as a share of its delivered orders, and the reasons customers gave, from the daily reports. A reason's share is out of all reasons named, so it never has to match the complaint count.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`Complaints as a share of orders, and the reasons`} ·{" "}
                    {formatOwnerDateRange(cur.from, end, "always")}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) => (
                  <ReasonsColumn
                    key={app}
                    app={app}
                    totals={perApp.get(app)}
                    latest={latestDaily.get(app) ?? null}
                    outlets={multiOutlet ? outletCount : 1}
                  />
                ))}
              </div>
            </div>
            <div className="panel" data-testid="refunds-kitchen">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Kitchen and ratings`}
                    <InfoTooltip label={t`Kitchen and ratings`} className="i week-i">
                      {t`Prep time, late orders and ratings on the same days as the figures above, from the daily reports. Each figure is rebuilt from summed parts, never averaged. "was" is the same days in the earlier period.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`How the kitchen did on the same days, and what customers rated`} ·{" "}
                    {formatOwnerDateRange(cur.from, end, "always")}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) => (
                  <KitchenColumn
                    key={app}
                    app={app}
                    totals={perApp.get(app)}
                    latest={latestDaily.get(app) ?? null}
                    outlets={multiOutlet ? outletCount : 1}
                  />
                ))}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function RefundsCardView({
  cardKey,
  label,
  value,
  previous,
  matched,
  refundedGaps,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  cardKey: RefundsCardKey;
  label: string;
  value: number | null;
  previous: number | null;
  matched?: number | null;
  refundedGaps: number;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const face = value == null ? "—" : cardKey === "complaints_pct" ? pct(value, 2) : count(value);
  const parts = changeParts(value, previous, matched);
  const tone = toneOf(parts?.change ?? null, cardKey === "orders" ? "up" : "down");
  let info = figureInfo(cardKey as OwnerFigureKey);
  if (cardKey === "refunded_complaints" && refundedGaps > 0) {
    info +=
      " " +
      (refundedGaps === 1
        ? t`Here 1 Zomato day has no refund split, so it shows no figure and is left out.`
        : t`Here ${refundedGaps} Zomato days have no refund split, so they show no figure and are left out.`);
  }
  const changeLine =
    value == null ? null : !compareOff && !noEarlier && parts ? (
      <span title={parts.text + " vs last period"}>
        <span className={tone}>
          {parts.arrow} {parts.text}
        </span>{" "}
        {t`vs prev`}
      </span>
    ) : noEarlier && !compareOff ? (
      <span title={t`No earlier data to compare`}>{t`No earlier data`}</span>
    ) : null;
  return (
    <div className={"card" + (selected ? " sel" : "")} data-card={cardKey}>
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
      <div className="v">{face}</div>
      <div className="ch">{changeLine}</div>
      <InfoTooltip label={label}>{info}</InfoTooltip>
    </div>
  );
}

/** One money cell from a payout card (kind H): exact, ≈ Estimated, Not in yet, or no days. */
export function moneyCell(input: {
  card: {
    value: number | null;
    previous: number | null;
    matched?: number | null;
    estimate: PayoutCardEstimate;
  };
  format: (value: number) => string;
  good: "down" | "neutral";
  compareOn: boolean;
  /** "to 21 Nov" for one app, "so far" for Both apps. */
  confirmedTo: string | null;
  confirmedText: (value: string, to: string | null) => string;
  showConfirmed: boolean;
  noDays: boolean;
}): MoneyCell {
  if (input.noDays) return { main: "—", nyi: true, tag: false, change: null, sub: NO_DAYS };
  const { card } = input;
  const state = card.estimate.state;
  if (state === "none" || card.value == null) {
    return { main: "Not in yet", nyi: true, tag: false, change: null, sub: null };
  }
  if (state === "not-in-yet") {
    const confirmed = card.estimate.confirmed;
    const any = (card.estimate.confirmedSpans ?? []).length > 0;
    return {
      main: "Not in yet",
      nyi: true,
      tag: false,
      change: null,
      sub:
        input.showConfirmed && any
          ? input.confirmedText(input.format(confirmed), input.confirmedTo)
          : null,
    };
  }
  const parts = input.compareOn ? changeParts(card.value, card.previous, card.matched) : null;
  return {
    main: input.format(card.value),
    nyi: false,
    tag: state === "estimated",
    change: parts
      ? { text: parts.text, arrow: parts.arrow, tone: toneOf(parts.change, input.good) }
      : null,
    sub: null,
  };
}

function MoneyPanel({
  blocks,
  cancelled,
  from,
  toInclusive,
  compare,
  narrow,
  leftOutApps,
  latestDaily,
}: {
  blocks: readonly PlatformBlock[];
  cancelled: readonly RefundsCancelledDay[];
  from: string;
  toInclusive: string;
  compare: { from: string; toInclusive: string } | null;
  narrow: boolean;
  /** Apps with no daily-report days in the range: left out of every figure, money too. */
  leftOutApps: readonly RefundsApp[];
  latestDaily: ReadonlyMap<RefundsApp, string | null>;
}) {
  const { t } = useLingui();
  const leftOut = (item: PlatformBlock) =>
    leftOutApps.includes(item.platform) ||
    (Boolean(item.payoutEstimate?.lastActual) && item.payoutEstimate?.days === 0);
  const shown = blocks.filter((item) => !leftOut(item));
  type Column = { id: string; blocks: PlatformBlock[]; both: boolean; app?: PayoutEstimateApp };
  const columns: Column[] = blocks.map((item) => ({
    id: item.platform,
    blocks: [item],
    both: false,
    app: item.platform,
  }));
  if (blocks.length > 1) columns.push({ id: "both", blocks: shown, both: true });
  const compareOn = compare != null;
  const confirmedText = (both: boolean, oneApp: boolean) => (value: string, to: string | null) =>
    both && !oneApp
      ? t`${value} confirmed so far`
      : to
        ? t`${value} confirmed to ${day(to)}`
        : t`${value} confirmed`;
  const lastConfirmed = (list: readonly PlatformBlock[]) => {
    const dates = list
      .map((item) => item.payoutEstimate?.confirmedTo ?? null)
      .filter((value): value is string => Boolean(value))
      .sort();
    const last = dates.at(-1) ?? null;
    return last && last > toInclusive ? toInclusive : last;
  };
  const rowsFor = (column: Column) => {
    const noDays = column.blocks.length === 0 || column.blocks.every(leftOut);
    const oneApp = column.blocks.length === 1;
    const to = lastConfirmed(column.blocks);
    const text = confirmedText(column.both, oneApp);
    const refunds = payoutCard("refunds", column.blocks, { shown: true });
    const orderValue = payoutCard("order_value", column.blocks, { shown: true });
    const cancelledPay = payoutCard("cancelled_payout", column.blocks, { shown: true });
    // Refund %: Refund Amount over Order Value, rebuilt from the two sums; it follows the
    // weaker of their two verdicts.
    const states = [refunds.estimate.state, orderValue.estimate.state];
    const pctState = states.includes("none")
      ? "none"
      : states.includes("not-in-yet")
        ? "not-in-yet"
        : states.includes("estimated")
          ? "estimated"
          : "exact";
    const pctValue =
      refunds.value != null && orderValue.value ? (refunds.value / orderValue.value) * 100 : null;
    const pctPrev =
      refunds.previous != null && orderValue.previous
        ? (refunds.previous / orderValue.previous) * 100
        : null;
    const pctMatched =
      refunds.matched != null && orderValue.matched
        ? (refunds.matched / orderValue.matched) * 100
        : null;
    const counts = cancelledCount({ blocks: column.blocks, cancelled, from, toInclusive, compare });
    const countCell: MoneyCell = noDays
      ? { main: "—", nyi: true, tag: false, change: null, sub: NO_DAYS }
      : counts.exact
        ? {
            main: count(counts.value),
            nyi: false,
            tag: false,
            change: (() => {
              const parts = compareOn ? changeParts(counts.value, counts.previous) : null;
              return parts
                ? { text: parts.text, arrow: parts.arrow, tone: toneOf(parts.change, "down") }
                : null;
            })(),
            sub: null,
          }
        : {
            main: "Not in yet",
            nyi: true,
            tag: false,
            change: null,
            sub: counts.to || column.both ? text(count(counts.confirmed), counts.to) : null,
          };
    const swiggyCharges = column.blocks.some((item) => item.platform === "swiggy")
      ? (() => {
          const pe = column.blocks.find((item) => item.platform === "swiggy")?.payoutEstimate;
          if (!pe?.confirmedFrom || !pe.confirmedTo) return 0;
          return cancelled
            .filter(
              (item) =>
                item.app === "swiggy" &&
                item.date >= (pe.confirmedFrom ?? from) &&
                item.date <= (pe.confirmedTo ?? toInclusive) &&
                item.date >= from &&
                item.date <= toInclusive,
            )
            .reduce((sum, item) => sum + item.chargesPaise, 0);
        })()
      : null;
    return [
      {
        key: "refunds",
        label: figureShort("refunds"),
        info:
          figureInfo("refunds") +
          (swiggyCharges != null
            ? " " +
              t`On Swiggy it also includes cancellation charges (${payoutRupees(swiggyCharges)} confirmed here).`
            : ""),
        cell: moneyCell({
          card: refunds,
          format: (value) => payoutRupees(value),
          good: "down",
          compareOn,
          confirmedTo: to,
          confirmedText: text,
          showConfirmed: true,
          noDays,
        }),
      },
      {
        key: "refund_pct",
        label: figureShort("refund_pct"),
        info: figureInfo("refund_pct"),
        cell: moneyCell({
          card: {
            value: pctValue,
            previous: pctPrev,
            matched: pctMatched,
            estimate: { ...refunds.estimate, state: pctState },
          },
          format: (value) => pct(value, 2),
          good: "down",
          compareOn,
          confirmedTo: to,
          confirmedText: text,
          showConfirmed: false,
          noDays,
        }),
      },
      {
        key: "cancelled_payout",
        label: figureShort("cancelled_payout"),
        info:
          figureInfo("cancelled_payout") +
          " " +
          t`It is income, not a loss, so its change has a grey arrow.`,
        cell: moneyCell({
          card: cancelledPay,
          format: (value) => payoutRupees(value),
          good: "neutral",
          compareOn,
          confirmedTo: to,
          confirmedText: text,
          showConfirmed: true,
          noDays,
        }),
      },
      {
        key: "cancelled_still_paid",
        label: figureShort("cancelled_still_paid"),
        info: figureInfo("cancelled_still_paid"),
        cell: countCell,
      },
    ];
  };
  const header = (column: Column) => {
    if (column.both) return null;
    const first = column.blocks[0];
    if (first && leftOutApps.includes(first.platform)) {
      const latest = latestDaily.get(first.platform);
      return latest ? t`Daily reports till ${day(latest)}` : t`No daily reports yet`;
    }
    const last = first?.payoutEstimate?.lastActual;
    return last ? t`Actual to ${day(last)}` : t`No payout file yet`;
  };
  const pill = (app: PayoutEstimateApp) => (
    <span className={app === "zomato" ? "pill pz" : "pill ps2"}>
      <span className="lg">{app === "zomato" ? "Z" : "S"}</span>
      {APP_NAME[app]}
    </span>
  );
  const sub = (cell: MoneyCell) =>
    cell.tag || cell.change ? (
      <>
        {cell.tag ? <span className="est-tag">≈ Estimated</span> : null}
        {cell.tag && cell.change ? " " : null}
        {cell.change ? (
          <>
            <span className={cell.change.tone}>
              {cell.change.arrow} {cell.change.text}
            </span>{" "}
            {t`vs prev`}
          </>
        ) : null}
      </>
    ) : (
      cell.sub
    );
  const value = (cell: MoneyCell) =>
    cell.nyi ? <span className="nyi">{cell.main}</span> : cell.main;
  const rowLabels = columns[0] ? rowsFor(columns[0]) : [];

  // In plain words: each app with a refund figure, in paise per ₹100; a Not in yet app says why.
  const plain: ReactNode[] = [];
  for (const item of shown) {
    const one = [item];
    const refunds = payoutCard("refunds", one, { shown: true });
    const orderValue = payoutCard("order_value", one, { shown: true });
    const name = APP_NAME[item.platform];
    const state = refunds.estimate.state;
    if ((state === "exact" || state === "estimated") && refunds.value != null && orderValue.value) {
      const paise = (refunds.value / orderValue.value) * 10_000;
      const per =
        paise >= 100
          ? t`${"₹" + (paise / 100).toFixed(2)} for every ₹100`
          : t`${Math.round(paise)} paise for every ₹100`;
      plain.push(
        state === "estimated"
          ? t`${name} took back about ${payoutRupees(refunds.value)} for refunds out of ${payoutRupees(orderValue.value)} of orders. That is about ${per}.`
          : t`${name} took back ${payoutRupees(refunds.value)} for refunds out of ${payoutRupees(orderValue.value)} of orders. That is about ${per}.`,
      );
    } else if (state === "not-in-yet") {
      const last = item.payoutEstimate?.lastActual;
      plain.push(
        <span key={item.platform + "-nyi"}>
          {name} {t`shows`} <b>{t`Not in yet`}</b>{" "}
          {last
            ? t`because its payout files stop at ${day(last)}, and its refund and cancelled-order money can't be estimated reliably.`
            : t`because its payout files aren't in yet.`}
        </span>,
      );
    }
  }

  return (
    <div className="panel" data-testid="refunds-money">
      <div className="ph">
        <div>
          <div className="pt">
            {t`Refunds and cancelled orders in rupees`}
            <InfoTooltip label={t`Refunds and cancelled orders in rupees`} className="i week-i">
              {t`From the payout files: what the apps took back for refunds, and what they still paid you for cancelled orders. Settled days are exact; later days are estimated from the last 4 settled payout weeks when that is reliable, and stop 21 days after the last payout. A figure that can't be estimated reliably shows Not in yet with what is confirmed under it. Counts of complaints come from the daily reports and are never mixed in here.`}
            </InfoTooltip>
          </div>
          <div className="ps">
            {t`What the apps took back, and what they still paid you`} ·{" "}
            {formatOwnerDateRange(from, toInclusive, "always")}
          </div>
        </div>
      </div>
      {narrow ? (
        [...columns]
          .sort((a, b) => Number(b.both) - Number(a.both))
          .map((column) => (
            <div className="rf-blk" key={column.id} data-money-col={column.id}>
              <div className="top">
                {column.both ? (
                  <span className="rf-bt">{t`Both apps`}</span>
                ) : column.app ? (
                  pill(column.app)
                ) : null}
              </div>
              <div className="ch-rows">
                {rowsFor(column).map((row) => (
                  <div className="ch-row" key={row.key} data-money-row={row.key}>
                    <span className="l">
                      {row.label}
                      <InfoTooltip label={row.label} className="i week-i">
                        {row.info}
                      </InfoTooltip>
                    </span>
                    <span className="v">{value(row.cell)}</span>
                    <span className="p" />
                    <span className="e">{sub(row.cell)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))
      ) : (
        <div
          className={columns.length === 1 ? "rf-tbl two" : "rf-tbl"}
          data-testid="refunds-money-grid"
          style={
            columns.length === 3
              ? undefined
              : { gridTemplateColumns: "1.25fr " + columns.map(() => "1fr").join(" ") }
          }
        >
          <div className="rf-h" />
          {columns.map((column) => (
            <div key={column.id} className={column.both ? "rf-h rf-b" : "rf-h"}>
              {column.both ? t`Both apps` : column.app ? pill(column.app) : null}
              {column.both ? null : <span className="sh">{header(column)}</span>}
            </div>
          ))}
          {rowLabels.map((row, index) => (
            <MoneyRow key={row.key} label={row.label} info={row.info}>
              {columns.map((column) => {
                const cell = rowsFor(column)[index]?.cell;
                if (!cell) return null;
                return (
                  <div
                    key={column.id}
                    className={column.both ? "rf-c rf-b" : "rf-c"}
                    data-money-col={column.id}
                    data-money-row={row.key}
                  >
                    <div className="rf-v">{value(cell)}</div>
                    <div className="rf-s">{sub(cell)}</div>
                  </div>
                );
              })}
            </MoneyRow>
          ))}
        </div>
      )}
      {plain.length > 0 ? (
        <p className="ch-note" data-testid="refunds-plain">
          <b>{t`In plain words:`}</b>{" "}
          {plain.map((item, index) => (
            <span key={String(index)}>
              {index > 0 ? " " : null}
              {item}
            </span>
          ))}
        </p>
      ) : blocks.length > 0 && blocks.every((item) => !item.payoutEstimate?.lastActual) ? (
        <p className="ch-note">{t`Refund money will appear once the first payout file is in.`}</p>
      ) : null}
    </div>
  );
}

function MoneyRow({ label, info, children }: { label: string; info: string; children: ReactNode }) {
  return (
    <>
      <div className="rf-l">
        {label}
        <InfoTooltip label={label} className="i week-i">
          {info}
        </InfoTooltip>
      </div>
      {children}
    </>
  );
}

function AppTop({ app, note }: { app: RefundsApp; note: string }) {
  return (
    <div className="top">
      <span className={app === "zomato" ? "pill pz" : "pill ps2"}>
        <span className="lg">{app === "zomato" ? "Z" : "S"}</span>
        {APP_NAME[app]}
      </span>
      <span className="sh">{note}</span>
    </div>
  );
}

/** "30 days · to 10 Dec", plus the outlet count at 2+ outlets. */
function useDaysNote(): (totals: RefundsTotals, outlets: number) => string {
  const { t } = useLingui();
  return (totals, outlets) => {
    const days = totals.days === 1 ? t`1 day` : t`${totals.days} days`;
    const last = totals.last ? day(totals.last) : null;
    const base = last ? days + " · " + t`to ${last}` : days;
    return outlets > 1 ? base + " · " + t`${outlets} outlets` : base;
  };
}

function ReasonsColumn({
  app,
  totals,
  latest,
  outlets,
}: {
  app: RefundsApp;
  totals: ReturnType<typeof refundsAppTotals> | undefined;
  latest: string | null;
  outlets: number;
}) {
  const { t } = useLingui();
  const daysNote = useDaysNote();
  if (!totals || totals.used.length === 0) {
    return (
      <div className="plat" data-plat={app}>
        <AppTop
          app={app}
          note={latest ? t`Daily reports till ${day(latest)}` : t`No daily reports yet`}
        />
        <div className="ch-sub" style={{ marginTop: 16 }}>
          {latest
            ? t`Nothing in this range yet. ${APP_NAME[app]}'s newest day is ${day(latest)}.`
            : t`Nothing in this range yet.`}
        </div>
      </div>
    );
  }
  const now = totals.current;
  const before = totals.previous;
  // The change compares only the paired days; the figures cover every chosen day.
  const base = totals.matched ?? now;
  const complaints = now.sums.complaints ?? 0;
  const share = refundsShare(complaints, now.ordersWith.complaints);
  const prevShare = before
    ? refundsShare(before.sums.complaints ?? 0, before.ordersWith.complaints)
    : null;
  const baseShare = refundsShare(base.sums.complaints ?? 0, base.ordersWith.complaints);
  const parts = changeParts(share, prevShare, baseShare);
  const reasons = REASONS.filter((reason) => reason.apps.includes(app)).map((reason) => ({
    ...reason,
    value: now.sums[reason.field],
  }));
  const reasonTotal = reasons.reduce((sum, reason) => sum + (reason.value ?? 0), 0);
  const refunded = now.sums.refunded;
  const label = (field: RefundsDayField) =>
    field === "missing"
      ? t`Missing items`
      : field === "quality"
        ? t`Poor quality`
        : field === "wrong"
          ? t`Wrong order`
          : field === "packaging"
            ? t`Packaging`
            : t`Quantity`;
  const cancelKey = app === "zomato" ? "rejected_by_you" : "cancelled_by_you";
  const cancelledByYou = now.sums.restaurantCancelled;
  const gapNote =
    app === "zomato" && now.refundedGapDays.length > 0
      ? now.refundedGapDays.length === 1
        ? t`Refunded leaves out 1 day with no refund split.`
        : t`Refunded leaves out ${now.refundedGapDays.length} days with no refund split.`
      : null;
  const reasonNote =
    reasonTotal > complaints
      ? t`One complaint can name more than one reason, so reasons add to ${count(reasonTotal)} for ${count(complaints)} complaints.`
      : reasonTotal < complaints
        ? t`Some complaints name no reason, so reasons add to ${count(reasonTotal)} for ${count(complaints)} complaints.`
        : null;
  return (
    <div className="plat" data-plat={app}>
      <AppTop app={app} note={daysNote(now, outlets)} />
      <div className="ch-top">
        <span className="ch-big">{pct(share, 2)}</span>
        {parts ? (
          <span className="ch-sub" style={{ margin: 0 }}>
            <span className={toneOf(parts.change, "down")}>
              {parts.arrow} {parts.text}
            </span>{" "}
            {t`vs prev`}
          </span>
        ) : null}
      </div>
      <div className="ch-sub">
        {t`${count(complaints)} complaints of ${count(now.orders)} orders`}
        {" · "}
        {refunded == null ? t`refunds not split` : t`${count(refunded)} refunded`}
      </div>
      {reasonTotal > 0 ? (
        <SplitBar
          parts={reasons.map((reason) => ({
            key: reason.field,
            label: label(reason.field),
            color: reason.color,
            paise: reason.value ?? 0,
          }))}
        />
      ) : (
        <div
          className="ch-bar empty"
          data-testid="split-bar"
          data-split="empty"
          aria-hidden="true"
        />
      )}
      <div className="ch-rows">
        {reasons.map((reason) => (
          <div className="ch-row" key={reason.field} data-reason={reason.field}>
            <span className="l">
              <i className="sw" style={{ background: reason.color }} aria-hidden="true" />
              {label(reason.field)}
            </span>
            <span className="v">{count(reason.value)}</span>
            <span className="p">
              {reason.value == null || reasonTotal === 0
                ? "—"
                : Math.round((reason.value / reasonTotal) * 100) + "%"}
            </span>
            <span className="e" />
          </div>
        ))}
        <div className="ch-row" data-reason={cancelKey}>
          <span className="l">
            {figureShort(cancelKey)}
            <InfoTooltip label={figureShort(cancelKey)} className="i week-i">
              {figureInfo(cancelKey)}
            </InfoTooltip>
          </span>
          <span className="v">{count(cancelledByYou)}</span>
          <span className="p">
            {pct(refundsShare(cancelledByYou, now.ordersWith.restaurantCancelled), 1)}
          </span>
          <span className="e">{t`of ${count(now.ordersWith.restaurantCancelled)} orders`}</span>
        </div>
      </div>
      {reasonNote ? (
        <div className="ch-split-nyi" style={{ fontWeight: 500, marginTop: 8 }}>
          {reasonNote}
        </div>
      ) : null}
      {gapNote ? (
        <div className="ch-split-nyi" style={{ fontWeight: 500, marginTop: 8 }}>
          {gapNote}
        </div>
      ) : null}
    </div>
  );
}

type KitchenRow = { key: OwnerFigureKey; value: string; share: string; was: string | null };

function KitchenColumn({
  app,
  totals,
  latest,
  outlets,
}: {
  app: RefundsApp;
  totals: ReturnType<typeof refundsAppTotals> | undefined;
  latest: string | null;
  outlets: number;
}) {
  const { t } = useLingui();
  const daysNote = useDaysNote();
  if (!totals || totals.used.length === 0) {
    return (
      <div className="plat" data-plat={app}>
        <AppTop
          app={app}
          note={latest ? t`Daily reports till ${day(latest)}` : t`No daily reports yet`}
        />
        <div className="ch-sub" style={{ marginTop: 16 }}>
          {latest
            ? t`Nothing in this range yet. ${APP_NAME[app]}'s newest day is ${day(latest)}.`
            : t`Nothing in this range yet.`}
        </div>
      </div>
    );
  }
  const now = totals.current;
  const before = totals.previous;
  const was = (text: string | null) =>
    before && text != null && !text.startsWith("—") ? t`was ${text}` : null;
  const prep = (item: RefundsTotals) => {
    const value = refundsShare(item.sums.prepWeightedSum, item.ordersWith.prepWeightedSum);
    return value == null ? "—" : (value / 100).toFixed(1) + " min";
  };
  const ready = (item: RefundsTotals) =>
    pct(refundsShare(item.sums.readyOnTime, item.ordersWith.readyOnTime), 1);
  const ofText = (part: number | null, whole: number | null) =>
    part == null || whole == null ? "—" : count(part) + " of " + count(whole);
  const rating = (item: RefundsTotals) =>
    item.sums.ratingSum == null || !item.sums.ratingDays
      ? "—"
      : (item.sums.ratingSum / item.sums.ratingDays).toFixed(2);
  const hours = (value: number | null) =>
    value == null ? "—" : String(Math.round(value * 10) / 10) + " h";
  const rows: KitchenRow[] = [
    { key: "prep_time", value: prep(now), share: "", was: was(before ? prep(before) : null) },
    { key: "ready_on_time", value: ready(now), share: "", was: was(before ? ready(before) : null) },
    {
      key: "late_10",
      value: count(now.sums.late10),
      share: pct(refundsShare(now.sums.late10, now.ordersWith.late10), 1),
      was: was(before ? count(before.sums.late10) : null),
    },
    {
      key: "poor_rated",
      value: ofText(now.sums.poorRated, now.sums.rated),
      share:
        now.sums.poorRated != null && now.sums.rated
          ? Math.round((now.sums.poorRated / now.sums.rated) * 100) + "%"
          : "",
      was: was(before ? ofText(before.sums.poorRated, before.sums.rated) : null),
    },
  ];
  if (app === "zomato") {
    rows.push(
      { key: "rating", value: rating(now), share: "", was: was(before ? rating(before) : null) },
      {
        key: "bad_orders",
        value: count(now.sums.badOrders),
        share: "",
        was: was(before ? count(before.sums.badOrders) : null),
      },
      {
        key: "offline_time",
        value: hours(now.sums.offlineHours),
        share: "",
        was: was(before ? hours(before.sums.offlineHours) : null),
      },
    );
  } else {
    rows.push({
      key: "bolt_late_5",
      value: ofText(now.sums.boltLate5, now.sums.boltOrders),
      share: "",
      was: was(before ? ofText(before.sums.boltLate5, before.sums.boltOrders) : null),
    });
  }
  return (
    <div className="plat" data-plat={app}>
      <AppTop app={app} note={daysNote(now, outlets)} />
      <div className="ch-rows" style={{ marginTop: 14 }}>
        {rows.map((row) => (
          <div className="ch-row" key={row.key} data-kitchen={row.key}>
            <span className="l">
              {figureShort(row.key)}
              <InfoTooltip label={figureShort(row.key)} className="i week-i">
                {figureInfo(row.key)}
              </InfoTooltip>
            </span>
            <span className="v">{row.value}</span>
            <span className="p">{row.share}</span>
            <span className="e" style={{ gridColumn: "1 / 4" }}>
              {row.was}
            </span>
          </div>
        ))}
      </div>
      {app === "swiggy" ? (
        <div className="ch-split-nyi" style={{ fontWeight: 500, marginTop: 8 }}>
          {t`Swiggy's rating isn't fetched yet, so there is no rating row.`}
        </div>
      ) : null}
    </div>
  );
}

/** Refunds on made-up figures (dev page and tests). App filters slice the same answer. */
export function RefundsFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
  initial,
}: {
  fixture: RefundsFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
  initial?: RefundsInitial;
}) {
  const key = JSON.stringify(fixture);
  const data = useMemo(() => refundsFixture(JSON.parse(key) as RefundsFixtureOptions), [key]);
  return (
    <RefundsScreen
      data={data}
      showSidebar={showSidebar}
      compareDefault={compareDefault}
      initial={initial}
    />
  );
}
