import { Trans, useLingui } from "@lingui/react/macro";
import type { LinkFavicons } from "@rakazo/chat-ui/web";
import { LinkFaviconsContext, RemoteImagesContext } from "@rakazo/chat-ui/web";
import { analyticsScreen } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { LoadingState } from "./components/ai/primitives";
import { CallLayout } from "./components/call/CallLayout";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { MarkdownLinkPrompt } from "./components/markdown-link-prompt";
import { PageLoading } from "./components/PageLoading";
import { SubscriptionGate } from "./components/SubscriptionGate";
import { authClient } from "./lib/auth";
import { getTicketBoardEnabled, subscribeTicketBoardEnabled } from "./lib/bootstrap";
import { syncCallIdentity } from "./lib/call-session";
import { desktopBridge } from "./lib/desktop";
import { syncWebLogoAvatarIdentity } from "./lib/logo-avatar-activity";
import { identifyMonitoringUser } from "./lib/monitoring";
import { markAfterPaint, markOnce } from "./lib/performance";
import { lazyComponent } from "./lib/preload-recovery";
import { QueryUserProvider, setQueryUser } from "./lib/query";
import { remoteImagesPreference } from "./lib/remote-images-preference";
import { hasSignedInBefore, rememberSignedIn } from "./lib/returning-user";
import { rpc } from "./lib/rpc";
import {
  holdAnonymousGate,
  holdUnreachableGate,
  sessionGate,
  sessionRetryDelayMs,
  showSessionUnavailable,
} from "./lib/session-gate";
import {
  MCP_OAUTH_CALLBACK_PATH,
  newAccountDestination,
  SLACK_INSTALL_CALLBACK_PATH,
  signInNext,
} from "./lib/sign-in-next";
import { syncLogOutFailure } from "./lib/sign-out";
import { completeSsoCallback, SSO_CALLBACK_PATH } from "./lib/sso-flow";
import { PlatformAdminPage } from "./owner/admin-screen";
import { OwnerEntry } from "./owner/owner-entry";
import { OwnerPage } from "./owner/page";
import { IntegrationCallbackPage } from "./pages/IntegrationCallback";
import { IntegrationSetupPage } from "./pages/IntegrationSetup";
import { McpOAuthCallbackPage } from "./pages/McpOAuthCallback";
import { SharedPagePage } from "./pages/SharedPage";
import { ShellPage } from "./pages/Shell";
import { SlackInstallCallbackPage } from "./pages/SlackInstallCallback";

/**
 * Dev-only shared-blocks test page. `import.meta.env.DEV` is false in a
 * production build, so the import below is dropped there and the route and its
 * loader are not in the output.
 */
const OwnerBlocksPage = import.meta.env.DEV
  ? lazyComponent(() => import("./owner/blocks/blocks-page").then((module) => module.default))
  : null;
const OWNER_BLOCKS_PATH = "/owner-blocks";
/**
 * The dev-only Overview, Topline and Payouts pages are also kept in a production build made for the
 * read-only snapshot preview (VITE_OWNER_PREVIEW_RESTAURANT set at build time). Without it a
 * production build drops them, as before.
 */
const PREVIEW_PAGES = import.meta.env.DEV || Boolean(import.meta.env.VITE_OWNER_PREVIEW_RESTAURANT);
const OwnerOverviewPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/overview/overview-page").then((module) => module.default))
  : null;
const OWNER_OVERVIEW_PATH = "/owner-overview";
const OwnerToplinePage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/topline/topline-page").then((module) => module.default))
  : null;
const OWNER_TOPLINE_PATH = "/owner-topline";
const OwnerPayoutsPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/payouts/payouts-page").then((module) => module.default))
  : null;
const OWNER_PAYOUTS_PATH = "/owner-payouts";
const OwnerChargesPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/charges/charges-page").then((module) => module.default))
  : null;
const OWNER_CHARGES_PATH = "/owner-charges";
const OwnerRefundsPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/refunds/refunds-page").then((module) => module.default))
  : null;
const OWNER_REFUNDS_PATH = "/owner-refunds";
const OwnerDiscountsPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/discounts/discounts-page").then((module) => module.default))
  : null;
const OWNER_DISCOUNTS_PATH = "/owner-discounts";
const OwnerPnlPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/pnl/pnl-page").then((module) => module.default))
  : null;
