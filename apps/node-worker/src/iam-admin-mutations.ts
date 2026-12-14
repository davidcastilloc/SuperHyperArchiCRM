import { AppError, sha256Hex, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const UpdateUserSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  realm: z.enum(['staff', 'portal', 'admin']).optional(),
  defaultOrgId: z.string().trim().min(1).optional(),
  perms: z.array(z.string().trim().min(1)).min(1).optional(),
  isActive: z.boolean().optional(),
  floorPin: z.string().regex(/^\d{4}(\d{2})?$/).optional(),
});

const UpdateOrgSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

interface IamUserRecord {
  id: string;
  default_org_id: string;
  realm: string;
  email: string;
  full_name: string;
  is_active: number;
  preferences_json: string;
}

interface IamOrgRecord {
  id: string;
  parent_id: string | null;
  tree_path: string;
  name: string;
  org_kind: string;
}

export function extractUserPerms(preferencesJson: string): string[] {
  try {
    const parsed = JSON.parse(preferencesJson || '{}') as { perms?: unknown };
    return Array.isArray(parsed.perms)
      ? parsed.perms.filter((p): p is string => typeof p === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseUserPrefsObject(preferencesJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(preferencesJson || '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>) }
      : {};
  } catch {
    return {};
  }
}

function isAdminUser(realm: string, perms: readonly string[]): boolean {
  return realm === 'admin' || perms.includes('*');
}

/** Mounts lifecycle PATCH/DELETE routes for IAM users, branches, and API keys. */
export function createIamAdminMutationRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .patch('/iam/users/:id', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'iam',
        'iam.orgs.write',
      );
      const parsed = UpdateUserSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 400, 'Invalid user update payload', parsed.error.flatten());
      }
      const id = c.req.param('id').trim();
      const d = parsed.data;

      if (d.perms?.includes('*') && !auth.actor.perms.includes('*')) {
        throw new AppError('FORBIDDEN', 403, 'Cannot grant wildcard permission without holding wildcard access');
      }

      const existing = await c.env.DB.prepare(
        `SELECT id, default_org_id, realm, email, full_name, is_active, preferences_json
         FROM iam_users WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(id, auth.actor.tenantId)
        .first<IamUserRecord>();

      if (!existing) {
        throw new AppError('USER_NOT_FOUND', 404, `User '${id}' not found`);
      }

      const currentPerms = extractUserPerms(existing.preferences_json);
      const nextRealm = d.realm ?? existing.realm;
      const nextPerms = d.perms ?? currentPerms;
      const nextIsActive = d.isActive ?? Boolean(existing.is_active);
      const wasActiveAdmin = Boolean(existing.is_active) && isAdminUser(existing.realm, currentPerms);
      const remainsActiveAdmin = nextIsActive && isAdminUser(nextRealm, nextPerms);

      if (wasActiveAdmin && !remainsActiveAdmin) {
        const others = await c.env.DB.prepare(
          `SELECT id, realm, preferences_json FROM iam_users
           WHERE tenant_id = ?1 AND deleted_at IS NULL AND is_active = 1 AND id != ?2`,
        )
          .bind(auth.actor.tenantId, id)
          .all<{ id: string; realm: string; preferences_json: string }>();

        const hasOtherActiveAdmin = (others.results ?? []).some((row) =>
          isAdminUser(row.realm, extractUserPerms(row.preferences_json)),
        );
        if (!hasOtherActiveAdmin) {
          throw new AppError(
            'LAST_ADMIN_PROTECTED',
            409,
            'Cannot deactivate or demote the sole active administrator',
          );
        }
      }

      const nextOrgId = d.defaultOrgId ?? existing.default_org_id;
      if (d.defaultOrgId) {
        const orgRow = await c.env.DB.prepare(
          `SELECT id FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
        )
          .bind(d.defaultOrgId, auth.actor.tenantId)
          .first<{ id: string }>();
        if (!orgRow) {
          throw new AppError('FORBIDDEN_ORG_SCOPE', 403, `Organization ${d.defaultOrgId} is outside tenant scope`);
        }
      }

      const prefsObj = parseUserPrefsObject(existing.preferences_json);
      if (d.perms) prefsObj.perms = d.perms;
      const nextPrefsJson = JSON.stringify(prefsObj);
      const nextFullName = d.fullName ?? existing.full_name;
      const nowSec = Math.floor(Date.now() / 1000);
      const nextPinHash = d.floorPin ? await sha256Hex(d.floorPin) : null;

      await c.env.DB.prepare(
        `UPDATE iam_users
         SET full_name = ?1,
             realm = ?2,
             default_org_id = ?3,
             is_active = ?4,
             preferences_json = ?5,
             floor_pin_hash = COALESCE(?6, floor_pin_hash),
             sessions_revoked_at = CASE WHEN ?6 IS NOT NULL OR ?4 = 0 THEN ?7 ELSE sessions_revoked_at END,
             updated_at = ?7
         WHERE id = ?8 AND tenant_id = ?9 AND deleted_at IS NULL`,
      )
        .bind(
          nextFullName,
          nextRealm,
          nextOrgId,
          nextIsActive ? 1 : 0,
          nextPrefsJson,
          nextPinHash,
          nowSec,
          id,
          auth.actor.tenantId,
        )
        .run();

      return c.json(
        {
          id,
          defaultOrgId: nextOrgId,
          realm: nextRealm,
          email: existing.email,
          fullName: nextFullName,
          isActive: nextIsActive,
          perms: nextPerms,
          pinReset: Boolean(nextPinHash),
        },
        200,
      );
    })
    .patch('/iam/orgs/:id', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'iam',
        'iam.orgs.write',
      );
      const parsed = UpdateOrgSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 400, 'Invalid organization name', parsed.error.flatten());
      }
      const id = c.req.param('id').trim();
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await c.env.DB.prepare(
        `UPDATE iam_organizations SET name = ?1, updated_at = ?2
         WHERE id = ?3 AND tenant_id = ?4 AND deleted_at IS NULL`,
      )
        .bind(parsed.data.name, nowSec, id, auth.actor.tenantId)
        .run();
      if ((res.meta?.changes ?? 0) === 0) {
        throw new AppError('ORG_NOT_FOUND', 404, `Organization '${id}' not found`);
      }
      return c.json({ ok: true, id, name: parsed.data.name }, 200);
    })
    .delete('/iam/orgs/:id', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'iam',
        'iam.orgs.write',
      );
      const id = c.req.param('id').trim();
      const existing = await c.env.DB.prepare(
        `SELECT id, parent_id, tree_path, name, org_kind
         FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(id, auth.actor.tenantId)
        .first<IamOrgRecord>();
      if (!existing) {
        throw new AppError('ORG_NOT_FOUND', 404, `Organization '${id}' not found`);
      }
      if (existing.id === 'org_1' || existing.tree_path === '/org_1' || existing.parent_id === null) {
        throw new AppError('ROOT_ORG_PROTECTED', 409, 'Root branch org_1 cannot be deleted');
      }
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `UPDATE iam_organizations SET is_active = 0, deleted_at = ?1, updated_at = ?1
         WHERE id = ?2 AND tenant_id = ?3 AND deleted_at IS NULL`,
      )
        .bind(nowSec, id, auth.actor.tenantId)
        .run();
      return c.json({ ok: true, id }, 200);
    })
    .delete('/iam/api-keys/:id', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'iam',
        'iam.orgs.write',
      );
      const id = c.req.param('id').trim();
      const existing = await c.env.DB.prepare(
        `SELECT id, key_sha256 FROM iam_api_keys WHERE id = ?1 AND tenant_id = ?2 LIMIT 1`,
      )
        .bind(id, auth.actor.tenantId)
        .first<{ id: string; key_sha256: string }>();
      if (!existing) {
        throw new AppError('API_KEY_NOT_FOUND', 404, `API Key '${id}' not found`);
      }
      await c.env.SESSION_KV.delete(`apikey:${existing.key_sha256}`);
      await c.env.DB.prepare(
        `DELETE FROM iam_api_keys WHERE id = ?1 AND tenant_id = ?2`,
      )
        .bind(id, auth.actor.tenantId)
        .run();
      return c.json({ ok: true, id }, 200);
    });
}
