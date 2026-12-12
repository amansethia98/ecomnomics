/** Read-only platform admin. Nothing here is a login, a token, or a secret. */

import type { DashReading } from "./funnel-gap.js";
import { incomparableFunnelDays } from "./funnel-gap.js";
import { addIsoDays, indiaCivilDate } from "./metric-dates.js";
import { formatCivilDay, formatWeekdayShort } from "./ops/format.js";

export interface AdminOutlet {
  name: string;
  city: string;
  active: boolean;
  zomato: "connected" | "not_connected";
  swiggy: "connected" | "not_connected";
}

export interface AdminRun {
  status: string;
  startedAt: string;
  endedAt: string | null;
  costPaise: number | null;
}

/** One step of a fetch run as the Runs page shows it. */
export interface AdminFetchStep {
  outletName: string | null;
  platform: string;
  dataType: string;
  periodStart: string | null;
  periodEnd: string | null;
  /** fast = direct download, click = clicked through the site, fallback = fast first, then click, none = nothing downloaded. */
  method: string;
  status: string;
  seconds: number | null;
  attempts: number;
  error: string | null;
}

/** One fetch-job run, as the fetch job posted it. Times are UTC ISO strings; the screen shows IST. */
export interface AdminFetchRun {
  restaurant: string;
  runId: string;
  kind: string;
  manual: boolean;
  machine: string | null;
  scheduledFor: string | null;
  startedAt: string;
  endedAt: string | null;
  status: string;
  error: string | null;
  steps: readonly AdminFetchStep[];
}

export interface AdminFetchRunSummary {
  /** Whole seconds from start to end. Null while the run has no end. */
  durationSeconds: number | null;
  ok: number;
  /** Every step of the run, skipped ones included. */
  total: number;
  /** Steps that had nothing to fetch. They are not "not OK": show "ok of (total - skipped) OK". */
  skipped: number;
  fast: number;
  click: number;
  fallback: number;
  /** Steps that did not end ok or skipped. */
  problems: number;
  /** Steps that ended blocked or failed. These are the ones that need a person. */
  broken: number;
  /** Steps whose report is not out yet. Not an error, but not OK either. */
  notYet: number;
}

/**
 * How a finished run reads next to its "n of m OK" figure:
 * ok = every step that was not skipped is OK (green "Done");
 * problems = some step is blocked or failed (amber, or red when every counted step is);
 * waiting = nothing is broken but some report is not out yet.
 */
export type AdminRunOutcome =
  | { kind: "ok" }
  | { kind: "problems"; count: number; allFailed: boolean }
  | { kind: "waiting"; count: number };

export function fetchRunOutcome(summary: AdminFetchRunSummary): AdminRunOutcome {
  const counted = summary.total - summary.skipped;
  if (summary.broken > 0) {
    return { kind: "problems", count: summary.broken, allFailed: summary.broken === counted };
  }
  if (summary.notYet > 0) return { kind: "waiting", count: summary.notYet };
  return { kind: "ok" };
}

export function summarizeFetchRun(
  run: Pick<AdminFetchRun, "startedAt" | "endedAt" | "steps">,
): AdminFetchRunSummary {
  const start = Date.parse(run.startedAt);
  const end = run.endedAt ? Date.parse(run.endedAt) : Number.NaN;
  const count = (method: string) => run.steps.filter((step) => step.method === method).length;
  return {
    durationSeconds:
      Number.isFinite(start) && Number.isFinite(end)
        ? Math.max(0, Math.round((end - start) / 1000))
        : null,
    ok: run.steps.filter((step) => step.status === "ok").length,
    total: run.steps.length,
    skipped: run.steps.filter((step) => step.status === "skipped").length,
    fast: count("fast"),
    click: count("click"),
    fallback: count("fallback"),
    problems: run.steps.filter((step) => step.status !== "ok" && step.status !== "skipped").length,
    broken: run.steps.filter((step) => isBrokenStep(step.status)).length,
    notYet: run.steps.filter((step) => step.status === "not_in_yet").length,
  };
}

function isBrokenStep(status: string): boolean {
  return status === "blocked" || status === "failed";
}

/** A run that still says "running" this long after it started did not finish (crashed or was stopped): the page marks it stale. */
export const STALE_RUN_HOURS = 2;

export function isStaleRun(run: Pick<AdminFetchRun, "status" | "startedAt">, now: Date): boolean {
  if (run.status !== "running") return false;
  const start = Date.parse(run.startedAt);
  return Number.isFinite(start) && now.getTime() - start > STALE_RUN_HOURS * 3_600_000;
}

/** One key per step row, unique inside a run even when two steps share outlet, app, data type and days. */
export function fetchStepKeys(steps: readonly AdminFetchStep[]): string[] {
  const seen = new Map<string, number>();
  return steps.map((step) => {
    const base = [
      step.outletName,
      step.platform,
      step.dataType,
      step.periodStart,
      step.periodEnd,
    ].join("|");
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}#${count}`;
  });
}

