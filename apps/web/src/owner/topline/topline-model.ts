import type {
  OverviewPoint,
  ToplineApp,
  ToplineDailyPanel,
  ToplineData,
  ToplineOrder,
  ToplineScope,
} from "@rakazo/contracts";
import { formatOwnerDateRange, inToplineScope } from "@rakazo/contracts";

const ZERO = { salesPaise: 0, orders: 0 };

/** Orders and trend points for the selected platform and outlets. */
export function scopeTopline(data: ToplineData, scope: ToplineScope) {
  const apps = data.apps.filter(
    (app) => scope.platform === "all" || app.platform === scope.platform,
  );
  const current = data.current.filter((order) => inToplineScope(order, scope));
  const previous = data.previous.filter((order) => inToplineScope(order, scope));
  const history = data.history.map((point) => scopePoint(point, scope));
  return { apps, current, previous, history };
}

function scopePoint(point: OverviewPoint, scope: ToplineScope): OverviewPoint {
  if (scope.platform === "all" && scope.outletIds == null) return point;
  const pick = (row: { zomato: typeof ZERO; swiggy: typeof ZERO }) => ({
    zomato: scope.platform === "swiggy" ? ZERO : row.zomato,
    swiggy: scope.platform === "zomato" ? ZERO : row.swiggy,
  });
  const outlets = Object.entries(point.outlets ?? {}).filter(
    ([id]) => scope.outletIds == null || scope.outletIds.includes(id),
  );
  const source = scope.outletIds == null ? [pick(point)] : outlets.map(([, row]) => pick(row));
  const zomato = { salesPaise: 0, orders: 0 };
  const swiggy = { salesPaise: 0, orders: 0 };
  for (const row of source) {
    zomato.salesPaise += row.zomato.salesPaise;
    zomato.orders += row.zomato.orders;
    swiggy.salesPaise += row.swiggy.salesPaise;
    swiggy.orders += row.swiggy.orders;
  }
  return {
    date: point.date,
    salesPaise: zomato.salesPaise + swiggy.salesPaise,
    orders: zomato.orders + swiggy.orders,
    zomato,
    swiggy,
    outlets: Object.fromEntries(
      outlets.map(([id, row]) => {
        const picked = pick(row);
        return [
          id,
          {
            ...picked,
            salesPaise: picked.zomato.salesPaise + picked.swiggy.salesPaise,
            orders: picked.zomato.orders + picked.swiggy.orders,
          },
        ];
      }),
    ),
  };
}

/** Panel counts summed over the selected outlets; a key no outlet has stays null. */
export function panelTotals(
  panel: ToplineDailyPanel,
  keys: readonly string[],
  outletIds: readonly string[] | null,
): Record<string, number | null> {
  const out: Record<string, number | null> = Object.fromEntries(keys.map((key) => [key, null]));
  for (const [id, row] of Object.entries(panel.byOutlet)) {
    if (outletIds != null && !outletIds.includes(id)) continue;
    for (const key of keys) {
      const value = row[key];
      if (value == null) continue;
      out[key] = (out[key] ?? 0) + value;
    }
  }
  return out;
}

const APP_NAME: Record<ToplineApp, string> = { zomato: "Zomato", swiggy: "Swiggy" };

