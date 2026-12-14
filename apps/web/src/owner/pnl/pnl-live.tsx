import { useLingui } from "@lingui/react/macro";
import type { PnlData } from "@rakazo/contracts";
import { PNL_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { overviewQueryString } from "../overview/overview-live";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewChrome } from "../overview/overview-screen";
import type { PnlInitial, PnlLiveQuery } from "./pnl-screen";
import { PnlScreen } from "./pnl-screen";

const DEFAULT_QUERY: PnlLiveQuery = {
  preset: "last_7",
  compare: "on",
  platform: "all",
  outletIds: null,
  grain: "week",
};

type LoadState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "failed" }
  | { kind: "ready"; data: PnlData };

/**
 * The P&L page on real figures, on the same query as Overview. While the API says the live
 * page is off it shows fallback; a failed read never falls back to demo figures.
 */
export function LivePnl({
  restaurantId,
  readOnly = false,
  fallback,
  sidebarLinks,
  showSidebar = Boolean(sidebarLinks),
  initial,
  costsLink,
}: {
  costsLink?: string;
  restaurantId: string;
  showSidebar?: boolean;
  initial?: PnlInitial;
  readOnly?: boolean;
  fallback: ReactNode;
  sidebarLinks?: OverviewSidebarLinks;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const [query, setQuery] = useState<PnlLiveQuery>(() => ({ ...DEFAULT_QUERY, ...initial }));
  const [attempt, setAttempt] = useState(0);
  const lastKey = useRef("");
  const key = overviewQueryString(query);

  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    setUpdating(true);
    setUpdateFailed(false);
    const headers = new Headers();
    if (readOnly) headers.set("x-owner-view", "readonly");
    fetch(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/pnl?${key}`, {
      headers,
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null;
          if (body?.code === PNL_LIVE_OFF_CODE) {
            setState({ kind: "off" });
            return;
          }
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as PnlData;
        setState({ kind: "ready", data });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setUpdateFailed(true);
        setState((current) => (current.kind === "ready" ? current : { kind: "failed" }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setUpdating(false);
      });
    return () => controller.abort();
  }, [restaurantId, readOnly, key, attempt]);

  const onQuery = useCallback((next: PnlLiveQuery) => {
    const nextKey = overviewQueryString(next);
    if (nextKey === lastKey.current) return;
    lastKey.current = nextKey;
    setQuery(next);
  }, []);
  const onRetry = useCallback(() => setAttempt((count) => count + 1), []);

  if (state.kind === "off") return <>{fallback}</>;
  const inChrome = (node: ReactNode) =>
    showSidebar ? (
      <OverviewChrome links={sidebarLinks} current="P&L">
        {node}
      </OverviewChrome>
    ) : (
      node
    );
  if (state.kind === "loading") return inChrome(<PnlLoadingView />);
  if (state.kind === "failed") return inChrome(<PnlFailedView onRetry={onRetry} busy={updating} />);
  return (
    <PnlScreen
      data={state.data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      initial={initial}
      live={{ onQuery, loading: updating, error: updateFailed, onRetry }}
      costsLink={costsLink}
    />
  );
}

/** Loading: cards and the statement at their final size, so nothing jumps when the figures arrive. */
export function PnlLoadingView() {
  const { t } = useLingui();
  return (
    <div
      className="owner-dash ecomnomics pnl-page"
      data-theme="light"
      data-testid="pnl-loading"
      aria-busy="true"
    >
      <div className="wrap">
        <p className="sr-only" role="status">
          {t`Loading figures…`}
        </p>
        <div className="grid g4" aria-hidden="true">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="card pnl-skel" />
          ))}
        </div>
        <div className="panel pnl-skel-panel" aria-hidden="true">
          {Array.from({ length: 10 }, (_, item) => (
            <div key={item} className="pnl-skel-row" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** A failed read: never sample figures, only a way to try again. */
export function PnlFailedView({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  const { t } = useLingui();
  return (
    <div className="p-8 text-body" data-testid="pnl-failed" role="alert">
      <p>{t`Couldn't load. Try again.`}</p>
      <button type="button" className="btn mt-3" onClick={onRetry} disabled={busy}>
        {t`Try again`}
      </button>
    </div>
  );
}