const OWNER_PNL_PATH = "/owner-pnl";
const OwnerAccountingPage = PREVIEW_PAGES
  ? lazyComponent(() =>
      import("./owner/accounting/accounting-page").then((module) => module.default),
    )
  : null;
const OWNER_ACCOUNTING_PATH = "/owner-accounting";
const OwnerCostsPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/costs/costs-page").then((module) => module.default))
  : null;
const OWNER_COSTS_PATH = "/owner-costs";
const OwnerAdsPage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/ads/ads-page").then((module) => module.default))
  : null;
const OWNER_ADS_PATH = "/owner-ads";
const OwnerComparePage = PREVIEW_PAGES
  ? lazyComponent(() => import("./owner/compare/compare-page").then((module) => module.default))
  : null;
const OWNER_COMPARE_PATH = "/owner-compare";

const AuthPage = lazyComponent(() => import("./pages/Auth").then((module) => module.AuthPage));
const PasswordResetPage = lazyComponent(() =>
  import("./pages/Auth").then((module) => module.PasswordResetPage),
);
const OnboardingPage = lazyComponent(() =>
  import("./pages/Onboarding").then((module) => module.OnboardingPage),
);
const NotFoundPage = lazyComponent(() =>
  import("./pages/NotFound").then((module) => module.NotFoundPage),
);
const AdminPluginsPage = lazyComponent(() =>
  import("./pages/AdminPluginsPage").then((module) => module.AdminPluginsPage),
);
const AdminAccessPage = lazyComponent(() =>
  import("./pages/AdminAccessPage").then((module) => module.AdminAccessPage),
);
const InvitePage = lazyComponent(() =>
  import("./pages/Invite").then((module) => module.InvitePage),
);
const ArtifactsPage = lazyComponent(() =>
  import("./pages/Artifacts").then((module) => module.ArtifactsPage),
);
const BoardPage = lazyComponent(() => import("./pages/Board").then((module) => module.BoardPage));
const NavLinkPage = lazyComponent(() =>
  import("./pages/NavLinkPage").then((module) => module.NavLinkPage),
);

function SsoCallbackPage() {
  useEffect(() => {
    completeSsoCallback();
  }, []);
  return null;
}

// Link icons come from our API, which fetches and caches them; the browser never asks the site.
const linkFavicons: LinkFavicons = {
  load: (origin) => rpc.links.favicon({ origin }),
};

export function App() {
  const loadRemoteImages = remoteImagesPreference.use();
  return (
    <RemoteImagesContext.Provider value={loadRemoteImages}>
      <LinkFaviconsContext.Provider value={linkFavicons}>
        <ErrorBoundary fallback={<AppFailed />}>
          {window.location.pathname === SSO_CALLBACK_PATH ? (
            <SsoCallbackPage />
          ) : window.location.pathname === "/integrations/callback" ? (
            <IntegrationCallbackPage />
          ) : OwnerBlocksPage && window.location.pathname === OWNER_BLOCKS_PATH ? (
            // The test page needs no account and no API, so it skips the session gate.
            <Suspense fallback={<PageLoading />}>
              <OwnerBlocksPage />
            </Suspense>
          ) : OwnerOverviewPage && window.location.pathname === OWNER_OVERVIEW_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerOverviewPage />
            </Suspense>
          ) : OwnerToplinePage && window.location.pathname === OWNER_TOPLINE_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerToplinePage />
            </Suspense>
          ) : OwnerPayoutsPage && window.location.pathname === OWNER_PAYOUTS_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerPayoutsPage />
            </Suspense>
          ) : OwnerChargesPage && window.location.pathname === OWNER_CHARGES_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerChargesPage />
            </Suspense>
          ) : OwnerRefundsPage && window.location.pathname === OWNER_REFUNDS_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerRefundsPage />
            </Suspense>
          ) : OwnerDiscountsPage && window.location.pathname === OWNER_DISCOUNTS_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerDiscountsPage />
            </Suspense>
          ) : OwnerPnlPage && window.location.pathname === OWNER_PNL_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerPnlPage />
            </Suspense>
          ) : OwnerAccountingPage && window.location.pathname === OWNER_ACCOUNTING_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerAccountingPage />
            </Suspense>
          ) : OwnerCostsPage && window.location.pathname === OWNER_COSTS_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerCostsPage />
            </Suspense>
          ) : OwnerAdsPage && window.location.pathname === OWNER_ADS_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerAdsPage />
            </Suspense>
          ) : OwnerComparePage && window.location.pathname === OWNER_COMPARE_PATH ? (
            <Suspense fallback={<PageLoading />}>
              <OwnerComparePage />
            </Suspense>
          ) : (
            <SessionApp />
          )}
        </ErrorBoundary>
      </LinkFaviconsContext.Provider>
    </RemoteImagesContext.Provider>
  );
}

