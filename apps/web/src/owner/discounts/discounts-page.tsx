import type { OwnerDatePreset } from "@rakazo/contracts";
import { OWNER_DATE_PRESETS } from "@rakazo/contracts";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { discountsFixtureOptionsFromSearch } from "./discounts-fixture";
import { LiveDiscounts } from "./discounts-live";
import type { DiscountsInitial } from "./discounts-screen";
import { DiscountsFixtureScreen } from "./discounts-screen";

const PRESETS: readonly string[] = OWNER_DATE_PRESETS;

/** ?preset=…&from=…&to=…&platform=…&compare=off for the snapshot preview. */
function liveInitial(params: URLSearchParams): DiscountsInitial {
  const initial: DiscountsInitial = {};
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
  return initial;
}

/** The live page remounts on a new range or app, not when ?card= changes. */
function liveKey(params: URLSearchParams): string {
  const copy = new URLSearchParams(params);
  copy.delete("card");
  return copy.toString();
}

/**
 * Dev-only Discounts at /owner-discounts. No account, made-up figures only.
 * ?outlets=3 · ?platforms=zomato · ?settled=all · ?empty=payout · ?compare=off · ?card=
 *
 * Snapshot preview: with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads that restaurant from
 * the API instead (a local preview API on a database copy, never in git).
 */
export default function DiscountsPage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveDiscounts
          key={liveKey(params)}
          restaurantId={previewRestaurant}
          showSidebar
          initial={liveInitial(params)}
          fallback={<p className="p-8">Live Discounts is off for this restaurant.</p>}
        />
      </div>
    );
  }
  const compare = params.get("compare") === "off" ? "off" : "on";
  return (
    <div className="ecomnomics" data-theme="light">
      <DiscountsFixtureScreen
        fixture={discountsFixtureOptionsFromSearch(params.toString())}
        compareDefault={compare}
      />
    </div>
  );
}
