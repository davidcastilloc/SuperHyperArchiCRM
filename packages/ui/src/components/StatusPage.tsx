import type { ComponentType } from 'react';
import {
  ArrowUpRight,
  CloudOff,
  Compass,
  Lock,
  ServerCrash,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { cn } from '../lib/cn.js';
import { StatusBadge, type StatusTone } from './StatusBadge.js';

export type StatusPageCode = 401 | 403 | 404 | 500 | 503 | 'offline';

export interface StatusPageQuickLink {
  readonly label: string;
  readonly href: string;
}

export interface StatusPageAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface StatusPageProps {
  readonly code: StatusPageCode;
  readonly locale?: 'es' | 'en';
  readonly title?: string;
  readonly description?: string;
  readonly pathname?: string;
  readonly detail?: string | null;
  readonly requestId?: string;
  readonly primaryAction?: StatusPageAction;
  readonly secondaryAction?: StatusPageAction;
  readonly quickLinks?: readonly StatusPageQuickLink[];
  readonly onNavigate?: (href: string) => void;
  readonly testId?: string;
  readonly className?: string;
}

interface PresetCopy {
  readonly badge: string;
  readonly title: string;
  readonly description: string;
}

interface StatusPreset {
  readonly codeLabel: string;
  readonly tone: StatusTone;
  readonly icon: ComponentType<{ className?: string }>;
  readonly es: PresetCopy;
  readonly en: PresetCopy;
}

const ICON_BOX_CLS: Record<StatusTone, string> = {
  info: 'border-status-info-border bg-status-info-bg text-status-info-icon',
  warning: 'border-status-warning-border bg-status-warning-bg text-status-warning-icon',
  error: 'border-status-error-border bg-status-error-bg text-status-error-icon',
  success: 'border-status-success-border bg-status-success-bg text-status-success-icon',
  neutral: 'border-status-neutral-border bg-status-neutral-bg text-status-neutral-icon',
};

const PRESETS: Record<StatusPageCode, StatusPreset> = {
  404: {
    codeLabel: 'HTTP 404', tone: 'info', icon: Compass,
    es: {
      badge: 'Ruta no encontrada', title: 'Página no encontrada',
      description: 'La ruta solicitada no existe en este entorno o cambió de ubicación.',
    },
    en: {
      badge: 'Route not found', title: 'Page not found',
      description: 'The requested route does not exist in this workspace or has moved.',
    },
  },
  403: {
    codeLabel: 'HTTP 403', tone: 'warning', icon: ShieldAlert,
    es: {
      badge: 'Acceso restringido', title: 'No tienes acceso a este recurso',
      description: 'Tu rol actual o el perfil de módulos activos no autoriza esta operación.',
    },
    en: {
      badge: 'Access restricted', title: 'Access restricted',
      description: 'Your current role or active module profile does not authorize this action.',
    },
  },
  401: {
    codeLabel: 'HTTP 401', tone: 'warning', icon: Lock,
    es: {
      badge: 'Sesión requerida', title: 'Tu sesión expiró o no es válida',
      description: 'Inicia sesión nuevamente con tus credenciales o PIN operativo para continuar.',
    },
    en: {
      badge: 'Session required', title: 'Session required or expired',
      description: 'Sign in again with your credentials or floor PIN to continue.',
    },
  },
  500: {
    codeLabel: 'HTTP 500', tone: 'error', icon: ServerCrash,
    es: {
      badge: 'Fallo interno', title: 'Error inesperado del sistema',
      description: 'Ocurrió un problema al renderizar o procesar la vista. Puedes reintentar de forma segura.',
    },
    en: {
      badge: 'Internal fault', title: 'Unexpected system error',
      description: 'Something went wrong while rendering or processing this view. You can safely retry.',
    },
  },
  503: {
    codeLabel: 'HTTP 503', tone: 'warning', icon: CloudOff,
    es: {
      badge: 'Servicio en pausa', title: 'Servicio temporalmente no disponible',
      description: 'El servidor de borde está sincronizando o temporalmente sobrecargado. Intenta en unos segundos.',
    },
    en: {
      badge: 'Service paused', title: 'Service temporarily unavailable',
      description: 'The edge worker is syncing or temporarily busy. Please try again shortly.',
    },
  },
  offline: {
    codeLabel: 'OFFLINE', tone: 'neutral', icon: WifiOff,
    es: {
      badge: 'Modo desconectado', title: 'Sin conexión a internet',
      description: 'Verifica tu red local. Las operaciones en cola se sincronizarán al reconectar.',
    },
    en: {
      badge: 'Offline mode', title: 'You are offline',
      description: 'Check your network connection. Queued operations will sync automatically when back online.',
    },
  },
};

const DYNAMIC_IMPORT_ERR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS|Loading chunk|Failed to load module script/i;

/** Detects Vite/ESM stale hashed chunk import failures after a deploy. */
export function isDynamicImportError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return DYNAMIC_IMPORT_ERR_RE.test(msg);
}

