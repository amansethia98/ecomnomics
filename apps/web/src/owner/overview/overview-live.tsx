import { useLingui } from "@lingui/react/macro";
import type { OverviewData } from "@rakazo/contracts";
import { OVERVIEW_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OverviewLiveQuery, OverviewSidebarLinks } from "./overview-screen";
import { OverviewChrome, OverviewScreen } from "./overview-screen";

const DEFAULT_QUERY: OverviewLiveQuery = {
  preset: "last_7",
  compare: "on",
  platform: "all",
  outletIds: null,
  grain: "day",
};

/** Query string for GET /api/v1/restaurants/:id/overview. */
export function overviewQueryString(query: OverviewLiveQuery): string {
  const params = new URLSearchParams();
  params.set("preset", query.preset);
  if (query.preset === "custom" && query.custom) {
    params.set("from", query.custom.from);
    params.set("toInclusive", query.custom.toInclusive);
  }
  params.set("compare", query.compare);
  if (query.platform && query.platform !== "all") params.set("platform", query.platform);
  params.set("grain", query.grain);
  if (query.outletIds && query.outletIds.length > 0) {
    params.set("outletIds", query.outletIds.join(","));
  }
  return params.toString();
}

type LoadState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "failed" }
  | { kind: "ready"; data: OverviewData };

/**
 * The Overview page on real figures. While the API says the live page is off for
 * this restaurant, it shows `fallback` (today's behaviour). A failed read never
 * falls back to demo figures: it says so and offers a retry.
 */
export function LiveOverview({
  restaurantId,
  readOnly = false,
  fallback,
  sidebarLinks,
  showSidebar = Boolean(sidebarLinks),
  initial,
}: {
  restaurantId: string;
  readOnly?: boolean;
  fallback: ReactNode;
  /** When given, the page draws the approved sidebar itself (the owner frame stays out of the way). */
  sidebarLinks?: OverviewSidebarLinks;
  /** Show the sidebar even without links (the dev page). */
  showSidebar?: boolean;
  /** Filters to open on (the dev page's URL); later changes are the screen's own. */
  initial?: Partial<OverviewLiveQuery>;
}) {
  const { t } = useLingui();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const [query, setQuery] = useState<OverviewLiveQuery>(() => ({ ...DEFAULT_QUERY, ...initial }));
  const [attempt, setAttempt] = useState(0);
  const lastKey = useRef("");
  const key = overviewQueryString(query);

  useEffect(() => {
    // `attempt` re-runs the same query on retry.
    void attempt;
    const controller = new AbortController();
    setUpdating(true);
    setUpdateFailed(false);
    const headers = new Headers();
    if (readOnly) headers.set("x-owner-view", "readonly");
    fetch(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/overview?${key}`, {
      headers,
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null;
          if (body?.code === OVERVIEW_LIVE_OFF_CODE) {
            setState({ kind: "off" });
            return;
          }
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as OverviewData;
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

  const onQuery = useCallback((next: OverviewLiveQuery) => {
    const nextKey = overviewQueryString(next);
    if (nextKey === lastKey.current) return;
    lastKey.current = nextKey;
    setQuery(next);
  }, []);
  const onRetry = useCallback(() => setAttempt((count) => count + 1), []);

  // The callout keeps room for every line any range can show (same apps, outlets and compare),
  // so changing the range never moves the page under it.
  const scopeKey = overviewQueryString({ ...query, preset: "last_7", custom: undefined });
  // Starts only once the page's own figures are in, so the page's read stays its first request.
  const pageReady = state.kind === "ready";
  const [reserve, setReserve] = useState<{ scope: string; answers: OverviewData[] } | null>(null);
  const customKey = query.preset === "custom" && query.custom ? overviewQueryString(query) : "";
  useEffect(() => {
    // `attempt` retries with the page.
    void attempt;
    if (!pageReady) return;
    const controller = new AbortController();
    const headers = new Headers();
    if (readOnly) headers.set("x-owner-view", "readonly");
    const get = async (qs: string) => {
      const response = await fetch(
        `/api/v1/restaurants/${encodeURIComponent(restaurantId)}/overview?${qs}`,
        { headers, credentials: "include", signal: controller.signal },
      );
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as OverviewData;
    };
    const base = new URLSearchParams(scopeKey);
    const presets = [
      "latest_day",
      "last_7",
      "last_30",
      "last_week",
      "last_month",
      "this_month",
      "last_90",
    ];
    Promise.all([
      ...presets.map((preset) => {
        const params = new URLSearchParams(base);
        params.set("preset", preset);
        return get(params.toString());
      }),
      ...(customKey ? [get(customKey)] : []),
    ])
      .then((answers) => setReserve({ scope: scopeKey + "|" + customKey, answers }))
      .catch(() => {
        if (!controller.signal.aborted)
          setReserve({ scope: scopeKey + "|" + customKey, answers: [] });
      });
    return () => controller.abort();
  }, [restaurantId, readOnly, scopeKey, customKey, attempt, pageReady]);

  if (state.kind === "off") return <>{fallback}</>;
  const inChrome = (node: ReactNode) =>
    sidebarLinks ? <OverviewChrome links={sidebarLinks}>{node}</OverviewChrome> : node;
  const reserveReady = reserve !== null && reserve.scope === scopeKey + "|" + customKey;
  if (state.kind === "loading" || (state.kind === "ready" && !reserveReady && reserve === null)) {
    return inChrome(
      <p className="p-8 text-muted-foreground" data-testid="overview-loading">
        {t`Loading figures…`}
      </p>,
    );
  }
  if (state.kind === "failed") {
    return inChrome(
      <div className="p-8 text-body" data-testid="overview-failed" role="alert">
        <p>{t`Couldn't load your figures. Try again.`}</p>
        <button type="button" className="btn mt-3" onClick={onRetry} disabled={updating}>
          {t`Try again`}
        </button>
      </div>,
    );
  }
  return (
    <OverviewScreen
      data={state.data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      initial={initial}
      live={{ onQuery, loading: updating, error: updateFailed, onRetry }}
      calloutReserve={
        reserve && reserve.scope === scopeKey + "|" + customKey ? reserve.answers : undefined
      }
    />
  );
}
