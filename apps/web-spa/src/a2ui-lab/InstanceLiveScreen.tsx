import './surface-lab.css';

import { useMemo, useRef } from 'react';
import {
  createStateStore, JSONUIProvider, Renderer,
  type ComponentRegistry, type ComponentRenderProps, type Spec,
} from '@json-render/react';
import { useLocale } from '../lib/marketProfile';
import { localizeBlueprintSpec } from './blueprint-i18n';
import { surfaceLabRegistry } from './catalog-and-presets';
import type { InstanceActionLog } from './instance-studio-store';
import {
  LiveDataProvider, type LiveDataSourceId, type RpcClient,
} from './live-data-engine';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';
import { buildVerticalScreenSpec } from './vertical-pov-blueprints';
import type { VerticalPovId } from './vertical-pov-themes';

export interface InstanceLiveScreenProps {
  pathname: string;
  povId: VerticalPovId;
  spec?: Spec | null;
  theme: ThemeSpec;
  rpc?: RpcClient;
  editorOpen: boolean;
  liveMutationsEnabled: boolean;
  selectedKey: string;
  onSelectKey: (key: string) => void;
  onNavigate: (href: string) => void;
  onActionRecorded: (entry: InstanceActionLog) => void;
  onSnapshot?: (sourceId: LiveDataSourceId, snap: { count: number; metrics: Record<string, string | number>; error: string | null }) => void;
}

function annotateSpecKeys(spec: Spec): Spec {
  const nextElements: Spec['elements'] = {};
  for (const [k, el] of Object.entries(spec.elements)) {
    nextElements[k] = { ...el, props: { ...(el.props ?? {}), _nodeKey: k } };
  }
  return { ...spec, elements: nextElements };
}

function buildSelectableRegistry(selectedKey: string, onSelectKey: (key: string) => void): ComponentRegistry {
  const out: ComponentRegistry = {};
  for (const [typeName, Comp] of Object.entries(surfaceLabRegistry)) {
    out[typeName] = function SelectableNode(renderProps: ComponentRenderProps) {
      const nodeKey = typeof renderProps.element.props?._nodeKey === 'string' ? renderProps.element.props._nodeKey : '';
      const isSelected = Boolean(nodeKey && nodeKey === selectedKey);
      const rendered = <Comp {...renderProps} />;
      if (!nodeKey) return rendered;
      return (
        <div
          data-a2ui-selectable="true"
          data-a2ui-selected={isSelected ? 'true' : 'false'}
          data-a2ui-node={nodeKey}
          onClick={(e) => {
            e.stopPropagation();
            onSelectKey(nodeKey);
          }}
          className={isSelected
            ? 'relative min-w-0 rounded-lg ring-2 ring-indigo-500 ring-offset-1 transition-all'
            : 'relative min-w-0 rounded-lg transition-all hover:ring-1 hover:ring-indigo-400/60'}
        >
          {isSelected ? (
            <span className="pointer-events-none absolute -top-2.5 left-2 z-20 rounded bg-indigo-600 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white shadow">
              {typeName} · {nodeKey}
            </span>
          ) : null}
          {rendered}
        </div>
      );
    };
  }
  return out;
}

/** Full-screen declarative A2UI v2 view replacing static screens with live CRM data & direct canvas selection. */
export function InstanceLiveScreen({
  pathname, povId, spec: specOverride, theme, rpc, editorOpen, liveMutationsEnabled, selectedKey,
  onSelectKey, onNavigate, onActionRecorded, onSnapshot,
}: InstanceLiveScreenProps) {
  const [locale] = useLocale();
  const rawSpec = specOverride ?? buildVerticalScreenSpec(povId, pathname) ?? { root: 'empty', elements: { empty: { type: 'Stack', props: {}, children: [] } } };
  const resolvedSpec = useMemo(() => localizeBlueprintSpec(rawSpec, locale), [rawSpec, locale]);
  const specSignature = JSON.stringify(resolvedSpec);
  const storeRef = useRef(createStateStore(resolvedSpec.state ?? {}));
  const store = useMemo(() => {
    storeRef.current = createStateStore(resolvedSpec.state ?? {});
    return storeRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, specSignature]);

  const effectiveSpec = useMemo(() => (editorOpen ? annotateSpecKeys(resolvedSpec) : resolvedSpec), [editorOpen, resolvedSpec]);
  const activeRegistry = useMemo(
    () => (editorOpen ? buildSelectableRegistry(selectedKey, onSelectKey) : surfaceLabRegistry),
    [editorOpen, onSelectKey, selectedKey],
  );

  const handlers = useMemo(() => {
    const emit = (action: string) => async (params: Record<string, unknown>) => {
      onActionRecorded({
        action,
        route: pathname,
        mode: 'dry-run',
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

  const surfaceStyle = themeSpecToCssVars(theme);
  const isDark = isDarkColor(theme.bg);

  return (
    <section
      data-slot="instance-a2ui-live-screen"
      style={surfaceStyle}
      className={`${isDark ? 'dark ' : ''}min-h-full rounded-xl p-1`}
      aria-label={`Pantalla A2UI en vivo para ${pathname}`}
    >
      <LiveDataProvider
        value={{
          rpc,
          pathname,
          povId,
          editorOpen,
          liveMutationsEnabled,
          selectedKey,
          onSelectKey,
          onNavigate,
          onSnapshot,
          onRecordAction: (action, mode, params, result) => {
            onActionRecorded({
              action,
              route: pathname,
              mode,
              timestamp: new Date().toISOString(),
              params,
              result,
              state: storeRef.current.getSnapshot(),
            });
          },
        }}
      >
        <div data-slot="a2ui-theme-surface">
          <JSONUIProvider key={`${pathname}-${specSignature.length}`} registry={activeRegistry} store={store} handlers={handlers}>
            <Renderer spec={effectiveSpec} registry={activeRegistry} />
          </JSONUIProvider>
        </div>
      </LiveDataProvider>
    </section>
  );
}
