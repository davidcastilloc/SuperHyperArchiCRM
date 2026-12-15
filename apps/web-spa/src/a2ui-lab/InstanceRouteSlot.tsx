import './surface-lab.css';

import { useMemo, useRef } from 'react';
import { createStateStore, JSONUIProvider, Renderer, type Spec } from '@json-render/react';
import { surfaceLabRegistry } from './catalog-and-presets';
import type { InstanceActionLog } from './instance-studio-store';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';

export interface InstanceRouteSlotProps {
  pathname: string;
  spec: Spec;
  theme: ThemeSpec | null;
  onActionRecorded: (entry: InstanceActionLog) => void;
}

/** Renders an editable A2UI v2 surface inside the active CRM route container. */
export function InstanceRouteSlot({ pathname, spec, theme, onActionRecorded }: InstanceRouteSlotProps) {
  const specSignature = JSON.stringify(spec);
  const storeRef = useRef(createStateStore(spec.state ?? {}));
  const store = useMemo(() => {
    storeRef.current = createStateStore(spec.state ?? {});
    return storeRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, specSignature]);

  const handlers = useMemo(() => {
    const emit = (action: string) => async (params: Record<string, unknown>) => {
      onActionRecorded({
        action,
        route: pathname,
        timestamp: new Date().toISOString(),
        params,
        state: storeRef.current.getSnapshot(),
      });
    };
    return {
      tallar_lente_optico: emit('tallar_lente_optico'),
      comanda_rapida: emit('comanda_rapida'),
      registrar_inspeccion: emit('registrar_inspeccion'),
    };
  }, [onActionRecorded, pathname]);

  const surfaceStyle = theme ? themeSpecToCssVars(theme) : {
    '--shac-a2ui-bg': 'var(--background)',
    '--shac-a2ui-surface': 'var(--card)',
    '--shac-a2ui-surface-elevated': 'var(--muted)',
    '--shac-a2ui-border': 'var(--border)',
    '--shac-a2ui-text': 'var(--foreground)',
    '--shac-a2ui-text-muted': 'var(--muted-foreground)',
    '--shac-a2ui-accent': 'var(--primary)',
    '--shac-a2ui-accent-fg': 'var(--primary-foreground)',
    '--shac-a2ui-radius': 'var(--radius)',
    '--shac-a2ui-font-display': 'var(--font-sans)',
    '--shac-a2ui-font-mono': 'var(--font-mono)',
    '--shac-a2ui-control-h': '36px',
    '--shac-a2ui-pad': '12px',
  } as React.CSSProperties;

  const isDark = theme ? isDarkColor(theme.bg) : false;

  return (
    <section
      data-slot="instance-a2ui-route-slot"
      style={surfaceStyle}
      className={`${isDark ? 'dark ' : ''}mb-4 rounded-xl border border-border bg-card/60 p-4 shadow-xs`}
      aria-label={`Capa editable A2UI para ${pathname}`}
    >
      <div data-slot="a2ui-theme-surface">
        <JSONUIProvider key={`${pathname}-${specSignature.length}`} registry={surfaceLabRegistry} store={store} handlers={handlers}>
          <Renderer spec={spec} registry={surfaceLabRegistry} />
        </JSONUIProvider>
      </div>
    </section>
  );
}
