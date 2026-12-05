import { useLingui } from "@lingui/react/macro";
import { createContext, useContext, useEffect, useRef, useState } from "react";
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
  const well = (
    <div className="owner-loading-well" data-testid="owner-loading-bot" aria-hidden="true">
      <span className="owner-loading-well-glass">
        <EcomBot state={state} size="lg" />
      </span>
      <p className="owner-loading-caption">
        {state === "asleep" ? t`Waking up…` : t`Getting your numbers…`}
      </p>
    </div>
  );
  const body = (
    <div className="owner-loading" role="status" aria-busy="true" data-testid="owner-loading">
      <span className="sr-only">{t`Loading numbers…`}</span>
      <WellContext.Provider value={well}>{skeleton ?? <PageSkeleton />}</WellContext.Provider>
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

/** The bot's frosted well, handed to whichever skeleton panel holds it. */
const WellContext = createContext<React.ReactNode>(null);

/**
 * The glass panel at the top of a skeleton: the bot sits in a frosted well
 * inside it (not floating over the page), beside a few placeholder lines.
 */
export function LoadingPanel() {
  const well = useContext(WellContext);
  return (
    <div className="owner-card owner-loading-panel" aria-hidden="true" data-testid="loading-panel">
      {well}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Bone className="h-3.5 w-3/5" />
        <Bone className="h-3.5 w-4/5" />
        <Bone className="h-3.5 w-2/5" />
      </div>
    </div>
  );
}

/** How long the wake-up takes: asleep, waking at 0.7 s, working from 1.7 s. */
export const WAKE_AT = 700;
export const WORK_AT = 1700;

/*
 * One wake-up across loaders that follow each other (the page wait, then the
 * screen's own wait): a loader that mounts within a moment of the last one
 * carries on from where that one was, so the bot never falls back asleep.
 */
let wakeOrigin: number | null = null;
let wakeLastSeen = 0;
const WAKE_CARRY = 1500;
function wakeElapsed(): number {
  const now = performance.now();
  if (wakeOrigin == null || now - wakeLastSeen > WAKE_CARRY) wakeOrigin = now;
  wakeLastSeen = now;
  return now - wakeOrigin;
}
/** Tests: start the next wake-up from asleep. */
export function forgetWake() {
  wakeOrigin = null;
  wakeLastSeen = 0;
}
const stateAt = (elapsed: number): BotState =>
  elapsed >= WORK_AT ? "working" : elapsed >= WAKE_AT ? "waking" : "asleep";

/**
 * asleep, then waking, then working: a short sequence on the way to the data.
 * Under reduced motion there is no sequence; the bot is simply shown working, still.
 */
export function useWakeState(): BotState {
  const [start] = useState(() => (canAnimate() ? wakeElapsed() : WORK_AT));
  const [state, setState] = useState<BotState>(() => stateAt(start));
  useEffect(() => {
    if (!canAnimate()) return;
    const timers: number[] = [];
    if (start < WAKE_AT) timers.push(window.setTimeout(() => setState("waking"), WAKE_AT - start));
    if (start < WORK_AT) timers.push(window.setTimeout(() => setState("working"), WORK_AT - start));
    const seen = window.setInterval(() => {
      wakeLastSeen = performance.now();
    }, 500);
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      window.clearInterval(seen);
      wakeLastSeen = performance.now();
    };
  }, [start]);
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
            <Bone className="mt-1 h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A chart card at the chart's own height (220 px on a phone, 270 px wider). */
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
        <Bone key={index} className="h-6 w-full" />
      ))}
    </div>
  );
}

/**
 * What sits under the Sales filters while the numbers load: the headline cards
 * at their real size, the bot's panel where Platform comparison goes, and the
 * table. The header and filters above are the real ones, so nothing moves.
 */
export function SalesStageSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-hidden="true" data-testid="sales-skeleton">
      <KpiSkeleton />
      <LoadingPanel />
      <TableSkeleton />
    </div>
  );
}

/** The Sales screen's shape: header, the bot's panel where the filters go, headline cards, then the table. */
export function SalesSkeleton() {
  return (
    <div
      className="owner-blocks flex flex-col gap-5 pt-2"
      aria-hidden="true"
      data-testid="sales-skeleton"
    >
      <div className="flex flex-col gap-2">
        <Bone className="h-6 w-32" />
        <Bone className="h-4 w-72 max-w-full" />
      </div>
      <LoadingPanel />
      <KpiSkeleton />
      <TableSkeleton />
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5 pt-2" aria-hidden="true">
      <Bone className="h-6 w-32" />
      <LoadingPanel />
      <KpiSkeleton count={4} />
      <ChartSkeleton />
    </div>
  );
}
