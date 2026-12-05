import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { BrandLockup } from "../brand";
import { OwnerSidebarNav } from "../frame";
import "../owner.css";
import { OwnerLoading, SalesSkeleton } from "../blocks/loader";
import type { MetricsSource } from "../blocks/source";
import { resolveSource } from "../blocks/source";
import { salesFixtureSource } from "./sales-fixture";
import { SalesScreen } from "./sales-screen";

/**
 * Dev-only page for the Sales screen: made-up numbers by default,
 * `?snapshot=<url>` for a saved bundle of real reads, `?api=<url>` for a local
 * copy of the service. `?derived=0` makes the made-up service refuse the
 * derived figures, to see the screen without them.
 */
export default function OwnerSalesPage() {
  const [source, setSource] = useState<MetricsSource | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const derived = new URLSearchParams(window.location.search).get("derived") !== "0";
    resolveSource(window.location.search, () => salesFixtureSource({ derived })).then(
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
  return <SalesDev source={source} />;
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
        <header className="px-4 py-4 md:px-8">
          <h1 className="text-heading3 font-medium">{t`Sales`}</h1>
        </header>
        <main className="min-w-0 flex-1 px-4 pb-24 md:px-8 md:pb-10">
          {source ? <SalesScreen source={source} /> : <OwnerLoading skeleton={<SalesSkeleton />} />}
        </main>
      </div>
    </div>
  );
}
