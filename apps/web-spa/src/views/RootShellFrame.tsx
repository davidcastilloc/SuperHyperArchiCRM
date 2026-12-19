import { Suspense, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Outlet } from '@tanstack/react-router';
import { Bot, Code2, LogOut, UserRound } from 'lucide-react';
import { ExternalPortalShell, ShacAppShell, ViewErrorBoundary } from '@shac/ui';
import {
  applyInstanceThemeToDocument, hydrateTenantBlueprint, installAgentPresentationBridge,
  recordInstanceAction, useInstanceStudio,
} from '../a2ui-lab/instance-studio-store';
import { applyStudioBlueprintCacheUpdate, fetchTenantStudioBlueprint } from '../a2ui-lab/studio-remote-sync';
import { isDarkColor } from '../a2ui-lab/theme-engine';
import {
  filterNavItemsForProfile, isSupportedA2uiRoute, resolveVerticalPovId, VERTICAL_POV_META,
} from '../a2ui-lab/vertical-pov-themes';
import { InstanceLiveScreen, InstanceStudioWorkbench } from '../lazyViews';
import type { AuthSession } from '../lib/authSession';
import { localizeVocabulary } from '../lib/humanLabels';
import { HeaderLocaleSwitch, useLocale, type ActiveMarketProfile } from '../lib/marketProfile';
import type { createRpcClient } from '../lib/rpc';
import { buildNavItems, type DEFAULT_BRANCHES, getDefaultCollapsedGroups } from '../nav';
import { AiAssistantDrawer } from './AiAssistantDrawer';
import { AuthPage } from './AuthPage';
import { RouteLoadingFallback } from './SystemStatusViews';

export interface RootShellFrameProps {
  rpc: ReturnType<typeof createRpcClient>;
  activeProfile: ActiveMarketProfile;
  activeBranchId?: string;
  activeBranchName: string;
  branches: typeof DEFAULT_BRANCHES;
  pathname: string;
  isPublicPortalRoute: boolean;
  isExternalShell: boolean;
  session: AuthSession | null;
  syncStatus: 'online' | 'offline';
  pendingMutations: number;
  density: 'touch' | 'compact';
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  aiOpen: boolean;
  setAiOpen: (fn: (prev: boolean) => boolean) => void;
  onNavigate: (href: string) => void;
  onSwitchBranch: (id: string) => void;
  onLogout: () => void;
}

