import { useLingui } from "@lingui/react/macro";
import type {
  AdsApp,
  AdsCardKey,
  AdsData,
  AdsDay,
  AdsPayoutWeek,
  AdsTotals,
  OwnerDatePreset,
} from "@rakazo/contracts";
import {
  ADS_CARD_KEYS,
  ADS_GST_RATE,
  addIsoDays,
  adsAppTotals,
  adsCardValues,
  adsConfirmedCharges,
  adsConfirmedChargesOnDays,
  adsLastPaidWeek,
  adsRatio,
  adsShare,
  adsTypesInRange,
  adsWeekTotal,
  comparisonRange,
  formatOwnerDateRange,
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
import { lastUpdatedLabel, OVERVIEW_PRESET_LABELS } from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { scopeOverview } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import { changeParts, refundsChartNote, toneOf } from "../refunds/refunds-screen";
import type { AdsFixtureOptions } from "./ads-fixture";
import { adsFixture } from "./ads-fixture";

/** Callout lines kept free (GST, Swiggy weekly charges, lag and compare). */
const ADS_CALLOUT_LINES = 4;
const ADS_CALLOUT_LINES_NARROW = 6;
/** Daily is offered up to this many days, and is the default grain up to it. */
const DAILY_MAX_DAYS = 31;
const TOP_DAYS = 5;
const TOP_TYPES = 5;
/** "within ₹0.01": a payout week matches spend × 1.18 when it is this close (paise). */
const GST_CHECK_PAISE = 1.5;

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;
const APPS: readonly AdsApp[] = ["zomato", "swiggy"];
const TYPE_COLORS = [
  "var(--ad-t1)",
  "var(--ad-t2)",
  "var(--ad-t3)",
  "var(--ad-t4)",
  "var(--ad-t5)",
] as const;

const CARD_METRIC: Record<AdsCardKey, TrendMetric> = {
  spend: "ad_spend",
  sales: "ad_sales",
  return: "ad_return",
  orders: "ad_orders",
};

export type AdsLiveQuery = OverviewLiveQuery;
export type AdsInitial = Partial<AdsLiveQuery> & { card?: AdsCardKey };
/** Which apps the page speaks for: both, or one picked or linked. */
type Scope = "both" | AdsApp;

function day(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}
function span(from: string, to: string): string {
  return formatOwnerDateRange(from, to, "never");
}
function weekday(iso: string): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
    new Date(iso + "T00:00:00Z").getUTCDay()
  ] as string;
}
function count(value: number | null): string {
  return value == null ? "—" : Math.round(value).toLocaleString("en-IN");
}
function pct(value: number | null, decimals = 1): string {
  return value == null ? "—" : value.toFixed(decimals) + "%";
}
/** "6.02×": a return, two decimals. */
export function timesText(value: number | null, decimals = 2): string {
  return value == null ? "—" : value.toFixed(decimals) + "×";
}
/** "₹14.01": rupees with paise, for per-₹100 figures. */
function rupees2(paise: number | null): string {
  return paise == null ? "—" : "₹" + (paise / 100).toFixed(2);
}
function rupees(paise: number | null): string {
  return paise == null ? "—" : payoutRupees(paise);
}
/** About ₹6 for every ₹1: a return as the plain-words line says it. */
function aboutNow(value: number): string {
  return String(Math.round(value));
}
function aboutBefore(value: number): string {
  const text = (Math.floor(value * 10) / 10).toFixed(1);
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

function isCardKey(value: string | null): value is AdsCardKey {
  return value != null && (ADS_CARD_KEYS as readonly string[]).includes(value);
}
function readUrlCard(): AdsCardKey | undefined {
  if (typeof window === "undefined") return undefined;
  const card = new URLSearchParams(window.location.search).get("card");
  return isCardKey(card) ? card : undefined;
}
function writeUrlCard(value: AdsCardKey) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("card", value);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/**
 * The grain the chart shows: a hand-picked grain stays when the range changes, unless Daily is
 * not offered for the new range (then Weekly). With nothing picked: Daily up to 31 days, else
 * Weekly.
 */
export function adsShownGrain(picked: TrendGrain | null, rangeDays: number): TrendGrain {
  const dailyOk = rangeDays <= DAILY_MAX_DAYS;
  if (picked) return picked === "day" && !dailyOk ? "week" : picked;
  return dailyOk ? "day" : "week";
}

/**
 * Chart days for one card: each app's part (top over bottom of the ratio), a gap where the app
 * has no figure. Money stays in paise; the chart turns it into rupees.
 */
export function adsChartPoints(input: {
  days: readonly AdsDay[];
  apps: readonly AdsApp[];
  card: AdsCardKey;
  from: string;
  toInclusive: string;
}): OverviewPoint[] {
  const by = new Map<string, AdsDay>();
  for (const row of input.days) by.set(row.app + "|" + row.date, row);
  const pair = (row: AdsDay): [number | null, number | null] => {
    if (input.card === "spend") return [row.spend, 1];
    if (input.card === "sales") return [row.adSales, 1];
    if (input.card === "orders") return [row.adOrders, 1];
    return [row.adSales, row.spend];
  };
  const points: OverviewPoint[] = [];
  for (let date = input.from; date <= input.toInclusive; date = addIsoDays(date, 1)) {
    const part = (app: AdsApp) => {
      const row = input.apps.includes(app) ? by.get(app + "|" + date) : undefined;
      const [num, den] = row ? pair(row) : [null, null];
      if (!row || num == null || den == null)
        return { salesPaise: 0, orders: 0, missing: true, estimated: false };
      return { salesPaise: num, orders: den, missing: false, estimated: false };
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

/** Zomato's biggest spend days in a range, biggest first, with the return on each. */
export function adsBiggestDays(
  days: readonly AdsDay[],
  from: string,
  toInclusive: string,
  /** The days the cards use (like for like); when given, only these days count. */
  onlyDates?: readonly string[],
): { date: string; spend: number; adSales: number | null }[] {
  const only = onlyDates ? new Set(onlyDates) : null;
  return days
    .filter(
      (row) =>
        row.app === "zomato" &&
        row.date >= from &&
        row.date <= toInclusive &&
        (!only || only.has(row.date)) &&
        row.spend != null &&
        row.spend > 0,
    )
    .map((row) => ({ date: row.date, spend: row.spend ?? 0, adSales: row.adSales }))
    .sort((a, b) => b.spend - a.spend || a.date.localeCompare(b.date));
}

/**
 * Zomato's paid payout weeks against the daily spend × 1.18 (weeks whose days are all in the
 * daily reports): how many there are, how many match within ₹0.01, and the dates they cover.
 */
export function adsGstCheck(
  weeks: readonly AdsPayoutWeek[],
  days: readonly AdsDay[],
): { weeks: number; matching: number; from: string | null; to: string | null } {
  const spendOn = new Map<string, number>();
  for (const row of days) {
    if (row.app === "zomato" && row.spend != null) spendOn.set(row.date, row.spend);
  }
  let total = 0;
  let matching = 0;
  let from: string | null = null;
  let to: string | null = null;
  for (const week of weeks) {
    if (week.app !== "zomato" || !week.paid) continue;
    let spend = 0;
    let whole = true;
    for (let date = week.from; date <= week.toInclusive; date = addIsoDays(date, 1)) {
      const value = spendOn.get(date);
      if (value == null) {
        whole = false;
        break;
      }
      spend += value;
    }
    if (!whole) continue;
    total += 1;
    if (Math.abs(adsWeekTotal(week) - spend * (1 + ADS_GST_RATE)) <= GST_CHECK_PAISE) matching += 1;
    if (!from || week.from < from) from = week.from;
    if (!to || week.toInclusive > to) to = week.toInclusive;
  }
  return { weeks: total, matching, from, to };
}

type AppTotals = ReturnType<typeof adsAppTotals>;

export function AdsScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: AdsData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: AdsInitial;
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
  const [pickedGrain, setPickedGrain] = useState<TrendGrain | null>(initial?.grain ?? null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [selected, setSelected] = useState<AdsCardKey>(initial?.card ?? urlCard ?? "spend");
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
  const block = data.ads;
  const cur = { from: range.current.from, toInclusive: addIsoDays(range.current.to, -1) };
  const cmp = range.compare
    ? { from: range.compare.from, toInclusive: addIsoDays(range.compare.to, -1) }
    : null;
  const rangeDays =
    Math.round((Date.parse(cur.toInclusive) - Date.parse(cur.from)) / 86_400_000) + 1;
  const dailyOk = rangeDays <= DAILY_MAX_DAYS;
  const shownGrain = adsShownGrain(pickedGrain, rangeDays);

  const isLive = Boolean(live);
  const scopedNow = useMemo(
    () => scopeOverview(data, { platform, outletIds }, { live: isLive }),
    [data, platform, outletIds, isLive],
  );
  // Same hold as Charges, Refunds and Discounts: while an app switch waits, keep the blocks.
  const held = useRef<{
    data: AdsData;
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
  const scope: Scope =
    linkedApps.length === 1 && linkedApps[0]
      ? linkedApps[0]
      : linkedApps.length === 0
        ? "both"
        : "both";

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
  const end = cur.toInclusive;
  const perApp = useMemo(
    () =>
      new Map(
        linkedApps.map((app) => [
          app,
          adsAppTotals({ days: block.days, app, current: cur, compare: compareWindow }),
        ]),
      ),
    // current / compareWindow are rebuilt from their parts each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, linkedApps.join(), cur.from, cur.toInclusive, compareWindow?.from],
  );
  const hasDays = (app: AdsApp) => (perApp.get(app)?.used.length ?? 0) > 0;
  const appsWithDays = linkedApps.filter(hasDays);
  const latestDaily = new Map(block.latestDaily.map((item) => [item.app, item.date] as const));
  const z = hasDays("zomato") ? perApp.get("zomato") : undefined;
  const s = hasDays("swiggy") ? perApp.get("swiggy") : undefined;
  const nowCards = adsCardValues({ zomato: z?.current, swiggy: s?.current });
  const beforeCards = compareWindow
    ? adsCardValues({ zomato: z?.previous, swiggy: s?.previous })
    : null;
  const matchedCards = compareWindow
    ? adsCardValues({ zomato: z?.matched, swiggy: s?.matched })
    : null;

  // The days the cards use: with compare on, like for like can drop days at the start (or holes).
  const cardDays = (() => {
    const set = new Set<string>();
    for (const app of linkedApps) for (const date of perApp.get(app)?.used ?? []) set.add(date);
    return [...set].sort();
  })();
  const cardFrom = cardDays[0] ?? cur.from;
  const cardTo = cardDays.at(-1) ?? end;

  // Swiggy's ad charges: paid payout weeks only, spread evenly over each week's days.
  const swiggyLinked = linkedApps.includes("swiggy");
  const chargesAll = adsConfirmedCharges({
    weeks: block.weeks,
    app: "swiggy",
    from: cur.from,
    toInclusive: end,
  });
  // The confirmed line in Ads by app counts only the cards' days.
  const charges = adsConfirmedChargesOnDays({
    weeks: block.weeks,
    app: "swiggy",
    days: cardDays,
  });
  const chargesBefore = compareWindow
    ? adsConfirmedCharges({
        weeks: block.weeks,
        app: "swiggy",
        from: compareWindow.from,
        toInclusive: compareWindow.toInclusive,
      })
    : null;
  const swiggyPaidTo =
    block.weeks
      .filter((week) => week.app === "swiggy" && week.paid)
      .map((week) => week.toInclusive)
      .sort()
      .at(-1) ?? null;
  const swiggyReturn =
    charges.whole && charges.paise > 0 && s ? (s.current.sums.adSales ?? 0) / charges.paise : null;
  const lastPaid = adsLastPaidWeek(block.weeks, "swiggy", end);
  const lastPaidReturn = (() => {
    if (!lastPaid) return null;
    const rows = block.days.filter(
      (row) =>
        row.app === "swiggy" &&
        row.date >= lastPaid.from &&
        row.date <= lastPaid.toInclusive &&
        row.adSales != null,
    );
    const length =
      Math.round((Date.parse(lastPaid.toInclusive) - Date.parse(lastPaid.from)) / 86_400_000) + 1;
    const total = adsWeekTotal(lastPaid);
    if (rows.length < length || !(total > 0)) return null;
    const sales = rows.reduce((sum, row) => sum + (row.adSales ?? 0), 0);
    return { week: lastPaid, sales, charged: total, ratio: sales / total };
  })();

  const selectCard = (key: AdsCardKey) => {
    setSelected(key);
    writeUrlCard(key);
  };

  // Chart: the range (Daily), the 8 weeks ending at it, or the 6 months ending at it.
  const windowFrom =
    shownGrain === "day"
      ? cur.from
      : shownGrain === "week"
        ? addIsoDays(mondayOf(end), -49)
        : trendGrainRange("month", end).from;
  const metric = CARD_METRIC[selected];
  // Spend and return have no Swiggy daily figure: drawn for Zomato only.
  const chartApps =
    selected === "spend" || selected === "return"
      ? linkedApps.filter((app) => app === "zomato")
      : linkedApps;
  const points = useMemo(
    () =>
      adsChartPoints({
        days: block.days,
        apps: chartApps,
        card: selected,
        from: windowFrom,
        toInclusive: end,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, chartApps.join(), selected, windowFrom, end],
  );
  const stacked = selected === "sales" || selected === "orders";
  const capApps = useMemo(() => {
    if (!stacked) return [] as AdsApp[];
    return chartApps.filter((app) =>
      bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        "count",
      ).some((bucket) => (bucket.days ?? 0) < (bucket.slots ?? 0)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, chartApps.join(), shownGrain, stacked]);
  const stackNote = useMemo(
    () =>
      stacked ? refundsChartNote({ points, apps: chartApps, grain: shownGrain, latestDaily }) : "",
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, chartApps.join(), shownGrain, block.latestDaily, stacked],
  );
  const grainLabel =
    shownGrain === "day" ? t`Daily` : shownGrain === "week" ? t`Weekly` : t`Monthly`;
  const periodWord =
    shownGrain === "day" ? t`day` : shownGrain === "week" ? t`Monday-to-Sunday week` : t`month`;
  const windowLabel =
    shownGrain === "day"
      ? formatOwnerDateRange(cur.from, end, "always")
      : shownGrain === "week"
        ? t`last 8 weeks to ${day(end)}`
        : t`last 6 months to ${day(end)}`;

  const cardLabel = (key: AdsCardKey): string => {
    if (key === "spend")
      return scope === "zomato"
        ? t`Ad Spend`
        : scope === "swiggy"
          ? t`Ad Spend (Swiggy)`
          : t`Ad Spend (Zomato)`;
    if (key === "sales") return t`Sales from Ads`;
    if (key === "return")
      return scope === "zomato"
        ? t`Return on Ads`
        : scope === "swiggy"
          ? t`Return on Ads (Swiggy)`
          : t`Return on Ads (Zomato)`;
    return t`Orders from Ads`;
  };
  const chartTitle =
    chartApps.length === 0
      ? cardLabel(selected)
      : selected === "spend"
        ? t`Ad Spend (Zomato, before GST)`
        : selected === "return"
          ? t`Return on Ads (Zomato)`
          : cardLabel(selected);
  const summary = useMemo(() => {
    const parts = chartApps.map((app) => {
      const buckets = bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        metric as Parameters<typeof bucketize>[2],
      );
      const last = buckets.at(-1);
      if (!last || last.missing || !Number.isFinite(last.value)) return APP_NAME[app] + " —";
      const value =
        selected === "return"
          ? timesText(last.value)
          : selected === "orders"
            ? count(last.value)
            : payoutRupees(last.value * 100);
      const so = (last.days ?? 0) < (last.slots ?? 0) ? ", " + last.days + " days so far" : "";
      return APP_NAME[app] + " " + value + so;
    });
    return chartTitle + ", newest " + grainLabel.toLowerCase() + ": " + parts.join("; ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, shownGrain, metric, selected, chartApps.join(), grainLabel, chartTitle]);
  const chartNote =
    selected === "spend"
      ? swiggyLinked
        ? t`Each column is one ${periodWord} of Zomato ad spend before GST. Swiggy charges ads once a week in the payout, not by day${swiggyPaidTo ? `, and its charges are confirmed only to ${day(swiggyPaidTo)}` : ""}, so they are not drawn here (see "Where the ad money goes").`
        : t`Each column is one ${periodWord} of Zomato ad spend before GST.`
      : selected === "return"
        ? (swiggyLinked
            ? t`Each point is that ${periodWord}'s ad sales divided by its ad spend, rebuilt from its own sums, never averaged. Swiggy has no line: its ad charges are not in yet.`
            : t`Each point is that ${periodWord}'s ad sales divided by its ad spend, rebuilt from its own sums, never averaged.`) +
          (shownGrain !== "day" ? " " + t`Hollow dot = part period.` : "")
        : stackNote;
  const chartEmpty = chartApps.length === 0;
  // The apps drawn, not the filter: while an app switch waits, the held blocks stay drawn.
  const chartPlatform: OverviewPlatformFilter =
    chartApps.length === 1 && chartApps[0] ? chartApps[0] : "all";

  // Callout: GST line, the Swiggy weekly line, lag and compare lines.
  const gstLine = linkedApps.includes("zomato")
    ? t`Zomato ad spend is shown before 18% GST. Its payout takes the spend plus 18%.`
    : undefined;
  const swiggyLine =
    swiggyLinked && hasDays("swiggy")
      ? swiggyPaidTo
        ? t`Swiggy charges ads once a week in the payout, not by day. Swiggy ad charges are confirmed to ${day(swiggyPaidTo)}; later days read Not in yet.`
        : t`Swiggy charges ads once a week in the payout, not by day. No paid Swiggy payout week is in yet, so its ad charges read Not in yet.`
      : undefined;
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
  const lagNote = [lagLines.join(" "), compareSentence].filter(Boolean).join(" ");
  const calloutNotes = [gstLine, swiggyLine, lagNote || undefined];

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  // Cards: value text, the figures for the change line, and the second line.
  const swiggyHasDays = swiggyLinked && hasDays("swiggy");
  const chargedText = (paise: number) => payoutRupees(Math.round(paise));
  const confirmedSpan =
    charges.coveredFrom && charges.coveredTo ? span(charges.coveredFrom, charges.coveredTo) : null;
  type Card = {
    key: AdsCardKey;
    text: string;
    nyi: boolean;
    value: number | null;
    previous: number | null;
    matched?: number | null;
    good: "up" | "down" | "neutral";
    sub: string | null;
  };
  const zNow = z?.current;
  const sNow = s?.current;
  const cards: Card[] = ADS_CARD_KEYS.map((key) => {
    const base = {
      key,
      nyi: false,
      previous: beforeCards ? beforeCards[key] : null,
      matched: matchedCards ? matchedCards[key] : null,
    };
    if (key === "spend") {
      if (scope === "swiggy") {
        const value = charges.whole ? charges.paise : null;
        return {
          ...base,
          text: value != null ? chargedText(value) : t`Not in yet`,
          nyi: value == null,
          value,
          previous: value != null && chargesBefore?.whole ? chargesBefore.paise : null,
          matched: null,
          good: "neutral",
          sub:
            charges.days === 0
              ? t`No paid payout week in these days`
              : charges.whole
                ? t`From paid payout weeks`
                : t`${chargedText(charges.paise)} confirmed ${confirmedSpan ?? ""}`,
        };
      }
      const value = nowCards.spend;
      return {
        ...base,
        text: rupees(value),
        value,
        good: "neutral",
        sub:
          scope === "zomato"
            ? value != null
              ? t`With GST ${rupees(value * (1 + ADS_GST_RATE))}`
              : null
            : !swiggyHasDays
              ? t`Before GST · no Swiggy days`
              : chargesAll.whole
                ? t`Before GST · Swiggy ${chargedText(chargesAll.paise)} charged`
                : t`Before GST · Swiggy not in yet`,
      };
    }
    if (key === "sales") {
      const value = nowCards.sales;
      const sub =
        scope === "zomato"
          ? zNow && adsShare(zNow.pairs.salesShare) != null
            ? t`${Math.round(adsShare(zNow.pairs.salesShare) ?? 0)}% of Zomato sales`
            : null
          : scope === "swiggy"
            ? t`Ad-click ads only`
            : swiggyHasDays
              ? t`incl. Swiggy ${rupees(sNow?.sums.adSales ?? null)}`
              : t`Zomato only`;
      return { ...base, text: rupees(value), value, good: "up", sub };
    }
    if (key === "return") {
      if (scope === "swiggy") {
        const value = swiggyReturn;
        return {
          ...base,
          text: value != null ? timesText(value) : t`Not in yet`,
          nyi: value == null,
          value,
          previous: null,
          good: "up",
          sub:
            value != null
              ? t`per ₹1 of ads`
              : lastPaidReturn
                ? t`last paid week ${timesText(lastPaidReturn.ratio, 1)}`
                : null,
        };
      }
      return {
        ...base,
        text: timesText(nowCards.return),
        value: nowCards.return,
        good: "up",
        sub:
          scope === "zomato"
            ? t`per ₹1 of ads`
            : swiggyHasDays
              ? t`per ₹1 of ads · Swiggy not in yet`
              : t`per ₹1 of ads · no Swiggy days`,
      };
    }
    const value = nowCards.orders;
    const single = scope === "zomato" ? zNow : scope === "swiggy" ? sNow : null;
    const sub = single
      ? single.sums.adOrders != null && single.ordersWith.adOrders > 0
        ? t`${pct((single.sums.adOrders / single.ordersWith.adOrders) * 100)} of all orders`
        : null
      : [
          zNow ? "Zomato " + count(zNow.sums.adOrders) : null,
          sNow && swiggyHasDays ? "Swiggy " + count(sNow.sums.adOrders) : null,
        ]
          .filter(Boolean)
          .join(" · ") || null;
    return { ...base, text: count(value), value, good: "up", sub };
  });
  const cardInfo: Record<AdsCardKey, string> = {
    spend:
      scope === "swiggy"
        ? t`Swiggy takes ads once a week from your payout, not by day. Not in yet means a week in this range is not paid. When every day is in a paid week, the exact charge shows.`
        : t`What you paid Zomato for ads on these days, before 18% GST. Zomato takes the spend plus 18% from your payout. Swiggy charges ads weekly in your payout, so its cost is not in here.`,
    sales:
      scope === "swiggy"
        ? t`Sales on orders Swiggy says came from your ad-click ads. It is Swiggy's count, not extra sales ads created.`
        : scope === "zomato"
          ? t`Sales on orders Zomato says came from your ads. Zomato counts an order when someone saw or opened your ad first. It is Zomato's count, not extra sales ads created.`
          : t`Sales on orders Zomato and Swiggy say came from your ads. Zomato counts an order when someone saw or opened your ad first. It is the apps' count, not extra sales ads created. Swiggy: ad-click ads only.`,
    return:
      scope === "swiggy"
        ? t`Sales from ad clicks divided by Swiggy's ad charges for the same days. ₹6 means ₹6 of sales for every ₹1 of ads. It shows only when every day is in a paid payout week; otherwise the last paid week gives a guide. Rebuilt from totals, never averaged.`
        : scope === "zomato"
          ? t`Sales from ads divided by ad spend for the same days. ₹6 means ₹6 of sales for every ₹1 of ads. Rebuilt from totals, never averaged.`
          : t`Sales from ads divided by ad spend for the same days. ₹6 means ₹6 of sales for every ₹1 of ads. Zomato only: Swiggy's ad cost is not in yet. Rebuilt from totals, never averaged.`,
    orders:
      scope === "swiggy"
        ? t`Orders Swiggy credits to its ad-click ads.`
        : scope === "zomato"
          ? t`Orders Zomato credits to your ads.`
          : t`Orders the apps credit to ads. Zomato and Swiggy ad-click ads added together.`,
  };
  const multiOutlet = data.outlets.length > 1 && (outletIds === null ? true : outletIds.length > 1);
  const outletCount =
    outletIds === null ? data.outlets.length : Math.min(outletIds.length, data.outlets.length);
  const trendInfo = t`Ad Spend draws Zomato's daily spend before GST; Swiggy has no daily ad cost. Sales and Orders from Ads stack Zomato at the bottom and Swiggy on top, the total above each column; a hatched cap means some of that app's days aren't in yet. Return on Ads is one line, each point rebuilt from that period's sums. Weeks start Monday.`;

  // In plain words.
  const zUsed = z?.used;
  const biggest = useMemo(
    () => adsBiggestDays(block.days, cur.from, end, zUsed),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, cur.from, end, zUsed?.join()],
  );
  const plain: string[] = [];
  if (linkedApps.length > 1 && appsWithDays.length === 1 && appsWithDays[0]) {
    const only = appsWithDays[0];
    const other = linkedApps.find((app) => app !== only);
    const otherLatest = other ? (latestDaily.get(other) ?? null) : null;
    if (other) {
      plain.push(
        otherLatest
          ? t`${APP_NAME[only]} only, because ${APP_NAME[other]} has no days after ${day(otherLatest)}.`
          : t`${APP_NAME[only]} only, because ${APP_NAME[other]} has no daily reports yet.`,
      );
    }
  }
  const zRet = zNow ? adsRatio(zNow.pairs.ret) : null;
  if (zNow && zRet != null && zNow.sums.spend != null) {
    const before = z?.previous ? adsRatio(z.previous.pairs.ret) : null;
    const spendText = rupees(zNow.sums.spend);
    const salesText = rupees(zNow.sums.adSales);
    plain.push(
      before != null
        ? t`Zomato ads cost ${spendText} before GST and Zomato credits them with ${salesText} of sales, about ₹${aboutNow(zRet)} for every ₹1 spent (it was ₹${aboutBefore(before)} before).`
        : t`Zomato ads cost ${spendText} before GST and Zomato credits them with ${salesText} of sales, about ₹${aboutNow(zRet)} for every ₹1 spent.`,
    );
    const spendChange = changeParts(
      zNow.sums.spend,
      z?.previous?.sums.spend ?? null,
      z?.matched?.sums.spend,
    );
    const salesChange = changeParts(
      zNow.sums.adSales,
      z?.previous?.sums.adSales ?? null,
      z?.matched?.sums.adSales,
    );
    if (spendChange?.change != null && salesChange?.change != null) {
      const word = (change: number) => (change < 0 ? t`fell` : t`rose`);
      plain.push(
        t`Ad spend ${word(spendChange.change)} ${Math.abs(Math.round(spendChange.change))}% and ad sales ${word(salesChange.change)} ${Math.abs(Math.round(salesChange.change))}%.`,
      );
    }
    const share =
      zNow.sums.adOrders != null && zNow.ordersWith.adOrders > 0
        ? (zNow.sums.adOrders / zNow.ordersWith.adOrders) * 100
        : null;
    if (share != null && share >= 50) {
      plain.push(
        t`Zomato credits ads with ${Math.round(share)}% of all your orders, so this shows what Zomato counts, not how many extra orders ads brought.`,
      );
    }
    if (rangeDays >= 10 && biggest.length > TOP_DAYS) {
      const top = biggest.slice(0, TOP_DAYS);
      const rest = biggest.slice(TOP_DAYS);
      const sum = (list: typeof biggest, field: "spend" | "adSales") =>
        list.reduce((total, row) => total + (row[field] ?? 0), 0);
      const topShare = Math.round((sum(top, "spend") / (zNow.sums.spend || 1)) * 100);
      const sundays = top.filter((row) => weekday(row.date) === "Sun").length;
      const topRet = timesText(sum(top, "adSales") / sum(top, "spend"), 1);
      const restRet = timesText(sum(rest, "adSales") / (sum(rest, "spend") || 1), 1);
      plain.push(
        sundays >= 2
          ? t`The ${top.length} biggest spend days (${sundays} of them Sundays) made ${topShare}% of the spend and returned ${topRet}; the other ${rest.length} days returned ${restRet}.`
          : t`The ${top.length} biggest spend days made ${topShare}% of the spend and returned ${topRet}; the other ${rest.length} days returned ${restRet}.`,
      );
    }
  }
  if (swiggyHasDays) {
    plain.push(
      swiggyPaidTo
        ? t`Swiggy's ad charges come once a week in the payout and are confirmed only to ${day(swiggyPaidTo)}.`
        : t`Swiggy's ad charges come once a week in the payout; none is paid yet.`,
    );
  }

  return (
    <div
      className="owner-dash ecomnomics ch-page rf-page dc-page ad-page"
      data-theme="light"
      data-testid="owner-ads"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Advertisements" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`Advertisements`}
              subtitle={t`What your ads cost, and what they brought back`}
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
                id="ads-filters"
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
              reserveLines={ADS_CALLOUT_LINES}
              reserveLinesNarrow={ADS_CALLOUT_LINES_NARROW}
            />
            {live?.loading ? (
              <p className="sr-only" data-testid="ads-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="ads-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            <div className="grid g4" data-testid="ads-cards">
              {cards.map((card) => (
                <AdsCardView
                  key={card.key}
                  cardKey={card.key}
                  label={cardLabel(card.key)}
                  info={cardInfo[card.key]}
                  text={card.text}
                  nyi={card.nyi}
                  value={card.value}
                  previous={card.previous}
                  matched={card.matched}
                  good={card.good}
                  sub={card.sub}
                  selected={selected === card.key}
                  compareOff={compareOff}
                  noEarlier={noEarlier}
                  onSelect={() => selectCard(card.key)}
                />
              ))}
            </div>
            <div className="panel" data-testid="ads-trend">
              <div className="ph ph-trends">
                <div>
                  <div className="pt">
                    {t`Ads Trend`}
                    <InfoTooltip label={t`Ads Trend`} className="i week-i">
                      {trendInfo}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {chartTitle} · {grainLabel} · {windowLabel}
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
                        onClick={() => setPickedGrain(item)}
                      >
                        {item === "day" ? t`Daily` : item === "week" ? t`Weekly` : t`Monthly`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {chartEmpty ? (
                <p className="ch-note ad-chart-empty" data-testid="ads-chart-empty">
                  {t`Swiggy charges ads once a week in the payout, not by day, so there is no daily chart of its ad cost or return. See "Where the ad money goes" for the paid weeks.`}
                </p>
              ) : (
                <OverviewChart
                  daily={points}
                  metric={metric}
                  grain={shownGrain}
                  narrow={narrow}
                  asOf={data.asOf}
                  compareOff
                  platform={chartPlatform}
                  apps={chartApps}
                  legendKey={
                    capApps.length > 0
                      ? t`Hatched = ${capApps.map((app) => APP_NAME[app]).join(" and ")} days not in yet`
                      : undefined
                  }
                  legendKeyHatch
                  inlineLegend
                  thinLabels
                  pointLabels={selected === "return"}
                  extraLegend={
                    !stacked && swiggyLinked
                      ? [
                          {
                            id: "swiggy-nyi",
                            label: "Swiggy",
                            color: "var(--owner-swiggy)",
                            value: t`Not in yet`,
                          },
                        ]
                      : []
                  }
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
              )}
              {chartNote && !chartEmpty ? (
                <p className="ch-note" style={{ marginTop: 6 }} data-testid="ads-chart-note">
                  {chartNote}
                </p>
              ) : null}
            </div>
            <div className="panel" data-testid="ads-by-app">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Ads by app`}
                    <InfoTooltip label={t`Ads by app`} className="i week-i">
                      {t`Each app's ad figures on the same days as the cards, from its daily reports. Swiggy's ad charges come from its paid payout weeks. Every ratio is rebuilt from the sums, never averaged.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`Same days as the cards`} · {formatOwnerDateRange(cardFrom, cardTo, "always")}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) =>
                  app === "zomato" ? (
                    <ZomatoColumn
                      key={app}
                      totals={perApp.get(app)}
                      latest={latestDaily.get(app) ?? null}
                      outlets={multiOutlet ? outletCount : 1}
                    />
                  ) : (
                    <SwiggyColumn
                      key={app}
                      totals={perApp.get(app)}
                      latest={latestDaily.get(app) ?? null}
                      outlets={multiOutlet ? outletCount : 1}
                      charges={charges}
                      chargesWhole={charges.whole}
                      swiggyReturn={swiggyReturn}
                      lastPaid={lastPaidReturn}
                      paidTo={swiggyPaidTo}
                    />
                  ),
                )}
              </div>
              {plain.length > 0 ? (
                <p className="ch-note" data-testid="ads-plain">
                  <b>{t`In plain words:`}</b> {plain.join(" ")}
                </p>
              ) : null}
            </div>
            <div className="panel" data-testid="ads-funnel">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`From ad view to order`}
                    <InfoTooltip label={t`From ad view to order`} className="i week-i">
                      {t`How many people saw an ad, opened your menu from it and ordered. The rates between the steps are rebuilt from the two totals, never averaged.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`How many people saw an ad, opened the menu and ordered`} ·{" "}
                    {formatOwnerDateRange(cur.from, end, "always")}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) => (
                  <FunnelColumn
                    key={app}
                    app={app}
                    totals={perApp.get(app)}
                    latest={latestDaily.get(app) ?? null}
                  />
                ))}
              </div>
            </div>
            <div className="panel" data-testid="ads-money">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Where the ad money goes`}
                    <InfoTooltip label={t`Where the ad money goes`} className="i week-i">
                      {t`What each app takes from your payout for ads. Zomato: from the daily reports, spend plus 18% GST. Swiggy: from its payout files, by ad type, for whole paid weeks.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`What each app takes from your payout for ads · Zomato daily, Swiggy by payout week`}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) =>
                  app === "zomato" ? (
                    <ZomatoMoney
                      key={app}
                      totals={perApp.get(app)}
                      latest={latestDaily.get(app) ?? null}
                      biggest={biggest}
                      gst={adsGstCheck(block.weeks, block.days)}
                    />
                  ) : (
                    <SwiggyMoney
                      key={app}
                      weeks={block.weeks}
                      from={cardFrom}
                      toInclusive={cardTo}
                      paidTo={swiggyPaidTo}
                    />
                  ),
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function AdsCardView({
  cardKey,
  label,
  info,
  text,
  nyi,
  value,
  previous,
  matched,
  good,
  sub,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  cardKey: AdsCardKey;
  label: string;
  info: string;
  text: string;
  nyi: boolean;
  value: number | null;
  previous: number | null;
  matched?: number | null;
  good: "up" | "down" | "neutral";
  sub: string | null;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const parts = changeParts(value, previous, matched);
  const tone = toneOf(parts?.change ?? null, good);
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
      <div className={nyi ? "v nyi" : "v"}>{text}</div>
      <div className="sub" title={sub ?? undefined}>
        {sub ?? " "}
      </div>
      <div className="ch">{changeLine}</div>
      <InfoTooltip label={label}>{info}</InfoTooltip>
    </div>
  );
}

function AppTop({ app, note }: { app: AdsApp; note: string }) {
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

function Change({
  value,
  previous,
  good,
}: {
  value: number | null;
  previous: number | null;
  good: "down" | "up" | "neutral";
}) {
  const { t } = useLingui();
  const parts = changeParts(value, previous);
  if (!parts) return null;
  return (
    <>
      <span className={toneOf(parts.change, good)}>
        {parts.arrow} {parts.text}
      </span>{" "}
      {t`vs prev`}
    </>
  );
}

function Row({
  id,
  label,
  info,
  value,
  share = "",
  children,
}: {
  id: string;
  label: string;
  info?: string;
  value: ReactNode;
  share?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ch-row" data-row={id}>
      <span className="l">
        {label}
        {info ? (
          <InfoTooltip label={label} className="i week-i">
            {info}
          </InfoTooltip>
        ) : null}
      </span>
      <span className="v">{value}</span>
      <span className="p">{share}</span>
      <span className="e">{children}</span>
    </div>
  );
}

/** "30 days · to 11 Dec · 3 outlets": a column's days. */
function useDaysNote() {
  const { t } = useLingui();
  return (totals: AdsTotals, outlets: number): string => {
    const daysText = totals.days === 1 ? t`1 day` : t`${totals.days} days`;
    const to = totals.last ? t`to ${day(totals.last)}` : null;
    const many = outlets > 1 ? t`${outlets} outlets` : null;
    return [daysText, to, many].filter(Boolean).join(" · ");
  };
}

function NoDays({ app, latest, extra }: { app: AdsApp; latest: string | null; extra?: string }) {
  const { t } = useLingui();
  return (
    <div className="plat" data-plat={app} data-empty="">
      <AppTop
        app={app}
        note={latest ? t`Daily reports till ${day(latest)}` : t`No daily reports yet`}
      />
      <div className="ch-sub" style={{ marginTop: 16 }}>
        {latest
          ? t`Nothing in this range yet. ${APP_NAME[app]}'s newest day is ${day(latest)}${extra ?? ""}.`
          : t`Nothing in this range yet.`}
      </div>
    </div>
  );
}

function ZomatoColumn({
  totals,
  latest,
  outlets,
}: {
  totals: AppTotals | undefined;
  latest: string | null;
  outlets: number;
}) {
  const { t } = useLingui();
  const daysNote = useDaysNote();
  if (!totals || totals.used.length === 0) return <NoDays app="zomato" latest={latest} />;
  const now = totals.current;
  const before = totals.previous;
  // The change compares only the paired days; the figures cover every chosen day.
  const base = totals.matched ?? now;
  const ratio = (item: AdsTotals | null, key: keyof AdsTotals["pairs"]) =>
    item ? adsRatio(item.pairs[key]) : null;
  const share = (item: AdsTotals | null) =>
    item && item.sums.adOrders != null && item.ordersWith.adOrders > 0
      ? (item.sums.adOrders / item.ordersWith.adOrders) * 100
      : null;
  const per100 = (item: AdsTotals | null) => {
    const value = ratio(item, "per100");
    return value == null ? null : value * 100;
  };
  const perAdDay = (item: AdsTotals | null) =>
    item && item.adDays > 0 && item.sums.spend != null ? item.sums.spend / item.adDays : null;
  const spendDays = now.adDays + now.nonAdDays;
  const lift =
    now.nonAdDays >= 2 && now.adDays > 0
      ? (now.adDaySales / now.adDays / (now.nonAdDaySales / now.nonAdDays) - 1) * 100
      : null;
  return (
    <div className="plat" data-plat="zomato">
      <AppTop app="zomato" note={daysNote(now, outlets)} />
      <div className="ch-top">
        <span className="ch-big">{rupees(now.sums.spend)}</span>
        <span className="ch-sub" style={{ margin: 0 }}>
          <Change value={base.sums.spend} previous={before?.sums.spend ?? null} good="neutral" />
        </span>
      </div>
      <div className="ch-sub">
        {t`in ad spend, before GST`}
        {per100(now) != null ? <> · {t`${pct(per100(now))} of Zomato's sales`}</> : null}
      </div>
      <div className="ch-rows">
        <Row
          id="ad_sales"
          label={t`Sales from Ads`}
          info={t`Sales on orders Zomato says came from your ads (someone saw or opened your ad first). It is Zomato's count, not extra sales ads created.`}
          value={rupees(now.sums.adSales)}
        >
          <Change value={base.sums.adSales} previous={before?.sums.adSales ?? null} good="up" />
        </Row>
        <Row
          id="ad_orders"
          label={t`Orders from Ads`}
          info={t`Orders from ads divided by all delivered orders. A high share means Zomato counts most of your orders as ad orders; it does not mean ads caused them.`}
          value={t`${count(now.sums.adOrders)} of ${count(now.ordersWith.adOrders)}`}
          share={pct(share(now))}
        >
          <Change value={share(base)} previous={share(before)} good="up" />
        </Row>
        <Row
          id="ad_return"
          label={t`Return on Ads`}
          info={t`Sales from ads divided by ad spend for the same days, rebuilt from the totals, never averaged.`}
          value={timesText(ratio(now, "ret"))}
        >
          <Change value={ratio(base, "ret")} previous={ratio(before, "ret")} good="up" />
        </Row>
        <Row
          id="cost_per_order"
          label={t`Cost per ad order`}
          info={t`Ad spend divided by orders from ads.`}
          value={rupees(ratio(now, "costPerOrder"))}
        >
          <Change
            value={ratio(base, "costPerOrder")}
            previous={ratio(before, "costPerOrder")}
            good="down"
          />
        </Row>
        <Row
          id="per100"
          label={t`Ad spend per ₹100 of Sales`}
          info={t`Ad spend divided by all Zomato sales, times 100.`}
          value={rupees2(per100(now) == null ? null : (per100(now) ?? 0) * 100)}
        >
          <Change value={per100(base)} previous={per100(before)} good="down" />
        </Row>
        <Row
          id="with_gst"
          label={t`With 18% GST (taken from payout)`}
          info={t`Ad spend plus 18% GST. This is the amount taken from your payout; the money panel below says how many paid payout weeks it was checked against.`}
          value={rupees(now.sums.spend == null ? null : now.sums.spend * (1 + ADS_GST_RATE))}
        >
          <Change
            value={base.sums.spend == null ? null : base.sums.spend * (1 + ADS_GST_RATE)}
            previous={before?.sums.spend == null ? null : before.sums.spend * (1 + ADS_GST_RATE)}
            good="neutral"
          />
        </Row>
        <Row
          id="ad_days"
          label={t`Ad Days`}
          info={t`Days with any ad spend.`}
          value={t`${now.adDays} of ${spendDays}`}
        >
          {t`Days with any ad spend`}
        </Row>
        <Row
          id="per_ad_day"
          label={t`Avg spend per ad day`}
          info={t`Ad spend divided by the days with any ad spend.`}
          value={rupees(perAdDay(now))}
        >
          <Change value={perAdDay(base)} previous={perAdDay(before)} good="neutral" />
        </Row>
        <Row
          id="ad_day_sales"
          label={t`Sales on Ad Days`}
          info={t`All Zomato sales on the days with any ad spend.`}
          value={rupees(now.adDaySales)}
          share={t`${now.adDays} of ${spendDays} days`}
        >
          <Change value={base.adDaySales} previous={before?.adDaySales ?? null} good="up" />
        </Row>
        <Row
          id="lift"
          label={t`Sales lift from ads`}
          info={t`Compares average sales on days with ads and days without. It needs at least 2 days without ads.`}
          value={
            lift != null ? (
              (lift > 0 ? "+" : "") + lift.toFixed(1) + "%"
            ) : (
              <span className="nyi">—</span>
            )
          }
        >
          {lift != null
            ? t`Average sales on a day with ads against a day without (${now.adDays} and ${now.nonAdDays} days).`
            : now.nonAdDays === 0
              ? t`Not enough non-ad days: ads ran on every day in this range, so there is nothing to compare with.`
              : t`Not enough non-ad days: only 1 day without ads in this range, so there is nothing to compare with.`}
        </Row>
      </div>
    </div>
  );
}

function noImpressionAds(totals: AdsTotals): boolean {
  return (["cbaSpend", "cbaViews", "cbaOrders", "cbaSales"] as const).every(
    (field) => (totals.sums[field] ?? 0) === 0,
  );
}

function SwiggyColumn({
  totals,
  latest,
  outlets,
  charges,
  chargesWhole,
  swiggyReturn,
  lastPaid,
  paidTo,
}: {
  totals: AppTotals | undefined;
  latest: string | null;
  outlets: number;
  charges: ReturnType<typeof adsConfirmedCharges>;
  chargesWhole: boolean;
  swiggyReturn: number | null;
  lastPaid: { week: AdsPayoutWeek; sales: number; charged: number; ratio: number } | null;
  paidTo: string | null;
}) {
  const { t } = useLingui();
  const daysNote = useDaysNote();
  if (!totals || totals.used.length === 0)
    return (
      <NoDays
        app="swiggy"
        latest={latest}
        extra={paidTo ? t`, and its ad charges are confirmed only to ${day(paidTo)}` : undefined}
      />
    );
  const now = totals.current;
  const before = totals.previous;
  // The change compares only the paired days; the figures cover every chosen day.
  const base = totals.matched ?? now;
  const share = (item: AdsTotals | null) =>
    item && item.sums.adOrders != null && item.ordersWith.adOrders > 0
      ? (item.sums.adOrders / item.ordersWith.adOrders) * 100
      : null;
  const avgSale = (item: AdsTotals | null) => (item ? adsRatio(item.pairs.avgSale) : null);
  const confirmed =
    charges.days > 0 && charges.coveredFrom && charges.coveredTo
      ? t`${payoutRupees(Math.round(charges.paise))} confirmed for ${span(charges.coveredFrom, charges.coveredTo)}`
      : t`No paid payout week in these days yet`;
  const noCba = noImpressionAds(now);
  return (
    <div className="plat" data-plat="swiggy">
      <AppTop app="swiggy" note={daysNote(now, outlets)} />
      <div className="ch-top">
        <span className={chargesWhole ? "ch-big" : "ch-big nyi"}>
          {chargesWhole ? payoutRupees(Math.round(charges.paise)) : t`Not in yet`}
        </span>
      </div>
      <div className="ch-sub">
        {t`in ad charges · Swiggy charges ads once a week in the payout`}
      </div>
      <div className="ch-rows">
        <Row
          id="charges"
          label={t`Ad charges (payout)`}
          info={t`Swiggy takes ads once a week from your payout. Not in yet means a week is not paid. The confirmed amount counts the days in paid weeks, spread evenly across each week's 7 days.`}
          value={
            chargesWhole ? (
              payoutRupees(Math.round(charges.paise))
            ) : (
              <span className="nyi">{t`Not in yet`}</span>
            )
          }
        >
          {chargesWhole ? t`From paid payout weeks` : confirmed}
        </Row>
        <Row
          id="cpc_sales"
          label={t`Sales from ad clicks`}
          info={t`Sales on orders Swiggy says came from your ad-click ads.`}
          value={rupees(now.sums.adSales)}
        >
          <Change value={base.sums.adSales} previous={before?.sums.adSales ?? null} good="up" />
        </Row>
        <Row
          id="cpc_orders"
          label={t`Orders from ad clicks`}
          info={t`Orders from ad-click ads divided by all delivered Swiggy orders.`}
          value={t`${count(now.sums.adOrders)} of ${count(now.ordersWith.adOrders)}`}
          share={pct(share(now))}
        >
          <Change value={share(base)} previous={share(before)} good="up" />
        </Row>
        <Row
          id="swiggy_return"
          label={t`Return on Ads`}
          info={t`Ad-click sales divided by Swiggy's ad charges. It shows only when every day is in a paid payout week; the last paid week gives a guide. Swiggy's ad lines also include things ad-click sales do not cover.`}
          value={
            swiggyReturn != null ? (
              timesText(swiggyReturn)
            ) : (
              <span className="nyi">{t`Not in yet`}</span>
            )
          }
        >
          {swiggyReturn == null && lastPaid
            ? t`Last paid week ${span(lastPaid.week.from, lastPaid.week.toInclusive)}: ${timesText(lastPaid.ratio, 1)} (${payoutRupees(lastPaid.sales)} of ad-click sales on ${payoutRupees(Math.round(lastPaid.charged))} charged)`
            : null}
        </Row>
        <Row
          id="avg_sale"
          label={t`Avg sales per ad-click order`}
          info={t`Ad-click sales divided by ad-click orders.`}
          value={rupees(avgSale(now))}
        >
          <Change value={avgSale(base)} previous={avgSale(before)} good="up" />
        </Row>
        <Row
          id="menu_visits"
          label={t`Menu visits from ads`}
          info={t`Times people opened your menu from an ad-click ad.`}
          value={count(now.sums.menuOpens)}
        >
          <Change value={base.sums.menuOpens} previous={before?.sums.menuOpens ?? null} good="up" />
        </Row>
        <Row
          id="cba"
          label={t`Impression ads`}
          info={t`Swiggy's other ad type (paid per view). None running means all its numbers are 0.`}
          value={
            noCba ? (
              <span className="nyi">{t`None running`}</span>
            ) : (
              count(now.sums.cbaOrders) + " " + t`orders`
            )
          }
        >
          {noCba
            ? t`No impression-ad spend, views or orders in these days.`
            : t`${rupees(now.sums.cbaSales)} of sales on ${count(now.sums.cbaViews)} views`}
        </Row>
      </div>
    </div>
  );
}

function Step({ n, label, hatched = false }: { n: string; label: string; hatched?: boolean }) {
  return (
    <div className={hatched ? "st hz" : "st"}>
      <div className={hatched ? "n nyi" : "n"}>{n}</div>
      <div className="t">{label}</div>
    </div>
  );
}
function Rate({ value, label }: { value: string; label: string }) {
  return (
    <div className="ar">
      {value}
      <small>{label}</small>
    </div>
  );
}

function FunnelColumn({
  app,
  totals,
  latest,
}: {
  app: AdsApp;
  totals: AppTotals | undefined;
  latest: string | null;
}) {
  const { t } = useLingui();
  const daysNote = useDaysNote();
  if (!totals || totals.used.length === 0) return <NoDays app={app} latest={latest} />;
  const now = totals.current;
  const before = totals.previous;
  const share = (item: AdsTotals | null, key: "click" | "ordered") =>
    item ? adsShare(item.pairs[key]) : null;
  if (app === "zomato") {
    return (
      <div className="plat" data-plat="zomato">
        <AppTop app="zomato" note={daysNote(now, 1)} />
        <div className="fn" data-testid="ads-funnel-zomato">
          <Step n={count(now.sums.views)} label={t`saw the ad`} />
          <Rate value={pct(share(now, "click"))} label={t`click rate`} />
          <Step n={count(now.sums.menuOpens)} label={t`opened the menu`} />
          <Rate value={pct(share(now, "ordered"))} label={t`ordered`} />
          <Step n={count(now.sums.adOrders)} label={t`ordered`} />
        </div>
        <div className="ch-sub" style={{ marginTop: 12 }}>
          {t`Click rate = menu opens ÷ ad views. Ordered = ad orders ÷ menu opens. Both rebuilt from the totals.`}
          {before && share(before, "click") != null
            ? " " +
              t`Last period: ${pct(share(before, "click"))} and ${pct(share(before, "ordered"))}.`
            : null}
        </div>
      </div>
    );
  }
  const noCba = noImpressionAds(now);
  return (
    <div className="plat" data-plat="swiggy">
      <AppTop app="swiggy" note={daysNote(now, 1)} />
      <div className="fn two" data-testid="ads-funnel-swiggy">
        <Step n={count(now.sums.menuOpens)} label={t`opened the menu from an ad`} />
        <Rate value={pct(share(now, "ordered"))} label={t`ordered`} />
        <Step n={count(now.sums.adOrders)} label={t`ordered`} />
      </div>
      <div className="fn two" style={{ marginTop: 6 }}>
        <Step n={t`Not reported`} label={t`saw the ad: not in the Swiggy report`} hatched />
        <div className="ar" />
        <Step
          n={noCba ? t`None running` : count(now.sums.cbaViews)}
          label={noCba ? t`impression ads` : t`impression-ad views`}
          hatched={noCba}
        />
      </div>
      <div className="ch-sub" style={{ marginTop: 12 }}>
        {before && share(before, "ordered") != null
          ? t`Last period: ${pct(share(before, "ordered"))} ordered.`
          : null}
      </div>
    </div>
  );
}

function ZomatoMoney({
  totals,
  latest,
  biggest,
  gst,
}: {
  totals: AppTotals | undefined;
  latest: string | null;
  biggest: ReturnType<typeof adsBiggestDays>;
  gst: ReturnType<typeof adsGstCheck>;
}) {
  const { t } = useLingui();
  const [showAll, setShowAll] = useState(false);
  if (!totals || totals.used.length === 0) return <NoDays app="zomato" latest={latest} />;
  const now = totals.current;
  const spend = now.sums.spend ?? 0;
  const gstPaise = spend * ADS_GST_RATE;
  const taken = spend + gstPaise;
  const top = showAll ? biggest : biggest.slice(0, TOP_DAYS);
  const rest = showAll ? [] : biggest.slice(TOP_DAYS);
  const restSpend = rest.reduce((sum, row) => sum + row.spend, 0);
  const restSales = rest.reduce((sum, row) => sum + (row.adSales ?? 0), 0);
  const shareOf = (value: number) => (spend > 0 ? Math.round((value / spend) * 100) + "%" : "—");
  const checkText =
    gst.weeks > 0 && gst.from && gst.to
      ? gst.matching === gst.weeks
        ? t`Spend × 1.18. Checked against ${gst.weeks} paid payout weeks (${span(gst.from, gst.to)}): each matches within ₹0.01.`
        : t`Spend × 1.18. ${gst.matching} of ${gst.weeks} paid payout weeks (${span(gst.from, gst.to)}) match within ₹0.01.`
      : t`Spend × 1.18. No paid payout week to check it against yet.`;
  return (
    <div className="plat" data-plat="zomato">
      <AppTop app="zomato" note={t`Daily reports · ${now.days} days`} />
      <div className="ch-top">
        <span className="ch-big">{payoutRupees(taken)}</span>
      </div>
      <div className="ch-sub">
        {t`is taken from your payout for these days (spend plus 18% GST)`}
      </div>
      <div className="ch-rows">
        <Row
          id="spend"
          label={t`Ad spend, before GST`}
          info={t`What Zomato's daily reports say you spent on ads.`}
          value={payoutRupees(spend)}
        />
        <Row
          id="gst"
          label={t`GST on ads (18%)`}
          info={t`18% GST on the ad spend, which Zomato also takes from your payout.`}
          value={payoutRupees(gstPaise)}
        />
        <Row
          id="taken"
          label={t`Taken from your payout`}
          info={t`Ad spend plus 18% GST.`}
          value={payoutRupees(taken)}
        >
          {checkText}
        </Row>
      </div>
      {biggest.length > 0 ? (
        <>
          <div className="sublab">
            {t`Biggest spend days`}{" "}
            <span className="dim">
              · {t`${Math.min(TOP_DAYS, biggest.length)} of ${biggest.length}`}
            </span>
          </div>
          <div className="ch-rows" style={{ marginTop: 2 }} data-testid="ads-biggest-days">
            {top.map((row) => (
              <div className="ch-row" key={row.date} data-day={row.date}>
                <span className="l">
                  {weekday(row.date)} {day(row.date)}
                </span>
                <span className="v">{payoutRupees(row.spend)}</span>
                <span className="p">{shareOf(row.spend)}</span>
                <span className="e">
                  {t`return that day ${timesText(row.adSales == null ? null : row.adSales / row.spend, 1)}`}
                </span>
              </div>
            ))}
            {rest.length > 0 ? (
              <div className="ch-row" data-day="rest">
                <span className="l">{t`All other days (${rest.length})`}</span>
                <span className="v">{payoutRupees(restSpend)}</span>
                <span className="p">{shareOf(restSpend)}</span>
                <span className="e">
                  {t`return on those days ${timesText(restSpend > 0 ? restSales / restSpend : null, 1)}`}
                </span>
              </div>
            ) : null}
          </div>
          {biggest.length > TOP_DAYS ? (
            <button
              type="button"
              className="ch-more"
              aria-expanded={showAll}
              onClick={() => setShowAll((open) => !open)}
            >
              {showAll ? t`Show the biggest 5` : t`Show all days (${biggest.length})`}
            </button>
          ) : null}
        </>
      ) : null}
      <div className="ch-split-nyi" style={{ fontWeight: 500, marginTop: 8 }}>
        {t`Zomato's files have no campaign names or types, so ad money is not split further.`}{" "}
        <span className="nyi">{t`Not available`}</span>
      </div>
    </div>
  );
}

function SwiggyMoney({
  weeks,
  from,
  toInclusive,
  paidTo,
}: {
  weeks: readonly AdsPayoutWeek[];
  from: string;
  toInclusive: string;
  paidTo: string | null;
}) {
  const { t } = useLingui();
  const [showAll, setShowAll] = useState(false);
  const split = adsTypesInRange({ weeks, app: "swiggy", from, toInclusive });
  if (split.weeks.length === 0) {
    return (
      <div className="plat" data-plat="swiggy" data-empty="">
        <AppTop
          app="swiggy"
          note={paidTo ? t`Payout files · to ${day(paidTo)}` : t`No payout file yet`}
        />
        <div className="ch-top">
          <span className="ch-big nyi">{t`Nothing in this range yet`}</span>
        </div>
        <div className="ch-sub">
          {split.leftOut.length > 0
            ? t`Swiggy's ad lines come in whole payout weeks, and no paid week fits inside ${span(from, toInclusive)}.`
            : paidTo
              ? t`Swiggy's newest paid payout week ends ${day(paidTo)}. Its ad lines will appear here when the weeks arrive.`
              : t`Swiggy's ad lines will appear here when its first payout week is paid.`}
        </div>
      </div>
    );
  }
  const total = split.rows.reduce((sum, row) => sum + row.amountPaise, 0);
  const top = showAll ? split.rows : split.rows.slice(0, TOP_TYPES);
  const rest = showAll ? [] : split.rows.slice(TOP_TYPES);
  const restPaise = rest.reduce((sum, row) => sum + row.amountPaise, 0);
  const shareOf = (value: number) => (total > 0 ? Math.round((value / total) * 100) + "%" : "—");
  const weeksFrom = split.weeks[0]?.from ?? from;
  const weeksTo = split.weeks.at(-1)?.toInclusive ?? toInclusive;
  const colorOf = (index: number) => TYPE_COLORS[Math.min(index, TYPE_COLORS.length - 1)] as string;
  const leftOutNote = split.leftOut
    .map((week) =>
      week.from < from
        ? t`${span(week.from, week.toInclusive)} starts before ${day(from)}`
        : t`${span(week.from, week.toInclusive)} ends after ${day(toInclusive)}`,
    )
    .join("; ");
  const unpaid = paidTo && paidTo < toInclusive ? addIsoDays(paidTo, 1) : null;
  return (
    <div className="plat" data-plat="swiggy">
      <AppTop app="swiggy" note={t`Payout files · ${span(weeksFrom, weeksTo)}`} />
      <div className="ch-top">
        <span className="ch-big">{payoutRupees(total)}</span>
      </div>
      <div className="ch-sub">
        {split.weeks.length === 1
          ? t`taken from your payout for ads in the paid week ${span(weeksFrom, weeksTo)}`
          : t`taken from your payout for ads in ${split.weeks.length} paid weeks, ${span(weeksFrom, weeksTo)}`}
      </div>
      <SplitBar
        parts={split.rows.slice(0, TYPE_COLORS.length).map((row, index) => ({
          key: row.type,
          label: row.type,
          color: colorOf(index),
          paise: Math.max(0, row.amountPaise),
        }))}
      />
      <div className="ch-rows" data-testid="ads-swiggy-types">
        {top.map((row, index) => (
          <div className="ch-row" key={row.type} data-type={row.type}>
            <span className="l">
              <i className="sw" style={{ background: colorOf(index) }} aria-hidden="true" />
              {row.type}{" "}
              <InfoTooltip label={row.type} className="i week-i">
                {t`What Swiggy took from your payout for this ad type, as its payout file names it, in the paid weeks shown.`}
              </InfoTooltip>
            </span>
            <span className="v">{payoutRupees(row.amountPaise)}</span>
            <span className="p">{shareOf(row.amountPaise)}</span>
            <span className="e" />
          </div>
        ))}
        {rest.length > 0 ? (
          <div className="ch-row" data-type="rest">
            <span className="l">{t`All other types (${rest.length})`}</span>
            <span className="v">{payoutRupees(restPaise)}</span>
            <span className="p">{shareOf(restPaise)}</span>
            <span className="e" />
          </div>
        ) : null}
      </div>
      {split.rows.length > TOP_TYPES ? (
        <button
          type="button"
          className="ch-more"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
        >
          {showAll ? t`Show the biggest 5` : t`Show all types (${split.rows.length})`}
        </button>
      ) : null}
      {leftOutNote || unpaid ? (
        <p className="ch-note" data-testid="ads-swiggy-left-out">
          {leftOutNote
            ? t`Only whole paid weeks are split: ${leftOutNote}, so it is left out.` + " "
            : ""}
          {unpaid ? t`Days from ${day(unpaid)} are not paid yet.` : ""}
        </p>
      ) : null}
    </div>
  );
}

/** Ads on made-up figures (dev page and tests). App filters slice the same answer. */
export function AdsFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
  initial,
}: {
  fixture: AdsFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
  initial?: AdsInitial;
}) {
  const key = JSON.stringify(fixture);
  const data = useMemo(() => adsFixture(JSON.parse(key) as AdsFixtureOptions), [key]);
  return (
    <AdsScreen
      data={data}
      showSidebar={showSidebar}
      compareDefault={compareDefault}
      initial={initial}
    />
  );
}
