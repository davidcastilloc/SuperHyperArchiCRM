import '@shac/ui/globals.css';

import { StrictMode, useEffect, useMemo, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RouterProvider, createRootRoute, createRoute, createRouter,
  useNavigate, useParams, useRouterState,
} from '@tanstack/react-router';
import { clearAuthSession, setAuthSession, useAuthSession, type AuthSession } from './lib/authSession';
import { installVitePreloadErrorRecovery } from './lib/chunkRecovery';
import { installCryptoRandomUuidPolyfill } from './lib/cryptoPolyfill';
import {
  buildStableActiveProfile, MarketProfileProvider, resolveRouteDensity,
  useMarketVocabulary, useNetworkOnline, usePersistedTheme, type ActiveMarketProfile,
} from './lib/marketProfile';
import { listOfflineQueue } from './lib/offlineQueue';
import { createShacQueryClient } from './lib/queryClient';
import { createRpcClient } from './lib/rpc';
import { useBranchRealtimeSync } from './lib/useBranchRealtimeSync';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from './nav';
import { AuthPage } from './views/AuthPage';
import { PublicFormView } from './views/PublicFormAndQuoteView';
import { PublicQuoteView } from './views/PublicQuoteView';
import { RootShellFrame } from './views/RootShellFrame';
import { AppNotFoundView, AppRouteErrorView, AppStatusRouteView, RouteLoadingFallback } from './views/SystemStatusViews';
import type { Phase2ViewProps } from './views/phase2-format';
import {
  AiAgentSettingsView, AppStoreView, AuditLogsView, AutomationView, CatalogStructureView, CatalogView,
  ClaimsAndServicesView, ClinicalEhrView, CondoResidentHubView, CustomFieldsView,
  CustomerTasksView, DashboardView, DealsKanbanView, DemoAndSopCenterView,
  EudrComplianceView, FinanceView, FormsBuilderView, HeliosSecurityView,
  HospitalityPmsView, IamAdminView, IntegrationsHubView, LabelsAndFleetView,
  LegalPracticeView, PartiesView, PortalView, PosView, ProjectsBoardView,
  PromotionsView, PublicAiChatView, QuotesView, SalesOrdersView, SmartCheckKioskView, StaffHubView, SurfaceLabView,
  WmsLocationsView, WmsView, WorkflowsVisualView,
} from './lazyViews';

/** Returns true for unauthenticated external portal routes (/f/*, /quote/*, /chat, /chat/*). */
export function isPublicPortalPathname(pathname: string): boolean {
  return (
    pathname.startsWith('/f/') ||
    pathname.startsWith('/quote/') ||
    pathname === '/chat' ||
    pathname === '/surface-lab' ||
    pathname.startsWith('/chat/')
  );
}

const queryClient = createShacQueryClient();
export const rpcClient = createRpcClient(
  typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787',
);

