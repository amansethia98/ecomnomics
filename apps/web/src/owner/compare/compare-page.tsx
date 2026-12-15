import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { compareFixtureOptionsFromSearch } from "./compare-fixture";
import { LiveCompare } from "./compare-live";
import type { CompareInitial } from "./compare-screen";
import { CompareFixtureScreen } from "./compare-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;

/** ?preset=…&from=…&to=…&platform=…&compare=off&view=apps|outlets for the snapshot preview. */
function liveInitial(params: URLSearchParams): CompareInitial {
  const initial: CompareInitial = {};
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
  const view = params.get("view");
  if (view === "apps" || view === "outlets") initial.view = view;
  return initial;
}

function liveKey(params: URLSearchParams): string {
  const copy = new URLSearchParams(params);
  return copy.toString();
}

/**
 * Dev-only Compare at /owner-compare. No account, made-up figures only.
 * ?outlets=3 · ?appsKind=both|live|partial|zero|empty · ?platforms=zomato · ?view=outlets
 * · ?menu=empty|connect|hidden · ?noEarlier=1 · ?restated=1 · ?compare=off
 */
export default function ComparePage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveCompare
          key={liveKey(params)}
          restaurantId={previewRestaurant}
          showSidebar
          initial={liveInitial(params)}
          fallback={<p className="p-8">Live Compare is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const compare = params.get("compare") === "off" ? "off" : "on";
  return (
    <div className="ecomnomics" data-theme="light">
      <CompareFixtureScreen
        fixture={compareFixtureOptionsFromSearch(params.toString())}
        compareDefault={compare}
      />
    </div>
  );
}
