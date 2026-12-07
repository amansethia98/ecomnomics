import type { OverviewPoint, ToplineApp, ToplineData, ToplineOrder } from "@rakazo/contracts";
import { addIsoDays } from "@rakazo/contracts";

/** Made-up outlet names only. */
const AREAS = ["Lakeside", "Old Market", "Hill Road", "Station Square", "Riverfront"];

export type ToplineFixtureOptions = {
  outlets?: number;
  platforms?: ToplineApp[];
  /** No paid week yet for any app. */
  noPaid?: boolean;
  /** Paid weeks exist but have no delivered orders. */
  zeroOrders?: boolean;
  /** Swiggy linked but its first payout is not in yet. */
  swiggyNotIn?: boolean;
  /** Some delivered orders have no stored packaging yet. */
  packagingUnset?: boolean;
  /** Make the pooled order count even (median = average of the two middle orders). */
  even?: boolean;
};

const ZOMATO_WEEK = { from: "2026-11-16", toInclusive: "2026-11-22" };
const ZOMATO_PREV = { from: "2026-11-09", toInclusive: "2026-11-15" };
const SWIGGY_WEEK = { from: "2026-11-15", toInclusive: "2026-11-21" };
const SWIGGY_PREV = { from: "2026-11-08", toInclusive: "2026-11-14" };

