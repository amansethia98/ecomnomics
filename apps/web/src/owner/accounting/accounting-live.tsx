import { useLingui } from "@lingui/react/macro";
import type { AccountingData } from "@rakazo/contracts";
import { ACCOUNTING_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { overviewQueryString } from "../overview/overview-live";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewChrome } from "../overview/overview-screen";
import type { AccountingInitial, AccountingLiveQuery } from "./accounting-screen";
import { AccountingScreen } from "./accounting-screen";

const DEFAULT_QUERY: AccountingLiveQuery = {
  preset: "last_month",
  compare: "off",
  platform: "all",
  outletIds: null,
  grain: "week",
};

type LoadState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "failed" }
  | { kind: "ready"; data: AccountingData };

/**
 * The Accounting Summary on real figures, on the same query as Overview (one period, no
 * comparison). While the API says the live page is off it shows fallback; a failed read never
 * falls back to sample figures.
 */
export function LiveAccounting({
  restaurantId,
  readOnly = false,
  fallback,
  sidebarLinks,
  showSidebar = Boolean(sidebarLinks),
  initial,
  pnlLink,
  profileLink,
}: {
  restaurantId: string;
  readOnly?: boolean;
  fallback: ReactNode;
  sidebarLinks?: OverviewSidebarLinks;
  showSidebar?: boolean;
  initial?: AccountingInitial;
  pnlLink?: string;
  profileLink?: string;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const [query, setQuery] = useState<AccountingLiveQuery>(() => ({ ...DEFAULT_QUERY, ...initial }));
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
    fetch(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/accounting?${key}`, {
      headers,
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null;
          if (body?.code === ACCOUNTING_LIVE_OFF_CODE) {
            setState({ kind: "off" });
            return;
          }
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as AccountingData;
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

  const onQuery = useCallback((next: AccountingLiveQuery) => {
    const nextKey = overviewQueryString(next);
    if (nextKey === lastKey.current) return;
    lastKey.current = nextKey;
    setQuery(next);
  }, []);
  const onRetry = useCallback(() => setAttempt((count) => count + 1), []);

  if (state.kind === "off") return <>{fallback}</>;
  const inChrome = (node: ReactNode) =>
    showSidebar ? (
      <OverviewChrome links={sidebarLinks} current="Accounting Summary">
        {node}
      </OverviewChrome>
    ) : (
      node
    );
  if (state.kind === "loading") return inChrome(<AccountingLoadingView />);
  if (state.kind === "failed")
    return inChrome(<AccountingFailedView onRetry={onRetry} busy={updating} />);
  return (
    <AccountingScreen
      data={state.data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      initial={initial}
      live={{ onQuery, loading: updating, error: updateFailed, onRetry }}
      pnlLink={pnlLink}
      profileLink={profileLink}
    />
  );
}

/** Loading: cards and the statement at their final size, so nothing jumps when figures arrive. */
export function AccountingLoadingView() {
  const { t } = useLingui();
  return (
    <div
      className="owner-dash ecomnomics pnl-page acct-page"
      data-theme="light"
      data-testid="acct-loading"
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
          {Array.from({ length: 12 }, (_, item) => (
            <div key={item} className="pnl-skel-row" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** A failed read: never sample figures, only a way to try again. */
export function AccountingFailedView({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  const { t } = useLingui();
  return (
    <div className="p-8 text-body" data-testid="acct-failed" role="alert">
      <p>{t`Couldn't load. Try again.`}</p>
      <button type="button" className="btn mt-3" onClick={onRetry} disabled={busy}>
        {t`Try again`}
      </button>
    </div>
  );
}