/** Authenticated ShacAppShell / ExternalPortalShell wrapper with 100% editable A2UI POV presentation layer. */
export function RootShellFrame({
  rpc, activeProfile, activeBranchId, activeBranchName, branches, pathname, isPublicPortalRoute,
  isExternalShell, session, syncStatus, pendingMutations, density, theme, toggleTheme,
  aiOpen, setAiOpen, onNavigate, onSwitchBranch, onLogout,
}: RootShellFrameProps) {
  const [locale] = useLocale();
  const queryClient = useQueryClient();
  const studio = useInstanceStudio();
  const studioQuery = useQuery({
    queryKey: ['studio-blueprint', session?.actor.tenantId ?? 'anon'],
    queryFn: () => fetchTenantStudioBlueprint(rpc),
    enabled: Boolean(session),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (studioQuery.data) hydrateTenantBlueprint(studioQuery.data.current);
  }, [studioQuery.data]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>('none');

  const effectivePovId = resolveVerticalPovId(activeProfile.editionPreset, studio.activePovOverride);
  const povMeta = VERTICAL_POV_META[effectivePovId];
  const effectiveThemeSpec = studio.theme ?? povMeta.theme;

  useEffect(() => {
    setSelectedKey('none');
  }, [pathname, effectivePovId]);

  useEffect(() => {
    if (!session || isExternalShell || pathname === '/surface-lab') {
      applyInstanceThemeToDocument(null);
      return;
    }
    applyInstanceThemeToDocument(effectiveThemeSpec);
  }, [effectiveThemeSpec, isExternalShell, pathname, session]);

  useEffect(() => {
    return installAgentPresentationBridge(() => ({
      pathname,
      editionPreset: effectivePovId,
      branchName: activeBranchName,
    }));
  }, [activeBranchName, effectivePovId, pathname]);

  useEffect(() => {
    if (isExternalShell) return undefined;
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyE' || e.key.toLowerCase() === 'e')) {
        e.preventDefault();
        e.stopPropagation();
        setEditorOpen((v) => !v);
      } else if (e.key === 'Escape' && editorOpen) {
        setEditorOpen(false);
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editorOpen, isExternalShell]);

  const mergedVoc = { ...localizeVocabulary({ ...activeProfile.vocabulary, ...povMeta.vocabulary }, locale), ...studio.vocabulary };
  const shellProfile = { ...activeProfile, editionPreset: effectivePovId, vocabulary: mergedVoc };

  const rawNavItems = buildNavItems(shellProfile, locale);
  const effectiveNavItems = rawNavItems
    .filter((item) => !studio.navOverrides[item.href]?.hidden)
    .map((item) => {
      const ovLabel = studio.navOverrides[item.href]?.label;
      return ovLabel ? { ...item, label: ovLabel } : item;
    });

  const effectiveTheme = session ? (isDarkColor(effectiveThemeSpec.bg) ? 'dark' : 'light') : theme;
  const effectiveDensity = session ? (effectiveThemeSpec.density === 'touch' ? 'touch' : 'compact') : density;

  const customRouteSpec = studio.routeSurfaces[pathname] ?? null;
  const useA2uiScreen = Boolean(
    session &&
    pathname !== '/auth' &&
    !isPublicPortalRoute &&
    (Boolean(customRouteSpec) || isSupportedA2uiRoute(pathname)) &&
    !studio.classicRoutes[pathname],
  );

  const classicContent = (
    <Suspense fallback={<RouteLoadingFallback />}>
      {session || pathname === '/auth' || isPublicPortalRoute ? (
        <Outlet />
      ) : (
        <AuthPage rpc={rpc} onAuthenticated={() => onNavigate('/')} />
      )}
    </Suspense>
  );

  if (pathname === '/surface-lab') {
    return <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>{classicContent}</ViewErrorBoundary>;
  }

  if (isExternalShell) {
    return (
      <ExternalPortalShell
        title={isPublicPortalRoute ? (locale === 'en' ? 'Customer Support Portal' : 'Portal de Atención') : 'SuperHyperArchi'}
        subtitle={activeBranchName}
        theme={theme}
        onToggleTheme={toggleTheme}
        density={density}
      >
        <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>{classicContent}</ViewErrorBoundary>
      </ExternalPortalShell>
    );
  }

  const shellNode = (
    <ShacAppShell
      profile={shellProfile}
      branchName={activeBranchName}
      activeBranchId={activeBranchId}
      branches={branches}
      onSwitchBranch={onSwitchBranch}
      navItems={effectiveNavItems}
      defaultCollapsedGroups={getDefaultCollapsedGroups(effectivePovId)}
      activeHref={pathname}
      onNavigate={onNavigate}
      syncState={{ status: syncStatus, pendingMutations }}
      density={effectiveDensity}
      locale={locale}
      theme={effectiveTheme}
      onToggleTheme={toggleTheme}
      headerActions={
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <HeaderLocaleSwitch />
          {!editorOpen ? (
            <button type="button" aria-label="Modo Editor" onClick={() => setEditorOpen(true)} className="hidden sm:inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground">
              <Code2 className="size-3.5" /><span className="hidden xl:inline">Editor</span>
            </button>
          ) : null}
          <button
            type="button"
            aria-label={locale === 'en' ? 'Open AI Chat' : 'Abrir AI Chat'}
            onClick={() => setAiOpen((prev) => !prev)}
            className={editorOpen
              ? 'hidden sm:inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground'
              : 'hidden sm:inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground'}
          >
            <Bot className="size-3.5" />{!editorOpen ? <span className="hidden xl:inline">{locale === 'en' ? 'AI Chat' : 'Chat IA'}</span> : null}
          </button>
          {!editorOpen ? (
            <span className="hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground 2xl:inline-flex">
              <UserRound className="size-3.5" /><span className="max-w-28 truncate">{session?.actor.fullName}</span>
            </span>
          ) : null}
          <button
            type="button"
            aria-label={locale === 'en' ? 'Sign out' : 'Salir'}
            onClick={onLogout}
            className={editorOpen
              ? 'inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground'
              : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 sm:px-2.5 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground'}
          >
            <LogOut className="size-3.5" />{!editorOpen ? <span className="hidden md:inline">{locale === 'en' ? 'Sign out' : 'Salir'}</span> : null}
          </button>
        </div>
      }
    >
      <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>
        {useA2uiScreen ? (
          <Suspense fallback={<RouteLoadingFallback />}>
            <InstanceLiveScreen
              pathname={pathname}
              povId={effectivePovId}
              spec={customRouteSpec}
              theme={effectiveThemeSpec}
              rpc={rpc}
              editorOpen={editorOpen}
              liveMutationsEnabled={studio.liveMutationsEnabled}
              selectedKey={selectedKey}
              onSelectKey={setSelectedKey}
              onNavigate={onNavigate}
              onActionRecorded={recordInstanceAction}
            />
          </Suspense>
        ) : classicContent}
      </ViewErrorBoundary>
      <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(() => false)} rpc={rpc} />
    </ShacAppShell>
  );

  const scopedNavItems = filterNavItemsForProfile(rawNavItems, shellProfile.activeModules, effectivePovId);

  if (editorOpen) {
    return (
      <Suspense fallback={shellNode}>
        <InstanceStudioWorkbench
          pathname={pathname}
          povId={effectivePovId}
          baseEditionPreset={activeProfile.editionPreset}
          activeProfile={shellProfile}
          activeBranchName={activeBranchName}
          navItems={scopedNavItems.map((i) => ({ id: i.id, href: i.href, label: i.label, group: i.group }))}
          effectiveTheme={effectiveThemeSpec}
          selectedKey={selectedKey}
          onSelectKey={setSelectedKey}
          rpc={rpc}
          canPublish={studioQuery.data?.canPublish ?? false}
          currentRevision={studioQuery.data?.current ?? null}
          isStudioLoading={studioQuery.isLoading}
          history={studioQuery.data?.history ?? []}
          locale={locale}
          onBlueprintChanged={(nextCurrent) => {
            queryClient.setQueryData(
              ['studio-blueprint', session?.actor.tenantId ?? 'anon'],
              (prev: Awaited<ReturnType<typeof fetchTenantStudioBlueprint>> | undefined) =>
                applyStudioBlueprintCacheUpdate(prev, nextCurrent),
            );
          }}
          onClose={() => setEditorOpen(false)}
        >
          {shellNode}
        </InstanceStudioWorkbench>
      </Suspense>
    );
  }

  return shellNode;
}