/** Maps thrown HTTP/network/runtime errors to the closest canonical StatusPageCode. */
export function resolveErrorStatusCode(error: unknown): StatusPageCode {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  if (error && typeof error === 'object') {
    const rec = error as { status?: unknown; statusCode?: unknown; code?: unknown };
    const num = typeof rec.status === 'number' ? rec.status : typeof rec.statusCode === 'number' ? rec.statusCode : null;
    if (num === 401 || num === 403 || num === 404 || num === 503) return num;
    if (rec.code === 'MODULE_NOT_ENABLED' || rec.code === 'FORBIDDEN') return 403;
    if (rec.code === 'UNAUTHORIZED' || rec.code === 'INVALID_SESSION') return 401;
    if (rec.code === 'NOT_FOUND') return 404;
  }
  const msg = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (isDynamicImportError(error)) return 503;
  if (/Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED|offline/i.test(msg)) return 'offline';
  if (/\b401\b|UNAUTHORIZED|INVALID_SESSION/i.test(msg)) return 401;
  if (/\b403\b|FORBIDDEN|MODULE_NOT_ENABLED/i.test(msg)) return 403;
  if (/\b404\b|NOT_FOUND/i.test(msg)) return 404;
  if (/\b503\b|PROFILE_UNAVAILABLE|UNAVAILABLE/i.test(msg)) return 503;
  return 500;
}

/** Industrial Tactile Precision status & error screen supporting light/dark themes and bimodal density. */
export function StatusPage({
  code, locale = 'es', title, description, pathname, detail, requestId,
  primaryAction, secondaryAction, quickLinks, onNavigate, testId, className,
}: StatusPageProps) {
  const preset = PRESETS[code];
  const copy = preset[locale];
  const Icon = preset.icon;
  const role = code === 500 || code === 503 || code === 403 ? 'alert' : 'status';

  return (
    <section
      role={role}
      data-slot="status-page"
      data-status-code={String(code)}
      data-testid={testId}
      className={cn('mx-auto flex w-full max-w-2xl flex-col justify-center py-6 sm:py-10', className)}
    >
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-5 py-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-foreground">
              {preset.codeLabel}
            </span>
            <StatusBadge label={copy.badge} tone={preset.tone} />
          </div>
          {requestId ? (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">ref:{requestId}</span>
          ) : null}
        </div>
        <div className="space-y-5 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <div className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl border', ICON_BOX_CLS[preset.tone])}>
              <Icon className="size-6" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">{title ?? copy.title}</h1>
              <p className="text-sm leading-relaxed text-muted-foreground">{description ?? copy.description}</p>
              {pathname ? (
                <p className="pt-1 font-mono text-xs text-muted-foreground">
                  <span className="mr-1.5 uppercase tracking-wide text-[10px]">{locale === 'en' ? 'Path:' : 'Ruta:'}</span>
                  <span className="break-all rounded border border-border bg-muted/60 px-1.5 py-0.5 text-foreground">{pathname}</span>
                </p>
              ) : null}
            </div>
          </div>
          {detail ? (
            <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-muted-foreground">
              {detail}
            </pre>
          ) : null}
          {primaryAction || secondaryAction ? (
            <div className="flex flex-wrap items-center gap-2.5">
              {primaryAction ? (
                <button
                  type="button"
                  onClick={primaryAction.onClick}
                  className="inline-flex min-h-10 touch:min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
                >
                  {primaryAction.label}
                </button>
              ) : null}
              {secondaryAction ? (
                <button
                  type="button"
                  onClick={secondaryAction.onClick}
                  className="inline-flex min-h-10 touch:min-h-12 items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-muted"
                >
                  {secondaryAction.label}
                </button>
              ) : null}
            </div>
          ) : null}
          {quickLinks && quickLinks.length > 0 && onNavigate ? (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {locale === 'en' ? 'Quick Destinations' : 'Accesos directos'}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {quickLinks.map((link) => (
                  <button
                    key={link.href}
                    type="button"
                    onClick={() => onNavigate(link.href)}
                    className="flex min-h-10 touch:min-h-12 items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <span className="truncate">{link.label}</span>
                    <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
