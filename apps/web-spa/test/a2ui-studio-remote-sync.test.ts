import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioBlueprintGetResult } from '@shac/kernel';
import {
  getInstanceStudioSnapshot,
  hydrateTenantBlueprint,
  markBlueprintPublished,
  resetInstanceStudio,
  setInstanceVocabulary,
} from '../src/a2ui-lab/instance-studio-store';
import {
  extractBlueprintPayload,
  fetchTenantStudioBlueprint,
  publishTenantStudioBlueprint,
  rollbackTenantStudioBlueprint,
} from '../src/a2ui-lab/studio-remote-sync';
import type { createRpcClient } from '../src/lib/rpc';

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
});
