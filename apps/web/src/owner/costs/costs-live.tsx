import type { OwnerCostChange, OwnerCostsData } from "@rakazo/contracts";
import { COSTS_CHANGED_CODE, COSTS_LIVE_OFF_CODE } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewChrome } from "../overview/overview-screen";
import type { CostsSaveResult } from "./costs-screen";
import { CostsScreen } from "./costs-screen";

type LoadState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "failed" }
  | { kind: "ready"; data: OwnerCostsData };

function ownerInputsUrl(restaurantId: string): string {
  return `/api/v1/restaurants/${encodeURIComponent(restaurantId)}/owner-inputs`;
}

/**
 * Settings > Your costs on the restaurant's saved numbers. While the live pages are off for the
 * restaurant it shows fallback. Saving sends the version it read, so a save made elsewhere in the
 * meantime is refused instead of overwritten.
 */
export function LiveCosts({
  restaurantId,
  readOnly = false,
  fallback,
  sidebarLinks,
  showSidebar = Boolean(sidebarLinks),
  links,
  focus,
}: {
  restaurantId: string;
  readOnly?: boolean;
  fallback: ReactNode;
  sidebarLinks?: OverviewSidebarLinks;
  showSidebar?: boolean;
  links?: { profile?: string; pnl?: string };
  focus?: string | null;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    setBusy(true);
    const headers = new Headers();
    if (readOnly) headers.set("x-owner-view", "readonly");
    fetch(ownerInputsUrl(restaurantId), {
      headers,
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null;
          if (body?.code === COSTS_LIVE_OFF_CODE) {
            setState({ kind: "off" });
            return;
          }
        }
        if (!response.ok) throw new Error(String(response.status));
        setState({ kind: "ready", data: (await response.json()) as OwnerCostsData });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState((current) => (current.kind === "ready" ? current : { kind: "failed" }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [restaurantId, readOnly, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  const version = state.kind === "ready" ? state.data.version : "";
  const save = useCallback(
    async (changes: OwnerCostChange[]): Promise<CostsSaveResult> => {
      let response: Response;
      try {
        response = await fetch(ownerInputsUrl(restaurantId), {
          method: "PUT",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version, changes }),
        });
      } catch {
        return { ok: false, kind: "offline" };
      }
      if (response.status === 409) {
        const body = (await response.json().catch(() => null)) as { code?: string } | null;
        if (body?.code === COSTS_CHANGED_CODE) return { ok: false, kind: "changed" };
        if (body?.code === COSTS_LIVE_OFF_CODE) setState({ kind: "off" });
        return { ok: false, kind: "error" };
      }
      if (!response.ok) return { ok: false, kind: "error" };
      const data = (await response.json().catch(() => null)) as OwnerCostsData | null;
      if (!data) return { ok: false, kind: "error" };
      setState({ kind: "ready", data });
      return { ok: true, data };
    },
    [restaurantId, version],
  );

  if (state.kind === "off") return <>{fallback}</>;
  const inChrome = (node: ReactNode) =>
    showSidebar ? (
      <OverviewChrome links={sidebarLinks} current="Settings">
        {node}
      </OverviewChrome>
    ) : (
      node
    );
  if (state.kind === "loading") return inChrome(<CostsLoadingView />);
  if (state.kind === "failed") return inChrome(<CostsFailedView onRetry={reload} busy={busy} />);
  return (
    <CostsScreen
      data={state.data}
      showSidebar={showSidebar}
      sidebarLinks={sidebarLinks}
      links={links}
      onSave={save}
      onReload={reload}
      readOnly={readOnly}
      focus={focus}
    />
  );
}

/** Loading: the panels at their final size, so nothing jumps when the numbers arrive. */
export function CostsLoadingView() {
  return (
    <div className="owner-dash costs-page" data-testid="costs-loading" aria-busy="true">
      <div className="panel" style={{ minHeight: 120 }}>
        <p className="ps">Loading your costs…</p>
      </div>
      <div className="panel" style={{ minHeight: 420, marginTop: 16 }} />
    </div>
  );
}

export function CostsFailedView({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  return (
    <div className="owner-dash costs-page" data-testid="costs-failed">
      <div className="panel">
        <p className="cost-bad" style={{ margin: 0, fontWeight: 600 }}>
          Couldn't load your costs. Nothing was changed.
        </p>
        <button
          type="button"
          className="btn"
          style={{ marginTop: 12 }}
          onClick={onRetry}
          disabled={busy}
        >
          {busy ? "Trying…" : "Try again"}
        </button>
      </div>
    </div>
  );
}
