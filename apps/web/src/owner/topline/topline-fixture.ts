/**
 * Made-up Topline rows for the dev page and the owner page's dev fallback. The rows go through
 * the same `assembleTopline` the API uses, so the date picker, comparison and settled gate
 * behave exactly like the live page. No real restaurant data.
 */
import { addIsoDays } from "@rakazo/contracts";
import type {
  ToplineAssembleInput,
  ToplineCycleRow,
  ToplineOrderRow,
} from "@rakazo/db/topline-assemble";

type App = "zomato" | "swiggy";
type Input = Omit<ToplineAssembleInput, "request" | "selectedOutletIds">;

export type ToplineFixtureOptions = {
  outlets?: number;
  platforms?: readonly App[];
  /** partial (default): Zomato settled to 29 Nov, Swiggy to 21 Nov. full: settled to asOf. none: no payout files. */
  settled?: "partial" | "full" | "none";
  /** false: payout rows carry no packaging yet. */
  packaging?: boolean;
};

export const TOPLINE_FIXTURE_TODAY = "2026-12-03";
const FIRST_DAY = "2026-04-01";
const ORDERS_FROM = "2026-05-25";
const LATEST: Record<App, string> = { zomato: "2026-12-02", swiggy: "2026-12-01" };
// Zomato payout weeks run Monday–Sunday, Swiggy's Sunday–Saturday.
const FIRST_WEEK: Record<App, string> = { zomato: "2026-03-30", swiggy: "2026-03-29" };
const SETTLED_TO: Record<App, string> = { zomato: "2026-11-29", swiggy: "2026-11-21" };
const NAMES = ["Alpha Road", "Beta Market", "Gamma Lane", "Delta Square", "Echo Street"];
const MEAL_SPLIT = [0.06, 0.34, 0.14, 0.38, 0.08];
const BANDS = [25_000, 45_000, 65_000, 85_000];

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function dayNumber(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

function days(from: string, toInclusive: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= toInclusive; day = addIsoDays(day, 1)) out.push(day);
  return out;
}

export function toplineFixtureInput(options: ToplineFixtureOptions = {}): Input {
  const count = Math.max(1, Math.min(25, Math.floor(options.outlets ?? 1)));
  const apps: App[] = options.platforms?.length ? [...options.platforms] : ["zomato", "swiggy"];
  const settled = options.settled ?? "partial";
  const packaging = options.packaging ?? true;
  const outlets = Array.from({ length: count }, (_, index) => ({
    id: `fixture-outlet-${index + 1}`,
    name: NAMES[index] ?? `Branch ${String(index + 1).padStart(2, "0")}`,
    area: null,
    linked: apps,
  }));
  const spans: Array<Input["spans"][number]> = [];
  const facts: Array<Input["facts"][number]> = [];
  const cycles: ToplineCycleRow[] = [];
  const orders: ToplineOrderRow[] = [];
  outlets.forEach((outlet, outletIndex) => {
    const size = 1 + ((outletIndex * 37) % 5) / 10 - 0.2;
    for (const app of apps) {
      spans.push({ outletId: outlet.id, platform: app, first: FIRST_DAY, latest: LATEST[app] });
      for (const date of days(FIRST_DAY, LATEST[app])) {
        const n0 = dayNumber(date);
        const random = rng(n0 * 97 + outletIndex * 7_919 + (app === "zomato" ? 1 : 2));
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
        const weekend = weekday === 0 || weekday === 6 ? 1.25 : weekday === 5 ? 1.1 : 1;
        const trend = 1 + (n0 - dayNumber(FIRST_DAY)) / 900;
        const base = app === "zomato" ? 36 : 28;
        const n = Math.max(4, Math.round(base * size * weekend * trend * (0.85 + random() * 0.3)));
        const values: number[] = [];
        for (let i = 0; i < n; i++) {
          const mean = app === "zomato" ? 41_000 : 37_000;
          const spread = -Math.log(1 - random() * 0.98) * 0.45 + 0.62;
          values.push(Math.round((mean * spread) / 100) * 100);
        }
        const gross = values.reduce((total, value) => total + value, 0);
        const discount = Math.round(gross * 0.072);
        const net = Math.round(gross * 0.921);
        const add = (key: string, value: number) =>
          facts.push({ outletId: outlet.id, platform: app, key, date, value });
        add(app === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise", net);
        add("discount_paise", discount);
        add("delivered_orders", n);
        add("ad_spend_paise", Math.round(gross * 0.04));
        if (app === "zomato") {
          let left = n;
          const keys = [
            "breakfast_orders",
            "lunch_orders",
            "snacks_orders",
            "dinner_orders",
            "late_night_orders",
          ];
          keys.forEach((key, index) => {
            const part =
              index === keys.length - 1 ? left : Math.round(n * (MEAL_SPLIT[index] ?? 0));
            left -= part;
            add(key, Math.max(0, part));
          });
        } else {
          const bands = [0, 0, 0, 0, 0];
          for (const value of values) {
            const index = BANDS.findIndex((edge) => value < edge);
            const slot = index === -1 ? 4 : index;
            bands[slot] = (bands[slot] ?? 0) + 1;
          }
          [
            "orders_band_lt250",
            "orders_band_250_450",
            "orders_band_450_650",
            "orders_band_650_850",
            "orders_band_gt850",
          ].forEach((key, index) => {
            add(key, bands[index] ?? 0);
          });
        }
        if (date >= ORDERS_FROM) {
          for (const value of values) {
            const pack = Math.round((value * 0.045) / 100) * 100;
            orders.push({
              outletId: outlet.id,
              platform: app,
              date,
              valuePaise: value,
              itemTotalPaise: packaging ? value - pack : null,
              packagingPaise: packaging ? pack : null,
            });
          }
        }
      }
      if (settled === "none") continue;
      const settledTo = settled === "full" ? addIsoDays(LATEST[app], 7) : SETTLED_TO[app];
      for (let from = FIRST_WEEK[app]; from <= settledTo; from = addIsoDays(from, 7)) {
        const toInclusive = addIsoDays(from, 6);
        const rows = toInclusive <= settledTo ? 1 : 0;
        cycles.push({ outletId: outlet.id, platform: app, from, toInclusive, rows });
      }
    }
  });
  return { today: TOPLINE_FIXTURE_TODAY, outlets, spans, facts, cycles, orders };
}

export function toplineFixtureOptionsFromSearch(search: string): ToplineFixtureOptions {
  const params = new URLSearchParams(search);
  const outlets = Number(params.get("outlets") ?? "1");
  const platforms = params.get("platforms");
  const settled = params.get("settled");
  return {
    outlets: Number.isFinite(outlets) && outlets > 0 ? outlets : 1,
    platforms: platforms
      ? (platforms.split(",").filter((item) => item === "zomato" || item === "swiggy") as App[])
      : undefined,
    settled: settled === "full" || settled === "none" ? settled : "partial",
    packaging: params.get("packaging") !== "off",
  };
}
