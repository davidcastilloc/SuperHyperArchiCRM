import type { ShacD1Database } from '@shac/db-d1';
import { AppError, type CommandSpec, type ProfileLoader } from '@shac/kernel';
import { z } from 'zod';
import {
  automationProposalsDecideCommand,
  automationRulesEvaluateCommand,
  modAutomationManifest,
} from '@shac/mod-automation';
import {
  casesLegalMatterDocketCommand,
  casesMedAbaTrialCommand,
  casesMedSoapNoteCommand,
  modCasesManifest,
} from '@shac/mod-cases';
import {
  financeJournalPostCommand,
  financeTrustTransactCommand,
  modFinanceManifest,
} from '@shac/mod-finance';
import { modPortalManifest, portalRecordsListCommand } from '@shac/mod-portal';
import {
  modServicesManifest,
  servicesClaimsListCommand,
  servicesEvvRecordCommand,
  servicesRmaClaimCommand,
  servicesWorkOrdersUpsertCommand,
} from '@shac/mod-services';
import { Hono } from 'hono';
import {
  authenticateWorkerActor,
  jsonCommandHandler,
  queryCommandHandler,
  type HonoEnv,
} from './command-registry.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PHASE7_COMMANDS: readonly CommandSpec<any, any, ShacD1Database>[] =
  [
    ...modServicesManifest.commands,
    ...modCasesManifest.commands,
    ...modFinanceManifest.commands,
    ...modPortalManifest.commands,
    ...modAutomationManifest.commands,
  ];

function mergeClaimLinesNotes(rawJson: string | null | undefined, notes: string, serialNumber?: string): string {
  let parsed: unknown = [];
  try {
    parsed = JSON.parse(rawJson || '[]');
  } catch {
    parsed = [];
  }
  const cleanSerial = serialNumber?.trim() || undefined;
  if (Array.isArray(parsed)) {
    const first = parsed[0] && typeof parsed[0] === 'object' ? (parsed[0] as Record<string, unknown>) : { sku: '', qty: 1, reason: notes };
    const updatedFirst = { ...first, notes, ...(cleanSerial !== undefined ? { serialNumber: cleanSerial } : {}) };
    return JSON.stringify([updatedFirst, ...parsed.slice(1)]);
  }
  if (parsed && typeof parsed === 'object') {
    return JSON.stringify({ ...(parsed as Record<string, unknown>), notes, ...(cleanSerial !== undefined ? { serialNumber: cleanSerial } : {}) });
  }
  return JSON.stringify([{ sku: '', qty: 1, reason: notes, notes, ...(cleanSerial ? { serialNumber: cleanSerial } : {}) }]);
}

