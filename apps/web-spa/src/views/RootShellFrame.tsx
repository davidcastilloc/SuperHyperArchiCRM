import { Suspense, useEffect, useState } from 'react';
import { Outlet } from '@tanstack/react-router';
import { Bot, Code2, LogOut, UserRound } from 'lucide-react';
import { ExternalPortalShell, ShacAppShell, ViewErrorBoundary } from '@shac/ui';
import {
  applyInstanceThemeToDocument, recordInstanceAction, useInstanceStudio,
} from '../a2ui-lab/instance-studio-store';
import { isDarkColor } from '../a2ui-lab/theme-engine';
import { InstanceRouteSlot, InstanceStudioWorkbench } from '../lazyViews';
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

/** Authenticated ShacAppShell / ExternalPortalShell wrapper with lazy Modo Editor & A2UI route slots. */
export function RootShellFrame({
  rpc, activeProfile, activeBranchId, activeBranchName, branches, pathname, isPublicPortalRoute,
  isExternalShell, session, syncStatus, pendingMutations, density, theme, toggleTheme,
  aiOpen, setAiOpen, onNavigate, onSwitchBranch, onLogout,
}: RootShellFrameProps) {
  const [locale] = useLocale();
  const studio = useInstanceStudio();
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    applyInstanceThemeToDocument(studio.theme);
  }, [studio.theme]);

  useEffect(() => {
    if (isExternalShell) return undefined;
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setEditorOpen((v) => !v);
      } else if (e.key === 'Escape' && editorOpen) {
        setEditorOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editorOpen, isExternalShell]);

  const baseVoc = localizeVocabulary(activeProfile.vocabulary, locale);
  const mergedVoc = { ...baseVoc, ...studio.vocabulary };
  const shellProfile = { ...activeProfile, vocabulary: mergedVoc };
  const activeRouteSurface = studio.routeSurfaces[pathname];
  const effectiveTheme = studio.theme ? (isDarkColor(studio.theme.bg) ? 'dark' : 'light') : theme;
  const effectiveDensity = studio.theme?.density === 'touch' ? 'touch' : studio.theme ? 'compact' : density;

  const content = (
    <Suspense fallback={<RouteLoadingFallback />}>
      {session || pathname === '/auth' || isPublicPortalRoute ? (
        <Outlet />
      ) : (
        <AuthPage rpc={rpc} onAuthenticated={() => onNavigate('/')} />
      )}
    </Suspense>
  );

  if (pathname === '/surface-lab') {
    return <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>{content}</ViewErrorBoundary>;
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
        <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>{content}</ViewErrorBoundary>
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
      navItems={buildNavItems(shellProfile, locale)}
      defaultCollapsedGroups={getDefaultCollapsedGroups(activeProfile.editionPreset)}
      activeHref={pathname}
      onNavigate={onNavigate}
      syncState={{ status: syncStatus, pendingMutations }}
      density={effectiveDensity}
      locale={locale}
      theme={effectiveTheme}
      onToggleTheme={toggleTheme}
      headerActions={
        <div className="flex items-center gap-1.5">
          <HeaderLocaleSwitch />
          <button type="button" aria-label="Modo Editor" onClick={() => setEditorOpen((v) => !v)} className={editorOpen ? 'hidden sm:inline-flex h-8 items-center gap-1 rounded-md border border-primary bg-primary/10 px-2 text-xs font-semibold text-primary shadow-xs' : 'hidden sm:inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground'}>
            <Code2 className="size-3.5" /><span className="hidden lg:inline">Editor</span>
          </button>
          <button type="button" aria-label={locale === 'en' ? 'Open AI Chat' : 'Abrir AI Chat'} onClick={() => setAiOpen((prev) => !prev)} className="hidden sm:inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground">
            <Bot className="size-3.5" /><span className="hidden lg:inline">{locale === 'en' ? 'AI Chat' : 'Chat IA'}</span>
          </button>
          <span className="hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground xl:inline-flex">
            <UserRound className="size-3.5" /><span className="max-w-28 truncate">{session?.actor.fullName}</span>
          </span>
          <button type="button" aria-label={locale === 'en' ? 'Sign out' : 'Salir'} onClick={onLogout} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2 sm:px-2.5 text-xs font-medium text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground">
            <LogOut className="size-3.5" /><span className="hidden sm:inline">{locale === 'en' ? 'Sign out' : 'Salir'}</span>
          </button>
        </div>
      }
    >
      <ViewErrorBoundary viewId={pathname} key={pathname} locale={locale} onGoHome={() => onNavigate('/')}>
        {activeRouteSurface?.enabled ? (
          <Suspense fallback={null}>
            <InstanceRouteSlot pathname={pathname} spec={activeRouteSurface.spec} theme={studio.theme} onActionRecorded={recordInstanceAction} />
          </Suspense>
        ) : null}
        {content}
      </ViewErrorBoundary>
      <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(() => false)} rpc={rpc} />
    </ShacAppShell>
  );

  if (editorOpen) {
    return (
      <Suspense fallback={shellNode}>
        <InstanceStudioWorkbench pathname={pathname} activeProfile={shellProfile} activeBranchName={activeBranchName} onClose={() => setEditorOpen(false)}>
          {shellNode}
        </InstanceStudioWorkbench>
      </Suspense>
    );
  }

  return shellNode;
}
