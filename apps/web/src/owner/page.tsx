import { useLingui } from "@lingui/react/macro";
import type { OwnerProfile, OwnerView } from "@rakazo/contracts";
import { indiaCivilDate, parseOwnerView } from "@rakazo/contracts";
import { useEffect, useState } from "react";
import {
  Link,
  Navigate,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { setUiLocale } from "../lib/i18n";
import { useDiscardGuard } from "./discard-guard";
import type { OwnerScreenId } from "./frame";
import { isOwnerScreen, OwnerFrame } from "./frame";
import { MetricState } from "./marks";
import "./owner.css";
import { LiveAccounting } from "./accounting/accounting-live";
import { LiveAds } from "./ads/ads-live";
import { BadRangeView } from "./blocks/bad-range";
import {
  isBackwardsRange,
  lastMonthParams,
  liveInitialFromUrl,
  urlDatesKey,
} from "./blocks/url-dates";
import { LiveCharges } from "./charges/charges-live";
import { LiveCosts } from "./costs/costs-live";
import { LiveDiscounts } from "./discounts/discounts-live";
import { overviewFixture } from "./overview/overview-fixture";
import { LiveOverview } from "./overview/overview-live";
import { OverviewChrome, OverviewScreen } from "./overview/overview-screen";
import { LivePayouts } from "./payouts/payouts-live";
import { LivePnl } from "./pnl/pnl-live";
import { LiveRefunds } from "./refunds/refunds-live";
import type { ProfileDraft } from "./settings";
import { LiveTopline } from "./topline/topline-live";
import { ToplineFixtureScreen } from "./topline/topline-screen";
import "./owner-dash.css";
import { SettingsProfile } from "./settings";

interface RestaurantList {
  restaurants: { id: string; name: string }[];
}

async function ownerJson<T>(path: string, init?: RequestInit, readOnly = false): Promise<T> {
  const headers = new Headers(init?.headers);
  if (readOnly) headers.set("x-owner-view", "readonly");
  const response = await fetch(path, { ...init, headers, credentials: "include" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

/** Live pages that show the backwards-dates message in their own frame (Accounting has its own). */
const BAD_RANGE_CURRENT: Record<string, string> = {
  overview: "Overview",
  topline: "Topline",
  payouts: "Payouts",
  charges: "Charges",
  refunds: "Refunds",
  discounts: "Discounts",
  pnl: "P&L",
  ads: "Advertisements",
};

export function OwnerPage() {
  const { t } = useLingui();
  const { restaurantId, screen: routeScreen } = useParams();
  // Settings > Your costs has its own address under Settings.
  const costsPage = useMatch("/restaurants/:restaurantId/settings/costs") !== null;
  const screenParam = costsPage ? "settings" : routeScreen;
  const [params, setParams] = useSearchParams();
  // Typed dates in the address (?preset=…&from=…&to=…&platform=…&compare=…) open every live page.
  const urlInitial = liveInitialFromUrl(params);
  const urlBackwards = isBackwardsRange(urlInitial);
  const datesKey = urlDatesKey(params);
  const showLastMonth = () => setParams((current) => lastMonthParams(current), { replace: true });
  const readOnly = params.get("readonly") === "1";
  const navigate = useNavigate();
  const today = indiaCivilDate(new Date());
  const [restaurants, setRestaurants] = useState<RestaurantList | null>(null);
  const [profile, setProfile] = useState<OwnerProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let live = true;
    ownerJson<RestaurantList>("/api/v1/restaurants", undefined, readOnly)
      .then((list) => {
        if (live) setRestaurants(list);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [readOnly]);

  useEffect(() => {
    if (!restaurantId) return;
    let live = true;
    setProfile(null);
    ownerJson<OwnerProfile>(`/api/v1/restaurants/${restaurantId}/profile`, undefined, readOnly)
      .then((next) => {
        if (live) setProfile(next);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [restaurantId, readOnly]);

  const confirmLeave = useDiscardGuard(dirty, t`Leave without saving?`);

  if (failed) {
    return <p className="p-8 text-body">{t`Couldn't open this restaurant.`}</p>;
  }
  if (!restaurants || (restaurantId && !profile)) {
    return <p className="p-8 text-muted-foreground">{t`Loading`}</p>;
  }
  if (!restaurantId) {
    const only = restaurants.restaurants[0];
    if (restaurants.restaurants.length === 1 && only) {
      return <Navigate to={`/restaurants/${only.id}/home`} replace />;
    }
    if (restaurants.restaurants.length === 0) {
      return (
        <div className="ecomnomics min-h-svh bg-muted p-8" data-theme="light">
          <h1 className="text-heading3 font-medium">{t`Ecomnomics`}</h1>
          <p className="mt-4">
            <MetricState kind="empty" />
          </p>
        </div>
      );
    }
    return (
      <div className="ecomnomics min-h-svh bg-muted p-8" data-theme="light">
        <h1 className="mb-4 text-heading3 font-medium">{t`Ecomnomics`}</h1>
        <ul className="flex flex-col gap-2">
          {restaurants.restaurants.map((restaurant) => (
            <li key={restaurant.id}>
              <a className="text-primary" href={`/restaurants/${restaurant.id}/home`}>
                {restaurant.name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (!profile) return null;
  const screen: OwnerScreenId = isOwnerScreen(screenParam) ? screenParam : "home";
  if (!isOwnerScreen(screenParam)) {
    return (
      <Navigate to={`/restaurants/${restaurantId}/home${readOnly ? "?readonly=1" : ""}`} replace />
    );
  }
  const base = `/restaurants/${restaurantId}`;
  const keep = readOnly ? "?readonly=1" : "";
  // The approved Overview draws its own sidebar. Only pages that exist link anywhere.
  const sidebarLinks = {
    Briefing: `${base}/home${keep}`,
    Overview: `${base}/overview${keep}`,
    Topline: `${base}/topline${keep}`,
    Payouts: `${base}/payouts${keep}`,
    Advertisements: `${base}/ads${keep}`,
    Discounts: `${base}/discounts${keep}`,
    Charges: `${base}/charges${keep}`,
    Refunds: `${base}/refunds${keep}`,
    "P&L": `${base}/pnl${keep}`,
    "Accounting Summary": `${base}/accounting${keep}`,
    Settings: `${base}/settings${keep}`,
  };
  const view = effectiveView(parseOwnerView(params, today), profile);
  const setView = (next: OwnerView) => {
    const params = new URLSearchParams();
    params.set("range", next.range);
    params.set("platform", next.platform);
    if (next.outlet !== "all") params.set("outlet", next.outlet);
    if (readOnly) params.set("readonly", "1");
    if (next.range === "custom") {
      params.set("from", next.from);
      params.set("to", next.to);
    }
    navigate({ search: `?${params.toString()}` });
  };
  const save = async (draft: ProfileDraft) => {
    if (readOnly) return;
    setSaving(true);
    setSaveError(false);
    const previousLocale = profile.owner.locale;
    try {
      const next = await ownerJson<OwnerProfile>(`/api/v1/restaurants/${restaurantId}/profile`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownerName: draft.ownerName,
          locale: draft.locale,
          restaurantName: draft.restaurantName,
          outlets: draft.outlets,
        }),
      });
      setProfile(next);
      setDirty(false);
      if (draft.locale !== previousLocale && (draft.locale === "en" || draft.locale === "hi")) {
        await setUiLocale(draft.locale);
      }
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <OwnerFrame
      restaurantId={restaurantId}
      profile={profile}
      screen={screen}
      view={view}
      today={today}
      onView={setView}
      readOnly={readOnly}
      confirmLeave={confirmLeave}
      bare={
        costsPage ||
        screen === "overview" ||
        screen === "topline" ||
        screen === "payouts" ||
        screen === "charges" ||
        screen === "refunds" ||
        screen === "discounts" ||
        screen === "pnl" ||
        screen === "accounting" ||
        screen === "ads"
      }
    >
      {costsPage && restaurantId ? (
        <LiveCosts
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          links={{ profile: `${base}/settings${keep}`, pnl: `${base}/pnl${keep}` }}
          focus={params.get("focus")}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Settings">
              <p className="p-8 text-body">{t`Your costs will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "settings" ? (
        readOnly ? (
          <p>{t`Read only. This view cannot change the restaurant.`}</p>
        ) : (
          <>
            <nav className="mb-4 flex gap-5 text-body-sm font-semibold" aria-label={t`Settings`}>
              <span aria-current="page">{t`Profile`}</span>
              <Link className="text-muted-foreground" to={`${base}/settings/costs${keep}`}>
                {t`Your costs`}
              </Link>
            </nav>
            <SettingsProfile profile={profile} saving={saving} onSave={save} onDirty={setDirty} />
            {saveError ? (
              <p className="mt-3 text-body-sm text-destructive">{t`Couldn't save. Try again.`}</p>
            ) : null}
          </>
        )
      ) : urlBackwards && restaurantId && screen && screen in BAD_RANGE_CURRENT ? (
        <OverviewChrome links={sidebarLinks} current={BAD_RANGE_CURRENT[screen]}>
          <BadRangeView onReset={showLastMonth} />
        </OverviewChrome>
      ) : screen === "overview" && restaurantId ? (
        <LiveOverview
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            import.meta.env.DEV ? (
              <OverviewScreen
                showSidebar
                sidebarLinks={sidebarLinks}
                data={overviewFixture({
                  outlets: profile.outlets.length || 1,
                  platforms: linkedPlatforms(profile),
                })}
              />
            ) : (
              <OverviewChrome links={sidebarLinks}>
                <p className="p-8 text-body">{t`Overview figures will appear here once this restaurant's metrics are connected.`}</p>
              </OverviewChrome>
            )
          }
        />
      ) : screen === "topline" && restaurantId ? (
        <LiveTopline
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            import.meta.env.DEV ? (
              <ToplineFixtureScreen
                sidebarLinks={sidebarLinks}
                fixture={{
                  outlets: profile.outlets.length || 1,
                  platforms: linkedPlatforms(profile),
                }}
              />
            ) : (
              <OverviewChrome links={sidebarLinks} current="Topline">
                <p className="p-8 text-body">{t`Topline figures will appear here once this restaurant's daily reports are connected.`}</p>
              </OverviewChrome>
            )
          }
        />
      ) : screen === "payouts" && restaurantId ? (
        <LivePayouts
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Payouts">
              <p className="p-8 text-body">{t`Payouts figures will appear here once this restaurant's payout reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "charges" && restaurantId ? (
        <LiveCharges
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Charges">
              <p className="p-8 text-body">{t`Charges figures will appear here once this restaurant's payout reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "refunds" && restaurantId ? (
        <LiveRefunds
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Refunds">
              <p className="p-8 text-body">{t`Refunds figures will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "discounts" && restaurantId ? (
        <LiveDiscounts
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Discounts">
              <p className="p-8 text-body">{t`Discounts figures will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "pnl" && restaurantId ? (
        <LivePnl
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          costsLink={`${base}/settings/costs${keep}`}
          fallback={
            <OverviewChrome links={sidebarLinks} current="P&L">
              <p className="p-8 text-body">{t`P&L figures will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "accounting" && restaurantId ? (
        <LiveAccounting
          key={datesKey}
          initial={{
            ...urlInitial,
            ...(params.get("view") === "outlet" ? { view: "outlet" } : {}),
          }}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          pnlLink={`${base}/pnl${keep}`}
          profileLink={
            readOnly || profile.canEdit === false ? undefined : `${base}/settings${keep}`
          }
          fallback={
            <OverviewChrome links={sidebarLinks} current="Accounting Summary">
              <p className="p-8 text-body">{t`Accounting figures will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : screen === "ads" && restaurantId ? (
        <LiveAds
          key={datesKey}
          initial={urlInitial}
          restaurantId={restaurantId}
          readOnly={readOnly}
          sidebarLinks={sidebarLinks}
          fallback={
            <OverviewChrome links={sidebarLinks} current="Advertisements">
              <p className="p-8 text-body">{t`Ads figures will appear here once this restaurant's reports are connected.`}</p>
            </OverviewChrome>
          }
        />
      ) : profile.outlets.length === 0 && screen === "home" ? (
        <MetricState kind="empty" />
      ) : (
        <Placeholder />
      )}
    </OwnerFrame>
  );
}

function effectiveView(view: OwnerView, profile: OwnerProfile): OwnerView {
  const linked = new Set(
    profile.outlets.flatMap((outlet) =>
      outlet.connections
        .filter((connection) => connection.status !== "not_connected")
        .map((connection) => connection.platform),
    ),
  );
  const platform = linked.size === 1 ? ([...linked][0] ?? view.platform) : view.platform;
  const known = profile.outlets.some((item) => item.id === view.outlet);
  const outlet =
    profile.outlets.length < 2 || view.outlet === "all" || !known ? "all" : view.outlet;
  return { ...view, platform, outlet };
}

function Placeholder() {
  const { t } = useLingui();
  return <p className="text-muted-foreground">{t`Coming soon`}</p>;
}

function linkedPlatforms(profile: OwnerProfile): Array<"zomato" | "swiggy"> {
  const linked = new Set<"zomato" | "swiggy">();
  for (const outlet of profile.outlets) {
    for (const connection of outlet.connections) {
      if (connection.status !== "not_connected") linked.add(connection.platform);
    }
  }
  const list = [...linked];
  return list.length > 0 ? list : ["zomato", "swiggy"];
}
