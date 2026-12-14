import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { accountingFixtureOptionsFromSearch } from "./accounting-fixture";
import {
  AccountingBadRangeView,
  AccountingFailedView,
  AccountingLoadingView,
  LiveAccounting,
} from "./accounting-live";
import type { AccountingInitial } from "./accounting-screen";
import { AccountingFixtureScreen } from "./accounting-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;

/** ?preset=…&from=…&to=…&platform=…&view=outlet */
function initialFrom(params: URLSearchParams): AccountingInitial {
  const initial: AccountingInitial = {};
  const from = params.get("from");
  const to = params.get("to");
  const preset = params.get("preset") ?? (from && to ? "custom" : null);
  if (preset && PRESETS.includes(preset)) initial.preset = preset as OwnerDatePreset;
  if (initial.preset === "custom") {
    if (from && to) initial.custom = { from, toInclusive: to };
    else delete initial.preset;
  }
  const platform = params.get("platform");
  if (platform === "zomato" || platform === "swiggy") initial.platform = platform;
  if (params.get("view") === "outlet") initial.view = "outlet";
  return initial;
}

function liveKey(params: URLSearchParams): string {
  const copy = new URLSearchParams(params);
  copy.delete("view");
  return copy.toString();
}

/**
 * Dev-only Accounting Summary at /owner-accounting. No account, made-up figures only.
 * ?outlets=3 · ?platforms=zomato · ?settled=all · ?empty=payout · ?late=1 · ?gst=blank
 * ?adsgst=0 · ?gap=1 · ?noamount=1 · ?gstin=restaurant|outlet · ?view=outlet
 * ?state=loading|error
 *
 * Snapshot preview: with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads that restaurant from
 * the API instead (a local preview API on a database copy, never in git).
 */
export default function AccountingPage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveAccounting
          key={liveKey(params)}
          restaurantId={previewRestaurant}
          showSidebar
          initial={initialFrom(params)}
          pnlLink="/owner-pnl"
          fallback={<p className="p-8">Live Accounting Summary is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const initial = initialFrom(params);
  if (
    initial.preset === "custom" &&
    initial.custom &&
    initial.custom.from > initial.custom.toInclusive
  ) {
    return (
      <div className="ecomnomics" data-theme="light">
        <AccountingBadRangeView onReset={() => window.location.assign(window.location.pathname)} />
      </div>
    );
  }
  const state = params.get("state");
  if (state === "loading" || state === "error") {
    return (
      <div className="ecomnomics" data-theme="light">
        {state === "loading" ? (
          <AccountingLoadingView />
        ) : (
          <AccountingFailedView onRetry={() => undefined} busy={false} />
        )}
      </div>
    );
  }
  return (
    <div className="ecomnomics" data-theme="light">
      <AccountingFixtureScreen
        key={liveKey(params)}
        fixture={accountingFixtureOptionsFromSearch(params.toString())}
        initial={initialFrom(params)}
      />
    </div>
  );
}
