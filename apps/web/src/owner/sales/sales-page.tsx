import { useLingui } from "@lingui/react/macro";
import type { OwnerProfile, OwnerView } from "@rakazo/contracts";
import { ownerRangeBounds } from "@rakazo/contracts";
import { useEffect, useState } from "react";
import { BrandLockup, PhoneBrand } from "../brand";
import { OwnerFrame, OwnerSidebarNav } from "../frame";
import "../owner.css";
import type { MetricsSource } from "../blocks/source";
import { resolveSource } from "../blocks/source";
import { salesFixtureSource } from "./sales-fixture";
import { SalesScreen } from "./sales-screen";

/**
 * Dev-only page for the Sales screen: made-up numbers by default,
 * `?snapshot=<url>` for a saved bundle of real reads, `?api=<url>` for a local
 * copy of the service. `?derived=0` makes the made-up service refuse the
 * derived figures, to see the screen without them.
 *
 * Made-up shapes for the scaling checks: `?outlets=12` (long made-up outlet
 * names), `?platforms=zomato,swiggy,ondc` (any number of platforms) and
 * `?scale=10000` (very big numbers). `?frame=app` draws the screen inside the
 * real owner app frame (sidebar, phone header and tab bar) instead of the
 * dev page's own light frame. `?delay=1500` holds every made-up read back that
 * long, to watch the skeleton, the bot and the hand-over to the data.
 */
export default function OwnerSalesPage() {
  const [source, setSource] = useState<MetricsSource | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const query = new URLSearchParams(window.location.search);
    const derived = query.get("derived") !== "0";
    const outlets = Number(query.get("outlets")) || undefined;
    const platforms = query.get("platforms")?.split(",").filter(Boolean);
    const scale = Number(query.get("scale")) || undefined;
    const delay = Number(query.get("delay")) || 0;
    resolveSource(window.location.search, () =>
      slowed(salesFixtureSource({ derived, outlets, platforms, scale }), delay),
    ).then(
      (found) => live && setSource(found),
      (error: unknown) =>
        live && setFailure(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, []);
  if (failure) {
    return (
      <p className="m-6 text-body" role="alert">
        {failure}
      </p>
    );
  }
  if (new URLSearchParams(window.location.search).get("frame") === "app") {
    // The frame is drawn from the first render; the screen inside shows its loading state.
    return <SalesInAppFrame source={source ?? pendingSource()} pending={!source} />;
  }
  return <SalesDev source={source} />;
}

/** The made-up source with every read held back `delay` ms (dev only, to watch loading). */
function slowed(source: MetricsSource, delay: number): MetricsSource {
  if (delay <= 0) return source;
  return {
    context: source.context,
    read: (params) =>
      new Promise((resolve) => window.setTimeout(resolve, delay)).then(() => source.read(params)),
  };
}

/** A source whose figures never come: the screen's loading state, before the real source is known. */
function pendingSource(): MetricsSource {
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return {
    context: {
      restaurantName: "",
      today,
      hourIst: 12,
      outlets: [{ id: "pending", name: "" }],
      platforms: ["zomato", "swiggy"],
      moneyWent: null,
    } as unknown as MetricsSource["context"],
    read: () => new Promise(() => undefined),
  };
}

/** A made-up owner profile from the source's outlets, for the real frame. */
function devProfile(source: MetricsSource): OwnerProfile {
  const linked = source.context.platforms.filter(
    (name): name is "zomato" | "swiggy" => name === "zomato" || name === "swiggy",
  );
  return {
    restaurant: { id: "dev", name: source.context.restaurantName, timezone: "Asia/Kolkata" },
    owner: { name: "Sample Owner", email: "owner@example.com", locale: "en" },
    outlets: source.context.outlets.map((outlet) => ({
      id: outlet.id,
      name: outlet.name,
      city: "Sample City",
      connections: linked.map((platform) => ({ platform, status: "connected" as const })),
    })),
  };
}

/** The Sales screen inside the real owner app frame, as the signed-in app draws it. */
function SalesInAppFrame({
  source,
  pending = false,
}: {
  source: MetricsSource;
  pending?: boolean;
}) {
  const today = source.context.today;
  const [view, setView] = useState<OwnerView>(() => ({
    range: "7d",
    platform: "both",
    outlet: "all",
    ...ownerRangeBounds("7d", today),
  }));
  return (
    <OwnerFrame
      restaurantId="dev"
      profile={devProfile(source)}
      screen="sales"
      view={view}
      today={today}
      onView={setView}
      confirmLeave={() => true}
    >
      <SalesScreen key={pending ? "pending" : "ready"} source={source} />
    </OwnerFrame>
  );
}

function SalesDev({ source }: { source: MetricsSource | null }) {
  const { t } = useLingui();
  return (
    <div
      className="ecomnomics flex min-h-svh max-w-full overflow-x-clip bg-muted text-foreground"
      data-theme="light"
    >
      <aside className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-background p-3 md:flex">
        <BrandLockup />
        <OwnerSidebarNav
          base="/owner-sales"
          search=""
          outletCount={source?.context.outlets.length ?? 0}
          onNavigate={() => false}
        />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-col gap-2 px-4 py-4 md:px-8">
          <PhoneBrand />
          <h1 className="text-heading3 font-medium">{t`Sales`}</h1>
        </header>
        <main className="min-w-0 flex-1 px-4 pb-24 md:px-8 md:pb-10">
          {/* While a snapshot or the service is still on its way, the screen's own loading
              state shows (same header, filter and skeleton boxes), so nothing moves when it lands. */}
          <SalesScreen key={source ? "ready" : "pending"} source={source ?? pendingSource()} />
        </main>
      </div>
    </div>
  );
}