export interface AdminRestaurantInput {
  restaurantId: string;
  name: string;
  outlets: readonly AdminOutlet[];
  runs: readonly AdminRun[];
  /** Stored downloads. The newest createdAt is the last-download date. */
  fetches?: readonly AdminFetch[];
  /** Start times of the newest fetch-job runs (restaurant_fetch_runs). */
  fetchRunStarts?: readonly string[];
  /** How many fetch-job runs this restaurant has ever had. Zero until the fetch job posts its first. */
  fetchRunCount?: number;
  /** The newest fetch-job runs with their steps. Platform health reads blocked and failed steps from these. */
  fetchRuns?: ReadonlyArray<
    Pick<AdminFetchRun, "startedAt" | "status" | "steps"> & Partial<Pick<AdminFetchRun, "endedAt">>
  >;
  /** Each app's newest stored daily-report day (the same days the Overview chip shows). Null when the app has none. */
  dailyThrough?: AdminDailyThrough;
  /** The newest stored daily-report day per outlet and app. Null day when nothing is stored. */
  storedDays?: ReadonlyArray<{ outlet: string; platform: string; day: string | null }>;
  reports?: ReadonlyArray<{ kind: string | null; on: string; createdAt?: string | null }>;
}

export interface AdminDailyThrough {
  zomato: string | null;
  swiggy: string | null;
}

/** One outlet on one app whose newest run has a blocked or failed step. */
export interface AdminBlockedApp {
  restaurant: string;
  outlet: string;
  platform: string;
  /** The status of the newest bad step. */
  status: "blocked" | "failed";
  /**
   * The newest stored daily-report day for this outlet and app, or null when nothing is stored.
   * Not taken from the run log: run rows only start on 12 Dec, so they cannot say how long an app has been blocked.
   */
  lastStored: string | null;
}

export interface AdminFetch {
  createdAt: string;
  platform?: string | null;
  status?: string | null;
  runId?: string | null;
  attemptCount?: number | null;
  periodStart?: string | null;
  outletName?: string | null;
  reportKind?: string | null;
}

export interface AdminFailedDownload {
  platform: string;
  outletName: string | null;
  reportKind: string | null;
  date: string;
  queuedForRetry: boolean;
}

/** no_data: no job run is stored for the night the page describes. It is never filled with an older run. */
export type AdminRunState = "in_progress" | "done" | "partial" | "failed" | "paused" | "no_data";

export interface AdminRestaurantRow {
  restaurantId: string;
  name: string;
  paused: boolean;
  outlets: number;
  zomato: "connected" | "not_connected";
  swiggy: "connected" | "not_connected";
  run: AdminRunState;
  /** Civil date of the latest finished run. Null when none has finished. */
  lastDownload: string | null;
  costPaise: number | null;
}

export type AdminRestaurantFilter = "all" | "attention" | "paused";

export function restaurantNeedsAttention(row: AdminRestaurantRow): boolean {
  return (
    row.paused ||
    row.run === "failed" ||
    row.zomato === "not_connected" ||
    row.swiggy === "not_connected"
  );
}

export function filterAdminRestaurants(
  rows: readonly AdminRestaurantRow[],
  query: string,
  filter: AdminRestaurantFilter,
): AdminRestaurantRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (needle && !row.name.toLowerCase().includes(needle)) return false;
    if (filter === "paused") return row.paused;
    if (filter === "attention") return restaurantNeedsAttention(row);
    return true;
  });
}

export interface AdminOwnerView {
  restaurantId: string;
  name: string;
  readOnly: true;
  outlets: AdminOutlet[];
}

export interface AdminPanel {
  health: string;
  needsYou: boolean;
  runs: Array<{
    restaurant: string;
    state: AdminRunState;
    tries?: number | null;
    rows?: number | null;
    minutes?: number | null;
    costPaise?: number | null;
    /** How many outlet × app pairs of this restaurant are blocked or failed in their newest run. */
    blockedApps?: number;
  }>;
  /** Outlet × app pairs whose newest run has a blocked or failed step. Paused restaurants are left out. */
  blockedApps?: AdminBlockedApp[];
  restaurants: AdminRestaurantRow[];
  connections: Array<{
    restaurant: string;
    outlet: string;
    zomato: "connected" | "not_connected";
    swiggy: "connected" | "not_connected";
  }>;
  messages: string;
  /** One line per brief we could read. Empty when the log is not readable. */
  messageRows?: string[];
  /** Stored downloads, not restaurants. */
  downloads?: { ok: number; total: number };
  /** Days in the last week with no stored file for that app. */
  pendingSwiggy?: number;
  pendingZomato?: number;
  /** Set when yesterday has no stored file on either app. */
  pendingNote?: string | null;
  costsPaise: number | null;
  rules: string;
  /** Days a rate cannot be computed, plus payout rows a parser could not read. */
  quality: string[];
  /** Earliest start and latest end of the newest night that has a stored run. */
  night: { startedAt: string; endedAt: string | null } | null;
  /**
   * The run the Health line under the alarm describes: the newest recorded fetch-job run before the alarm's night, with its own
   * start and end. Set only in the alarm state; null when there is no such run (the line is then hidden).
   */
  alarmRun?: { startedAt: string; endedAt: string | null } | null;
  /** Seven civil days ending on the newest stored download or a pending day. Empty when nothing was stored. */
  freshness: Array<{ day: string; downloads: number | null; pending: boolean; none?: boolean }>;
  /** Failed files from last night, named from stored fetch rows only. */
  failedDownloads: AdminFailedDownload[];
  /** Nights that have a stored run, at most fourteen. */
  nights: Array<{ day: string; runs: number; costPaise: number }>;
  /** Days that have a stored cost. Empty when no run recorded one. */
  dailyCosts: Array<{ day: string; costPaise: number }>;
  /** Fetch-job runs newest first, all restaurants, at most 30. Feeds the Runs page. */
  fetchRuns?: AdminFetchRun[];
  /** Set only when the nightly job provably did not start today. See didntStartToday. */
  didntStart?: { day: string } | null;
}