function RootLayout() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [theme, toggleTheme] = usePersistedTheme(pathname);
  const [aiOpen, setAiOpen] = useState(false);
  const isOnline = useNetworkOnline();
  const session = useAuthSession();

  const isPublicPortalRoute = isPublicPortalPathname(pathname);
  const isExternalShell = isPublicPortalRoute || pathname === '/kiosk/price-check' || !session;

  const bootstrapQuery = useQuery({
    queryKey: ['auth', 'bootstrap'],
    enabled: !isPublicPortalRoute,
    queryFn: async () => {
      const res = await rpcClient.api.auth.bootstrap.$get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  const activeBranchId = session?.actor.orgId ?? bootstrapQuery.data?.branches[0]?.id;
  useBranchRealtimeSync(session && !isPublicPortalRoute ? activeBranchId : undefined, session?.actor.tenantId);

  const queueQuery = useQuery({
    queryKey: ['pos', 'offlineQueue'],
    enabled: Boolean(session),
    queryFn: () => listOfflineQueue(),
  });

  const branches = bootstrapQuery.data?.branches ?? DEFAULT_BRANCHES;
  const activeProfile: ActiveMarketProfile = useMemo(
    () => buildStableActiveProfile(bootstrapQuery.data, activeBranchId, branches, DEFAULT_PROFILE),
    [bootstrapQuery.data, activeBranchId, branches],
  );

  useEffect(() => {
    if (!session) return undefined;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || pathname === '/pos') return;
      if (e.key === 'F2' && activeProfile.activeModules.includes('pos')) {
        e.preventDefault();
        void navigate({ to: '/pos' });
      } else if (e.key === 'F4' && activeProfile.activeModules.includes('pos')) {
        e.preventDefault();
        void navigate({ to: '/kiosk/price-check' });
      } else if (e.key === 'F6' && activeProfile.activeModules.includes('wms')) {
        e.preventDefault();
        void navigate({ to: '/wms' });
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, pathname, activeProfile.activeModules, navigate]);

  const pendingMutations = queueQuery.data?.length ?? 0;
  const syncStatus = !isOnline || pendingMutations > 0 ? 'offline' : 'online';
  const activeBranchName = session?.actor.branchName ?? branches[0]?.name ?? 'Casa Matriz';
  const density = resolveRouteDensity(pathname);

  async function handleSwitchBranch(branchId: string) {
    const res = await rpcClient.api.auth['switch-branch'].$post({ json: { branchId } });
    if (!res.ok) return;
    const nextSession = (await res.json()) as AuthSession;
    setAuthSession(nextSession);
    void qc.invalidateQueries();
  }

  async function handleLogout() {
    await rpcClient.api.auth.logout.$post().catch(() => undefined);
    clearAuthSession();
    void navigate({ to: '/auth' });
  }

  return (
    <MarketProfileProvider profile={activeProfile}>
      <RootShellFrame
        rpc={rpcClient}
        activeProfile={activeProfile}
        activeBranchId={activeBranchId}
        activeBranchName={activeBranchName}
        branches={branches}
        pathname={pathname}
        isPublicPortalRoute={isPublicPortalRoute}
        isExternalShell={isExternalShell}
        session={session}
        syncStatus={syncStatus}
        pendingMutations={pendingMutations}
        density={density}
        theme={theme}
        toggleTheme={toggleTheme}
        aiOpen={aiOpen}
        setAiOpen={setAiOpen}
        onNavigate={(href) => void navigate({ to: href })}
        onSwitchBranch={(id) => void handleSwitchBranch(id)}
        onLogout={() => void handleLogout()}
      />
    </MarketProfileProvider>
  );
}

function ViewWrap({ Component }: { Component: ComponentType<Phase2ViewProps> }) {
  const voc = useMarketVocabulary();
  return <Component vocabulary={voc} rpc={rpcClient} />;
}

function HomePage() {
  const navigate = useNavigate();
  const voc = useMarketVocabulary();
  return <DashboardView vocabulary={voc} rpc={rpcClient} onNavigate={(href) => void navigate({ to: href })} />;
}

function OrdersPage() {
  const navigate = useNavigate();
  const voc = useMarketVocabulary();
  return <SalesOrdersView vocabulary={voc} rpc={rpcClient} onNavigate={(href) => void navigate({ to: href })} />;
}

function DemoSopPage() {
  const navigate = useNavigate();
  const voc = useMarketVocabulary();
  return <DemoAndSopCenterView vocabulary={voc} rpc={rpcClient} onNavigate={(href) => void navigate({ to: href })} />;
}

function CasesRedirectPage() {
  const navigate = useNavigate();
  const voc = useMarketVocabulary();
  return <ClinicalEhrView vocabulary={voc} rpc={rpcClient} />;
  void navigate;
}

function RouterNotFound() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return <AppNotFoundView pathname={pathname} onNavigate={(href) => void router.navigate({ to: href })} />;
}

function RouterError({ error, reset }: { error: unknown; reset?: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return <AppRouteErrorView error={error} reset={reset} pathname={pathname} onNavigate={(href) => void router.navigate({ to: href })} />;
}

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: RouterNotFound, errorComponent: RouterError });
export const routeSpecs: Array<[string, () => ReturnType<typeof HomePage>]> = [
  ['/', HomePage],
  ['/auth', () => <AuthPage rpc={rpcClient} onAuthenticated={() => void router.navigate({ to: '/' })} />],
  ['/demo-sop', DemoSopPage],
  ['/tasks', () => <ViewWrap Component={CustomerTasksView} />],
  ['/parties', () => <ViewWrap Component={PartiesView} />],
  ['/deals', () => <ViewWrap Component={DealsKanbanView} />],
  ['/catalog', () => <ViewWrap Component={CatalogView} />],
  ['/categories', () => <ViewWrap Component={CatalogStructureView} />],
  ['/promotions', () => <ViewWrap Component={PromotionsView} />],
  ['/pos', () => <ViewWrap Component={PosView} />],
  ['/orders', OrdersPage],
  ['/quotes', () => <ViewWrap Component={QuotesView} />],
  ['/kiosk/price-check', () => <ViewWrap Component={SmartCheckKioskView} />],
  ['/wms', () => <ViewWrap Component={WmsView} />],
  ['/wms-locations', () => <ViewWrap Component={WmsLocationsView} />],
  ['/labels-fleet', () => <ViewWrap Component={LabelsAndFleetView} />],
  ['/eudr', () => <ViewWrap Component={EudrComplianceView} />],
  ['/claims', () => <ViewWrap Component={ClaimsAndServicesView} />],
  ['/spaces', () => <ViewWrap Component={HospitalityPmsView} />],
  ['/leases', () => <ViewWrap Component={CondoResidentHubView} />],
  ['/clinical-ehr', () => <ViewWrap Component={ClinicalEhrView} />],
  ['/legal-hub', () => <ViewWrap Component={LegalPracticeView} />],
  ['/cases', CasesRedirectPage],
  ['/staff', () => <ViewWrap Component={StaffHubView} />],
  ['/projects', () => <ViewWrap Component={ProjectsBoardView} />],
  ['/finance', () => <ViewWrap Component={FinanceView} />],
  ['/portal', () => <ViewWrap Component={PortalView} />],
  ['/forms', () => <ViewWrap Component={FormsBuilderView} />],
  ['/iam-admin', () => <ViewWrap Component={IamAdminView} />],
  ['/audit-logs', () => <ViewWrap Component={AuditLogsView} />],
  ['/custom-fields', () => <ViewWrap Component={CustomFieldsView} />],
  ['/workflows', () => <ViewWrap Component={WorkflowsVisualView} />],
  ['/automation', () => <ViewWrap Component={AutomationView} />],
  ['/integrations', () => <ViewWrap Component={IntegrationsHubView} />],
  ['/physical', () => <ViewWrap Component={HeliosSecurityView} />],
  ['/app-store', () => <AppStoreView fallbackProfile={DEFAULT_PROFILE} rpc={rpcClient} />],
  ['/ai-agents', () => <ViewWrap Component={AiAgentSettingsView} />],
  ['/chat', () => <PublicAiChatView />],
  ['/surface-lab', () => <SurfaceLabView />],
  ['/f/$slug', () => <PublicFormRoutePage />],
  ['/quote/$orderNumber', () => <PublicQuoteRoutePage />],
  ['/401', () => <AppStatusRouteView code={401} onNavigate={(href) => void router.navigate({ to: href })} />],
  ['/403', () => <AppStatusRouteView code={403} onNavigate={(href) => void router.navigate({ to: href })} />],
  ['/404', () => <AppStatusRouteView code={404} onNavigate={(href) => void router.navigate({ to: href })} />],
  ['/500', () => <AppStatusRouteView code={500} onNavigate={(href) => void router.navigate({ to: href })} />],
  ['/503', () => <AppStatusRouteView code={503} onNavigate={(href) => void router.navigate({ to: href })} />],
  ['/offline', () => <AppStatusRouteView code="offline" onNavigate={(href) => void router.navigate({ to: href })} />],
];

function PublicFormRoutePage() {
  const { slug = '' } = useParams({ strict: false }) as { slug?: string };
  return <PublicFormView slug={slug} />;
}

function PublicQuoteRoutePage() {
  const { orderNumber = '' } = useParams({ strict: false }) as { orderNumber?: string };
  return <PublicQuoteView orderNumber={orderNumber} />;
}

const routeTree = rootRoute.addChildren(
  routeSpecs.map(([path, component]) => createRoute({ getParentRoute: () => rootRoute, path, component })),
);
const router = createRouter({ routeTree, defaultNotFoundComponent: RouterNotFound, defaultErrorComponent: RouterError, defaultPendingComponent: RouteLoadingFallback });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

installCryptoRandomUuidPolyfill();
if (typeof window !== 'undefined') installVitePreloadErrorRecovery();
const rootElement = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