/** Mounts /api/services/* RPC routes with full Hono type inference. */
export function createServicesRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get(
      '/claims',
      queryCommandHandler(servicesClaimsListCommand, profileLoader),
    )
    .post(
      '/work-orders',
      jsonCommandHandler(servicesWorkOrdersUpsertCommand, profileLoader),
    )
    .post('/rma', jsonCommandHandler(servicesRmaClaimCommand, profileLoader))
    .post('/evv', jsonCommandHandler(servicesEvvRecordCommand, profileLoader))
    .post('/claims/:id/transition', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'services',
        'services.claims.write',
      );
      const id = c.req.param('id').trim();
      const parsed = z
        .object({
          nextStatus: z.enum(['APPROVED', 'IN_PROGRESS', 'RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED']),
          resolutionNote: z.string().max(400).optional(),
        })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 400, 'Invalid transition payload', parsed.error.flatten());
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const rmaRes = await c.env.DB.prepare(
        `UPDATE srv_warranty_claims_rma SET status = ?1, updated_at = ?2 WHERE id = ?3 AND tenant_id = ?4 AND org_id = ?5 AND deleted_at IS NULL`,
      )
        .bind(parsed.data.nextStatus, nowSec, id, auth.actor.tenantId, auth.actor.orgId)
        .run();
      if ((rmaRes.meta?.changes ?? 0) > 0) {
        return c.json({ ok: true, id, status: parsed.data.nextStatus }, 200);
      }
      const woRes = await c.env.DB.prepare(
        `UPDATE srv_work_orders SET status = ?1, updated_at = ?2 WHERE id = ?3 AND tenant_id = ?4 AND org_id = ?5 AND deleted_at IS NULL`,
      )
        .bind(parsed.data.nextStatus, nowSec, id, auth.actor.tenantId, auth.actor.orgId)
        .run();
      if ((woRes.meta?.changes ?? 0) === 0) {
        throw new AppError('NOT_FOUND', 404, `Claim or work order '${id}' not found`);
      }
      return c.json({ ok: true, id, status: parsed.data.nextStatus }, 200);
    })
    .patch('/claims/:id/notes', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'services',
        'services.claims.write',
      );
      const id = c.req.param('id').trim();
      const parsed = z
        .object({
          notes: z.string().trim().max(2000),
          serialNumber: z.string().trim().max(120).optional(),
        })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 400, 'Invalid notes payload', parsed.error.flatten());
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const existingRma = await c.env.DB.prepare(
        `SELECT lines_json FROM srv_warranty_claims_rma WHERE id = ?1 AND tenant_id = ?2 AND org_id = ?3 AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(id, auth.actor.tenantId, auth.actor.orgId)
        .first<{ lines_json: string }>();

      if (existingRma) {
        const nextLinesJson = mergeClaimLinesNotes(existingRma.lines_json, parsed.data.notes, parsed.data.serialNumber);
        await c.env.DB.prepare(
          `UPDATE srv_warranty_claims_rma SET lines_json = ?1, updated_at = ?2 WHERE id = ?3 AND tenant_id = ?4 AND org_id = ?5 AND deleted_at IS NULL`,
        )
          .bind(nextLinesJson, nowSec, id, auth.actor.tenantId, auth.actor.orgId)
          .run();
        return c.json({ ok: true, id, notes: parsed.data.notes, serialNumber: parsed.data.serialNumber ?? null }, 200);
      }

      const woRes = await c.env.DB.prepare(
        `UPDATE srv_work_orders
         SET initial_diagnosis = ?1,
             device_serial_or_imei = COALESCE(?2, device_serial_or_imei),
             updated_at = ?3
         WHERE id = ?4 AND tenant_id = ?5 AND org_id = ?6 AND deleted_at IS NULL`,
      )
        .bind(parsed.data.notes, parsed.data.serialNumber ?? null, nowSec, id, auth.actor.tenantId, auth.actor.orgId)
        .run();
      if ((woRes.meta?.changes ?? 0) === 0) {
        throw new AppError('NOT_FOUND', 404, `Claim or work order '${id}' not found`);
      }
      return c.json({ ok: true, id, notes: parsed.data.notes, serialNumber: parsed.data.serialNumber ?? null }, 200);
    });
}

/** Mounts /api/cases/* RPC routes with full Hono type inference. */
export function createCasesRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .post(
      '/med/soap-notes',
      jsonCommandHandler(casesMedSoapNoteCommand, profileLoader),
    )
    .post(
      '/med/aba-trials',
      jsonCommandHandler(casesMedAbaTrialCommand, profileLoader),
    )
    .post(
      '/legal/matters',
      jsonCommandHandler(casesLegalMatterDocketCommand, profileLoader),
    );
}

/** Mounts /api/finance/* RPC routes with full Hono type inference. */
export function createFinanceRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .post(
      '/trust/transact',
      jsonCommandHandler(financeTrustTransactCommand, profileLoader),
    )
    .post(
      '/journal/post',
      jsonCommandHandler(financeJournalPostCommand, profileLoader),
    );
}

/** Mounts /api/portal/* RPC routes with full Hono type inference. */
export function createPortalRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>().get(
    '/records',
    queryCommandHandler(portalRecordsListCommand, profileLoader),
  );
}

/** Mounts /api/automation/* RPC routes with full Hono type inference. */
const PROPOSAL_SUMMARY_KEYS = ['displayName', 'title', 'name', 'sku', 'question', 'proposalId', 'subject', 'orderNumber', 'code'] as const;

function summarizeProposalDiff(rawJson: string): string | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    for (const key of PROPOSAL_SUMMARY_KEYS) {
      const val = parsed[key];
      if (typeof val === 'string' && val.trim()) {
        const extra = key === 'displayName' && typeof parsed.primaryEmail === 'string' && parsed.primaryEmail.trim()
          ? ` (${parsed.primaryEmail.trim()})` : '';
        return `${val.trim()}${extra}`.slice(0, 120);
      }
    }
    const fallback = Object.entries(parsed)
      .filter(([k, v]) => k !== 'clientMutationId' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
      .slice(0, 2).map(([k, v]) => `${k}: ${String(v).trim()}`)
      .filter((entry) => !entry.endsWith(': ')).join(' · ');
    return fallback ? fallback.slice(0, 120) : null;
  } catch { return null; }
}

export function createAutomationRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/proposals', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env, c.req.raw.headers, profileLoader, 'automation', 'automation.proposals.decide', { allowAiCopilotEntitlement: true },
      );
      const orgPathPrefix = `${auth.actor.orgPath}%`;
      const rows = await c.env.DB.prepare(
        `SELECT id, agent_id, target_command_id, target_record_id, proposed_diff_json, confidence_bps, disposition, model_id, created_at
         FROM kernel_ai_proposals
         WHERE tenant_id = ?1 AND deleted_at IS NULL
           AND org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3))
         ORDER BY created_at DESC LIMIT 30`,
      ).bind(auth.actor.tenantId, auth.actor.orgPath, orgPathPrefix).all<{
        id: string; agent_id: string; target_command_id: string; target_record_id: string | null;
        proposed_diff_json: string; confidence_bps: number; disposition: string; model_id: string; created_at: number;
      }>();
      return c.json({
        items: (rows.results ?? []).map((r) => ({
          id: r.id, agent_id: r.agent_id, target_command_id: r.target_command_id, target_record_id: r.target_record_id,
          confidence_bps: r.confidence_bps, disposition: r.disposition, model_id: r.model_id,
          summary: summarizeProposalDiff(r.proposed_diff_json), created_at: r.created_at,
        })),
      });
    })
    .post(
      '/rules/evaluate',
      jsonCommandHandler(automationRulesEvaluateCommand, profileLoader),
    )
    .post(
      '/proposals/decide',
      jsonCommandHandler(automationProposalsDecideCommand, profileLoader),
    );
}