export function ownerViewFromRestaurant(row: {
  restaurantId: string;
  name: string;
  outlets: ReadonlyArray<{
    name: string;
    city: string;
    active: boolean;
    zomato: { resId: string } | null;
    swiggy: { rid: string } | null;
  }>;
}): AdminOwnerView {
  return {
    restaurantId: row.restaurantId,
    name: row.name,
    readOnly: true,
    outlets: row.outlets.map((outlet) => ({
      name: outlet.name,
      city: outlet.city,
      active: outlet.active,
      zomato: outlet.zomato ? "connected" : "not_connected",
      swiggy: outlet.swiggy ? "connected" : "not_connected",
    })),
  };
}

export function panelFromAdminRows(
  rows: ReadonlyArray<{
    restaurantId: string;
    name: string;
    outlets: ReadonlyArray<{
      name: string;
      city: string;
      active: boolean;
      zomato: { resId: string } | null;
      swiggy: { rid: string } | null;
    }>;
    jobRuns: ReadonlyArray<AdminRun>;
    fetchRuns?: ReadonlyArray<Omit<AdminFetchRun, "restaurant">>;
    /** Every fetch-job run this restaurant has ever had. Newer API only; absent counts as 0. */
    fetchRunCount?: number;
    /** Each app's newest stored daily-report day. */
    dailyThrough?: AdminDailyThrough;
    /** The newest stored daily-report day per outlet and app. */
    storedDays?: ReadonlyArray<{ outlet: string; platform: string; day: string | null }>;
    fetches?: ReadonlyArray<AdminFetch>;
    reports?: ReadonlyArray<{ kind: string | null; on: string; createdAt?: string | null }>;
    quality?: readonly string[];
  }>,
  openFindings: number,
  now?: Date,
): AdminPanel {
  const fetchRuns = rows
    .flatMap((row) => (row.fetchRuns ?? []).map((run) => ({ ...run, restaurant: row.name })))
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt))
    .slice(0, 30);
  return {
    ...composeAdminPanel({
      openFindings,
      now,
      quality: rows.flatMap((row) => row.quality ?? []),
      restaurants: rows.map((row) => ({
        restaurantId: row.restaurantId,
        fetches: row.fetches,
        fetchRunStarts: (row.fetchRuns ?? []).map((run) => run.startedAt),
        fetchRunCount: Math.max(row.fetchRunCount ?? 0, (row.fetchRuns ?? []).length),
        fetchRuns: row.fetchRuns ?? [],
        dailyThrough: row.dailyThrough,
        storedDays: row.storedDays,
        reports: row.reports,
        name: row.name,
        outlets: ownerViewFromRestaurant(row).outlets,
        runs: row.jobRuns,
      })),
    }),
    fetchRuns,
  };
}

