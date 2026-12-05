import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import type { BotState } from "../bot-mark";
import { EcomBot } from "../bot-mark";
import { canAnimate } from "./motion";

/**
 * The one loader for owner screens: a glass skeleton in the shape of the screen
 * that is coming, with the Ecomnomics bot waking up over it.
 *
 * It only ever shows while data is missing. The caller renders the loader for as
 * long as it has no data and its real content the moment it has some, so the
 * loader cannot delay anything: there is no minimum time, no exit wait, and no
 * animation the content waits on. If the data is ready on the first render the
 * loader never appears at all. The bot itself only fades in after a short pause,
 * so a fast load shows the skeleton and nothing more.
 */
export function OwnerLoading({
  skeleton,
  page = false,
}: {
  /** The skeleton to show: the same shapes as the content. */
  skeleton?: React.ReactNode;
  /** A whole-page wait (before the owner frame exists): fills the screen. */
  page?: boolean;
}) {
  const { t } = useLingui();
  const state = useWakeState();
  const body = (
    <div className="owner-loading" role="status" aria-busy="true" data-testid="owner-loading">
      <span className="sr-only">{t`Loading numbers…`}</span>
      {skeleton ?? <PageSkeleton />}
      <div className="owner-loading-bot" data-testid="owner-loading-bot" aria-hidden="true">
        <EcomBot state={state} size="lg" />
        <p className="owner-loading-caption">
          {state === "asleep" ? t`Waking up…` : t`Getting your numbers…`}
        </p>
      </div>
    </div>
  );
  return page ? (
    <div className="ecomnomics min-h-svh p-4 md:p-8" data-theme="light">
      {body}
    </div>
  ) : (
    body
  );
}

/**
 * asleep, then waking, then working: a short sequence on the way to the data.
 * Under reduced motion there is no sequence; the bot is simply shown working, still.
 */
export function useWakeState(): BotState {
  const [state, setState] = useState<BotState>(() => (canAnimate() ? "asleep" : "working"));
  useEffect(() => {
    if (!canAnimate()) return;
    const wake = window.setTimeout(() => setState("waking"), 700);
    const work = window.setTimeout(() => setState("working"), 1700);
    return () => {
      window.clearTimeout(wake);
      window.clearTimeout(work);
    };
  }, []);
  return state;
}

/**
 * A number that goes up each time a new set of figures arrives. Keying a block on it
 * replays the block's arrival (the rise, the chart draw-in) for each new answer, and
 * costs nothing when there is no change.
 */
export function useArrival(data: unknown): number {
  const count = useRef(0);
  const seen = useRef<unknown>(null);
  if (data != null && data !== seen.current) {
    seen.current = data;
    count.current += 1;
  }
  return count.current;
}

function Bone({ className = "" }: { className?: string }) {
  return <span className={`owner-skel ${className}`} aria-hidden="true" />;
}

/** The headline cards: the same grid and the same five rows as the real cards, so nothing moves when they arrive. */
export function KpiSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="owner-kpi-grid" aria-hidden="true" data-testid="kpi-skeleton">
      {Array.from({ length: count }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed set of placeholders
        <div className="owner-kpi owner-kpi-skel" key={index}>
          <div className="owner-kpi-label">
            <Bone className="h-3.5 w-1/2" />
          </div>
          <div className="owner-kpi-hero">
            <Bone className="h-7 w-4/5" />
          </div>
          <div className="owner-kpi-change">
            <Bone className="h-3.5 w-3/5" />
          </div>
          <div className="owner-kpi-bar">
            <Bone className="h-1.5 w-full" />
          </div>
          <div className="owner-kpi-foot">
            <Bone className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A chart card in the chart's own proportions (its drawing is 640 by 270). */
export function ChartSkeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`owner-card owner-chart-skel ${className}`} aria-hidden="true">
      <Bone className="h-4 w-24" />
      <Bone className="owner-chart-skel-plot" />
    </div>
  );
}

/** The period table: a header and rows. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="owner-card owner-table-skel" aria-hidden="true">
      <Bone className="h-4 w-1/4" />
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed set of placeholders
        <Bone key={index} className="h-6 w-full" />
      ))}
    </div>
  );
}

/** The Sales screen's shape: header, filter row, headline cards, then the table. */
export function SalesSkeleton() {
  return (
    <div className="owner-blocks flex flex-col gap-5 pt-2" aria-hidden="true">
      <div className="flex flex-col gap-2">
        <Bone className="h-6 w-32" />
        <Bone className="h-4 w-72 max-w-full" />
      </div>
      <div className="flex gap-3">
        <Bone className="h-9 w-40" />
        <Bone className="h-9 w-56" />
      </div>
      <KpiSkeleton />
      <TableSkeleton />
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5 pt-2" aria-hidden="true">
      <Bone className="h-6 w-32" />
      <KpiSkeleton count={4} />
      <ChartSkeleton />
    </div>
  );
}