function shortDay(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${day} ${months[(month ?? 1) - 1]}`;
}

/** "16–22 Nov", or "28 Nov – 4 Dec" across months. */
export function shortWeek(week: { from: string; toInclusive: string }): string {
  const [from, to] = [shortDay(week.from), shortDay(week.toInclusive)];
  const [fd, fm] = from.split(" ");
  const [td, tm] = to.split(" ");
  return fm === tm ? `${fd}–${td} ${tm}` : `${from} – ${to}`;
}

export function panelSubtitle(panel: ToplineDailyPanel): string {
  return `${APP_NAME[panel.platform]} · last 7 days, ${shortDay(panel.from)} – ${shortDay(panel.toInclusive)}`;
}

/** The plain note under the chips: what the page counts and which weeks it uses. */
export function toplineNote(apps: ToplineData["apps"], packagingMissing: boolean): string {
  const paid = apps.filter((app) => app.latestPaidWeek);
  const waiting = apps.filter((app) => !app.latestPaidWeek);
  const parts = [
    "Built from every delivered order in the payout files: item total plus packaging, before discounts. Cancelled orders are left out, so this can differ from Overview Sales and from Payouts.",
  ];
  if (paid.length === 2) {
    const [a, b] = paid;
    if (a?.latestPaidWeek && b?.latestPaidWeek)
      parts.push(
        `${APP_NAME[a.platform]}’s week is ${shortWeek(a.latestPaidWeek)} and ${APP_NAME[b.platform]}’s ${shortWeek(b.latestPaidWeek)}, the latest both apps have paid.`,
      );
  } else if (paid.length === 1 && paid[0]?.latestPaidWeek) {
    parts.push(
      `${APP_NAME[paid[0].platform]}’s latest paid week is ${shortWeek(paid[0].latestPaidWeek)}.`,
    );
  }
  for (const app of waiting) parts.push(`${APP_NAME[app.platform]}’s first payout is not in yet.`);
  parts.push("Date presets don’t apply here: this page always shows the latest paid week.");
  if (packagingMissing)
    parts.push("Packaging for some orders is not in yet, so the packaging cards are empty.");
  return parts.join(" ");
}

export function weekChip(apps: ToplineData["apps"], which: "latestPaidWeek" | "previousPaidWeek") {
  const app = apps.find((item) => item[which]) ?? null;
  const week = app?.[which];
  return week ? formatOwnerDateRange(week.from, week.toInclusive, "always") : null;
}

export function sharePct(orders: readonly ToplineOrder[], app: ToplineApp): number {
  const total = orders.reduce((sum, order) => sum + order.valuePaise, 0);
  if (total === 0) return 0;
  const part = orders
    .filter((order) => order.platform === app)
    .reduce((sum, order) => sum + order.valuePaise, 0);
  return (part / total) * 100;
}

/** Monthly: the last month is partial until the paid weeks reach its last day. */
export function partialMonthNote(historyThrough: string | null): string | null {
  if (!historyThrough) return null;
  const [year, month] = historyThrough.split("-").map(Number);
  const last = new Date(Date.UTC(year ?? 2000, month ?? 1, 0)).getUTCDate();
  const day = Number(historyThrough.slice(8, 10));
  if (day === last) return null;
  return `${shortDay(historyThrough).split(" ")[1]} is partial (paid to ${shortDay(historyThrough)})`;
}

const DAY = 86_400_000;
const isoMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoPlus = (iso: string, days: number) =>
  new Date(isoMs(iso) + days * DAY).toISOString().slice(0, 10);
const WEEKS_SHOWN = 9;

export type PairedWeekly = {
  /** Daily points laid onto Monday-based weeks, one frame week per Zomato (reference) payout week. */
  daily: OverviewPoint[];
  /** The last frame day, for the chart's as-of. Null when no app has a paid week. */
  end: string | null;
  /** Days to subtract from frame dates to get the real reference-week dates (for axis labels). */
  labelShiftDays: number;
  /** Leading weeks with no data for a line. Total is out for any week an app in view has not paid. */
  gaps: { total: number; zomato: number; swiggy: number };
  /** Which app the axis weeks belong to. */
  axisApp: ToplineApp | null;
  /** Both apps in view, so each point pairs two different weeks. */
  paired: boolean;
};

/**
 * Weekly trend by payout week: each app's own weeks (its latest paid week, then 7 days back at a
 * time) are laid side by side, so a point is a full week for both apps, the same pairing the
 * cards use (Zomato 23–29 Nov with Swiggy 22–28 Nov). The axis is the Zomato week, or the one
 * app's own week when only one is in view.
 */
export function pairedWeekly(
  history: readonly OverviewPoint[],
  apps: ToplineData["apps"],
): PairedWeekly {
  const paid = apps.filter((app) => app.latestPaidWeek);
  const ref = paid.find((app) => app.platform === "zomato") ?? paid[0];
  const refWeek = ref?.latestPaidWeek;
  if (!ref || !refWeek) {
    return {
      daily: [],
      end: null,
      labelShiftDays: 0,
      gaps: { total: 0, zomato: 0, swiggy: 0 },
      axisApp: null,
      paired: false,
    };
  }
  // The chart's weeks run Monday to Sunday: move the frame onto Monday and label it back.
  const weekday = (new Date(isoMs(refWeek.from)).getUTCDay() + 6) % 7;
  const shift = weekday <= 3 ? -weekday : 7 - weekday;
  const frameStart = isoPlus(refWeek.from, shift - 7 * (WEEKS_SHOWN - 1));
  const byDate = new Map(history.map((point) => [point.date, point]));
  const offsetOf = (platform: ToplineApp): number | null => {
    const week = paid.find((app) => app.platform === platform)?.latestPaidWeek;
    return week ? Math.round((isoMs(week.from) - isoMs(refWeek.from)) / DAY) : null;
  };
  const offsets = { zomato: offsetOf("zomato"), swiggy: offsetOf("swiggy") };
  const source = (platform: ToplineApp, frameDay: string) => {
    const offset = offsets[platform];
    return offset == null ? undefined : byDate.get(isoPlus(frameDay, -shift + offset));
  };
  const daily: OverviewPoint[] = [];
  for (let i = 0; i < 7 * WEEKS_SHOWN; i += 1) {
    const date = isoPlus(frameStart, i);
    const z = source("zomato", date);
    const sw = source("swiggy", date);
    const zomato = z?.zomato ?? ZERO;
    const swiggy = sw?.swiggy ?? ZERO;
    const outlets: NonNullable<OverviewPoint["outlets"]> = {};
    for (const id of new Set([
      ...Object.keys(z?.outlets ?? {}),
      ...Object.keys(sw?.outlets ?? {}),
    ])) {
      const zo = z?.outlets?.[id]?.zomato ?? ZERO;
      const so = sw?.outlets?.[id]?.swiggy ?? ZERO;
      outlets[id] = {
        salesPaise: zo.salesPaise + so.salesPaise,
        orders: zo.orders + so.orders,
        zomato: zo,
        swiggy: so,
      };
    }
    daily.push({
      date,
      salesPaise: zomato.salesPaise + swiggy.salesPaise,
      orders: zomato.orders + swiggy.orders,
      zomato,
      swiggy,
      outlets,
    });
  }
  const weekOrders = (platform: ToplineApp, week: number) =>
    daily.slice(week * 7, week * 7 + 7).reduce((sum, point) => sum + point[platform].orders, 0);
  const firstWeek = (platform: ToplineApp) => {
    if (offsets[platform] == null) return WEEKS_SHOWN;
    for (let week = 0; week < WEEKS_SHOWN; week += 1)
      if (weekOrders(platform, week) > 0) return week;
    return WEEKS_SHOWN;
  };
  const starts = { zomato: firstWeek("zomato"), swiggy: firstWeek("swiggy") };
  const inView = paid.map((app) => starts[app.platform]);
  const first = Math.min(...inView, WEEKS_SHOWN - 1);
  const trimmed = daily.slice(first * 7);
  const gapOf = (platform: ToplineApp) => Math.min(starts[platform] - first, WEEKS_SHOWN - first);
  return {
    daily: trimmed,
    end: trimmed.at(-1)?.date ?? null,
    labelShiftDays: -shift,
    gaps: {
      total: Math.max(...inView.map((start) => start - first), 0),
      zomato: gapOf("zomato"),
      swiggy: gapOf("swiggy"),
    },
    axisApp: ref.platform,
    paired: paid.length > 1,
  };
}

/** The line under the weekly chart that says how its points pair the two apps' weeks. */
export function weeklyPairingNote(apps: ToplineData["apps"]): string | null {
  const z = apps.find((app) => app.platform === "zomato")?.latestPaidWeek;
  const s = apps.find((app) => app.platform === "swiggy")?.latestPaidWeek;
  if (!z || !s) return null;
  return `Each point pairs a Zomato payout week with the Swiggy week paid with it, e.g. Zomato ${shortWeek(z)} with Swiggy ${shortWeek(s)}. The axis shows the Zomato week.`;
}