export function composeAdminPanel(input: {
  restaurants: readonly AdminRestaurantInput[];
  openFindings: number;
  quality?: readonly string[];
  today?: string;
  /** The moment the page is read. Only the "didn't start" alarm uses it (07:00 IST cut-off). */
  now?: Date;
}): AdminPanel {
  const restaurants = [...input.restaurants].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  if (restaurants.length === 0) {
    return {
      health: "Add your first restaurant",
      needsYou: false,
      runs: [],
      restaurants: [],
      connections: [],
      messages: "Message log isn't readable from admin yet.",
      messageRows: [],
      downloads: { ok: 0, total: 0 },
      pendingSwiggy: 0,
      pendingZomato: 0,
      pendingNote: null,
      costsPaise: null,
      rules: rulesLine(input.openFindings),
      quality: [],
      night: null,
      freshness: [],
      failedDownloads: [],
      nights: [],
      dailyCosts: [],
    };
  }
  const runs = restaurants.flatMap((restaurant) => restaurant.runs);
  const fetches = restaurants.flatMap((restaurant) => restaurant.fetches ?? []);
  const now = input.now ?? new Date();
  const today = input.today ?? indiaCivilDate(now);
  const dayOf = (iso: string) => indiaCivilDate(new Date(iso));
  // Every figure below says "last night" or "this month". A job run only counts toward it when it started on
  // that night's IST day or in that IST month. Anything older is left out, so the page shows "—", never an older value.
  const monthOf = (run: AdminRun) => dayOf(run.startedAt).slice(0, 7) === today.slice(0, 7);
  const newestNight = nightlyWindow(fetches) ?? adminNight(runs);
  const newestDay = newestNight ? dayOf(newestNight.startedAt) : null;
  const lastNightDay =
    newestDay != null && (newestDay === today || newestDay === addIsoDays(today, -1))
      ? newestDay
      : null;
  const night = lastNightDay == null ? null : newestNight;
  // The fallback row is built from the same stored downloads, and the same night, as the headline.
  const nightRunId = lastNightDay == null ? null : latestNightlyRunId(fetches);
  const didntStart = didntStartToday({ restaurants, fetches, today, now, dayOf });
  const alarmRun =
    didntStart == null ? null : newestRunBefore(restaurants, fetches, didntStart.day, dayOf);
  const onNight = (run: AdminRun) => lastNightDay != null && dayOf(run.startedAt) === lastNightDay;
  const rows = restaurants.map((restaurant) => ({
    restaurant,
    latest: latestRun(restaurant.runs.filter(onNight)),
  }));
  const active = rows.filter((row) => !paused(row.restaurant));
  const inProgress = active.filter((row) => row.latest != null && row.latest.endedAt == null);
  const finished = active.filter((row) => row.latest != null && row.latest.endedAt != null);
  const failed = active.filter((row) => row.latest?.status === "failed");
  // The headline comes from the same stored downloads, and the same night, as the fallback row and its headline.
  const health =
    nightRunId == null
      ? ""
      : updatedHeadline(
          active.filter((row) =>
            (row.restaurant.fetches ?? []).some(
              (fetch) => fetch.runId === nightRunId && fetch.status === "stored",
            ),
          ).length,
          active.length,
        );
  const costs = active.flatMap((row) =>
    row.restaurant.runs
      .filter(monthOf)
      .flatMap((run) => (run.costPaise == null ? [] : [run.costPaise])),
  );
  const failedDownloads = adminFailedDownloads(restaurants);
  // Health follows the newest run per outlet and app, not the download count: a blocked step needs a person.
  const blockedApps = adminBlockedApps(restaurants);
  const through = dailyThroughByApp(active.map((row) => row.restaurant));
  return {
    health,
    needsYou:
      didntStart != null ||
      blockedApps.length > 0 ||
      inProgress.length > 0 ||
      failed.length > 0 ||
      input.openFindings > 0 ||
      failedDownloads.length > 0,
    runs: rows.map((row) => {
      const own =
        nightRunId == null
          ? []
          : (row.restaurant.fetches ?? []).filter((fetch) => fetch.runId === nightRunId);
      const blocked = blockedApps.filter((app) => app.restaurant === row.restaurant.name).length;
      const stored = paused(row.restaurant) ? ("paused" as const) : downloadState(own);
      return {
        restaurant: row.restaurant.name,
        // Some files stored but an app is blocked: the restaurant is not "Done".
        state: stored === "done" && blocked > 0 ? ("partial" as const) : stored,
        blockedApps: blocked,
        tries: attemptTotal(own),
        rows: storedTotal(own),
        minutes: downloadMinutes(own, night?.startedAt ?? null),
        costPaise: runCost(row.restaurant.runs.filter(onNight)),
      };
    }),
    restaurants: rows.map((row) => ({
      restaurantId: row.restaurant.restaurantId,
      name: row.restaurant.name,
      paused: paused(row.restaurant),
      outlets: row.restaurant.outlets.filter((outlet) => outlet.active).length,
      zomato: platformState(row.restaurant.outlets, "zomato"),
      swiggy: platformState(row.restaurant.outlets, "swiggy"),
      run: runState(row.latest, paused(row.restaurant)),
      lastDownload: lastDownload(row.restaurant.runs, row.restaurant.fetches ?? []),
      costPaise: runCost(row.restaurant.runs.filter(monthOf)),
    })),
    connections: rows.flatMap((row) =>
      row.restaurant.outlets
        .filter((outlet) => outlet.active)
        .map((outlet) => ({
          restaurant: row.restaurant.name,
          outlet: outlet.name,
          zomato: outlet.zomato,
          swiggy: outlet.swiggy,
        })),
    ),
    messages:
      messageRows(restaurants).length > 0
        ? messageRows(restaurants).join("\n")
        : "Message log isn't readable from admin yet.",
    messageRows: messageRows(restaurants),
    downloads:
      // In the alarm state nothing ran last night, so the figure stays a dash as before (#75).
      (didntStart == null ? adminStepTally(active.map((row) => row.restaurant)) : null) ??
      (lastNightDay == null ? undefined : downloadTally(fetches)),
    failedDownloads,
    blockedApps,
    pendingSwiggy: pendingApps(fetches, today, through).swiggy,
    pendingZomato: pendingApps(fetches, today, through).zomato,
    pendingNote: pendingSentence(fetches, today, through),
    costsPaise: costs.length === 0 ? null : costs.reduce((sum, value) => sum + value, 0),
    rules: rulesLine(input.openFindings),
    quality: [...(input.quality ?? [])],
    night,
    didntStart,
    alarmRun,
    freshness:
      didntStart == null
        ? adminFreshness(fetches, today, through)
        : freshnessEndingOn(fetches, didntStart.day),
    nights: adminNights(runs),
    dailyCosts: adminDailyCosts(runs),
  };
}

/** The latest nightly download's first and last stored time. Job runs are not the night. */
export function nightlyWindow(
  fetches: readonly AdminFetch[],
): { startedAt: string; endedAt: string | null } | null {
  const nightly = fetches.filter((row) => row.runId?.startsWith("nightly-"));
  const latest = nightly
    .map((row) => row.runId)
    .sort()
    .at(-1);
  if (!latest) return null;
  const times = nightly
    .filter((row) => row.runId === latest)
    .map((row) => row.createdAt)
    .sort();
  const stamped = nightlyStart(latest);
  const startedAt = stamped ?? times[0];
  if (!startedAt) return null;
  return { startedAt, endedAt: times.at(-1) ?? startedAt };
}

/** `nightly-YYYYMMDD-HHMM` is an India civil clock. Other ids keep the stored time. */
function nightlyStart(runId: string): string | null {
  const match = /^nightly-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(runId);
  if (!match) return null;
  const utc =
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
    ) -
    5.5 * 60 * 60 * 1000;
  return new Date(utc).toISOString();
}

/** Stored files, one per app and report. A restaurant is not a download. */
export function downloadTally(fetches: readonly AdminFetch[]): { ok: number; total: number } {
  const nightly = fetches.filter((row) => row.runId?.startsWith("nightly-"));
  const latest = nightly
    .map((row) => row.runId)
    .sort()
    .at(-1);
  const scoped = latest ? fetches.filter((row) => row.runId === latest) : fetches;
  const counted = scoped.filter((row) => row.status);
  return {
    ok: counted.filter((row) => row.status === "stored").length,
    total: counted.length,
  };
}

