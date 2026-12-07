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

/**
 * Where the Weekly trend ends: the last Monday–Sunday week every app in view has fully paid.
 * Zomato and Swiggy pay on different week edges, so running each app to its own latest week
 * would leave one app's last bar a day short and look like a drop.
 */
export function weeklyTrendThrough(
  apps: ToplineData["apps"],
  historyThrough: string | null,
): string | null {
  const ends = apps.flatMap((app) => (app.latestPaidWeek ? [app.latestPaidWeek.toInclusive] : []));
  const end = ends.sort()[0] ?? historyThrough;
  if (!end) return null;
  const day = new Date(`${end}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const back = day === 0 ? 0 : day;
  const sunday = new Date(Date.parse(`${end}T00:00:00Z`) - back * 86_400_000);
  return sunday.toISOString().slice(0, 10);
}

export function weeklyTrendNote(through: string | null, latestEnd: string | null): string | null {
  if (!through || !latestEnd || through >= latestEnd) return null;
  return `full Mon–Sun weeks both apps have paid, to ${shortDay(through)}`;
}
