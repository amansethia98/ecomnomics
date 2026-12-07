import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { OverviewScreen, overviewDataFromSearch } from "./overview-screen";

/** Dev-only Overview at /owner-overview. No account, made-up fixtures only. */
export default function OverviewPage() {
  const [params] = useSearchParams();
  const data = overviewDataFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  // Same ancestor class as OwnerFrame, so the empty-dash rule can hit this root.
  return (
    <div className="ecomnomics" data-theme="light">
      <OverviewScreen data={data} showSidebar compareDefault={compare} />
    </div>
  );
}