/**
 * Yesterday is missing on both apps. With the stored daily reports known (the same days the Overview chip shows) it reads like
 * the chip: "Daily reports till Zomato 10 Dec · Swiggy 1 Dec". Without them it names the missing day: "Sat 21 is pending on both apps".
 */
export function pendingSentence(
  fetches: readonly AdminFetch[],
  today: string,
  through?: AdminDailyThrough,
): string | null {
  const pending = pendingApps(fetches, today, through);
  if (pending.zomato === 0 || pending.swiggy === 0) return null;
  if (through) {
    const part = (name: string, day: string | null) =>
      day ? name + " " + shortCivilDay(day) : name + " none yet";
    return (
      "Daily reports till " +
      part("Zomato", through.zomato) +
      " · " +
      part("Swiggy", through.swiggy)
    );
  }
  const day = addIsoDays(today, -1);
  return `${formatWeekdayShort(day)} ${Number(day.slice(8, 10))} is pending on both apps`;
}

/** "10 Dec", the way the Overview chip writes a day. */
function shortCivilDay(day: string): string {
  return formatCivilDay(day).split(" ").slice(1).join(" ");
}

/**
 * The newest stored daily-report day per app across the active restaurants. A restaurant that lags holds the app back, the same
 * way the Overview chip takes its oldest outlet. Undefined when no restaurant reported its stored days (older API).
 */
function dailyThroughByApp(
  restaurants: readonly AdminRestaurantInput[],
): AdminDailyThrough | undefined {
  const known = restaurants.flatMap((restaurant) =>
    restaurant.dailyThrough ? [restaurant.dailyThrough] : [],
  );
  if (known.length === 0) return undefined;
  const oldest = (app: "zomato" | "swiggy") => {
    const days = known.flatMap((row) => (row[app] ? [row[app] as string] : []));
    return days.length === 0 ? null : days.sort()[0]!;
  };
  return { zomato: oldest("zomato"), swiggy: oldest("swiggy") };
}

/**
 * Yesterday, when the app has no stored daily report for that civil day.
 * With "through" (the newest stored daily-report day per app, what the Overview chip reads) that is the answer: a window
 * that merely started or ended on that day does not count when the report had no row for it. Without it the download log decides.
 */
export function pendingApps(
  fetches: readonly AdminFetch[],
  today: string,
  through?: AdminDailyThrough,
): { zomato: number; swiggy: number } {
  const day = addIsoDays(today, -1);
  if (through) {
    const behind = (app: "zomato" | "swiggy") => {
      const latest = through[app];
      return latest != null && latest >= day ? 0 : 1;
    };
    return { zomato: behind("zomato"), swiggy: behind("swiggy") };
  }
  const missing = (platform: "zomato" | "swiggy") => {
    const stored = fetches.some((row) => {
      if (row.platform !== platform) return false;
      if (row.status != null && row.status !== "stored") return false;
      const covered = row.periodStart ?? indiaCivilDate(new Date(row.createdAt));
      return covered === day;
    });
    return stored ? 0 : 1;
  };
  return { zomato: missing("zomato"), swiggy: missing("swiggy") };
}

function messageRows(restaurants: readonly AdminRestaurantInput[]): string[] {
  const lines = restaurants.flatMap((restaurant) =>
    (restaurant.reports ?? []).map((report) => {
      const kind =
        report.kind === "daily_brief"
          ? "Daily brief"
          : report.kind === "weekly_review"
            ? "Weekly review"
            : "Payout check";
      const day = report.createdAt ? indiaCivilDate(new Date(report.createdAt)) : report.on;
      return `${kind} · ${formatCivilDay(day)} · Sent`;
    }),
  );
  return [...new Set(lines)];
}

function nightFetches(fetches: readonly AdminFetch[]): readonly AdminFetch[] {
  const nightly = fetches.filter((row) => row.runId?.startsWith("nightly-"));
  const latest = nightly
    .map((row) => row.runId)
    .sort()
    .at(-1);
  return latest ? fetches.filter((row) => row.runId === latest) : fetches;
}

/** The newest nightly download run id. All the "last night" download figures use this one id. */
/** "1 restaurant updated", "2 of 3 restaurants updated", "All 3 restaurants updated". */
function updatedHeadline(updated: number, total: number): string {
  if (total === 0) return "";
  if (updated === total)
    return total === 1 ? "1 restaurant updated" : `All ${total} restaurants updated`;
  return `${updated} of ${total} restaurants updated`;
}

function latestNightlyRunId(fetches: readonly AdminFetch[]): string | null {
  return (
    fetches
      .map((row) => row.runId)
      .filter((id): id is string => id?.startsWith("nightly-") === true)
      .sort()
      .at(-1) ?? null
  );
}

/** Result of one restaurant's stored downloads for last night. None stored for that night means no data. */
function downloadState(own: readonly AdminFetch[]): AdminRunState {
  const counted = own.filter((row) => row.status);
  if (counted.length === 0) return "no_data";
  const stored = counted.filter((row) => row.status === "stored").length;
  return stored === counted.length ? "done" : stored === 0 ? "failed" : "partial";
}

