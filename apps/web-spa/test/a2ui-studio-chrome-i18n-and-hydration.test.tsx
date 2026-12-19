import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { StudioBlueprintRevision } from '@shac/kernel';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  getInstanceStudioSnapshot,
  hydrateTenantBlueprint,
  resetInstanceStudio,
} from '../src/a2ui-lab/instance-studio-store';
import { InstanceStudioWorkbench } from '../src/a2ui-lab/InstanceStudioWorkbench';
import { StudioHistoryDrawer } from '../src/a2ui-lab/StudioHistoryDrawer';
import { VERTICAL_POV_META } from '../src/a2ui-lab/vertical-pov-themes';
import type { ActiveMarketProfile } from '../src/lib/marketProfile';
import { DEFAULT_PROFILE } from '../src/nav';

const TEST_ACTIVE_PROFILE: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  editionPreset: 'omni-enterprise',
  branches: [{ id: 'hq', name: 'HQ', orgPath: '/hq' }],
};

const REV_14: StudioBlueprintRevision = {
  revisionId: 'rev-14',
  version: 14,
  publishedAt: '2026-12-18T12:00:00.000Z',
  publishedBy: 'admin@pc911itglobal.com',
  note: 'Omni Enterprise v14',
  blueprint: {
    activePovOverride: 'omni-enterprise',
    theme: VERTICAL_POV_META['omni-enterprise'].theme,
    vocabulary: {},
    navOverrides: {},
    routeSurfaces: {},
    classicRoutes: {},
  },
};

const SPANISH_CHROME_LEAKS = [
  'Distribución & WMS',
  'Retail POS Táctil',
  'Taller & Servicio Técnico',
  'Clínica & Consultorio',
  'Firma Legal & PSA',
  'Condominio & Bienes Raíces',
  'Garita Industrial & Flota',
  'A2UI Vivo',
  'Publicar',
  'Consola',
  'Salir',
  'Capas',
  'Menú (26)',
  'Diseño',
  'Propiedades',
  'Tokens de Color',
  'Fondo',
  'Elevado',
  '>Borde<',
  'Texto',
  'Acento',
  'Densidad',
  'Radio (px)',
  'Insertar',
  'KPI Vivo',
  'Tabla Viva',
  'Título',
  'KPI Fijo',
  'Botón',
  'Matriz',
  'Agente / Prompt',
  'Publicar & Historial',
];

function makeNavItems(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `nav-${i}`,
    href: i === 0 ? '/' : `/route-${i}`,
    label: `Route ${i}`,
    group: 'CORE',
  }));
}

describe('ADR-122 Studio IDE EN|ES i18n & StudioHistoryDrawer initial hydration', () => {
  it('renders 100% of Studio blueprint selector and chrome/panels in English when locale is en', () => {
    resetInstanceStudio();
    const qc = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <InstanceStudioWorkbench
          pathname="/"
          povId="omni-enterprise"
          baseEditionPreset="omni-enterprise"
          activeProfile={TEST_ACTIVE_PROFILE}
          activeBranchName="HQ"
          navItems={makeNavItems(26)}
          effectiveTheme={VERTICAL_POV_META['omni-enterprise'].theme}
          selectedKey="none"
          onSelectKey={vi.fn()}
          canPublish={true}
          history={[REV_14]}
          locale="en"
          onClose={vi.fn()}
        >
          <div>canvas</div>
        </InstanceStudioWorkbench>
      </QueryClientProvider>,
    );

    for (const leak of SPANISH_CHROME_LEAKS) {
      expect(html, `English Studio leaked "${leak}"`).not.toContain(leak);
    }

    expect(html).toContain('Distribution &amp; WMS');
    expect(html).toContain('Touch Retail POS');
    expect(html).toContain('Repair &amp; Tech Service');
    expect(html).toContain('Hospitality PMS &amp; KDS');
    expect(html).toContain('Clinic &amp; Practice');
    expect(html).toContain('Legal Firm &amp; PSA');
    expect(html).toContain('Property &amp; Condo');
    expect(html).toContain('Industrial Gate &amp; Fleet');
    expect(html).toContain('Live A2UI');
    expect(html).toContain('Publish');
    expect(html).toContain('Console');
    expect(html).toContain('Exit');
    expect(html).toContain('Layers');
    expect(html).toContain('Menu (26)');
    expect(html).toContain('Design');
    expect(html).toContain('Properties');
    expect(html).toContain('Color Tokens');
    expect(html).toContain('Background');
    expect(html).toContain('Elevated');
    expect(html).toContain('Border');
    expect(html).toContain('Text');
    expect(html).toContain('Accent');
    expect(html).toContain('Density');
    expect(html).toContain('Radius (px)');
    expect(html).toContain('Insert');
    expect(html).toContain('Live KPI');
    expect(html).toContain('Live Table');
    expect(html).toContain('Heading');
    expect(html).toContain('Static Metric');
    expect(html).toContain('Button');
    expect(html).toContain('Matrix');
    expect(html).toContain('Agent / Prompt');
    expect(html).toContain('Publish &amp; History');
  });

  it('restores Spanish Studio chrome cleanly when locale is es', () => {
    resetInstanceStudio();
    const qc = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <InstanceStudioWorkbench
          pathname="/"
          povId="omni-enterprise"
          baseEditionPreset="omni-enterprise"
          activeProfile={TEST_ACTIVE_PROFILE}
          activeBranchName="HQ"
          navItems={makeNavItems(26)}
          effectiveTheme={VERTICAL_POV_META['omni-enterprise'].theme}
          selectedKey="none"
          onSelectKey={vi.fn()}
          canPublish={true}
          history={[REV_14]}
          locale="es"
          onClose={vi.fn()}
        >
          <div>canvas</div>
        </InstanceStudioWorkbench>
      </QueryClientProvider>,
    );

    expect(html).toContain('Distribución &amp; WMS');
    expect(html).toContain('A2UI Vivo');
    expect(html).toContain('Menú (26)');
    expect(html).toContain('Publicar &amp; Historial');
  });

  it('hydrates StudioHistoryDrawer badge immediately from currentRevision even before store effect commits', () => {
    resetInstanceStudio();
    const snapBefore = getInstanceStudioSnapshot();
    expect(snapBefore.publishedRevision).toBeNull();

    const htmlEn = renderToStaticMarkup(
      <StudioHistoryDrawer
        studio={snapBefore}
        canPublish={true}
        defaultPresetLabel="Omni Enterprise"
        currentRevision={REV_14}
        history={[REV_14]}
        locale="en"
        onPublish={vi.fn(async () => {})}
        onRollback={vi.fn(async () => {})}
      />,
    );
    expect(htmlEn).toContain('Published: v14');
    expect(htmlEn).toContain('Synced');
    expect(htmlEn).not.toContain('Unpublished');
    expect(htmlEn).not.toContain('Sin publicar');

    const htmlLoading = renderToStaticMarkup(
      <StudioHistoryDrawer
        studio={snapBefore}
        canPublish={true}
        defaultPresetLabel="Omni Enterprise"
        currentRevision={null}
        isLoading={true}
        history={[]}
        locale="es"
        onPublish={vi.fn(async () => {})}
        onRollback={vi.fn(async () => {})}
      />,
    );
    expect(htmlLoading).toContain('Cargando estado publicado');
    expect(htmlLoading).not.toContain('Sin publicar');

    hydrateTenantBlueprint(REV_14);
    const snapAfter = getInstanceStudioSnapshot();
    expect(snapAfter.publishedRevision?.version).toBe(14);
    expect(snapAfter.remoteDirty).toBe(false);
  });
});
