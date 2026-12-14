import { Loader2 } from 'lucide-react';
import { isDynamicImportError, resolveErrorStatusCode, StatusPage, type StatusPageCode, type StatusPageQuickLink } from '@shac/ui';
import { useLocale, useMarketProfile, type ActiveMarketProfile } from '../lib/marketProfile';
import type { UiLocale } from '../lib/posLocale';
import { buildNavItems } from '../nav';

const PRIORITY_HREFS = ['/', '/pos', '/orders', '/parties', '/catalog', '/claims'];

function defaultNavigate(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState({}, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function defaultGoBack(go: (href: string) => void): void {
  if (typeof window !== 'undefined' && window.history.length > 1) {
    window.history.back();
    return;
  }
  go('/');
}

/** Selects up to 4 contextual navigation links matching the tenant activeModules and editionPreset. */
export function buildStatusQuickLinks(profile: ActiveMarketProfile, locale: UiLocale): StatusPageQuickLink[] {
  const visible = buildNavItems(profile, locale).filter(
    (item) =>
      (!item.moduleId || profile.activeModules.includes(item.moduleId)) &&
      (!item.allowedPresets || item.allowedPresets.includes(profile.editionPreset)),
  );
  const byHref = new Map(visible.map((item) => [item.href, { label: item.label, href: item.href }]));
  const selected: StatusPageQuickLink[] = [];
  for (const href of PRIORITY_HREFS) {
    const hit = byHref.get(href);
    if (hit) selected.push(hit);
    if (selected.length >= 4) return selected;
  }
  for (const item of visible) {
    if (!selected.some((s) => s.href === item.href)) selected.push({ label: item.label, href: item.href });
    if (selected.length >= 4) break;
  }
  return selected;
}

export interface AppStatusViewProps {
  readonly pathname?: string;
  readonly onNavigate?: (href: string) => void;
}

/** Styled 404 Not Found view with active-preset contextual quick links. */
export function AppNotFoundView({ pathname, onNavigate }: AppStatusViewProps) {
  const [locale] = useLocale();
  const profile = useMarketProfile();
  const go = onNavigate ?? defaultNavigate;
  const currentPath = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : undefined);
  const quickLinks = buildStatusQuickLinks(profile, locale);

  return (
    <StatusPage
      code={404}
      locale={locale}
      pathname={currentPath}
      quickLinks={quickLinks}
      onNavigate={go}
      primaryAction={{
        label: locale === 'en' ? 'Back to Dashboard' : 'Volver al Dashboard',
        onClick: () => go('/'),
      }}
      secondaryAction={{
        label: locale === 'en' ? 'Go back' : 'Regresar',
        onClick: () => defaultGoBack(go),
      }}
    />
  );
}

export interface AppRouteErrorViewProps extends AppStatusViewProps {
  readonly error: unknown;
  readonly reset?: () => void;
}

/** Styled route-level error view classifying 401/403/404/500/503/offline failures. */
export function AppRouteErrorView({ error, reset, pathname, onNavigate }: AppRouteErrorViewProps) {
  const [locale] = useLocale();
  const go = onNavigate ?? defaultNavigate;
  const code = resolveErrorStatusCode(error);
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : null;
  const isModuleDisabled = Boolean(detail && /MODULE_NOT_ENABLED|not enabled/i.test(detail));
  const isChunkErr = isDynamicImportError(error);

  const primaryAction = isChunkErr
    ? {
        label: locale === 'en' ? 'Reload page' : 'Recargar página',
        onClick: () => { if (typeof window !== 'undefined') window.location.reload(); },
      }
    : code === 401
      ? { label: locale === 'en' ? 'Sign in' : 'Iniciar sesión', onClick: () => go('/auth') }
      : {
          label: locale === 'en' ? 'Retry' : 'Reintentar',
          onClick: () => { if (reset) reset(); else if (typeof window !== 'undefined') window.location.reload(); },
        };

  const secondaryAction = code === 403 && isModuleDisabled
    ? { label: locale === 'en' ? 'Open App Store' : 'Abrir App Store', onClick: () => go('/app-store') }
    : { label: locale === 'en' ? 'Go to Dashboard' : 'Ir al Dashboard', onClick: () => go('/') };

  return (
    <StatusPage
      code={code}
      locale={locale}
      title={isChunkErr ? (locale === 'en' ? 'New version available' : 'Nueva versión disponible') : undefined}
      description={isChunkErr ? (locale === 'en' ? 'A newer version of the app was deployed. Reload to load the latest modules.' : 'Se publicó una actualización del sistema. Recarga la página para cargar los módulos más recientes.') : undefined}
      pathname={pathname}
      detail={detail}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
    />
  );
}

/** Dedicated route view for explicit /401, /403, /404, /500, /503, and /offline pages. */
export function AppStatusRouteView({ code, pathname, onNavigate }: AppStatusViewProps & { readonly code: StatusPageCode }) {
  const [locale] = useLocale();
  const profile = useMarketProfile();
  const go = onNavigate ?? defaultNavigate;
  if (code === 404) return <AppNotFoundView pathname={pathname} onNavigate={go} />;

  const primaryAction = code === 401
    ? { label: locale === 'en' ? 'Sign in' : 'Iniciar sesión', onClick: () => go('/auth') }
    : code === 403
      ? { label: locale === 'en' ? 'Go to Dashboard' : 'Ir al Dashboard', onClick: () => go('/') }
      : { label: locale === 'en' ? 'Reload page' : 'Recargar página', onClick: () => { if (typeof window !== 'undefined') window.location.reload(); } };

  const secondaryAction = code === 403
    ? { label: locale === 'en' ? 'Open App Store' : 'Abrir App Store', onClick: () => go('/app-store') }
    : { label: locale === 'en' ? 'Go to Dashboard' : 'Ir al Dashboard', onClick: () => go('/') };

  return (
    <StatusPage
      code={code}
      locale={locale}
      pathname={pathname}
      quickLinks={code === 500 || code === 503 ? buildStatusQuickLinks(profile, locale) : undefined}
      onNavigate={go}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
    />
  );
}

/** Tactile loading placeholder for lazy route transitions and Suspense boundaries. */
export function RouteLoadingFallback() {
  const [locale] = useLocale();
  return (
    <div
      data-slot="route-loading-fallback"
      role="status"
      className="mx-auto my-8 flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-card px-5 py-4 text-xs font-medium text-muted-foreground shadow-xs"
    >
      <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
      <span>{locale === 'en' ? 'Loading module...' : 'Cargando módulo...'}</span>
    </div>
  );
}
