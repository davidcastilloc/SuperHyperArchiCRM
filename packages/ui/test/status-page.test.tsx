import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isDynamicImportError,
  resolveErrorStatusCode,
  StatusPage,
  type StatusPageCode,
  ViewErrorBoundary,
} from '../src/index.js';

afterEach(() => {
  cleanup();
});

describe('@shac/ui StatusPage & ViewErrorBoundary', () => {
  it('renders all 6 HTTP/system status variants in Spanish and English', () => {
    const codes: StatusPageCode[] = [401, 403, 404, 500, 503, 'offline'];
    for (const code of codes) {
      const { unmount } = render(<StatusPage code={code} locale="es" pathname="/sales" />);
      expect(screen.getByText(code === 'offline' ? 'OFFLINE' : `HTTP ${code}`)).toBeInTheDocument();
      unmount();
    }
    render(<StatusPage code={404} locale="en" pathname="/sales" />);
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(screen.getByText('/sales')).toBeInTheDocument();
  });

  it('classifies HTTP/network/runtime errors with resolveErrorStatusCode', () => {
    expect(resolveErrorStatusCode({ status: 401 })).toBe(401);
    expect(resolveErrorStatusCode({ code: 'MODULE_NOT_ENABLED' })).toBe(403);
    expect(resolveErrorStatusCode(new Error('HTTP 404 NOT_FOUND'))).toBe(404);
    expect(resolveErrorStatusCode(new Error('HTTP 503 SERVICE_UNAVAILABLE'))).toBe(503);
    expect(resolveErrorStatusCode(new Error('Failed to fetch'))).toBe('offline');
    expect(
      resolveErrorStatusCode(
        new Error('Failed to fetch dynamically imported module: https://crm.pc911itglobal.com/assets/PosView-DFA0Rp-L.js'),
      ),
    ).toBe(503);
    expect(isDynamicImportError(new Error('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(true);
    expect(isDynamicImportError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isDynamicImportError(new Error('Failed to fetch'))).toBe(false);
    expect(resolveErrorStatusCode(new Error('Boom'))).toBe(500);
  });

  it('triggers primary, secondary, and quick-link actions', () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    const onNav = vi.fn();
    render(
      <StatusPage
        code={404}
        primaryAction={{ label: 'Inicio', onClick: onPrimary }}
        secondaryAction={{ label: 'Atrás', onClick: onSecondary }}
        quickLinks={[{ label: 'Ordenes', href: '/orders' }]}
        onNavigate={onNav}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Inicio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    fireEvent.click(screen.getByRole('button', { name: /Ordenes/i }));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(onNav).toHaveBeenCalledWith('/orders');
  });

  it('ViewErrorBoundary isolates render crashes with StatusPage and recovers on retry', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;
    function Boom() {
      if (shouldThrow) throw new Error('HTTP 403 MODULE_NOT_ENABLED');
      return <p>Recovered view</p>;
    }
    const onHome = vi.fn();
    render(
      <ViewErrorBoundary viewId="/claims" locale="en" onGoHome={onHome}>
        <Boom />
      </ViewErrorBoundary>,
    );
    expect(screen.getByTestId('view-error-boundary-/claims')).toBeInTheDocument();
    expect(screen.getByText('HTTP 403')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Dashboard' }));
    expect(onHome).toHaveBeenCalledTimes(1);
    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry module' }));
    expect(screen.getByText('Recovered view')).toBeInTheDocument();
    errSpy.mockRestore();
  });
});