/** Whole minutes from the night's start (the headline's "Started") to the restaurant's last stored download. */
function downloadMinutes(own: readonly AdminFetch[], nightStart: string | null): number | null {
  if (nightStart == null || own.length === 0) return null;
  const last = own
    .map((row) => row.createdAt)
    .sort()
    .at(-1);
  if (!last) return null;
  // Whole minutes on the clock the page shows (05:50 to 05:51 is 1 min), not rounded seconds.
  const minutes =
    Math.floor(Date.parse(last) / 60_000) - Math.floor(Date.parse(nightStart) / 60_000);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}

const NIGHTLY_EXPECTED_BY_IST_MINUTES = 7 * 60;

/**
 * "Didn't start": the nightly job provably did not run today. It fires only when all three hold:
 * 1. no fetch-job run row exists for today's night, and it is already 07:00 IST or later;
 * 2. the fetch-job run table has had at least one row ever (so it cannot fire before the job started posting);
 * 3. no stored download row (stored or failed, any status) belongs to today's night: a failed row still proves it started.
 * Job runs are not used: they are agent skill runs and say nothing about the nightly job.
 */
export function didntStartToday(input: {
  restaurants: readonly AdminRestaurantInput[];
  fetches: readonly AdminFetch[];
  today: string;
  now: Date;
  dayOf: (iso: string) => string;
}): { day: string } | null {
  const { restaurants, fetches, today, now, dayOf } = input;
  if (restaurants.every(paused)) return null;
  if (indiaCivilDate(now) !== today) return null;
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < NIGHTLY_EXPECTED_BY_IST_MINUTES) return null;
  const everPosted = restaurants.some((restaurant) => (restaurant.fetchRunCount ?? 0) > 0);
  if (!everPosted) return null;
  const hasRunToday = restaurants.some((restaurant) =>
    (restaurant.fetchRunStarts ?? []).some((startedAt) => dayOf(startedAt) === today),
  );
  if (hasRunToday) return null;
  const hasDownloadToday = fetches.some((row) => {
    const started = row.runId?.startsWith("nightly-") ? nightlyStart(row.runId) : null;
    return dayOf(started ?? row.createdAt) === today;
  });
  if (hasDownloadToday) return null;
  return { day: today };
}

function attemptTotal(fetches: readonly AdminFetch[]): number | null {
  const known = fetches.flatMap((row) => (row.attemptCount == null ? [] : [row.attemptCount]));
  if (known.length === 0) return null;
  return known.reduce((sum, value) => sum + value, 0);
}

function storedTotal(fetches: readonly AdminFetch[]): number | null {
  const counted = fetches.filter((row) => row.status);
  if (counted.length === 0) return null;
  return counted.filter((row) => row.status === "stored").length;
}

function runMinutes(run: AdminRun | null): number | null {
  if (!run?.endedAt) return null;
  const minutes = Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 60_000);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}

/** The newest night's first start and last finish. An open run has no end. */
export function adminNight(
  runs: readonly AdminRun[],
): { startedAt: string; endedAt: string | null } | null {
  const newest = latestRun(runs);
  if (!newest) return null;
  const day = indiaCivilDate(new Date(newest.startedAt));
  const same = runs.filter((run) => indiaCivilDate(new Date(run.startedAt)) === day);
  const startedAt = same.map((run) => run.startedAt).sort()[0] ?? newest.startedAt;
  if (same.some((run) => run.endedAt == null)) return { startedAt, endedAt: null };
  const endedAt =
    same
      .map((run) => run.endedAt ?? "")
      .sort()
      .at(-1) ?? null;
  return { startedAt, endedAt };
}

/** Failed files from the latest night. A later stored row for the same window, or an open run, means a retry is queued. */
export function adminFailedDownloads(
  restaurants: readonly AdminRestaurantInput[],
): AdminFailedDownload[] {
  const rows: AdminFailedDownload[] = [];
  for (const restaurant of restaurants) {
    const fetches = restaurant.fetches ?? [];
    const night = nightFetches(fetches);
    const latest = latestRun(restaurant.runs);
    const nightOpen = latest != null && latest.endedAt == null;
    for (const row of night) {
      if (!row.status || row.status === "stored") continue;
      const date = row.periodStart || indiaCivilDate(new Date(row.createdAt));
      const later = fetches.some((other) => {
        if (other.createdAt === row.createdAt && other.platform === row.platform) return false;
        if ((other.platform ?? "") !== (row.platform ?? "")) return false;
        if ((other.outletName ?? "") !== (row.outletName ?? "")) return false;
        const otherDate = other.periodStart ?? indiaCivilDate(new Date(other.createdAt));
        return otherDate === date && Date.parse(other.createdAt) > Date.parse(row.createdAt);
      });
      rows.push({
        platform: row.platform ?? "",
        outletName: row.outletName ?? null,
        reportKind: row.reportKind ?? null,
        date,
        queuedForRetry: nightOpen || later,
      });
    }
  }
  return rows;
}

export function describeFailedDownload(row: AdminFailedDownload): string {
  const app =
    row.platform === "zomato" ? "Zomato" : row.platform === "swiggy" ? "Swiggy" : row.platform;
  const report = row.reportKind ? row.reportKind.replaceAll("_", " ") : null;
  const parts = [app, row.outletName, report, formatCivilDay(row.date)].filter(
    (part): part is string => Boolean(part),
  );
  const retry = row.queuedForRetry ? "queued for retry" : "not queued for retry";
  return `${parts.join(" · ")}, ${retry}`;
}

