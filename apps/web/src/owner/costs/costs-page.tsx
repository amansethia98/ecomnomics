import type { OwnerCostChange } from "@rakazo/contracts";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { OverviewChrome } from "../overview/overview-screen";
import type { CostsFixtureState } from "./costs-fixture";
import { applyFixtureSave, costsFixture } from "./costs-fixture";
import { CostsFailedView, CostsLoadingView, LiveCosts } from "./costs-live";
import type { CostsSaveResult } from "./costs-screen";
import { CostsScreen } from "./costs-screen";

const STATES: readonly string[] = ["empty", "filled", "outlets", "future"];

/**
 * Dev-only Settings > Your costs at /owner-costs. No account, made-up numbers only.
 * ?state=empty|filled|outlets|future|loading|error · ?outlets=3 · ?staff=1 · ?readonly=1
 * ?example=1 · ?save=changed|offline|error (how the next save answers) · ?focus=rent
 *
 * Snapshot preview: with VITE_OWNER_PREVIEW_RESTAURANT set, the page reads and saves that
 * restaurant through the API instead (a local preview API on a database copy, never in git).
 */
export default function CostsPage() {
  const [params] = useSearchParams();
  const previewRestaurant = import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT;
  const readOnly = params.get("readonly") === "1";
  const links = { pnl: "/owner-pnl" };
  if (previewRestaurant) {
    return (
      <div className="ecomnomics" data-theme="light">
        <LiveCosts
          restaurantId={previewRestaurant}
          readOnly={readOnly}
          showSidebar
          links={links}
          focus={params.get("focus")}
          fallback={<p className="p-8">Your costs are off for this restaurant.</p>}
        />
      </div>
    );
  }
  const state = params.get("state") ?? "empty";
  if (state === "loading" || state === "error") {
    return (
      <div className="ecomnomics" data-theme="light">
        <OverviewChrome current="Settings">
          {state === "loading" ? (
            <CostsLoadingView />
          ) : (
            <CostsFailedView onRetry={() => undefined} busy={false} />
          )}
        </OverviewChrome>
      </div>
    );
  }
  return (
    <div className="ecomnomics" data-theme="light">
      <FixtureCosts
        key={params.toString()}
        state={(STATES.includes(state) ? state : "empty") as CostsFixtureState}
        outlets={Number(params.get("outlets") ?? 2) || 2}
        canEdit={params.get("staff") !== "1" && !readOnly}
        readOnly={readOnly}
        example={params.get("example") === "1"}
        saveAnswer={params.get("save")}
        focus={params.get("focus")}
        links={links}
      />
    </div>
  );
}

function FixtureCosts({
  state,
  outlets,
  canEdit,
  readOnly,
  example,
  saveAnswer,
  focus,
  links,
}: {
  state: CostsFixtureState;
  outlets: number;
  canEdit: boolean;
  readOnly: boolean;
  example: boolean;
  saveAnswer: string | null;
  focus: string | null;
  links: { pnl: string };
}) {
  const [data, setData] = useState(() => costsFixture({ state, outlets, canEdit }));
  const save = async (changes: OwnerCostChange[]): Promise<CostsSaveResult> => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (saveAnswer === "changed" || saveAnswer === "offline" || saveAnswer === "error") {
      return { ok: false, kind: saveAnswer };
    }
    const next = applyFixtureSave(data, changes);
    setData(next);
    return { ok: true, data: next };
  };
  return (
    <CostsScreen
      data={data}
      showSidebar
      links={links}
      onSave={save}
      onReload={() => setData(costsFixture({ state, outlets, canEdit }))}
      readOnly={readOnly}
      example={example}
      focus={focus}
    />
  );
}
