import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioBlueprintGetResult } from '@shac/kernel';
import {
  getInstanceStudioSnapshot,
  hydrateTenantBlueprint,
  markBlueprintPublished,
  resetInstanceStudio,
  setActivePovOverride,
  setInstanceVocabulary,
} from '../src/a2ui-lab/instance-studio-store';
import {
  applyStudioBlueprintCacheUpdate,
  extractBlueprintPayload,
  fetchTenantStudioBlueprint,
  publishTenantStudioBlueprint,
  resolveStudioRollbackAction,
  rollbackTenantStudioBlueprint,
} from '../src/a2ui-lab/studio-remote-sync';
import { InstanceStudioWorkbench } from '../src/a2ui-lab/InstanceStudioWorkbench';
import { StudioHistoryDrawer } from '../src/a2ui-lab/StudioHistoryDrawer';
import { resolveVerticalPovId, VERTICAL_POV_META } from '../src/a2ui-lab/vertical-pov-themes';
import type { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_PROFILE } from '../src/nav';
describe('ADR-122 Studio Remote Sync & Store Hydration', () => {
  beforeEach(() => {
    resetInstanceStudio();
    hydrateTenantBlueprint(null, true);
  });

  it('hydrates remote published blueprint, preserves dirty local drafts unless forced, and clears dirty on publish', () => {
    const rev1 = {
      version: 1,
      revisionId: 'rev_001',
      publishedAt: '2026-12-15T18:00:00.000Z',
      publishedBy: 'usr_admin_1',
      note: 'Retail v1',
      blueprint: {
        activePovOverride: 'retail-pos' as const,
        vocabulary: { partySingular: 'Socio Org' },
        navOverrides: { '/quotes': { hidden: true } },
      },
    };

    hydrateTenantBlueprint(rev1);
    let snap = getInstanceStudioSnapshot();
    expect(snap.remoteDirty).toBe(false);
    expect(snap.publishedRevision?.version).toBe(1);
    expect(extractBlueprintPayload(snap).vocabulary).toEqual({ partySingular: 'Socio Org' });

    // Local draft sets remoteDirty = true; passive re-hydration must NOT overwrite local edits
    setInstanceVocabulary({ partySingular: 'Mi Borrador' });
    expect(getInstanceStudioSnapshot().remoteDirty).toBe(true);

    hydrateTenantBlueprint({ ...rev1, version: 2, revisionId: 'rev_002', blueprint: { vocabulary: { partySingular: 'Remoto v2' } } });
    snap = getInstanceStudioSnapshot();
    expect(snap.vocabulary).toEqual({ partySingular: 'Mi Borrador' });
    expect(snap.publishedRevision?.version).toBe(2);

    // Publishing clears dirty flag; forced factory reset clears local state to defaults
    markBlueprintPublished({ ...rev1, version: 2, revisionId: 'rev_002' });
    expect(getInstanceStudioSnapshot().remoteDirty).toBe(false);

    hydrateTenantBlueprint(null, true);
    snap = getInstanceStudioSnapshot();
    expect(snap.publishedRevision).toBeNull();
    expect(snap.vocabulary).toEqual({});
    expect(snap.remoteDirty).toBe(false);
  });

  it('calls GET, POST publish, and POST rollback endpoints cleanly via RPC', async () => {
    const sampleGet: StudioBlueprintGetResult = {
      tenantId: 'ten_1',
      canPublish: true,
      current: null,
      history: [],
    };
    const mockRpc = {
      api: {
        system: {
          studio: {
            blueprint: {
              $get: vi.fn(async () => new Response(JSON.stringify(sampleGet), { status: 200 })),
              $post: vi.fn(async () =>
                new Response(
                  JSON.stringify({ ok: true, tenantId: 'ten_1', current: null, historyCount: 0 }),
                  { status: 200 },
                ),
              ),
              rollback: {
                $post: vi.fn(async () =>
                  new Response(
                    JSON.stringify({ ok: true, tenantId: 'ten_1', current: null, historyCount: 1 }),
                    { status: 200 },
                  ),
                ),
              },
            },
          },
        },
      },
    } as unknown as ReturnType<typeof createRpcClient>;

    const fetched = await fetchTenantStudioBlueprint(mockRpc);
    expect(fetched?.canPublish).toBe(true);

    const published = await publishTenantStudioBlueprint(mockRpc, { vocabulary: { partySingular: 'VIP' } }, 'v1 note');
    expect(published.ok).toBe(true);

    const rolled = await rollbackTenantStudioBlueprint(mockRpc, null, 'Factory reset');
    expect(rolled.historyCount).toBe(1);
  });

  it('resets draft POV to base editionPreset locally when no revision is published', () => {
    setActivePovOverride('retail-pos');
    setInstanceVocabulary({ partySingular: 'Comprador Draft' });
    expect(getInstanceStudioSnapshot().activePovOverride).toBe('retail-pos');
    expect(resolveStudioRollbackAction(getInstanceStudioSnapshot(), null)).toBe('local-reset');

    hydrateTenantBlueprint(null, true);
    const snap = getInstanceStudioSnapshot();
    expect(snap.activePovOverride).toBeNull();
    expect(snap.remoteDirty).toBe(false);
    expect(snap.vocabulary).toEqual({});
    expect(resolveVerticalPovId('omni-enterprise', snap.activePovOverride)).toBe('omni-enterprise');
  });

  it('updates Studio query cache authoritatively on remote rollback without mutating prior state', () => {
    const rev1 = {
      version: 1,
      revisionId: 'rev_001',
      publishedAt: '2026-12-15T18:00:00.000Z',
      publishedBy: 'usr_admin_1',
      blueprint: { activePovOverride: 'retail-pos' as const },
    };
    hydrateTenantBlueprint(rev1, true);
    expect(resolveStudioRollbackAction(getInstanceStudioSnapshot(), null)).toBe('remote-rollback');

    const prevGet: StudioBlueprintGetResult = {
      tenantId: 'ten_1',
      canPublish: true,
      current: rev1,
      history: Array.from({ length: 10 }, (_, idx) => ({
        ...rev1,
        version: 100 - idx,
        revisionId: `rev_old_${idx}`,
      })),
    };
    const updated = applyStudioBlueprintCacheUpdate(prevGet, null);
    expect(prevGet.current?.revisionId).toBe('rev_001');
    expect(prevGet.history).toHaveLength(10);
    expect(updated?.current).toBeNull();
    expect(updated?.history).toHaveLength(10);
    expect(updated?.history[0]?.revisionId).toBe('rev_001');
  });

  it('renders InstanceStudioWorkbench and StudioHistoryDrawer using baseEditionPreset label instead of shadowed draft POV', () => {
    const qc = new QueryClient();
    const shadowedProfile = { ...DEFAULT_PROFILE, editionPreset: 'retail-pos' as const };
    const wbHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          InstanceStudioWorkbench,
          {
            pathname: '/',
            povId: 'retail-pos',
            baseEditionPreset: 'omni-enterprise',
            activeProfile: shadowedProfile,
            activeBranchName: 'Casa Matriz',
            navItems: [],
            effectiveTheme: VERTICAL_POV_META['retail-pos'].theme,
            selectedKey: 'none',
            onSelectKey: () => {},
            onClose: () => {},
            children: createElement('div', null, 'canvas'),
          },
        ),
      ),
    );
    expect(wbHtml).toContain('STUDIO');

    const drawerHtml = renderToStaticMarkup(
      createElement(StudioHistoryDrawer, {
        studio: getInstanceStudioSnapshot(),
        canPublish: true,
        defaultPresetLabel: VERTICAL_POV_META[resolveVerticalPovId('omni-enterprise', null)].label,
        history: [],
        onPublish: async () => {},
        onRollback: async () => {},
      }),
    );
    expect(drawerHtml).toContain('Sin publicar (defaults: Omni Enterprise)');
    expect(drawerHtml).not.toContain('Retail POS');
  });
});