/** Newest run first. A run counts for a unit when one of its steps is ok, blocked or failed for it; dry runs and runs with only skipped or not-out-yet steps say nothing. */
function runsNewestFirst(restaurant: AdminRestaurantInput) {
  return [...(restaurant.fetchRuns ?? [])]
    .filter((run) => run.status !== "dry_run")
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
}

/**
 * Outlet × app pairs that need a person: the newest run that says something about the pair has a blocked or failed step.
 * "lastStored" is the newest stored daily-report day for that outlet and app (null when none is stored or the API sends none).
 * Any outlet name works, and paused restaurants are left out, the same as the "Didn't start" alarm.
 */
export function adminBlockedApps(restaurants: readonly AdminRestaurantInput[]): AdminBlockedApp[] {
  const out: AdminBlockedApp[] = [];
  const ownerOf = (step: AdminFetchStep) =>
    (step.outletName ?? "Unnamed outlet") + "|" + step.platform;
  for (const restaurant of restaurants) {
    if (paused(restaurant)) continue;
    const runs = runsNewestFirst(restaurant);
    const pairs = new Map<string, { outlet: string; platform: string }>();
    for (const run of runs) {
      for (const step of run.steps) {
        pairs.set(ownerOf(step), {
          outlet: step.outletName ?? "Unnamed outlet",
          platform: step.platform,
        });
      }
    }
    for (const [key, pair] of pairs) {
      let newest: "blocked" | "failed" | null = null;
      for (const run of runs) {
        const steps = run.steps.filter((step) => ownerOf(step) === key);
        const bad = steps.filter((step) => isBrokenStep(step.status));
        if (bad.length === 0 && !steps.some((step) => step.status === "ok")) continue;
        if (bad.length > 0)
          newest = bad.some((step) => step.status === "failed") ? "failed" : "blocked";
        break;
      }
      if (newest != null) {
        const stored = (restaurant.storedDays ?? []).find(
          (row) => row.outlet === pair.outlet && row.platform === pair.platform,
        );
        out.push({
          restaurant: restaurant.name,
          outlet: pair.outlet,
          platform: pair.platform,
          status: newest,
          lastStored: stored?.day ?? null,
        });
      }
    }
  }
  return out.sort(
    (left, right) =>
      left.restaurant.localeCompare(right.restaurant) ||
      left.outlet.localeCompare(right.outlet) ||
      left.platform.localeCompare(right.platform),
  );
}

/**
 * "Downloads OK" counted the way the Runs page counts "N of M OK": one unit per outlet × app × data type, taking each unit's
 * newest step that says something (ok, blocked, failed or not out yet). A blocked or failed step is not OK, so a blocked app
 * cannot hide behind stored files. Null when no fetch run is recorded (the older download log then decides).
 */
export function adminStepTally(
  restaurants: readonly AdminRestaurantInput[],
): { ok: number; total: number } | null {
  let ok = 0;
  let total = 0;
  let any = false;
  for (const restaurant of restaurants) {
    if (paused(restaurant)) continue;
    const runs = runsNewestFirst(restaurant);
    if (runs.length > 0) any = true;
    const seen = new Set<string>();
    for (const run of runs) {
      for (const step of run.steps) {
        const unit = [step.outletName ?? "Unnamed outlet", step.platform, step.dataType].join("|");
        if (seen.has(unit)) continue;
        if (step.status === "skipped") continue;
        seen.add(unit);
        total += 1;
        if (step.status === "ok") ok += 1;
      }
    }
  }
  return any ? { ok, total } : null;
}

/**
 * The newest run before the alarm's day: the newest recorded fetch-job run (not a dry run) that started before that day, else the
 * newest nightly download window before it. Null when nothing ran before.
 */
function newestRunBefore(
  restaurants: readonly AdminRestaurantInput[],
  fetches: readonly AdminFetch[],
  day: string,
  dayOf: (iso: string) => string,
): { startedAt: string; endedAt: string | null } | null {
  const runs = restaurants
    .flatMap((restaurant) => [...(restaurant.fetchRuns ?? [])])
    .filter((run) => run.status !== "dry_run" && dayOf(run.startedAt) < day)
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  const newest = runs[0];
  if (newest) return { startedAt: newest.startedAt, endedAt: newest.endedAt ?? null };
  const older = fetches.filter((row) => {
    const started = row.runId?.startsWith("nightly-") ? nightlyStart(row.runId) : null;
    return dayOf(started ?? row.createdAt) < day;
  });
  const window = nightlyWindow(older);
  return window && dayOf(window.startedAt) < day ? window : null;
}

/** Seven days ending on the newest stored download, or on today when yesterday is still pending. */
export function adminFreshness(
  fetches: readonly AdminFetch[],
  today: string,
  through?: AdminDailyThrough,
): Array<{ day: string; downloads: number | null; pending: boolean }> {
  const counts = new Map<string, number>();
  for (const row of fetches) {
    const day = indiaCivilDate(new Date(row.createdAt));
    if (day.length !== 10) continue;
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const pending = pendingApps(fetches, today, through);
  const pendingDay = pending.zomato > 0 || pending.swiggy > 0 ? addIsoDays(today, -1) : null;
  const newest = [...counts.keys()].sort().at(-1);
  const end = [newest, pendingDay]
    .filter((day): day is string => Boolean(day))
    .sort()
    .at(-1);
  if (!end) return [];
  const days: Array<{ day: string; downloads: number | null; pending: boolean }> = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = addIsoDays(end, -offset);
    const downloads = counts.get(day) ?? null;
    days.push({ day, downloads, pending: day === pendingDay });
  }
  return days;
}

