import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { AdminPanel, AdminRestaurantFilter } from "@rakazo/contracts";
import {
  describeFailedDownload,
  filterAdminRestaurants,
  formatCivilDay,
  formatIstClock,
  formatRupees,
  indiaCivilDate,
  panelFromAdminRows,
} from "@rakazo/contracts";
import { Activity, IndianRupee, Link2, Mail, Moon, Shield, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AdminRunsSection } from "./admin-runs";
import "./owner.css";

const SECTIONS = [
  "health",
  "restaurants",
  "runs",
  "connections",
  "messages",
  "costs",
  "rules",
] as const;

type AdminSection = (typeof SECTIONS)[number];

export function AdminAccessDenied() {
  const { t } = useLingui();
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="owner-panel p-6">
        <p className="text-label text-muted-foreground">{t`Admin`}</p>
        <h1 className="owner-title mt-1">{t`You don't have admin access`}</h1>
        <a className="mt-4 inline-block text-body-sm text-primary" href="/restaurants">
          {t`Back to the owner app`}
        </a>
        <p className="mt-2 text-body-sm text-muted-foreground">
          {t`Admin access · never shows passwords`}
        </p>
      </div>
    </div>
  );
}

export function AdminPanelScreen({
  panel,
  onView,
}: {
  panel: AdminPanel;
  onView: (restaurantId: string) => void;
}) {
  const { t } = useLingui();
  const [section, setSection] = useState<AdminSection>("health");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AdminRestaurantFilter>("all");
  const labels: Record<AdminSection, string> = {
    health: t`Platform health`,
    restaurants: t`Restaurants`,
    runs: t`Runs`,
    connections: t`Logins & connections`,
    messages: t`Messages sent`,
    costs: t`Costs & usage`,
    rules: t`Rules & data quality`,
  };
  const stateLabel = {
    in_progress: t`In progress`,
    done: t`Done`,
    partial: t`Some failed`,
    no_data: "—",
    failed: t`Failed`,
    paused: t`Paused`,
  };
  const rows = filterAdminRestaurants(panel.restaurants, query, filter);
  // A dash is never a zero. It says why there is nothing to show (hover, screen reader, and a visible note on phones).
  const costWhy = t`AI cost isn't sent to the app yet`;
  const appName = (platform: string) =>
    platform === "zomato" ? t`Zomato` : platform === "swiggy" ? t`Swiggy` : platform;
  // "outlet 1 · Swiggy blocked · no new data since 1 Dec", from the newest stored day of that outlet and app.
  // With no stored day the line is just "outlet 1 · Swiggy blocked".
  // The run the dated line describes in the alarm state. A panel from an older API has no alarmRun, so it falls back to night.
  const alarmRun = panel.alarmRun === undefined ? panel.night : panel.alarmRun;
  const blockedLine = (app: NonNullable<AdminPanel["blockedApps"]>[number]) => {
    const what =
      app.status === "failed"
        ? t`${app.outlet} · ${appName(app.platform)} failed`
        : t`${app.outlet} · ${appName(app.platform)} blocked`;
    if (!app.lastStored) return what;
    const day = formatCivilDay(app.lastStored).split(" ").slice(1).join(" ");
    return t`${what} · no new data since ${day}`;
  };
  const noRunWhy = t`No run is recorded for last night`;
  // The older-summary row and its headline both come from the stored downloads of the same night.
  const noDownloadWhy = t`No download is stored for last night`;
  const stateNode = (state: AdminPanel["runs"][number]["state"]) =>
    state === "no_data" ? <Dash why={noDownloadWhy} /> : stateLabel[state];
  const downloadCell = (
    value: string | number | null,
    state: AdminPanel["runs"][number]["state"],
  ) => (value != null ? value : state === "no_data" ? <Dash why={noDownloadWhy} /> : "—");
  const costNode = (paise: number | null) =>
    paise == null ? <Dash why={costWhy} /> : adminRupees(paise);
  const filters: Array<[AdminRestaurantFilter, string]> = [
    ["all", t`All (${panel.restaurants.length})`],
    [
      "attention",
      t`Needs attention (${filterAdminRestaurants(panel.restaurants, "", "attention").length})`,
    ],
    ["paused", t`Paused (${panel.restaurants.filter((row) => row.paused).length})`],
  ];
  return (
    <div
      className="flex min-h-screen min-w-0 max-w-full flex-col overflow-x-clip md:flex-row"
      data-testid="admin-page"
    >
      <nav className="flex w-full min-w-0 flex-row flex-wrap gap-1 border-b border-border bg-card px-3 py-3 md:w-56 md:shrink-0 md:flex-col md:border-r md:border-b-0 md:py-6">
        <p className="w-full px-2 py-2 text-body font-medium">{t`Ecomnomics · Admin`}</p>
        {SECTIONS.map((id) => (
          <button
            key={id}
            type="button"
            aria-current={section === id ? "page" : undefined}
            className={
              section === id
                ? "flex max-w-full items-center gap-2 rounded-lg bg-muted px-2 py-2 text-left text-body-sm"
                : "flex max-w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-body-sm text-muted-foreground"
            }
            onClick={() => setSection(id)}
          >
            <SectionIcon id={id} />
            {labels[id]}
          </button>
        ))}
        <p className="w-full px-2 text-body-sm text-muted-foreground md:mt-auto">
          {t`Admin access · never shows passwords`}
        </p>
      </nav>
      <main className="min-w-0 max-w-full flex-1 px-4 py-6 md:px-6">
        {section === "runs" ? null : (
          <p className="text-label text-muted-foreground">{labels[section]}</p>
        )}
        {section === "health" ? (
          <section className="mt-4 flex flex-col gap-6">
            {panel.didntStart ? <DidntStart day={panel.didntStart.day} /> : null}
            {!panel.didntStart && (panel.blockedApps ?? []).length > 0 ? (
              <h2 className="text-heading1 font-semibold" data-testid="admin-health-headline">
                {t`${plural((panel.blockedApps ?? []).length, { one: "# app needs you", other: "# apps need you" })}`}
              </h2>
            ) : null}
            {!panel.didntStart &&
            (panel.blockedApps ?? []).length === 0 &&
            panel.health !== "" &&
            panel.health !== "—" ? (
              <h2 className="text-heading1 font-semibold" data-testid="admin-health-headline">
                {panel.health}
              </h2>
            ) : null}
            {panel.didntStart ? (
              alarmRun ? (
                <p className="text-body-sm text-muted-foreground" data-testid="admin-run-line">
                  {`${formatCivilDay(indiaCivilDate(new Date(alarmRun.startedAt)))} run`}
                  {" · "}
                  {formatIstClock(new Date(alarmRun.startedAt))}
                  {" – "}
                  {alarmRun.endedAt ? formatIstClock(new Date(alarmRun.endedAt)) : t`Still running`}
                  {" · "}
                  {panel.restaurants.length === 1
                    ? t`1 restaurant`
                    : t`${panel.restaurants.length} restaurants`}
                </p>
              ) : null
            ) : (
              <p className="text-body-sm text-muted-foreground">
                {runLineLabel(panel)}
                {panel.night ? (
                  <>
                    {" · "}
                    {formatIstClock(new Date(panel.night.startedAt))}
                    {" – "}
                    {panel.night.endedAt
                      ? formatIstClock(new Date(panel.night.endedAt))
                      : t`Still running`}
                  </>
                ) : null}
                {" · "}
                {panel.restaurants.length === 1
                  ? t`1 restaurant`
                  : t`${panel.restaurants.length} restaurants`}
              </p>
            )}
            {panel.freshness.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">{t`No downloads in this view.`}</p>
            ) : (
              <div>
                <p className="text-label text-muted-foreground">{t`Downloads`}</p>
                <ol className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {panel.freshness.map((day) => {
                    const label = day.none
                      ? t`none`
                      : day.pending && !day.downloads
                        ? t`pending`
                        : day.downloads == null
                          ? "—"
                          : String(day.downloads);
                    return (
                      <li key={day.day} className="min-w-0 break-words text-center text-body-sm">
                        <span className="block text-muted-foreground">
                          {formatCivilDay(day.day)}
                        </span>
                        <span className={day.downloads ? "font-medium" : "text-muted-foreground"}>
                          {label}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat
                label={t`Downloads OK`}
                value={
                  panel.downloads && panel.downloads.total > 0 ? (
                    `${panel.downloads.ok}/${panel.downloads.total}`
                  ) : panel.runs.some((run) => run.state !== "no_data") ? (
                    `${panel.runs.filter((run) => run.state === "done").length}/${panel.runs.filter((run) => run.state !== "no_data").length}`
                  ) : (
                    <Dash why={noDownloadWhy} />
                  )
                }
              />
              <Stat label={t`Briefs sent`} value="—" />
              <Stat
                nowrap
                // The nowrap "Daily reports till …" line is wider than one 1280 column, so Pending takes
                // two columns there and Cost this month moves to the next row. Phone stays one column.
                wide
                label={panel.pendingNote ? t`Pending` : t`Swiggy pending`}
                value={
                  panel.pendingNote ??
                  String(
                    panel.pendingSwiggy ??
                      panel.connections.filter((row) => row.swiggy === "not_connected").length,
                  )
                }
              />
              <Stat label={t`Cost this month`} value={costNode(panel.costsPaise)} />
            </div>
            {panel.needsYou ? (
              <section className="owner-panel p-4">
                <h3 className="text-label text-muted-foreground">{t`Needs a person`}</h3>
                <ul>
                  {(panel.blockedApps ?? []).map((app) => (
                    <li
                      key={`${app.restaurant}|${app.outlet}|${app.platform}`}
                      className="border-t border-border py-2"
                      data-testid="admin-blocked-app"
                    >
                      {blockedLine(app)}
                    </li>
                  ))}
                  {panel.failedDownloads.map((row) => (
                    <li key={describeFailedDownload(row)} className="border-t border-border py-2">
                      {describeFailedDownload(row)}
                    </li>
                  ))}
                  {panel.runs
                    .filter(
                      (run) => run.state !== "done" && run.state !== "no_data" && !run.blockedApps,
                    )
                    .map((run) => (
                      <li key={run.restaurant} className="border-t border-border py-2">
                        {run.restaurant} · {stateLabel[run.state]}
                      </li>
                    ))}
                </ul>
              </section>
            ) : (
              <p className="owner-pill owner-pill-good w-fit">{t`Nothing needs you`}</p>
            )}
            <ul>
              {panel.runs.map((run) => (
                <li
                  key={run.restaurant}
                  className="flex justify-between border-t border-border py-2"
                >
                  <span>{run.restaurant}</span>
                  <span>{stateNode(run.state)}</span>
                </li>
              ))}
            </ul>
            <DashNote
              items={[
                ...(panel.runs.some((run) => run.state === "no_data") ? [noDownloadWhy] : []),
                ...(panel.costsPaise == null ? [costWhy] : []),
              ]}
            />
          </section>
        ) : null}
        {section === "restaurants" ? (
          <section className="mt-4 flex flex-col gap-4">
            <h2 className="owner-title">
              {panel.restaurants.length === 1
                ? t`1 restaurant`
                : t`${panel.restaurants.length} restaurants`}
              {" · "}
              {panel.connections.length === 1
                ? t`1 outlet`
                : t`${panel.connections.length} outlets`}
            </h2>
            <input
              type="search"
              aria-label={t`Search restaurants`}
              placeholder={t`Search restaurants`}
              className="h-9 max-w-sm rounded-lg border border-border bg-background px-2"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {filters.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  className={
                    filter === id ? "owner-pill bg-primary text-primary-foreground" : "owner-pill"
                  }
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {panel.restaurants.length === 0 ? <p>{t`Add your first restaurant`}</p> : null}
            {panel.restaurants.length > 0 && rows.length === 0 ? (
              <p>{t`No restaurants match.`}</p>
            ) : null}
            <table className="block w-full min-w-0 text-body-sm md:table">
              <thead>
                <tr className="text-left text-label text-muted-foreground">
                  <th className="py-2 font-medium">{t`Restaurant`}</th>
                  <th className="py-2 font-medium">{t`Connections`}</th>
                  <th className="py-2 font-medium">{t`Last download`}</th>
                  <th className="py-2 font-medium">{t`Cost`}</th>
                  <th className="py-2 font-medium">{t`Questions`}</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.restaurantId} className="border-t border-border">
                    <td className="py-3" data-label={t`Restaurant`}>
                      <span className="font-medium">{row.name}</span>
                      <span className="block text-muted-foreground">
                        {row.outlets === 1 ? t`1 outlet` : t`${row.outlets} outlets`}
                        {row.paused ? ` · ${t`Paused`}` : ""}
                      </span>
                    </td>
                    <td className="py-3" data-label={t`Connections`}>
                      {row.zomato === "connected" ? t`Zomato OK` : "—"}
                      {" · "}
                      {row.swiggy === "connected" ? t`Swiggy OK` : "—"}
                    </td>
                    <td className="py-3" data-label={t`Last download`}>
                      {row.lastDownload ? formatCivilDay(row.lastDownload) : "—"}
                    </td>
                    <td className="py-3" data-label={t`Cost`}>
                      {costNode(row.costPaise)}
                    </td>
                    <td className="py-3" data-label={t`Questions`}>
                      —
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        className="rounded-lg border border-border px-3 py-1"
                        onClick={() => onView(row.restaurantId)}
                      >
                        {t`View as owner`}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <DashNote items={rows.some((row) => row.costPaise == null) ? [costWhy] : []} />
          </section>
        ) : null}
        {section === "runs" && panel.didntStart ? (
          <div className="mt-4">
            <DidntStart day={panel.didntStart.day} />
          </div>
        ) : null}
        {section === "runs" ? <AdminRunsSection runs={panel.fetchRuns ?? []} /> : null}
        {section === "runs" &&
        (panel.fetchRuns ?? []).length === 0 &&
        (panel.runs.length > 0 || panel.freshness.length > 0 || panel.nights.length > 0) ? (
          <section className="mt-6" data-testid="admin-runs-fallback">
            <p className="text-label text-muted-foreground">{t`Older nightly summary`}</p>
            <p className="mt-1 text-body-sm text-muted-foreground">
              {t`No run has been recorded in the new log yet, so this is the older nightly summary. It goes away when the first recorded run arrives.`}
            </p>
            <h2 className="mt-3 text-heading1 font-semibold">
              {panel.downloads && panel.downloads.total > 0 ? (
                t`${panel.downloads.ok} of ${panel.downloads.total} downloads OK last night`
              ) : panel.runs.some((run) => run.state !== "no_data") ? (
                t`${panel.runs.filter((run) => run.state === "done").length} of ${panel.runs.filter((run) => run.state !== "no_data").length} downloads OK last night`
              ) : (
                <>
                  {t`Downloads OK last night: `}
                  <Dash why={noDownloadWhy} />
                </>
              )}
            </h2>
            {panel.freshness.length === 0 && panel.nights.length === 0 ? (
              <p className="mt-3 text-body-sm text-muted-foreground">{t`No nights are stored.`}</p>
            ) : (
              <Bars
                items={
                  panel.freshness.length > 0
                    ? panel.freshness.map((day) => ({
                        key: day.day,
                        value: day.downloads ?? 0,
                        title: formatCivilDay(day.day),
                      }))
                    : panel.nights.map((night) => ({
                        key: night.day,
                        value: night.runs,
                        title: formatCivilDay(night.day),
                      }))
                }
              />
            )}
            {panel.night ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <p className="owner-panel p-3">
                  <span className="block text-label text-muted-foreground">{t`Started`}</span>
                  {formatIstClock(new Date(panel.night.startedAt))}
                </p>
                <p className="owner-panel p-3">
                  <span className="block text-label text-muted-foreground">{t`Ended`}</span>
                  {panel.night.endedAt
                    ? formatIstClock(new Date(panel.night.endedAt))
                    : t`Still running`}
                </p>
              </div>
            ) : null}
            <table className="mt-4 block w-full min-w-0 text-body-sm md:table">
              <thead>
                <tr className="text-left text-label text-muted-foreground">
                  <th className="py-2 font-medium">{t`Restaurant`}</th>
                  <th className="py-2 font-medium">{t`Result`}</th>
                  <th className="py-2 font-medium">{t`Tries`}</th>
                  <th className="py-2 font-medium">{t`Rows`}</th>
                  <th className="py-2 font-medium">{t`Time`}</th>
                  <th className="py-2 font-medium">{t`AI cost`}</th>
                </tr>
              </thead>
              <tbody>
                {panel.runs.map((run) => (
                  <tr key={run.restaurant} className="border-t border-border">
                    <td className="py-3" data-label={t`Restaurant`}>
                      {run.restaurant}
                    </td>
                    <td className="py-3" data-label={t`Result`}>
                      {run.state === "no_data" ? (
                        <Dash why={noDownloadWhy} />
                      ) : (
                        <span className={statePill(run.state)}>{stateLabel[run.state]}</span>
                      )}
                    </td>
                    <td className="py-3" data-label={t`Tries`}>
                      {downloadCell(run.tries ?? null, run.state)}
                    </td>
                    <td className="py-3" data-label={t`Rows`}>
                      {downloadCell(run.rows ?? null, run.state)}
                    </td>
                    <td className="py-3" data-label={t`Time`}>
                      {downloadCell(run.minutes == null ? null : t`${run.minutes} min`, run.state)}
                    </td>
                    <td className="py-3" data-label={t`AI cost`}>
                      {costNode(run.costPaise ?? null)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <DashNote
              items={[
                ...(panel.runs.some((run) => run.state === "no_data") ? [noDownloadWhy] : []),
                ...(panel.runs.some((run) => run.costPaise == null) ? [costWhy] : []),
              ]}
            />
          </section>
        ) : null}
        {section === "connections" ? (
          <section className="mt-4 flex flex-col gap-4">
            <p className="text-body-sm text-muted-foreground">
              {t`Status only. Passwords and codes are never shown or stored here.`}
            </p>
            <ul>
              {panel.connections.flatMap((row) =>
                (["zomato", "swiggy"] as const).map((platform) => (
                  <li
                    key={`${row.restaurant}-${row.outlet}-${platform}`}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border py-2"
                  >
                    <span>
                      <span className="font-medium">{row.outlet}</span>
                      <span className="text-body-sm text-muted-foreground">{` · ${row.restaurant}`}</span>
                    </span>
                    <span
                      className={
                        row[platform] === "connected"
                          ? "owner-pill owner-pill-good"
                          : "owner-pill owner-pill-watch"
                      }
                    >
                      {platform === "zomato" ? t`Zomato` : t`Swiggy`}{" "}
                      {row[platform] === "connected" ? t`connected` : t`not connected`}
                    </span>
                  </li>
                )),
              )}
            </ul>
          </section>
        ) : null}
        {section === "messages" ? (
          <div className="owner-panel mt-4 p-4">
            <h2 className="text-heading1 font-semibold">{t`Messages sent`}</h2>
            {(panel.messageRows ?? []).length > 0 ? (
              <ul className="mt-2">
                {(panel.messageRows ?? []).map((line) => (
                  <li key={line} className="border-t border-border py-2 text-body-sm">
                    {line}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-body-sm text-muted-foreground">{panel.messages}</p>
            )}
          </div>
        ) : null}
        {section === "costs" ? (
          <section className="mt-4 flex flex-col gap-4">
            <h2 className="text-heading1 font-semibold">
              {panel.costsPaise == null ? (
                <Dash why={costWhy} />
              ) : (
                t`${formatRupees(panel.costsPaise)} so far this month`
              )}
            </h2>
            {panel.dailyCosts.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">{t`No cost is stored for these nights.`}</p>
            ) : (
              <Bars
                items={panel.dailyCosts.map((day) => ({
                  key: day.day,
                  value: day.costPaise,
                  title: `${formatCivilDay(day.day)} · ${formatRupees(day.costPaise)}`,
                }))}
              />
            )}
            <p className="text-body-sm text-muted-foreground">{t`Cap not shown here yet.`}</p>
            <table className="block w-full min-w-0 text-body-sm md:table">
              <tbody>
                {panel.restaurants.map((row) => (
                  <tr key={row.restaurantId} className="border-t border-border">
                    <td className="py-2">{row.name}</td>
                    <td className="py-2">{costNode(row.costPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <DashNote items={panel.costsPaise == null ? [costWhy] : []} />
          </section>
        ) : null}
        {section === "rules" ? (
          <section className="owner-panel mt-4 p-4">
            <p className="text-body-sm text-muted-foreground">{t`Confirmed in the rules file`}</p>
            <p className="text-body-sm text-muted-foreground">{t`Not confirmed by a person yet.`}</p>
            <p className="mt-2">{panel.rules}</p>
            {panel.quality.length > 0 ? (
              <ul className="mt-3">
                {panel.quality.map((note) => (
                  <li key={note} className="border-t border-border py-2 text-body-sm">
                    {note}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-body-sm text-muted-foreground">{t`No mismatch in the last three weeks.`}</p>
            )}
          </section>
        ) : null}
      </main>
    </div>
  );
}

function statePill(state: AdminPanel["runs"][number]["state"]): string {
  if (state === "done") return "owner-pill owner-pill-good";
  if (state === "failed") return "owner-pill owner-pill-act";
  return "owner-pill owner-pill-watch";
}

function Bars({ items }: { items: Array<{ key: string; value: number; title: string }> }) {
  const max = Math.max(...items.map((item) => item.value), 1);
  return (
    <ul className="mt-4 flex h-16 items-end gap-2">
      {items.map((item) => (
        <li
          key={item.key}
          title={item.title}
          className="flex items-end"
          style={{ width: 8, flex: "0 0 8px" }}
        >
          <span
            className="block rounded-sm bg-foreground"
            style={{
              width: 8,
              height: Math.max(4, Math.round((item.value / max) * 48)),
            }}
          />
        </li>
      ))}
    </ul>
  );
}

/** Whole rupees, except a small real cost keeps its paise (29 paise reads ₹0.29, never ₹0). */
function adminRupees(paise: number): string {
  if (paise > 0 && paise < 100) return `₹${(paise / 100).toFixed(2)}`;
  return formatRupees(paise);
}

function Stat({
  label,
  value,
  nowrap = false,
  wide = false,
}: {
  label: string;
  value: React.ReactNode;
  /** Keep a date on one line (the Pending date wrapped at 1280). */
  nowrap?: boolean;
  /** Span two columns from the sm breakpoint up. */
  wide?: boolean;
}) {
  return (
    <div
      className={wide ? "owner-panel p-3 sm:col-span-2" : "owner-panel p-3"}
      data-testid={wide ? "admin-stat-wide" : undefined}
    >
      <p className="text-label text-muted-foreground">{label}</p>
      <p
        className={
          // nowrap only from sm up, where Pending spans two columns; below sm the line wraps inside its panel.
          nowrap ? "text-heading3 font-medium sm:whitespace-nowrap" : "text-heading3 font-medium"
        }
        data-testid={nowrap ? "admin-stat-nowrap" : undefined}
      >
        {value}
      </p>
    </div>
  );
}

/** A dash that says why it is a dash: hover (title) and screen readers (aria-label). DashNote repeats it as visible text for phones. */
function Dash({ why }: { why: string }) {
  return (
    <span
      role="img"
      aria-label={why}
      title={why}
      className="admin-dash cursor-help"
      data-testid="admin-dash"
    >
      —
    </span>
  );
}

/** Fires only on proof that the nightly job did not start (see didntStartToday in the contracts). */
/**
 * "Last night's run" only when the times belong to last night and not to the night the alarm is about.
 * Otherwise the line names the day of the night it shows, e.g. "Thu 10 Dec run".
 */
function runLineLabel(panel: AdminPanel): string {
  const night = panel.night;
  if (!night || !panel.didntStart) return "Last night's run";
  const day = indiaCivilDate(new Date(night.startedAt));
  if (day === panel.didntStart.day) return "Last night's run";
  return `${formatCivilDay(day)} run`;
}

function DidntStart({ day }: { day: string }) {
  const { t } = useLingui();
  return (
    <div role="alert" className="owner-panel border-l-4 p-4" data-testid="admin-didnt-start">
      <p className="owner-pill owner-pill-act w-fit">{t`Didn't start`}</p>
      <p className="mt-2 text-body-sm">
        {t`The nightly download for ${formatCivilDay(day)} did not start. No run was recorded by 07:00 and no download is stored for that night.`}
      </p>
    </div>
  );
}

function DashNote({ items }: { items: string[] }) {
  const unique = [...new Set(items)];
  if (unique.length === 0) return null;
  return (
    <p className="mt-2 text-label text-muted-foreground" data-testid="admin-dash-note">
      {unique.map((why) => (
        <span key={why} className="mr-3 inline-block">
          {"— "}
          {why}
        </span>
      ))}
    </p>
  );
}

function SectionIcon({ id }: { id: AdminSection }) {
  const className = "size-4 shrink-0";
  if (id === "health") return <Activity aria-hidden="true" className={className} />;
  if (id === "restaurants") return <Store aria-hidden="true" className={className} />;
  if (id === "runs") return <Moon aria-hidden="true" className={className} />;
  if (id === "connections") return <Link2 aria-hidden="true" className={className} />;
  if (id === "messages") return <Mail aria-hidden="true" className={className} />;
  if (id === "costs") return <IndianRupee aria-hidden="true" className={className} />;
  return <Shield aria-hidden="true" className={className} />;
}

export function PlatformAdminPage() {
  const [panel, setPanel] = useState<AdminPanel | null>(null);
  const [denied, setDenied] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let gone = false;
    void (async () => {
      const [restaurants, findings] = await Promise.all([
        fetch("/admin/v1/restaurants", { credentials: "include" }),
        fetch("/admin/v1/label-findings?status=open", { credentials: "include" }),
      ]);
      if (restaurants.status === 403 || findings.status === 403) {
        if (!gone) setDenied(true);
        return;
      }
      if (!restaurants.ok || !findings.ok) return;
      const listed = (await restaurants.json()) as {
        restaurants: Parameters<typeof panelFromAdminRows>[0];
      };
      const open = (await findings.json()) as { findings?: unknown[] };
      if (!gone) setPanel(panelFromAdminRows(listed.restaurants, open.findings?.length ?? 0));
    })();
    return () => {
      gone = true;
    };
  }, []);

  if (denied) return <AdminAccessDenied />;
  if (!panel) return null;
  return (
    <AdminPanelScreen
      panel={panel}
      onView={(restaurantId) => {
        void fetch(`/admin/v1/restaurants/${restaurantId}/view`, {
          method: "POST",
          credentials: "include",
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((body: { view?: { readOnly?: boolean } } | null) => {
            if (body?.view?.readOnly) {
              navigate(`/restaurants/${restaurantId}/home?readonly=1`);
            }
          });
      }}
    />
  );
}
