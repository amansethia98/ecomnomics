import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { toplineDataFromSearch } from "./topline-fixture";
import { ToplineScreen } from "./topline-screen";

/** Dev-only Topline at /owner-topline. No account, made-up fixtures only. */
export default function ToplinePage() {
  const [params] = useSearchParams();
  const data = toplineDataFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  // Same ancestor class as OwnerFrame, like the dev Overview page.
  return (
    <div className="ecomnomics" data-theme="light">
      <ToplineScreen data={data} showSidebar compareDefault={compare} />
    </div>
  );
}
