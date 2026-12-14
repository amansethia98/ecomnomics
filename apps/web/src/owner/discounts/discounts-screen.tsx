import { useLingui } from "@lingui/react/macro";
import type {
  DiscountsApp,
  DiscountsData,
  DiscountsDay,
  DiscountsOffer,
  DiscountsOfferDay,
  DiscountsTotals,
  OwnerDatePreset,
  OwnerFigureKey,
} from "@rakazo/contracts";
import {
  addDiscountsTotals,
  addIsoDays,
  comparisonRange,
  discountsAppTotals,
  discountsCardValues,
  discountsOffersInRange,
  discountsPer100,
  figureInfo,
  figureShort,
  formatOwnerDateRange,
  payoutCard,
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
import type { MoneyCell } from "../refunds/refunds-screen";
import { changeParts, moneyCell, refundsChartNote, toneOf } from "../refunds/refunds-screen";
import type { DiscountsFixtureOptions } from "./discounts-fixture";
import { discountsFixture } from "./discounts-fixture";

/** Callout lines kept free (data, money and offer names, lag and compare, the Swiggy line). */
const DISCOUNTS_CALLOUT_LINES = 4;
const DISCOUNTS_CALLOUT_LINES_NARROW = 5;
/** Daily is offered up to this many days (the same as Charges and Refunds). */
const DAILY_MAX_DAYS = 31;
const TOP_OFFERS = 5;

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;
const APPS: readonly DiscountsApp[] = ["zomato", "swiggy"];
/** Offer kinds in a fixed order and colours (never the app colours). */
const KIND_COLOR = {
  smart: "var(--dc-smart)",
  codes: "var(--dc-codes)",
  other: "var(--dc-other)",
} as const;

export type DiscountsCardKey = "discounts" | "per100" | "orders" | "avg";
export const DISCOUNTS_CARD_KEYS: readonly DiscountsCardKey[] = [
  "discounts",
  "per100",
  "orders",
  "avg",
];
const CARD_METRIC: Record<DiscountsCardKey, TrendMetric> = {
  discounts: "discounts",
  per100: "discount_per100",
  orders: "discount_orders_pct",
  avg: "discount_avg",
};
const CARD_FIGURE: Record<DiscountsCardKey, OwnerFigureKey> = {
  discounts: "total_discounts",
  per100: "discount_per100",
  orders: "discount_orders",
  avg: "discount_avg",
};

export type DiscountsLiveQuery = OverviewLiveQuery;
export type DiscountsInitial = Partial<DiscountsLiveQuery> & { card?: DiscountsCardKey };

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
/** "₹23.12": rupees per ₹100, two decimals. */
function per100Text(value: number | null): string {
  return value == null ? "—" : "₹" + value.toFixed(2);
}
/** "₹150": a per-order average in paise, to the rupee. */
function avgText(paise: number | null): string {
  return paise == null ? "—" : payoutRupees(paise);
}

export function formatDiscountsCard(key: DiscountsCardKey, value: number | null): string {
  if (value == null) return "—";
  if (key === "discounts") return payoutRupees(value);
  if (key === "per100") return per100Text(value);
  if (key === "orders") return pct(value, 1);
  return avgText(value);
}

function isCardKey(value: string | null): value is DiscountsCardKey {
  return value != null && (DISCOUNTS_CARD_KEYS as readonly string[]).includes(value);
}
function readUrlCard(): DiscountsCardKey | undefined {
  if (typeof window === "undefined") return undefined;
  const card = new URLSearchParams(window.location.search).get("card");
  return isCardKey(card) ? card : undefined;
}
function writeUrlCard(value: DiscountsCardKey) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("card", value);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/**
 * Chart days for one card: each app's part (top over bottom of the ratio), a gap where the app
 * has no figure. Money stays in paise; the chart turns it into rupees.
 */
export function discountsChartPoints(input: {
  days: readonly DiscountsDay[];
  apps: readonly DiscountsApp[];
  card: DiscountsCardKey;
  from: string;
  toInclusive: string;
}): OverviewPoint[] {
  const by = new Map<string, DiscountsDay>();
  for (const row of input.days) by.set(row.app + "|" + row.date, row);
  const pair = (row: DiscountsDay): [number | null, number | null] => {
    if (input.card === "per100") return [row.discount, row.orderValue];
    if (input.card === "orders") return [row.discountedOrders, row.orders];
    return [row.discount, row.orders];
  };
  const points: OverviewPoint[] = [];
  for (let date = input.from; date <= input.toInclusive; date = addIsoDays(date, 1)) {
    const part = (app: DiscountsApp) => {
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

/** An offer's kind: no offer name (other discounts only), a SmartPromos offer, or another code. */
export function offerKind(row: DiscountsOffer): "none" | "smart" | "codes" {
  if (row.noOffer) return "none";
  return row.name.startsWith("SmartPromos ") ? "smart" : "codes";
}

/** The weaker of two payout verdicts (a ratio of two payout figures follows the weaker one). */
function weaker(
  a: "exact" | "estimated" | "not-in-yet" | "none",
  b: "exact" | "estimated" | "not-in-yet" | "none",
) {
  const states = [a, b];
  return states.includes("none")
    ? "none"
    : states.includes("not-in-yet")
      ? "not-in-yet"
      : states.includes("estimated")
        ? "estimated"
        : "exact";
}

export function DiscountsScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: DiscountsData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: DiscountsInitial;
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
  const [selected, setSelected] = useState<DiscountsCardKey>(
    initial?.card ?? urlCard ?? "discounts",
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
  const block = data.discounts;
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
  // Same hold as Charges and Refunds: while an app switch waits for its answer, keep the blocks.
  const held = useRef<{
    data: DiscountsData;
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
          discountsAppTotals({ days: block.days, app, current: cur, compare: compareWindow }),
        ]),
      ),
    // current / compareWindow are rebuilt from their parts each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.days, linkedApps.join(), cur.from, cur.toInclusive, compareWindow?.from],
  );
  const appsWithDays = linkedApps.filter((app) => (perApp.get(app)?.used.length ?? 0) > 0);
  const nowTotals = addDiscountsTotals(
    appsWithDays.map((app) => perApp.get(app)?.current).filter(Boolean) as DiscountsTotals[],
  );
  const beforeTotals = compareWindow
    ? addDiscountsTotals(
        appsWithDays.map((app) => perApp.get(app)?.previous).filter(Boolean) as DiscountsTotals[],
      )
    : null;
  const matchedTotals = compareWindow
    ? addDiscountsTotals(
        appsWithDays.map((app) => perApp.get(app)?.matched).filter(Boolean) as DiscountsTotals[],
      )
    : null;
  const nowCards = discountsCardValues(nowTotals);
  const beforeCards = beforeTotals ? discountsCardValues(beforeTotals) : null;
  const matchedCards = matchedTotals ? discountsCardValues(matchedTotals) : null;
  const latestDaily = new Map(block.latestDaily.map((item) => [item.app, item.date] as const));

  const selectCard = (key: DiscountsCardKey) => {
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
  const metric = CARD_METRIC[selected];
  const points = useMemo(
    () =>
      discountsChartPoints({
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
    if (metric !== "discounts") return [] as DiscountsApp[];
    return linkedApps.filter((app) =>
      bucketize(
        points.map((point) => ({ ...point, ...point[app] })),
        shownGrain,
        "count",
      ).some((bucket) => (bucket.days ?? 0) < (bucket.slots ?? 0)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, linkedApps.join(), shownGrain, metric]);
  const cardLabel = (key: DiscountsCardKey) => figureShort(CARD_FIGURE[key]);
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
        metric as Parameters<typeof bucketize>[2],
      );
      const last = buckets.at(-1);
      if (!last || last.missing || last.value == null) return APP_NAME[app] + " —";
      const value =
        selected === "discounts"
          ? payoutRupees(last.value * 100)
          : selected === "per100"
            ? per100Text(last.value)
            : selected === "orders"
              ? pct(last.value, 1)
              : payoutRupees(last.value * 100);
      const so = last.part ? ", " + last.days + " days so far" : "";
      return APP_NAME[app] + " " + value + so;
    });
    return cardLabel(selected) + ", newest " + grainLabel.toLowerCase() + ": " + parts.join("; ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, shownGrain, metric, selected, linkedApps.join(), grainLabel]);

  // Callout: data line, payout-file and offer-name line, lag and compare lines, the Swiggy line.
  const moneyBlocks = platforms.filter((item) => linkedApps.includes(item.platform));
  const shownMoney = moneyBlocks.filter(
    (item) =>
      item.payoutEstimate &&
      (perApp.get(item.platform)?.used.length ?? 0) > 0 &&
      !(item.payoutEstimate.days === 0 && item.payoutEstimate.lastActual),
  );
  const zomatoOffers = useMemo(
    () =>
      discountsOffersInRange({
        offers: block.offers,
        app: "zomato",
        from: cur.from,
        toInclusive: end,
      }),
    [block.offers, cur.from, end],
  );
  const offerWeeks = zomatoOffers.weeks;
  const offerSpan =
    offerWeeks.length > 0
      ? span(offerWeeks[0]?.from ?? cur.from, offerWeeks.at(-1)?.toInclusive ?? end)
      : null;
  // An app has payout files at all when a paid or pending payout week is known, even if this
  // range (or this app filter) holds none of its payout days.
  const hasPayoutFiles = (item: PlatformBlock) =>
    Boolean(item.latestPaidWeek || item.pendingWeek || item.payoutEstimate?.lastActual);
  const noPayoutDays =
    moneyBlocks.length > 0 &&
    moneyBlocks.every((item) => !item.payoutEstimate?.lastActual) &&
    moneyBlocks.some(hasPayoutFiles);
  const noPayoutDaysLine = noPayoutDays
    ? moneyBlocks.length === 1 && moneyBlocks[0]
      ? t`No ${APP_NAME[moneyBlocks[0].platform]} payout days in this range.`
      : t`No payout days in this range.`
    : undefined;
  const moneyLine = (() => {
    const withFile = moneyBlocks.filter((item) => item.payoutEstimate?.lastActual);
    if (moneyBlocks.length === 0) return undefined;
    if (noPayoutDaysLine) return noPayoutDaysLine;
    if (withFile.length === 0)
      return t`Payout-file figures will appear once the first payout file is in.`;
    const parts = (shownMoney.length > 0 ? shownMoney : moneyBlocks)
      .map((item) => {
        const pe = item.payoutEstimate;
        const last = pe?.lastActual;
        if (!last) return APP_NAME[item.platform] + " not in yet";
        const est =
          (pe?.estimatedDays ?? 0) > 0 && pe?.passes.discounts && pe.estimatedFrom && pe.estimatedTo
            ? " (" + span(pe.estimatedFrom, pe.estimatedTo) + " estimated)"
            : "";
        return APP_NAME[item.platform] + " actual to " + day(last) + est;
      })
      .join(", ");
    const offers =
      linkedApps.includes("zomato") && offerSpan
        ? " " + t`Offer names: Zomato payout files, ${offerSpan} so far.`
        : "";
    return t`Payout-file figures: ${parts}.` + offers;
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
      item.payoutEstimate?.passes.discounts === false,
  );
  const failNote =
    failingMoney.length > 0
      ? t`${failingMoney.map((item) => APP_NAME[item.platform]).join(" and ")}'s payout-file discount can't be estimated reliably, so it shows Not in yet until its payout file arrives.`
      : undefined;
  const leftOut = [
    ...new Set(platforms.flatMap((item) => item.payoutEstimate?.leftOutOutlets ?? [])),
  ];
  const leftOutNote =
    leftOut.length > 0
      ? t`${leftOut.join(", ")}: no payout files yet, not in the payout-file rows.`
      : undefined;
  const calloutNotes = [
    moneyLine,
    lagNote || undefined,
    appsWithDays.length === 1 ? compareSentence : undefined,
    failNote,
    leftOutNote,
    // The shared note repeats "first payout file" when the range holds no payout days; the
    // line above already says so.
    live && !(noPayoutDays && /first payout file/.test(data.note ?? "")) ? data.note : undefined,
  ];

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  // Card second lines.
  const perAppCards = new Map(
    appsWithDays.map((app) => [
      app,
      discountsCardValues(perApp.get(app)?.current ?? addDiscountsTotals([])),
    ]),
  );
  const byApp = (key: "per100" | "avg") =>
    appsWithDays.length > 0
      ? appsWithDays
          .map(
            (app) =>
              APP_NAME[app] + " " + formatDiscountsCard(key, perAppCards.get(app)?.[key] ?? null),
          )
          .join(" · ")
      : null;
  const subLine: Record<DiscountsCardKey, string | null> = {
    discounts:
      nowTotals.sums.sales != null ? t`on ${payoutRupees(nowTotals.sums.sales)} of Sales` : null,
    per100: byApp("per100"),
    orders:
      nowTotals.sums.discountedOrders != null
        ? t`${count(nowTotals.sums.discountedOrders)} of ${count(nowTotals.ordersWith.discountedOrders)} orders`
        : null,
    avg: byApp("avg"),
  };
  const cards = DISCOUNTS_CARD_KEYS.map((key) => ({
    key,
    value: nowCards[key],
    previous: beforeCards ? beforeCards[key] : null,
    matched: matchedCards ? matchedCards[key] : null,
  }));
  const multiOutlet = data.outlets.length > 1 && (outletIds === null ? true : outletIds.length > 1);
  const outletCount =
    outletIds === null ? data.outlets.length : Math.min(outletIds.length, data.outlets.length);
  const trendInfo = t`Discounts per period from the daily reports, Zomato at the bottom and Swiggy on top, the total above each column. The other cards draw a line per app, each rebuilt from that period's sums. Weeks start Monday. A hatched cap means some of that app's days in the column aren't in yet, so the column is only part of the period; it is never drawn as zero. The note under the chart names any part column.`;

  // Each app's share of the discounts, on the days both apps reported.
  const shareOfAll = useMemo(() => {
    const out = new Map<DiscountsApp, number | null>();
    if (appsWithDays.length < 2) return out;
    const sets = appsWithDays.map((app) => new Set(perApp.get(app)?.used ?? []));
    const both = (date: string) => sets.every((set) => set.has(date));
    const sums = new Map<DiscountsApp, number>();
    for (const row of block.days) {
      if (!appsWithDays.includes(row.app) || row.discount == null) continue;
      if (row.date < cur.from || row.date > end || !both(row.date)) continue;
      sums.set(row.app, (sums.get(row.app) ?? 0) + row.discount);
    }
    const total = [...sums.values()].reduce((sum, value) => sum + value, 0);
    for (const app of appsWithDays) {
      out.set(app, total > 0 ? ((sums.get(app) ?? 0) / total) * 100 : null);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.days, appsWithDays.join(), perApp, cur.from, end]);

  // In plain words: the rupee total, and how much of every ₹100 of order value it is.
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
  if (nowCards.discounts != null && nowCards.per100 != null) {
    const now = Math.round(nowCards.per100);
    const before = beforeCards?.per100 != null ? Math.round(beforeCards.per100) : null;
    plain.push(
      before != null
        ? t`In these days you gave ${payoutRupees(nowCards.discounts)} in discounts. That is about ₹${now} of every ₹100 of order value (it was ₹${before} before).`
        : t`In these days you gave ${payoutRupees(nowCards.discounts)} in discounts. That is about ₹${now} of every ₹100 of order value.`,
    );
    const ordersNow = nowTotals.ordersWith.discount;
    const ordersBefore = beforeTotals?.ordersWith.discount ?? null;
    const moneyChange =
      changeParts(nowCards.discounts, beforeCards?.discounts ?? null, matchedCards?.discounts)
        ?.change ?? null;
    const orderChange =
      changeParts(ordersNow, ordersBefore, matchedTotals?.ordersWith.discount)?.change ?? null;
    if (
      moneyChange != null &&
      orderChange != null &&
      moneyChange < 0 &&
      orderChange < moneyChange &&
      (beforeCards?.per100 ?? 0) < nowCards.per100
    ) {
      plain.push(
        t`The rupee total is lower only because orders fell (${count(ordersBefore)} to ${count(ordersNow)}).`,
      );
    }
    const z = perAppCards.get("zomato")?.per100 ?? null;
    const s = perAppCards.get("swiggy")?.per100 ?? null;
    if (z != null && s != null && Math.abs(z - s) >= 1) {
      plain.push(
        s > z
          ? t`Swiggy gives away more of each ₹100 of order value than Zomato does.`
          : t`Zomato gives away more of each ₹100 of order value than Swiggy does.`,
      );
    }
  }

  const scopedOutletIds = new Set(
    (outletIds ?? data.outlets.map((outlet) => outlet.id)).filter((id) =>
      data.outlets.some((outlet) => outlet.id === id),
    ),
  );
  const noOfferFile = data.outlets
    .filter(
      (outlet) =>
        scopedOutletIds.has(outlet.id) &&
        (outlet.platforms ?? []).includes("zomato") &&
        !block.offerOutlets.some((item) => item.app === "zomato" && item.outletId === outlet.id),
    )
    .map((outlet) => outlet.name);

  return (
    <div
      className="owner-dash ecomnomics ch-page rf-page dc-page"
      data-theme="light"
      data-testid="owner-discounts"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Discounts" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`Discounts`}
              subtitle={t`What you give away in discounts, and on how many orders`}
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
                id="discounts-filters"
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
              reserveLines={DISCOUNTS_CALLOUT_LINES}
              reserveLinesNarrow={DISCOUNTS_CALLOUT_LINES_NARROW}
            />
            {live?.loading ? (
              <p className="sr-only" data-testid="discounts-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="discounts-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            <div className="grid g4" data-testid="discounts-cards">
              {cards.map((card) => (
                <DiscountsCardView
                  key={card.key}
                  cardKey={card.key}
                  label={cardLabel(card.key)}
                  value={card.value}
                  previous={card.previous}
                  matched={card.matched}
                  sub={subLine[card.key]}
                  selected={selected === card.key}
                  compareOff={compareOff}
                  noEarlier={noEarlier}
                  onSelect={() => selectCard(card.key)}
                />
              ))}
            </div>
            <div className="panel" data-testid="discounts-trend">
              <div className="ph ph-trends">
                <div>
                  <div className="pt">
                    {t`Discount Trend`}
                    <InfoTooltip label={t`Discount Trend`} className="i week-i">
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
                <p className="ch-note" style={{ marginTop: 6 }} data-testid="discounts-chart-note">
                  {chartNote}
                </p>
              ) : null}
            </div>
            <div className="panel" data-testid="discounts-by-app">
              <div className="ph">
                <div>
                  <div className="pt">
                    {t`Discounts by app`}
                    <InfoTooltip label={t`Discounts by app`} className="i week-i">
                      {t`Each app's discounts on the same days as the cards, from its daily reports, and its discount per ₹100 of order value from its payout files. Every ratio is rebuilt from the sums, never averaged. A share of all discounts uses only the days both apps reported.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`Same days as the cards`} · {formatOwnerDateRange(cur.from, end, "always")}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) => (
                  <AppColumn
                    key={app}
                    app={app}
                    totals={perApp.get(app)}
                    share={shareOfAll.get(app) ?? null}
                    latest={latestDaily.get(app) ?? null}
                    outlets={multiOutlet ? outletCount : 1}
                    block={moneyBlocks.find((item) => item.platform === app)}
                    compareOn={compareWindow != null}
                    toInclusive={end}
                    onlyApp={linkedApps.length > 1 && appsWithDays.length === 1}
                  />
                ))}
              </div>
              {plain.length > 0 ? (
                <p className="ch-note" data-testid="discounts-plain">
                  <b>{t`In plain words:`}</b> {plain.join(" ")}
                </p>
              ) : null}
            </div>
            <div className="panel" data-testid="discounts-offers">
              <div className="ph">
                <div>
                  <div className="pt">
                    {figureShort("offer_breakdown")}
                    <InfoTooltip label={figureShort("offer_breakdown")} className="i week-i">
                      {figureInfo("offer_breakdown") +
                        " " +
                        t`Offer names come in whole payout weeks (Mon–Sun), so only weeks fully inside the range are named.`}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {t`What each app charged you, and which offers it was`} ·{" "}
                    {t`Zomato's payout files name each offer. Swiggy's do not.`}
                  </div>
                </div>
              </div>
              <div className={linkedApps.length === 1 ? "plats single" : "plats"}>
                {linkedApps.map((app) =>
                  app === "zomato" ? (
                    <ZomatoOffers
                      key={app}
                      offers={zomatoOffers}
                      offerDays={block.offerDays}
                      from={cur.from}
                      toInclusive={end}
                      noOfferFile={multiOutlet ? noOfferFile : []}
                    />
                  ) : (
                    <SwiggyOffers
                      key={app}
                      leftOut={(perApp.get(app)?.used.length ?? 0) === 0}
                      latest={latestDaily.get(app) ?? null}
                      block={moneyBlocks.find((item) => item.platform === app)}
                      from={cur.from}
                      toInclusive={end}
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

function DiscountsCardView({
  cardKey,
  label,
  value,
  previous,
  matched,
  sub,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  cardKey: DiscountsCardKey;
  label: string;
  value: number | null;
  previous: number | null;
  matched?: number | null;
  sub: string | null;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const parts = changeParts(value, previous, matched);
  const tone = toneOf(parts?.change ?? null, "down");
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
      <div className="v">{formatDiscountsCard(cardKey, value)}</div>
      <div className="sub" title={sub ?? undefined}>
        {sub ?? " "}
      </div>
      <div className="ch">{changeLine}</div>
      <InfoTooltip label={label}>{figureInfo(CARD_FIGURE[cardKey])}</InfoTooltip>
    </div>
  );
}

function AppTop({ app, note }: { app: DiscountsApp; note: string }) {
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
  good: "down" | "up";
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

function FigureRow({
  figure,
  value,
  share = "",
  children,
}: {
  figure: OwnerFigureKey;
  value: ReactNode;
  share?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ch-row" data-row={figure}>
      <span className="l">
        {figureShort(figure)}
        <InfoTooltip label={figureShort(figure)} className="i week-i">
          {figureInfo(figure)}
        </InfoTooltip>
      </span>
      <span className="v">{value}</span>
      <span className="p">{share}</span>
      <span className="e">{children}</span>
    </div>
  );
}

function AppColumn({
  app,
  totals,
  share,
  onlyApp = false,
  latest,
  outlets,
  block,
  compareOn,
  toInclusive,
}: {
  app: DiscountsApp;
  totals: ReturnType<typeof discountsAppTotals> | undefined;
  share: number | null;
  latest: string | null;
  outlets: number;
  block: PlatformBlock | undefined;
  compareOn: boolean;
  toInclusive: string;
  onlyApp?: boolean;
}) {
  const { t } = useLingui();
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
  const nowCards = discountsCardValues(now);
  const beforeCards = before ? discountsCardValues(before) : null;
  const baseCards = discountsCardValues(base);
  const daysText = now.days === 1 ? t`1 day` : t`${now.days} days`;
  const note =
    (now.last ? daysText + " · " + t`to ${day(now.last)}` : daysText) +
    (outlets > 1 ? " · " + t`${outlets} outlets` : "");
  const ratio = (num: number, den: number) => discountsPer100(num, den);
  // The payout-file row: discount over order value, rebuilt from the two sums; it follows the
  // weaker of their two verdicts.
  const blocks = block ? [block] : [];
  const discounts = payoutCard("discounts", blocks, { shown: true });
  const orderValue = payoutCard("order_value", blocks, { shown: true });
  const state = weaker(discounts.estimate.state, orderValue.estimate.state);
  const payoutValue =
    discounts.value != null && orderValue.value ? (discounts.value / orderValue.value) * 100 : null;
  const payoutPrev =
    discounts.previous != null && orderValue.previous
      ? (discounts.previous / orderValue.previous) * 100
      : null;
  const payoutMatched =
    discounts.matched != null && orderValue.matched
      ? (discounts.matched / orderValue.matched) * 100
      : null;
  const pe = block?.payoutEstimate;
  const confirmedRatio =
    orderValue.estimate.confirmed > 0
      ? (discounts.estimate.confirmed / orderValue.estimate.confirmed) * 100
      : null;
  const confirmedSpan =
    pe?.confirmedFrom && pe.confirmedTo
      ? span(pe.confirmedFrom, pe.confirmedTo < toInclusive ? pe.confirmedTo : toInclusive)
      : null;
  const cell: MoneyCell = moneyCell({
    card: {
      value: payoutValue,
      previous: payoutPrev,
      matched: payoutMatched,
      estimate: { ...discounts.estimate, state },
    },
    format: (value) => per100Text(value),
    good: "down",
    compareOn,
    confirmedTo: null,
    confirmedText: () =>
      confirmedRatio != null && confirmedSpan
        ? t`${per100Text(confirmedRatio)} confirmed for ${confirmedSpan}`
        : "",
    showConfirmed: confirmedRatio != null && Boolean(confirmedSpan),
    noDays: blocks.length === 0,
  });
  const discount = now.sums.discount;
  return (
    <div className="plat" data-plat={app}>
      <AppTop app={app} note={note} />
      <div className="ch-top">
        <span className="ch-big">{payoutRupees(discount)}</span>
        <span className="ch-sub" style={{ margin: 0 }}>
          <Change value={base.sums.discount} previous={before?.sums.discount ?? null} good="down" />
        </span>
      </div>
      <div className="ch-sub">
        {t`in discounts`}
        {onlyApp ? (
          <>
            {" · "}
            {t`Only app with days in this range`}
          </>
        ) : share != null ? (
          <>
            {" · "}
            {t`${Math.round(share)}% of all discounts`}{" "}
            <span className="dim">{t`(days both apps reported)`}</span>
          </>
        ) : null}
      </div>
      <div className="ch-rows">
        <FigureRow figure="discount_sales" value={payoutRupees(now.sums.sales)}>
          <Change value={base.sums.sales} previous={before?.sums.sales ?? null} good="up" />
        </FigureRow>
        <FigureRow figure="discount_per100" value={per100Text(nowCards.per100)}>
          <Change value={baseCards.per100} previous={beforeCards?.per100 ?? null} good="down" />
        </FigureRow>
        <FigureRow
          figure="discount_orders"
          value={t`${count(now.sums.discountedOrders)} of ${count(now.ordersWith.discountedOrders)}`}
          share={pct(nowCards.orders, 1)}
        >
          <Change value={baseCards.orders} previous={beforeCards?.orders ?? null} good="down" />
        </FigureRow>
        <FigureRow figure="discount_avg" value={avgText(nowCards.avg)}>
          <Change value={baseCards.avg} previous={beforeCards?.avg ?? null} good="down" />
        </FigureRow>
        {app === "zomato" ? (
          <>
            <FigureRow figure="offer_order_sales" value={payoutRupees(now.sums.offerSales)}>
              <Change
                value={base.sums.offerSales}
                previous={before?.sums.offerSales ?? null}
                good="up"
              />
            </FigureRow>
            <FigureRow
              figure="discount_of_offer_sales"
              value={pct(ratio(now.perOffer.discount, now.perOffer.offerSales), 1)}
            >
              <Change
                value={ratio(base.perOffer.discount, base.perOffer.offerSales)}
                previous={
                  before ? ratio(before.perOffer.discount, before.perOffer.offerSales) : null
                }
                good="down"
              />
            </FigureRow>
          </>
        ) : (
          <>
            <FigureRow figure="discount_order_value" value={payoutRupees(now.sums.orderValue)}>
              <Change
                value={base.sums.orderValue}
                previous={before?.sums.orderValue ?? null}
                good="up"
              />
            </FigureRow>
            <FigureRow figure="discount_of_order_value" value={pct(nowCards.per100, 1)}>
              <Change value={baseCards.per100} previous={beforeCards?.per100 ?? null} good="down" />
            </FigureRow>
          </>
        )}
        <FigureRow
          figure="discount_per100_payout"
          value={
            cell.nyi ? <span className="nyi">{cell.main}</span> : (cell.tag ? "≈ " : "") + cell.main
          }
        >
          {cell.tag ? <span className="est-tag">≈ Estimated</span> : null}
          {cell.tag && cell.change ? " " : null}
          {cell.change ? (
            <>
              <span className={cell.change.tone}>
                {cell.change.arrow} {cell.change.text}
              </span>{" "}
              {t`vs prev`}
            </>
          ) : cell.tag ? null : (
            cell.sub
          )}
        </FigureRow>
      </div>
    </div>
  );
}

function ZomatoOffers({
  offers,
  offerDays,
  from,
  toInclusive,
  noOfferFile,
}: {
  offers: { weeks: { from: string; toInclusive: string }[]; rows: DiscountsOffer[] };
  offerDays: readonly DiscountsOfferDay[];
  from: string;
  toInclusive: string;
  noOfferFile: readonly string[];
}) {
  const { t } = useLingui();
  const [showAll, setShowAll] = useState(false);
  const missingNote =
    noOfferFile.length > 0 ? (
      <div className="ch-split-nyi" style={{ fontWeight: 500, marginTop: 8 }}>
        {t`No offer file yet for ${noOfferFile.join(", ")}, so it is not in this split.`}
      </div>
    ) : null;
  if (offers.weeks.length === 0) {
    // No whole payout week inside the range: the offer / other split from the daily rows only.
    const days = offerDays.filter(
      (row) => row.app === "zomato" && row.date >= from && row.date <= toInclusive,
    );
    const promo = days.reduce((sum, row) => sum + row.promoPaise, 0);
    const other = days.reduce((sum, row) => sum + row.otherPaise, 0);
    const orders = days.reduce((sum, row) => sum + row.orders, 0);
    const last =
      days
        .map((row) => row.date)
        .sort()
        .at(-1) ?? null;
    const notIn =
      last && last < toInclusive
        ? " " + t`Days ${span(addIsoDays(last, 1), toInclusive)} are not in yet.`
        : !last
          ? " " + t`No payout-file days in this range yet.`
          : "";
    const total = promo + other;
    return (
      <div className="plat" data-plat="zomato" data-offers="split">
        <AppTop
          app="zomato"
          note={last ? t`Payout files · ${span(days[0]?.date ?? from, last)}` : t`Payout files`}
        />
        <div className="ch-top">
          <span className={total > 0 ? "ch-big" : "ch-big nyi"}>
            {total > 0 ? payoutRupees(total) : t`Not in yet`}
          </span>
        </div>
        {total > 0 ? (
          <>
            <div className="ch-sub">
              {t`charged to you as discounts on ${count(orders)} delivered orders`}
            </div>
            <SplitBar
              parts={[
                { key: "offers", label: t`Offers (promo)`, color: KIND_COLOR.smart, paise: promo },
                { key: "other", label: t`Other discounts`, color: KIND_COLOR.other, paise: other },
              ]}
            />
            <div className="ch-rows">
              <div className="ch-row" data-kind="offers">
                <span className="l">
                  <i className="sw" style={{ background: KIND_COLOR.smart }} aria-hidden="true" />
                  {t`Offers (promo)`}
                  <InfoTooltip label={t`Offers (promo)`} className="i week-i">
                    {t`The offer discount column of Zomato's payout files on these days, all offers together.`}
                  </InfoTooltip>
                </span>
                <span className="v">{payoutRupees(promo)}</span>
                <span className="p">{Math.round((promo / total) * 100)}%</span>
                <span className="e" />
              </div>
              <div className="ch-row" data-kind="other">
                <span className="l">
                  <i className="sw" style={{ background: KIND_COLOR.other }} aria-hidden="true" />
                  {t`Other discounts`}
                </span>
                <span className="v">{payoutRupees(other)}</span>
                <span className="p">{Math.round((other / total) * 100)}%</span>
                <span className="e" />
              </div>
            </div>
          </>
        ) : null}
        <p className="ch-note" data-testid="discounts-offers-note">
          {t`Offer names come in whole payout weeks (Mon–Sun). No whole week fits inside ${span(from, toInclusive)}, so only the split is shown.`}
          {notIn}
        </p>
        {missingNote}
      </div>
    );
  }
  const rows = offers.rows;
  const kinds = { smart: 0, codes: 0 };
  const kindOrders = { smart: 0, codes: 0 };
  const kindCount = { smart: 0, codes: 0 };
  let other = 0;
  let orders = 0;
  let noNameOther = 0;
  let noNameOrders = 0;
  for (const row of rows) {
    other += row.otherPaise;
    orders += row.orders;
    const kind = offerKind(row);
    if (kind === "none") {
      noNameOther += row.otherPaise + row.promoPaise;
      noNameOrders += row.orders;
      continue;
    }
    kinds[kind] += row.promoPaise;
    kindOrders[kind] += row.orders;
    kindCount[kind] += 1;
  }
  const offersPart = kinds.smart + kinds.codes;
  const total = offersPart + other;
  const share = (value: number) => (total > 0 ? Math.round((value / total) * 100) + "%" : "—");
  const named = rows
    .filter((row) => !row.noOffer)
    .sort((a, b) => b.promoPaise - a.promoPaise || a.name.localeCompare(b.name));
  const top = showAll ? named : named.slice(0, TOP_OFFERS);
  const rest = showAll ? [] : named.slice(TOP_OFFERS);
  const restPromo = rest.reduce((sum, row) => sum + row.promoPaise, 0);
  const restOrders = rest.reduce((sum, row) => sum + row.orders, 0);
  const offShare = (row: { promoPaise: number; subtotalPaise: number }) =>
    pct(discountsPer100(row.promoPaise, row.subtotalPaise), 1);
  const weeksFrom = offers.weeks[0]?.from ?? from;
  const weeksTo = offers.weeks.at(-1)?.toInclusive ?? toInclusive;
  const offerLabel = (name: string) => name.replace(/^SmartPromos /, "");
  return (
    <div className="plat" data-plat="zomato" data-offers="weeks">
      <AppTop app="zomato" note={t`Payout files · ${span(weeksFrom, weeksTo)}`} />
      <div className="ch-top">
        <span className="ch-big">{payoutRupees(total)}</span>
      </div>
      <div className="ch-sub">
        {t`charged to you as discounts on ${count(orders)} delivered orders`}
      </div>
      <SplitBar
        parts={[
          {
            key: "smart",
            label: t`Offers: SmartPromos`,
            color: KIND_COLOR.smart,
            paise: kinds.smart,
          },
          {
            key: "codes",
            label: t`Offers: other codes`,
            color: KIND_COLOR.codes,
            paise: kinds.codes,
          },
          { key: "other", label: t`Other discounts`, color: KIND_COLOR.other, paise: other },
        ]}
      />
      <div className="ch-rows">
        <div className="ch-row" data-kind="smart">
          <span className="l">
            <i className="sw" style={{ background: KIND_COLOR.smart }} aria-hidden="true" />
            {t`Offers: SmartPromos`}
            <InfoTooltip label={t`Offers: SmartPromos`} className="i week-i">
              {t`Offers Zomato runs for you under SmartPromos, from the offer column of its payout files.`}
            </InfoTooltip>
          </span>
          <span className="v">{payoutRupees(kinds.smart)}</span>
          <span className="p">{share(kinds.smart)}</span>
          <span className="e">
            {t`${kindCount.smart} different offers · ${count(kindOrders.smart)} orders`}
          </span>
        </div>
        <div className="ch-row" data-kind="codes">
          <span className="l">
            <i className="sw" style={{ background: KIND_COLOR.codes }} aria-hidden="true" />
            {t`Offers: other codes`}
            <InfoTooltip label={t`Offers: other codes`} className="i week-i">
              {t`Every other named offer code, from the offer column of the payout files.`}
            </InfoTooltip>
          </span>
          <span className="v">{payoutRupees(kinds.codes)}</span>
          <span className="p">{share(kinds.codes)}</span>
          <span className="e">
            {t`${kindCount.codes} different codes · ${count(kindOrders.codes)} orders`}
          </span>
        </div>
        <div className="ch-row" data-kind="other">
          <span className="l">
            <i className="sw" style={{ background: KIND_COLOR.other }} aria-hidden="true" />
            {t`Other discounts`}
            <InfoTooltip label={t`Other discounts`} className="i week-i">
              {t`The second restaurant discount column in Zomato's payout files, on offer orders and on orders with no offer name.`}
            </InfoTooltip>
          </span>
          <span className="v">{payoutRupees(other)}</span>
          <span className="p">{share(other)}</span>
          <span className="e">
            {noNameOrders > 0
              ? t`${payoutRupees(noNameOther)} of it on ${count(noNameOrders)} orders with no offer name`
              : null}
          </span>
        </div>
      </div>
      {named.length > 0 ? (
        <>
          <div className="sublab">
            {t`Biggest offers`}{" "}
            <span className="dim">· {t`Offers part only, ${payoutRupees(offersPart)}`}</span>
          </div>
          <div className="ch-rows" style={{ marginTop: 2 }} data-testid="discounts-offer-list">
            {top.map((row) => (
              <div className="ch-row" key={row.name} data-offer={row.name}>
                <span className="l" title={row.name}>
                  {offerLabel(row.name)}
                </span>
                <span className="v">{payoutRupees(row.promoPaise)}</span>
                <span className="p">
                  {offersPart > 0 ? Math.round((row.promoPaise / offersPart) * 100) + "%" : "—"}
                </span>
                <span className="e">
                  {t`${count(row.orders)} orders · ${offShare(row)} off their order value`}
                </span>
              </div>
            ))}
            {rest.length > 0 ? (
              <div className="ch-row" data-offer="rest">
                <span className="l">{t`All other offers (${rest.length})`}</span>
                <span className="v">{payoutRupees(restPromo)}</span>
                <span className="p">
                  {offersPart > 0 ? Math.round((restPromo / offersPart) * 100) + "%" : "—"}
                </span>
                <span className="e">{t`${count(restOrders)} orders`}</span>
              </div>
            ) : null}
          </div>
          {named.length > TOP_OFFERS ? (
            <button
              type="button"
              className="ch-more"
              aria-expanded={showAll}
              onClick={() => setShowAll((open) => !open)}
            >
              {showAll ? t`Show the biggest 5` : t`Show all offers (${named.length})`}
            </button>
          ) : null}
        </>
      ) : null}
      {offers.weeks.length > 0 && (weeksFrom > from || weeksTo < toInclusive) ? (
        <p className="ch-note">
          {t`Offer names come in whole payout weeks (Mon–Sun), so this covers ${span(weeksFrom, weeksTo)} of ${span(from, toInclusive)}.`}
        </p>
      ) : null}
      {missingNote}
    </div>
  );
}

function SwiggyOffers({
  block,
  from,
  toInclusive,
  leftOut,
  latest,
}: {
  block: PlatformBlock | undefined;
  leftOut: boolean;
  latest: string | null;
  from: string;
  toInclusive: string;
}) {
  const { t } = useLingui();
  const pe = block?.payoutEstimate;
  const card = payoutCard("discounts", block ? [block] : [], { shown: true });
  const lo = pe?.confirmedFrom && pe.confirmedFrom > from ? pe.confirmedFrom : from;
  const hi = pe?.confirmedTo && pe.confirmedTo < toInclusive ? pe.confirmedTo : toInclusive;
  const hasConfirmed = Boolean(pe?.confirmedFrom && pe.confirmedTo) && lo <= hi;
  const whole = hasConfirmed && lo === from && hi === toInclusive;
  if (leftOut) {
    return (
      <div className="plat" data-plat="swiggy" data-offers="left-out">
        <AppTop
          app="swiggy"
          note={
            pe?.lastActual
              ? t`Payout files · to ${day(pe.lastActual)}`
              : latest
                ? t`Daily reports till ${day(latest)}`
                : t`No daily reports yet`
          }
        />
        <div className="ch-sub" style={{ marginTop: 16 }}>
          {latest
            ? t`Nothing in this range yet. Swiggy's newest day is ${day(latest)}, and its offer names are not in its payout files at all.`
            : t`Nothing in this range yet.`}
        </div>
      </div>
    );
  }
  return (
    <div className="plat" data-plat="swiggy" data-offers="none">
      <AppTop
        app="swiggy"
        note={pe?.lastActual ? t`Payout files · to ${day(pe.lastActual)}` : t`No payout file yet`}
      />
      <div className="ch-top">
        <span className="ch-big nyi">{t`Not available`}</span>
      </div>
      <div className="ch-sub">
        {t`Swiggy's files give one discount number per order. No offer names, and no split between offers and other discounts.`}
      </div>
      <div className="ch-bar none" aria-hidden="true" />
      <div className="ch-rows">
        <div className="ch-row" data-kind="swiggy-total">
          <span className="l">
            {t`All discounts in payout files`}
            <InfoTooltip label={t`All discounts in payout files`} className="i week-i">
              {t`The discount in Swiggy's payout files on the days they cover in this range. Only settled days; nothing is estimated here.`}
            </InfoTooltip>
          </span>
          <span className="v">
            {hasConfirmed ? (
              payoutRupees(card.estimate.confirmed)
            ) : (
              <span className="nyi">{t`Not in yet`}</span>
            )}
          </span>
          <span className="p" />
          <span className="e">
            {hasConfirmed ? (whole ? span(lo, hi) : t`${span(lo, hi)} only`) : null}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Discounts on made-up figures (dev page and tests). App filters slice the same answer. */
export function DiscountsFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
  initial,
}: {
  fixture: DiscountsFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
  initial?: DiscountsInitial;
}) {
  const key = JSON.stringify(fixture);
  const data = useMemo(() => discountsFixture(JSON.parse(key) as DiscountsFixtureOptions), [key]);
  return (
    <DiscountsScreen
      data={data}
      showSidebar={showSidebar}
      compareDefault={compareDefault}
      initial={initial}
    />
  );
}
