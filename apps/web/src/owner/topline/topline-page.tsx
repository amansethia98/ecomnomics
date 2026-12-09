import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { toplineFixtureOptionsFromSearch } from "./topline-fixture";
import { LiveTopline } from "./topline-live";
import type { ToplineLiveQuery } from "./topline-screen";
import { ToplineFixtureScreen } from "./topline-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;

/** `?preset=…&from=…&to=…&platform=…&compare=off` for the snapshot preview. */
function liveInitial(params: URLSearchParams): Partial<ToplineLiveQuery> {
  const initial: Partial<ToplineLiveQuery> = {};
  const from = params.get("from");
  const to = params.get("to");
  const preset = params.get("preset") ?? (from && to ? "custom" : null);
  if (preset && PRESETS.includes(preset)) initial.preset = preset as OwnerDatePreset;
  if (initial.preset === "custom") {
    if (from && to) initial.custom = { from, toInclusive: to };
    else delete initial.preset;
  }
  const platform = params.get("platform") ?? params.get("platforms");
  if (platform === "zomato" || platform === "swiggy")
    initial.platform = platform;
  if (params.get("compare") === "off") initial.compare = "off";
  return initial;
}

/**
 * Dev-only Topline at /owner-topline. No account, made-up rows only.
 * ?outlets=3 · ?platforms=zomato · ?settled=full|none · ?packaging=off · ?compare=off
 *
 * Snapshot preview: when the dev server runs with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads
 * that restaurant from the API instead (a local preview API on a database copy, never in git).
 * Then ?preset=last_30 · ?from=YYYY-MM-DD&to=YYYY-MM-DD · ?platform=zomato · ?compare=off apply.
 */
export default function ToplinePage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveTopline
          key={params.toString()}
          restaurantId={previewRestaurant}
          showSidebar
          initial={liveInitial(params)}
          fallback={<p className="p-8">Live Topline is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const fixture = toplineFixtureOptionsFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  return (
    <div className="ecomnomics" data-theme="light">
      <ToplineFixtureScreen fixture={fixture} compareDefault={compare} />
    </div>
  );
}