/** The alarm is about a night with no download, so the strip ends on that night and marks it "none". */
function freshnessEndingOn(
  fetches: readonly AdminFetch[],
  day: string,
): Array<{ day: string; downloads: number | null; pending: boolean; none?: boolean }> {
  const counts = new Map<string, number>();
  for (const row of fetches) {
    const d = indiaCivilDate(new Date(row.createdAt));
    if (d.length === 10) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const days: Array<{ day: string; downloads: number | null; pending: boolean; none?: boolean }> =
    [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = addIsoDays(day, -offset);
    days.push({ day: d, downloads: counts.get(d) ?? null, pending: false });
  }
  days[6] = { day, downloads: null, pending: false, none: true };
  return days;
}

/** Stored nights, oldest first, capped at fourteen. A night with no run is left out. */
export function adminNights(
  runs: readonly AdminRun[],
): Array<{ day: string; runs: number; costPaise: number }> {
  const byDay = new Map<string, { runs: number; costPaise: number }>();
  for (const run of runs) {
    const day = indiaCivilDate(new Date(run.startedAt));
    const current = byDay.get(day) ?? { runs: 0, costPaise: 0 };
    current.runs += 1;
    current.costPaise += run.costPaise ?? 0;
    byDay.set(day, current);
  }
  return [...byDay.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .slice(-14)
    .map(([day, row]) => ({ day, runs: row.runs, costPaise: row.costPaise }));
}

/** Seven days ending on the newest cost, including days that recorded nothing. */
export function adminDailyCosts(
  runs: readonly AdminRun[],
): Array<{ day: string; costPaise: number }> {
  const byDay = new Map<string, number>();
  for (const run of runs) {
    if (run.costPaise == null) continue;
    const day = indiaCivilDate(new Date(run.startedAt));
    byDay.set(day, (byDay.get(day) ?? 0) + run.costPaise);
  }
  const end = [...byDay.keys()].sort().at(-1);
  if (!end) return [];
  const days: Array<{ day: string; costPaise: number }> = [];
  for (let cursor = addIsoDays(end, -6); cursor <= end; cursor = addIsoDays(cursor, 1)) {
    days.push({ day: cursor, costPaise: byDay.get(cursor) ?? 0 });
  }
  return days;
}

function rulesLine(openFindings: number): string {
  return openFindings === 0 ? "No rule placeholders left." : `${openFindings} need a person`;
}

function platformState(
  outlets: readonly AdminOutlet[],
  platform: "zomato" | "swiggy",
): "connected" | "not_connected" {
  return outlets.some((outlet) => outlet.active && outlet[platform] === "connected")
    ? "connected"
    : "not_connected";
}

function lastDownload(runs: readonly AdminRun[], fetches: readonly AdminFetch[]): string | null {
  const fetched = fetches
    .map((row) => indiaCivilDate(new Date(row.createdAt)))
    .filter((day) => day.length === 10)
    .sort();
  const newestFetch = fetched[fetched.length - 1];
  if (newestFetch) return newestFetch;
  const finished = [...runs]
    .filter((run) => run.endedAt != null)
    .sort((left, right) => (right.endedAt ?? "").localeCompare(left.endedAt ?? ""));
  const ended = finished[0]?.endedAt;
  return ended ? indiaCivilDate(new Date(ended)) : null;
}

function runCost(runs: readonly AdminRun[]): number | null {
  const known = runs.flatMap((run) => (run.costPaise == null ? [] : [run.costPaise]));
  if (known.length === 0) return null;
  return known.reduce((sum, value) => sum + value, 0);
}

function paused(restaurant: AdminRestaurantInput): boolean {
  return restaurant.outlets.length > 0 && restaurant.outlets.every((outlet) => !outlet.active);
}

function latestRun(runs: readonly AdminRun[]): AdminRun | null {
  return [...runs].sort((left, right) => right.startedAt.localeCompare(left.startedAt))[0] ?? null;
}

/** Funnel days that are not a rate, plus payout rows whose mark could not be read. */
/** A funnel day that cannot be a rate, with the stored cart and order counts. */
export function funnelGapLines(readings: readonly DashReading[]): string[] {
  return incomparableFunnelDays(readings).map((day) => {
    const carts = readings.find(
      (row) => row.from === day && row.key === "cart_builds" && row.state === "ok",
    );
    const orders = readings.find(
      (row) =>
        row.from === day &&
        row.platform === carts?.platform &&
        (row.key === "placed_orders" || row.key === "swiggy_funnel_orders") &&
        row.state === "ok",
    );
    const name = carts?.platform === "swiggy" ? "Swiggy" : "Zomato";
    if (carts?.value == null || orders?.value == null) {
      return `Carts and orders do not match on ${day}`;
    }
    return `${name} ${formatCivilDay(day)}: ${carts.value} carts → ${orders.value} orders`;
  });
}

export function adminQualityNotes(input: {
  readings: readonly DashReading[];
  badPayouts: readonly { platform: string; mark: string }[];
}): string[] {
  const notes = incomparableFunnelDays(input.readings).map(
    (day) => `Carts and orders do not match on ${day}`,
  );
  for (const payout of input.badPayouts) {
    notes.push(`${payout.platform} payout mark ${payout.mark} could not be read`);
  }
  return notes;
}

function runState(run: AdminRun | null, isPaused: boolean): AdminRunState {
  if (isPaused) return "paused";
  if (!run) return "no_data";
  if (run.endedAt == null) return "in_progress";
  if (run.status === "failed") return "failed";
  return "done";
}
