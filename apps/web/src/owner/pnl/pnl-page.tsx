import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { pnlFixtureOptionsFromSearch } from "./pnl-fixture";
import { LivePnl, PnlFailedView, PnlLoadingView } from "./pnl-live";
import type { PnlInitial } from "./pnl-screen";
import { PnlFixtureScreen } from "./pnl-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;

/** ?preset=…&from=…&to=…&platform=…&compare=off for the snapshot preview. */
function liveInitial(params: URLSearchParams): PnlInitial {
  const initial: PnlInitial = {};
  const from = params.get("from");
  const to = params.get("to");
  const preset = params.get("preset") ?? (from && to ? "custom" : null);
  if (preset && PRESETS.includes(preset)) initial.preset = preset as OwnerDatePreset;
  if (initial.preset === "custom") {
    if (from && to) initial.custom = { from, toInclusive: to };
    else delete initial.preset;
  }
  const platform = params.get("platform") ?? params.get("platforms");
  if (platform === "zomato" || platform === "swiggy") initial.platform = platform;
  if (params.get("compare") === "off") initial.compare = "off";
  if (params.get("view") === "outlet") initial.view = "outlet";
  return initial;
}

/** The live page remounts on a new range or app, not when ?view= changes. */
function liveKey(params: URLSearchParams): string {
  const copy = new URLSearchParams(params);
  copy.delete("view");
  return copy.toString();
}

/**
 * Dev-only P&L at /owner-pnl. No account, made-up figures only.
 * ?outlets=3 · ?platforms=zomato · ?settled=all · ?empty=payout · ?compare=off
 * ?costs=all|partial|outlets|none · ?negative=1 · ?zero=1 · ?ads=estimated|missing · ?lag=swiggy
 * ?view=outlet · ?state=loading|error
 *
 * Snapshot preview: with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads that restaurant from
 * the API instead (a local preview API on a database copy, never in git).
 */
export default function PnlPage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LivePnl
          key={liveKey(params)}
          restaurantId={previewRestaurant}
          showSidebar
          initial={liveInitial(params)}
          costsLink="/owner-costs"
          fallback={<p className="p-8">Live P&L is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const state = params.get("state");
  if (state === "loading" || state === "error") {
    return (
      <div className="ecomnomics" data-theme="light">
        {state === "loading" ? (
          <PnlLoadingView />
        ) : (
          <PnlFailedView onRetry={() => undefined} busy={false} />
        )}
      </div>
    );
  }
  const compare = params.get("compare") === "off" ? "off" : "on";
  return (
    <div className="ecomnomics" data-theme="light">
      <PnlFixtureScreen
        fixture={pnlFixtureOptionsFromSearch(params.toString())}
        compareDefault={compare}
        initial={params.get("view") === "outlet" ? { view: "outlet" } : undefined}
        costsLink="/owner-costs"
      />
    </div>
  );
}