/** Small deterministic generator so every screenshot shows the same figures. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function orderValue(rand: () => number, platform: ToplineApp): number {
  // Mostly ₹250–₹900, a long tail to ~₹5,000, a few small ones.
  const r = rand();
  const base =
    r < 0.04
      ? 10_000 + rand() * 12_000
      : r > 0.97
        ? 150_000 + rand() * 350_000
        : 25_000 + rand() * 65_000;
  return Math.round(base * (platform === "swiggy" ? 0.97 : 1));
}

function weekOrders(
  outletIds: string[],
  platform: ToplineApp,
  seed: number,
  perOutlet: number,
  packagingUnset: boolean,
): ToplineOrder[] {
  const rand = seeded(seed);
  const out: ToplineOrder[] = [];
  outletIds.forEach((outletId, index) => {
    const count = Math.max(1, Math.round(perOutlet * (1 - index * 0.025)));
    for (let n = 0; n < count; n++) {
      const valuePaise = orderValue(rand, platform);
      const packagingPaise =
        packagingUnset && n % 9 === 0 ? null : Math.round(valuePaise * (0.03 + rand() * 0.03));
      out.push({ outletId, platform, valuePaise, packagingPaise });
    }
  });
  return out;
}

function historyPoints(
  outletIds: string[],
  apps: readonly ToplineApp[],
  through: string,
  latest: Partial<Record<ToplineApp, { from: string; toInclusive: string }>>,
  current: readonly ToplineOrder[],
): OverviewPoint[] {
  const rand = seeded(42);
  const points: OverviewPoint[] = [];
  const first = addIsoDays(through, -200);
  for (let day = first; day <= through; day = addIsoDays(day, 1)) {
    const wave = 1 + 0.25 * Math.sin(points.length / 11);
    const point: OverviewPoint = {
      date: day,
      salesPaise: 0,
      orders: 0,
      zomato: { salesPaise: 0, orders: 0 },
      swiggy: { salesPaise: 0, orders: 0 },
      outlets: {},
    };
    outletIds.forEach((outletId, index) => {
      const row = {
        salesPaise: 0,
        orders: 0,
        zomato: { salesPaise: 0, orders: 0 },
        swiggy: { salesPaise: 0, orders: 0 },
      };
      for (const app of apps) {
        // Each app has history only through its own latest paid week.
        const end = latest[app]?.toInclusive;
        if (end && day > end) continue;
        const week = latest[app];
        if (week && day >= week.from) {
          // The latest paid week is the cards' week: spread its delivered orders over its 7 days.
          const mine = current.filter(
            (order) => order.platform === app && order.outletId === outletId,
          );
          const dayIndex = Math.round((Date.parse(day) - Date.parse(week.from)) / 86_400_000);
          const share = (total: number) =>
            Math.floor(total / 7) + (dayIndex === 6 ? total - Math.floor(total / 7) * 7 : 0);
          const orders = share(mine.length);
          const sales = share(mine.reduce((sum, order) => sum + order.valuePaise, 0));
          row[app] = { salesPaise: sales, orders };
          row.salesPaise += sales;
          row.orders += orders;
          point[app].salesPaise += sales;
          point[app].orders += orders;
          continue;
        }
        const orders = Math.round(
          (app === "zomato" ? 29 : 27) * wave * (1 - index * 0.025) * (0.85 + rand() * 0.3),
        );
        const sales = Math.round(orders * (64_000 + rand() * 6_000));
        row[app] = { salesPaise: sales, orders };
        row.salesPaise += sales;
        row.orders += orders;
        point[app].salesPaise += sales;
        point[app].orders += orders;
      }
      point.salesPaise += row.salesPaise;
      point.orders += row.orders;
      if (point.outlets) point.outlets[outletId] = row;
    });
    points.push(point);
  }
  return points;
}

function panelCounts(outletIds: string[], keys: readonly string[], weights: readonly number[]) {
  const byOutlet: Record<string, Record<string, number | null>> = {};
  outletIds.forEach((outletId, index) => {
    const scale = 1 - index * 0.025;
    byOutlet[outletId] = Object.fromEntries(
      keys.map((key, k) => [key, Math.round((weights[k] ?? 0) * scale)]),
    );
  });
  return byOutlet;
}

export function toplineFixture(options: ToplineFixtureOptions = {}): ToplineData {
  const count = Math.max(1, Math.min(25, options.outlets ?? 1));
  const apps = options.platforms?.length
    ? options.platforms
    : (["zomato", "swiggy"] as ToplineApp[]);
  const outlets = Array.from({ length: count }, (_, index) => ({
    id: `fixture-outlet-${index + 1}`,
    name: count === 1 ? "Made-up Kitchen" : `Made-up Kitchen ${index + 1}`,
    area: AREAS[index % AREAS.length],
    platforms: [...apps],
  }));
  const ids = outlets.map((outlet) => outlet.id);
  const perOutlet = 200 / Math.sqrt(count);
  const paid = (app: ToplineApp) => !options.noPaid && !(app === "swiggy" && options.swiggyNotIn);
  const weeks = apps.map((platform) => ({
    platform,
    latestPaidWeek: paid(platform) ? (platform === "zomato" ? ZOMATO_WEEK : SWIGGY_WEEK) : null,
    previousPaidWeek: paid(platform) ? (platform === "zomato" ? ZOMATO_PREV : SWIGGY_PREV) : null,
    pendingWeek:
      platform === "zomato"
        ? { from: "2026-11-23", toInclusive: "2026-11-29" }
        : { from: "2026-11-22", toInclusive: "2026-11-28" },
  }));
  const build = (offset: number) =>
    options.zeroOrders
      ? []
      : apps.flatMap((app, index) =>
          paid(app)
            ? weekOrders(
                ids,
                app,
                7 + index * 101 + offset,
                perOutlet * (offset ? 1.3 : 1),
                Boolean(options.packagingUnset),
              )
            : [],
        );
  let current = build(0);
  const previous = build(1);
  const odd = current.length % 2 === 1;
  if (current.length > 0 && (options.even ? odd : !odd)) current = current.slice(0, -1);
  const paidApps = apps.filter(paid);
  const through = paidApps.length
    ? (paidApps
        .map((app) => (app === "zomato" ? ZOMATO_WEEK : SWIGGY_WEEK).toInclusive)
        .sort()
        .at(-1) ?? null)
    : null;
  return {
    asOf: "2026-12-01",
    lastUpdatedLabel: "Dec 3, 2026",
    outlets,
    apps: weeks,
    current,
    previous: options.zeroOrders ? [] : previous,
    history:
      through && !options.zeroOrders
        ? historyPoints(
            ids,
            paidApps,
            through,
            {
              zomato: weeks.find((week) => week.platform === "zomato")?.latestPaidWeek ?? undefined,
              swiggy: weeks.find((week) => week.platform === "swiggy")?.latestPaidWeek ?? undefined,
            },
            current,
          )
        : [],
    historyThrough: through,
    mealtime: apps.includes("zomato")
      ? {
          platform: "zomato",
          from: "2026-11-25",
          toInclusive: "2026-12-01",
          byOutlet: panelCounts(
            ids,
            [
              "breakfast_orders",
              "lunch_orders",
              "snacks_orders",
              "dinner_orders",
              "late_night_orders",
            ],
            [0, 68, 1, 139, 0],
          ),
        }
      : null,
    billSize: apps.includes("swiggy")
      ? {
          platform: "swiggy",
          from: "2026-11-25",
          toInclusive: "2026-12-01",
          byOutlet: panelCounts(
            ids,
            [
              "orders_band_lt250",
              "orders_band_250_450",
              "orders_band_450_650",
              "orders_band_650_850",
              "orders_band_gt850",
            ],
            [4, 61, 43, 15, 33],
          ),
        }
      : null,
  };
}

export function toplineDataFromSearch(search: string): ToplineData {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params
    .get("platforms")
    ?.split(",")
    .filter((item): item is ToplineApp => item === "zomato" || item === "swiggy");
  return toplineFixture({
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms,
    noPaid: params.get("paid") === "none",
    zeroOrders: params.get("orders") === "zero",
    swiggyNotIn: params.get("swiggy") === "notin",
    packagingUnset: params.get("packaging") === "unset",
    even: params.get("count") === "even",
  });
}
