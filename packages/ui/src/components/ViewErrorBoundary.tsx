import { Component, type ErrorInfo, type ReactNode } from 'react';
import { resolveErrorStatusCode, StatusPage } from './StatusPage.js';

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
    return (
      <StatusPage
        code={resolveErrorStatusCode(this.state.error)}
        locale={locale}
        pathname={this.props.viewId}
        title={locale === 'en' ? `Module isolated for safety (${this.props.viewId})` : `Módulo aislado por seguridad (${this.props.viewId})`}
        detail={this.state.errorMessage}
        testId={`view-error-boundary-${this.props.viewId}`}
        primaryAction={{
          label: locale === 'en' ? 'Retry module' : 'Reintentar módulo',
          onClick: this.handleRetry,
        }}
        secondaryAction={this.props.onGoHome ? {
          label: locale === 'en' ? 'Go to Dashboard' : 'Ir al Dashboard',
          onClick: this.props.onGoHome,
        } : undefined}
      />
    );
  }
}
