import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { AdminFetchRun, AdminFetchStep } from "@rakazo/contracts";
import {
  fetchRunOutcome,
  fetchStepKeys,
  formatCivilDay,
  formatIstClock,
  indiaCivilDate,
  isStaleRun,
  summarizeFetchRun,
} from "@rakazo/contracts";
import { ChevronRight } from "lucide-react";

function istStamp(iso: string | null): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  return `${formatCivilDay(indiaCivilDate(at))} · ${formatIstClock(at)}`;
}

function pill(state: string): string {
  if (state === "done" || state === "ok") return "owner-pill owner-pill-good";
  if (state === "failed" || state === "blocked") return "owner-pill owner-pill-act";
  return "owner-pill owner-pill-watch";
}

function minutesAndSeconds(total: number): string {
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

function days(step: AdminFetchStep): string {
  if (!step.periodStart) return "—";
  if (!step.periodEnd || step.periodEnd === step.periodStart)
    return formatCivilDay(step.periodStart);
  return `${formatCivilDay(step.periodStart)} – ${formatCivilDay(step.periodEnd)}`;
}

/** The Runs page: one record per fetch-job run, with one row per outlet, app and data type. Replaces the old "Nightly runs" tab. */
export function AdminRunsSection({
  runs,
  now = new Date(),
}: {
  runs: readonly AdminFetchRun[];
  now?: Date;
}) {
  const { t } = useLingui();
  const runLabel: Record<string, string> = {
    done: t`Done`,
    running: t`Running`,
    failed: t`Failed`,
    dry_run: t`Dry run`,
  };
  const stepLabel: Record<string, string> = {
    ok: t`OK`,
    skipped: t`Skipped`,
    not_in_yet: t`Not out yet`,
    blocked: t`Blocked`,
    failed: t`Failed`,
  };
  const methodLabel: Record<string, string> = {
    fast: t`Quick download`,
    click: t`Clicked through the site`,
    fallback: t`Quick download, then clicked`,
    none: t`No download`,
  };
  const platformLabel = (platform: string) =>
    platform === "zomato" ? t`Zomato` : platform === "swiggy" ? t`Swiggy` : platform;
  return (
    <section className="ecomnomics admin-runs mt-4 flex flex-col gap-4" data-testid="admin-runs">
      <h2 className="text-heading1 font-semibold">{t`Runs`}</h2>
      <p className="text-body-sm text-muted-foreground">
        {t`Every run of the fetch job, newest first. Times are in IST.`}
      </p>
      {runs.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">{t`No runs are recorded yet.`}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-3">
          {runs.map((run) => {
            const sum = summarizeFetchRun(run);
            const stale = isStaleRun(run, now);
            const counted = sum.total - sum.skipped;
            const keys = fetchStepKeys(run.steps);
            // A finished run is green "Done" only when every step that ran is OK. Otherwise it says what is wrong.
            const outcome = run.status === "done" && !stale ? fetchRunOutcome(sum) : null;
            const stateText =
              outcome?.kind === "problems"
                ? t`${plural(outcome.count, { one: "Finished · # problem", other: "Finished · # problems" })}`
                : outcome?.kind === "waiting"
                  ? t`Finished · ${outcome.count} not out yet`
                  : stale
                    ? t`Stale`
                    : (runLabel[run.status] ?? run.status);
            const stateClass =
              stale || outcome?.kind === "waiting"
                ? "owner-pill owner-pill-watch"
                : outcome?.kind === "problems"
                  ? outcome.allFailed
                    ? "owner-pill owner-pill-act"
                    : "owner-pill owner-pill-watch"
                  : pill(run.status);
            return (
              <li
                key={`${run.restaurant}-${run.runId}`}
                className="owner-panel min-w-0 rounded-xl border border-border bg-card p-3"
                data-testid="admin-run"
                data-stale={stale ? "true" : undefined}
              >
                <details>
                  <summary className="runs-sum text-body-sm">
                    <ChevronRight
                      aria-hidden="true"
                      className="runs-chevron size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="runs-sum-time font-medium">{istStamp(run.startedAt)}</span>
                    <span className={`${stateClass} runs-sum-state`} data-testid="admin-run-state">
                      {stateText}
                    </span>
                    <span className="runs-sum-who text-muted-foreground">{run.restaurant}</span>
                    <span className="runs-sum-kind text-muted-foreground">
                      {run.kind}
                      {run.manual ? t` · started by hand` : ""}
                      {run.machine ? ` · ${run.machine}` : ""}
                    </span>
                    <span className="runs-sum-end text-muted-foreground">
                      {run.endedAt
                        ? t`ended ${formatIstClock(new Date(run.endedAt))}`
                        : stale
                          ? t`never finished`
                          : t`still running`}
                      {sum.durationSeconds == null
                        ? ""
                        : ` (${minutesAndSeconds(sum.durationSeconds)})`}
                    </span>
                    <span className="runs-sum-ok" data-col="ok">
                      {t`${sum.ok} of ${counted} OK`}
                      {sum.skipped > 0 ? (
                        <span className="text-muted-foreground">{t` · ${sum.skipped} skipped`}</span>
                      ) : null}
                    </span>
                  </summary>
                  {stale ? (
                    <p className="mt-2 text-body-sm">
                      {t`This run started over 2 hours ago and never reported an end. The job probably stopped or the computer restarted.`}
                    </p>
                  ) : null}
                  {run.error ? <p className="mt-2 text-body-sm">{run.error}</p> : null}
                  {run.steps.length === 0 ? (
                    <p className="mt-2 text-body-sm text-muted-foreground">
                      {t`No steps are recorded for this run yet.`}
                    </p>
                  ) : (
                    <ul className="mt-3 flex min-w-0 flex-col">
                      {run.steps.map((step, index) => (
                        <li
                          key={keys[index]}
                          className="runs-step border-t border-border py-2 text-body-sm"
                          data-testid="admin-run-step"
                        >
                          <span className="runs-step-title">
                            <span className="font-medium">{step.outletName ?? "—"}</span>
                            <span>{platformLabel(step.platform)}</span>
                            <span>{step.dataType}</span>
                          </span>
                          <span className="rs-days text-muted-foreground" data-label={t`Days`}>
                            {days(step)}
                          </span>
                          <span className="rs-method" data-label={t`Method`}>
                            {methodLabel[step.method] ?? step.method}
                          </span>
                          <span
                            className="rs-time text-muted-foreground"
                            data-col="seconds"
                            data-label={t`Time`}
                          >
                            {step.seconds == null ? "—" : t`${Math.round(step.seconds)} s`}
                            {step.attempts > 1 ? (
                              <span className="block">{t`${step.attempts} tries`}</span>
                            ) : null}
                          </span>
                          <span className="rs-status" data-label={t`Result`}>
                            <span className={pill(step.status)}>
                              {stepLabel[step.status] ?? step.status}
                            </span>
                          </span>
                          {step.error ? (
                            <span className="rs-error text-muted-foreground">{step.error}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
