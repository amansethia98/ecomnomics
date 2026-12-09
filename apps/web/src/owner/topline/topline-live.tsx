import { useLingui } from "@lingui/react/macro";
import type { ToplineData } from "@rakazo/contracts";
import { TOPLINE_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { overviewQueryString } from "../overview/overview-live";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewChrome } from "../overview/overview-screen";
import type { ToplineLiveQuery } from "./topline-screen";
import { ToplineScreen } from "./topline-screen";

const DEFAULT_QUERY: ToplineLiveQuery = {
  preset: "last_7",
  compare: "on",
  platform: "all",
  outletIds: null,
  grain: "day",
};

type LoadState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "failed" }
  | { kind: "ready"; data: ToplineData };

/**
 * The Topline page on real figures, on the same query as Overview. While the API says the live
 * page is off for this restaurant, it shows `fallback`. A failed read never falls back to demo
 * figures: it says so and offers a retry.
 */
export function LiveTopline({
  restaurantId,
  readOnly = false,
  fallback,
  sidebarLinks,
  showSidebar = Boolean(sidebarLinks),
  initial,
}: {
  restaurantId: string;
  /** Show the sidebar even without links (the dev page). */
  showSidebar?: boolean;
  /** Filters to open on; the screen owns them after that. */
  initial?: Partial<ToplineLiveQuery>;
  readOnly?: boolean;
  fallback: ReactNode;
  sidebarLinks?: OverviewSidebarLinks;
}) {
  const { t } = useLingui();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const [query, setQuery] = useState<ToplineLiveQuery>(() => ({ ...DEFAULT_QUERY, ...initial }));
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
    fetch(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/topline?${key}`, {
      headers,
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null;
          if (body?.code === TOPLINE_LIVE_OFF_CODE) {
            setState({ kind: "off" });
            return;
          }
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as ToplineData;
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

  const onQuery = useCallback((next: ToplineLiveQuery) => {
    const nextKey = overviewQueryString(next);
    if (nextKey === lastKey.current) return;
    lastKey.current = nextKey;
    setQuery(next);
  }, []);
  const onRetry = useCallback(() => setAttempt((count) => count + 1), []);

  if (state.kind === "off") return <>{fallback}</>;
  const inChrome = (node: ReactNode) =>
    sidebarLinks ? (
      <OverviewChrome links={sidebarLinks} current="Topline">
        {node}
      </OverviewChrome>
    ) : (
      node
    );
  if (state.kind === "loading") {
    return inChrome(
      <p className="p-8 text-muted-foreground" data-testid="topline-loading">
        {t`Loading figures…`}
      </p>,
    );
  }
  if (state.kind === "failed") {
    return inChrome(
      <div className="p-8 text-body" data-testid="topline-failed" role="alert">
        <p>{t`Couldn't load your figures. Try again.`}</p>
        <button type="button" className="btn mt-3" onClick={onRetry} disabled={updating}>
          {t`Try again`}
        </button>
      </div>,
    );
  }
  return (
    <ToplineScreen
      data={state.data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      initial={initial}
      live={{ onQuery, loading: updating, error: updateFailed, onRetry }}
    />
  );
}