function SessionApp() {
  const [searchParams] = useSearchParams();
  const next = signInNext(searchParams.get("next"));
  const ticketBoardEnabled = useSyncExternalStore(
    subscribeTicketBoardEnabled,
    getTicketBoardEnabled,
    () => false,
  );
  const session = authClient.useSession();
  const { pathname, search } = useLocation();
  const screen = analyticsScreen(pathname);
  const analyticsUserId = session.data?.user.id;
  const lastScreen = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A pending session is not a sign-out; startup already tagged the signed-in user.
    if (session.isPending) return;
    void identifyMonitoringUser(Boolean(analyticsUserId));
  }, [analyticsUserId, session.isPending]);
  useEffect(() => {
    if (!analyticsUserId) {
      lastScreen.current = undefined;
      return;
    }
    if (!screen) return;
    const key = `${analyticsUserId}:${screen}`;
    if (lastScreen.current === key) return;
    lastScreen.current = key;
    void Promise.resolve()
      .then(() => rpc.analytics.screen({ screen, surface: desktopBridge() ? "desktop" : "web" }))
      .catch(() => undefined);
  }, [analyticsUserId, screen]);
  const gate = sessionGate(session);
  useLayoutEffect(() => {
    if (gate !== "authenticated" && gate !== "anonymous") return;
    syncWebLogoAvatarIdentity(analyticsUserId ?? null);
    syncCallIdentity(analyticsUserId ?? null);
    syncLogOutFailure(gate === "authenticated");
    if (gate === "authenticated") rememberSignedIn();
  }, [gate, analyticsUserId]);
  useEffect(() => {
    if (gate === "authenticated" || gate === "anonymous") setQueryUser(analyticsUserId ?? null);
  }, [gate, analyticsUserId]);
  const [holdingUnreachable, setHoldingUnreachable] = useState(false);
  const nextHolding = holdUnreachableGate(gate, holdingUnreachable);
  if (nextHolding !== holdingUnreachable) setHoldingUnreachable(nextHolding);
  const [holdingAnonymous, setHoldingAnonymous] = useState(false);
  const nextHoldingAnonymous = holdAnonymousGate(gate, holdingAnonymous);
  if (nextHoldingAnonymous !== holdingAnonymous) setHoldingAnonymous(nextHoldingAnonymous);

  useLayoutEffect(() => {
    if (session.isPending) return;
    markOnce("rk:renderer:session-committed");
    markAfterPaint("rk:renderer:session-painted");
  }, [session.isPending]);

  if (showSessionUnavailable(gate, nextHolding)) {
    return <SessionUnavailable refetch={session.refetch} />;
  }
  if (gate === "loading" && !nextHoldingAnonymous) {
    return <PageLoading data-rakazo-app-state="session-pending" />;
  }

  const user = session.data?.user;
  return (
    <QueryUserProvider value={user?.id ?? null}>
      <MarkdownLinkPrompt>
        <div className="h-full" data-rakazo-app-state="ready">
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route
                path="/"
                element={
                  user ? (
                    <OwnerEntry fallback={<Navigate to="/restaurants" replace />} />
                  ) : (
                    <Navigate to={hasSignedInBefore() ? "/sign-in" : "/sign-up"} replace />
                  )
                }
              />
              <Route
                path="/sign-in"
                element={
                  user ? (
                    <Navigate to={next && next !== "/" ? next : "/app"} replace />
                  ) : (
                    <AuthPage key="in" mode="in" />
                  )
                }
              />
              <Route
                path="/sign-up"
                element={
                  user ? (
                    <Navigate to={newAccountDestination(next)} replace />
                  ) : (
                    <AuthPage key="up" mode="up" />
                  )
                }
              />
              <Route
                path="/forgot-password"
                element={
                  user ? (
                    <Navigate to="/restaurants" replace />
                  ) : (
                    <AuthPage key="forgot" mode="forgot" />
                  )
                }
              />
              <Route path="/reset-password" element={<PasswordResetPage />} />
              <Route path="/p/:slugToken" element={<SharedPagePage />} />
              <Route
                path={MCP_OAUTH_CALLBACK_PATH}
                element={
                  user ? (
                    <McpOAuthCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={SLACK_INSTALL_CALLBACK_PATH}
                element={
                  user ? (
                    <SlackInstallCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path="/integrations/setup"
                element={
                  user ? (
                    <IntegrationSetupPage />
                  ) : (
                    <Navigate to="/sign-in?next=/integrations/setup" replace />
                  )
                }
              />
              <Route
                path="/admin/plugins"
                element={
                  user ? (
                    <AdminPluginsPage />
                  ) : (
                    <Navigate to="/sign-in?next=/admin/plugins" replace />
                  )
                }
              />
              <Route
                path="/invite/:token"
                element={
                  user ? (
                    <InvitePage />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                path="/admin/access"
                element={
                  user ? <AdminAccessPage /> : <Navigate to="/sign-in?next=/admin/access" replace />
                }
              />
              <Route element={<CallLayout />}>
                <Route
                  path="/platform-admin"
                  element={
                    user ? (
                      <PlatformAdminPage />
                    ) : (
                      <Navigate to="/sign-in?next=/platform-admin" replace />
                    )
                  }
                />
                <Route
                  path="/restaurants/:restaurantId/settings/costs"
                  element={
                    user ? (
                      <OwnerPage />
                    ) : (
                      <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                    )
                  }
                />
                <Route
                  path="/restaurants/:restaurantId?/:screen?"
                  element={
                    user ? (
                      <OwnerPage />
                    ) : (
                      <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                    )
                  }
                />
              </Route>
              <Route
                element={
                  user ? (
                    <SubscriptionGate fallback={<PageLoading />}>
                      <Outlet />
                    </SubscriptionGate>
                  ) : (
                    <Navigate to="/sign-in" replace />
                  )
                }
              >
                <Route path="/app" element={<OwnerEntry fallback={<ShellPage />} />} />
                <Route path="/app/g/:groupId" element={<ShellPage />} />
                <Route path="/app/:botId" element={<ShellPage />} />
                <Route element={<CallLayout />}>
                  <Route path="/onboarding/:step?" element={<OnboardingPage />} />
                  <Route path="/app/artifacts" element={<ArtifactsPage />} />
                  <Route path="/app/artifacts/:artifactId" element={<ArtifactsPage />} />
                  {ticketBoardEnabled ? <Route path="/app/board" element={<BoardPage />} /> : null}
                  <Route path="/app/x/:linkId" element={<NavLinkPage />} />
                </Route>
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>
      </MarkdownLinkPrompt>
    </QueryUserProvider>
  );
}

/**
 * A session lookup that never reached the server is not a sign-out, so the app
 * waits and retries here instead of routing to sign-in and stranding a signed-in
 * user. Better Auth only polls once a session exists, so the retry lives here.
 */
function SessionUnavailable({ refetch }: { refetch: () => Promise<void> }) {
  const { t } = useLingui();
  const [attempt, setAttempt] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const retryImmediately = useRef(false);
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    let cancelled = false;
    const delay = retryImmediately.current ? 0 : sessionRetryDelayMs(attempt);
    retryImmediately.current = false;
    const timer = setTimeout(() => {
      void refetchRef.current().finally(() => {
        if (!cancelled) setAttempt((value) => value + 1);
      });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attempt, retryKey]);

  return (
    <div className="grid h-full place-items-center bg-background px-6 text-center">
      <div className="flex flex-col items-center">
        <LoadingState label={t`Reconnecting`} />
        <p className="mt-3 text-body text-muted-foreground/80">
          <Trans>Can&apos;t reach the server.</Trans>
        </p>
        <div className="mt-4">
          <Button
            variant="secondary"
            onClick={() => {
              retryImmediately.current = true;
              setAttempt(0);
              setRetryKey((key) => key + 1);
            }}
          >
            <Trans>Retry now</Trans>
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Last resort for a render failure no inner boundary caught: offer a reload instead of a blank page. */
function AppFailed() {
  return (
    <div
      className="grid h-full place-items-center bg-background px-6 text-center"
      data-rakazo-app-state="failed"
    >
      <div className="flex flex-col items-center">
        <p className="text-body text-muted-foreground/80">
          <Trans>Something went wrong. Try again.</Trans>
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            <Trans>Refresh</Trans>
          </Button>
        </div>
      </div>
    </div>
  );
}
