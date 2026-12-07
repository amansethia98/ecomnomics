import { useSearchParams } from "react-router-dom";
import "../owner-dash.css";
import { toplineDataFromSearch } from "./topline-fixture";
import { ToplineScreen } from "./topline-screen";

/** Dev-only Topline at /owner-topline. No account, made-up fixtures only. */
export default function ToplinePage() {
  const [params] = useSearchParams();
  const data = toplineDataFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  return <ToplineScreen data={data} showSidebar compareDefault={compare} />;
}
