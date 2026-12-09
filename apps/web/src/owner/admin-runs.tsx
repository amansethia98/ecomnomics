import { useLingui } from "@lingui/react/macro";
import type { AdminFetchRun, AdminFetchStep } from "@rakazo/contracts";
import {
  formatCivilDay,
  formatIstClock,
  indiaCivilDate,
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
export function AdminRunsSection({ runs }: { runs: readonly AdminFetchRun[] }) {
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
    fast: t`Fast`,
    click: t`Clicked`,
    fallback: t`Fast, then clicked`,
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
            return (
              <li
                key={`${run.restaurant}-${run.runId}`}
                className="owner-panel min-w-0 rounded-xl border border-border bg-card p-3"
                data-testid="admin-run"
              >
                <details>
                  <summary className="flex min-w-0 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
                    <ChevronRight
                      aria-hidden="true"
                      className="runs-chevron size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="font-medium">{istStamp(run.startedAt)}</span>
                    <span className={pill(run.status)}>{runLabel[run.status] ?? run.status}</span>
                    <span className="text-muted-foreground">{run.restaurant}</span>
                    <span className="text-muted-foreground">
                      {run.kind}
                      {run.manual ? t` · started by hand` : ""}
                      {run.machine ? ` · ${run.machine}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {run.endedAt
                        ? t`ended ${formatIstClock(new Date(run.endedAt))}`
                        : t`still running`}
                      {sum.durationSeconds == null
                        ? ""
                        : ` (${minutesAndSeconds(sum.durationSeconds)})`}
                    </span>
                    <span>{t`${sum.ok} of ${sum.total} OK`}</span>
                    <span className="text-muted-foreground">
                      {t`Fast ${sum.fast} · Clicked ${sum.click} · Fast then clicked ${sum.fallback}`}
                    </span>
                  </summary>
                  {run.error ? <p className="mt-2 text-body-sm">{run.error}</p> : null}
                  {run.steps.length === 0 ? (
                    <p className="mt-2 text-body-sm text-muted-foreground">
                      {t`No steps are recorded for this run yet.`}
                    </p>
                  ) : (
                    <ul className="mt-3 flex min-w-0 flex-col">
                      {run.steps.map((step) => (
                        <li
                          key={`${step.outletName}-${step.platform}-${step.dataType}-${step.periodStart}-${step.periodEnd}`}
                          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2 text-body-sm"
                          data-testid="admin-run-step"
                        >
                          <span className="font-medium">{step.outletName ?? "—"}</span>
                          <span>{platformLabel(step.platform)}</span>
                          <span>{step.dataType}</span>
                          <span className="text-muted-foreground">{days(step)}</span>
                          <span>{methodLabel[step.method] ?? step.method}</span>
                          <span className="text-muted-foreground">
                            {step.seconds == null ? "—" : t`${Math.round(step.seconds)} s`}
                            {step.attempts > 1 ? t` · ${step.attempts} tries` : ""}
                          </span>
                          <span className={pill(step.status)}>
                            {stepLabel[step.status] ?? step.status}
                          </span>
                          {step.error ? (
                            <span className="min-w-0 basis-full text-muted-foreground">
                              {step.error}
                            </span>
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
