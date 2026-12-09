import { useSearchParams } from "react-router-dom";
import "../owner.css";
import "../owner-dash.css";
import { toplineFixtureOptionsFromSearch } from "./topline-fixture";
import { ToplineFixtureScreen } from "./topline-screen";

/**
 * Dev-only Topline at /owner-topline. No account, made-up rows only.
 * ?outlets=3 · ?platforms=zomato · ?settled=full|none · ?packaging=off · ?compare=off
 */
export default function ToplinePage() {
  const [params] = useSearchParams();
  const fixture = toplineFixtureOptionsFromSearch(params.toString());
  const compare = params.get("compare") === "off" ? "off" : "on";
  return (
    <div className="ecomnomics" data-theme="light">
      <ToplineFixtureScreen fixture={fixture} compareDefault={compare} />
    </div>
  );
}
