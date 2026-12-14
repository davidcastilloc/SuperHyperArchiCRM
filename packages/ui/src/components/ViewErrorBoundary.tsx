import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isDynamicImportError, resolveErrorStatusCode, StatusPage } from './StatusPage.js';

export interface ViewErrorBoundaryProps {
  readonly viewId: string;
  readonly children: ReactNode;
  readonly locale?: 'es' | 'en';
  readonly onResetView?: (viewId: string) => void;
  readonly onGoHome?: () => void;
}

interface ViewErrorBoundaryState {
  hasError: boolean;
  error: unknown;
  errorMessage: string | null;
}

export class ViewErrorBoundary extends Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  override state: ViewErrorBoundaryState = {
    hasError: false,
    error: null,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): ViewErrorBoundaryState {
    return {
      hasError: true,
      error,
      errorMessage:
        error instanceof Error ? error.message : 'Unexpected view rendering error',
    };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      `[SHAC ViewErrorBoundary:${this.props.viewId}]`,
      error,
      info.componentStack,
    );
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, error: null, errorMessage: null });
    this.props.onResetView?.(this.props.viewId);
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const locale = this.props.locale ?? 'es';
    const isChunkErr = isDynamicImportError(this.state.error);
    const title = isChunkErr
      ? (locale === 'en' ? 'New version available' : 'Nueva versión disponible')
      : (locale === 'en' ? `Module isolated for safety (${this.props.viewId})` : `Módulo aislado por seguridad (${this.props.viewId})`);
    const description = isChunkErr
      ? (locale === 'en'
          ? 'A newer version of the app was deployed. Reload to load the latest modules.'
          : 'Se publicó una actualización del sistema. Recarga la página para cargar los módulos más recientes.')
      : undefined;
    return (
      <StatusPage
        code={resolveErrorStatusCode(this.state.error)}
        locale={locale}
        pathname={this.props.viewId}
        title={title}
        description={description}
        detail={this.state.errorMessage}
        testId={`view-error-boundary-${this.props.viewId}`}
        primaryAction={{
          label: isChunkErr
            ? (locale === 'en' ? 'Reload app' : 'Recargar aplicación')
            : (locale === 'en' ? 'Retry module' : 'Reintentar módulo'),
          onClick: isChunkErr ? () => { if (typeof window !== 'undefined') window.location.reload(); } : this.handleRetry,
        }}
        secondaryAction={this.props.onGoHome ? {
          label: locale === 'en' ? 'Go to Dashboard' : 'Ir al Dashboard',
          onClick: this.props.onGoHome,
        } : undefined}
      />
    );
  }
}
