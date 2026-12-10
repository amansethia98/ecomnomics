import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { LiveOverview } from "./overview-live";
import type { OverviewLiveQuery } from "./overview-screen";
import { OverviewScreen, overviewDataFromSearch } from "./overview-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Snapshot preview filters from the URL: preset, from/to, platform, compare. */
function liveInitial(params: URLSearchParams): Partial<OverviewLiveQuery> {
  const initial: Partial<OverviewLiveQuery> = {};
  const from = params.get("from");
  const to = params.get("to") ?? params.get("toInclusive");
  const preset = params.get("preset") ?? (from && to ? "custom" : null);
  if (preset && PRESETS.includes(preset)) initial.preset = preset as OwnerDatePreset;
  if (initial.preset === "custom") {
    if (from && to && ISO_DAY.test(from) && ISO_DAY.test(to) && from <= to) {
      initial.custom = { from, toInclusive: to };
    } else {
      delete initial.preset;
    }
  }
  const platform = params.get("platform") ?? params.get("platforms");
  if (platform === "zomato" || platform === "swiggy") initial.platform = platform;
  if (params.get("compare") === "off") initial.compare = "off";
  return initial;
}

/**
 * Dev-only Overview at /owner-overview. No account, made-up fixtures only.
 *
 * Snapshot preview: when the dev server runs with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads
 * that restaurant from the API instead (a local preview API on a database copy, never in git).
 * Then ?preset=last_30 · ?from=YYYY-MM-DD&to=YYYY-MM-DD · ?platform=zomato · ?compare=off apply.
 */
export default function OverviewPage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveOverview
          key={params.toString()}
          restaurantId={previewRestaurant}
          showSidebar
          initial={liveInitial(params)}
          fallback={<p className="p-8">Live Overview is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const data = overviewDataFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  // Same ancestor class as OwnerFrame, so the empty-dash rule can hit this root.
  return (
    <div className="ecomnomics" data-theme="light">
      <OverviewScreen data={data} showSidebar compareDefault={compare} />
    </div>
  );
}
