import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const TimeEntrySchema = z.object({
  matterId: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  hourlyRateMinor: z.number().int().nonnegative(),
  description: z.string().min(1).max(300),
  isBillable: z.boolean().default(true),
  utbmsCode: z.string().max(24).optional(),
  currency: z.string().length(3).default('USD'),
  entryDateIso: z.string().max(40).optional(),
});

const ContractReviewSchema = z.object({
  opposingPartyName: z.string().max(160).default(''),
  contractText: z.string().min(1).max(8000),
});

const MatterSchema = z.object({
  referenceNumber: z.string().min(1).max(64),
  clientPartyId: z.string().min(1),
  practiceArea: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  leadAttorney: z.string().max(120).optional(),
  opposingParty: z.string().max(160).optional(),
  courtJurisdiction: z.string().max(160).optional(),
  openedDateIso: z.string().max(40).optional(),
  feeArrangement: z.enum(['hourly', 'flat_fee', 'contingency', 'retainer']).default('hourly'),
});

const DocketSchema = z.object({
  matterId: z.string().min(1),
  courtName: z.string().min(1).max(160),
  docketNumber: z.string().min(1).max(64),
  fatalDueAt: z.number().int().optional(),
  reminderEnabled: z.boolean().default(true),
  summary: z.string().min(1).max(300),
});

const ORG_SUBTREE_FILTER =
  `(org_id = ?4 OR org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3)))`;

/** Mounts Legal Practice Suite: Matters, Court Dockets, Billable Time Entries, IOLTA Ledgers & AI Contract/Conflict Review. */
export function createLegalPracticeRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/legal/overview', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.read');
      const tid = auth.actor.tenantId;
      const op = auth.actor.orgPath;
      const opLike = `${op}/%`;
      const oid = auth.actor.orgId;
      const [mattersRes, docketsRes, timeRes, trustRes] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, reference_number, client_party_id, lead_lawyer_staff_id, practice_area, title, billing_mode, status, opened_at, custom_fields
           FROM leg_matters WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY opened_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, matter_id, case_number, case_title, court_name, filing_status, entries_and_deadlines_json, created_at
           FROM leg_dockets_and_events WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, matter_id, staff_id, duration_minutes, hourly_rate_minor, amount_minor, is_billable, description, custom_fields, status, entry_date
           FROM leg_time_entries WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY entry_date DESC LIMIT 50`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, party_id, matter_or_lease_id, currency, balance_minor, status, updated_at
           FROM fin_trust_escrow_ledgers WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
      ]);
      return c.json({
        matters: mattersRes?.results ?? [],
        dockets: docketsRes?.results ?? [],
        timeEntries: timeRes?.results ?? [],
        trustLedgers: trustRes?.results ?? [],
      });
    })
    .post('/legal/matters', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = MatterSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid matter input', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const openedAt = d.openedDateIso ? Math.floor((Date.parse(d.openedDateIso) || Date.now()) / 1000) : nowSec;
      const meta = JSON.stringify({
        leadAttorney: d.leadAttorney?.trim() || auth.actor.id || 'usr_attorney',
        opposingParty: d.opposingParty?.trim() || '',
        courtJurisdiction: d.courtJurisdiction?.trim() || '',
        openedDateIso: d.openedDateIso ?? '',
        feeArrangement: d.feeArrangement,
      });
      await c.env.DB.prepare(
        `INSERT INTO leg_matters
          (id, tenant_id, org_id, reference_number, client_party_id, lead_lawyer_staff_id, practice_area, title, billing_mode, opened_at, status, custom_fields, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'OPEN', ?11, ?12, ?12)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.referenceNumber.trim(), d.clientPartyId, d.leadAttorney?.trim() || auth.actor.id || 'usr_attorney', d.practiceArea, d.title.trim(), d.feeArrangement, openedAt, meta, nowSec).run();
      return c.json({ ok: true, id, ...d }, 201);
    })
    .post('/legal/dockets', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = DocketSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid docket input', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const entries = JSON.stringify([{ ...(d.fatalDueAt ? { dueAt: d.fatalDueAt } : {}), summary: d.summary.trim(), reminderEnabled: d.reminderEnabled }]);
      await c.env.DB.prepare(
        `INSERT INTO leg_dockets_and_events
          (id, tenant_id, org_id, matter_id, case_number, case_title, court_name, filing_status, entries_and_deadlines_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ACTIVE', ?8, ?9, ?9)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.matterId, d.docketNumber.trim(), d.summary.trim(), d.courtName.trim(), entries, nowSec).run();
      return c.json({ ok: true, id, ...d }, 201);
    })
    .post('/legal/time-entries', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = TimeEntrySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid time entry', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const entryDate = d.entryDateIso ? Math.floor((Date.parse(d.entryDateIso) || Date.now()) / 1000) : nowSec;
      const amountMinor = d.isBillable ? Math.round((d.durationMinutes * d.hourlyRateMinor) / 60) : 0;
      const meta = JSON.stringify({ utbmsCode: d.utbmsCode ?? '', currency: d.currency, entryDateIso: d.entryDateIso ?? '' });
      await c.env.DB.prepare(
        `INSERT INTO leg_time_entries
          (id, tenant_id, org_id, matter_id, staff_id, entry_date, duration_minutes, hourly_rate_minor, amount_minor, is_billable, description, custom_fields, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'APPROVED', ?13, ?13)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.matterId, auth.actor.id || 'usr_attorney', entryDate, d.durationMinutes, d.hourlyRateMinor, amountMinor, d.isBillable ? 1 : 0, d.description.trim(), meta, nowSec).run();
      return c.json({ ok: true, id, amountMinor, currency: d.currency }, 201);
    })
    .post('/legal/ai-contract-review', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.read');
      const parsed = ContractReviewSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid contract review payload', parsed.error.flatten());
      const { opposingPartyName, contractText } = parsed.data;
      const term = opposingPartyName.trim().toLowerCase();

      const conflicts: unknown[] = [];
      if (term) {
        const likeTerm = `%${term}%`;
        const [partyConflicts, matterConflicts] = await c.env.DB.batch([
          c.env.DB.prepare(
            `SELECT id, display_name, legal_name, party_kind FROM crm_parties
             WHERE tenant_id = ?1 AND (LOWER(display_name) LIKE ?2 OR LOWER(COALESCE(legal_name, '')) LIKE ?2 OR LOWER(COALESCE(tax_id_number, '')) LIKE ?2) AND deleted_at IS NULL LIMIT 10`,
          ).bind(auth.actor.tenantId, likeTerm),
          c.env.DB.prepare(
            `SELECT id, reference_number, title FROM leg_matters
             WHERE tenant_id = ?1 AND (LOWER(title) LIKE ?2 OR LOWER(COALESCE(custom_fields, '')) LIKE ?2) AND deleted_at IS NULL LIMIT 10`,
          ).bind(auth.actor.tenantId, likeTerm),
        ]);
        conflicts.push(...(partyConflicts?.results ?? []), ...(matterConflicts?.results ?? []));
        const nowSec = Math.floor(Date.now() / 1000);
        await c.env.DB.prepare(
          `INSERT INTO crm_conflict_checks
            (id, tenant_id, org_id, matter_title, searched_terms_json, matched_parties_json, risk_status, reviewed_by_user_id, reviewed_at, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9)`,
        ).bind(
          crypto.randomUUID(),
          auth.actor.tenantId,
          auth.actor.orgId,
          opposingPartyName.trim(),
          JSON.stringify([term]),
          JSON.stringify(conflicts),
          conflicts.length > 0 ? 'conflict_detected' : 'clear',
          auth.actor.id || 'usr_attorney',
          nowSec,
        ).run();
      }

      const lower = contractText.toLowerCase();
      const flaggedClauses: string[] = [];
      if (lower.includes('penalidad') || lower.includes('penalty')) flaggedClauses.push('Penalidad contractual elevada detectada');
      if (lower.includes('unilateral')) flaggedClauses.push('Cláusula de terminación o modificación unilateral');
      if (lower.includes('renuncia') || lower.includes('waiver')) flaggedClauses.push('Renuncia de derechos o jurisdicción');
      if (flaggedClauses.length === 0) flaggedClauses.push('Sin cláusulas críticas de riesgo inmediato detectadas');

      const riskScore = Math.min(100, flaggedClauses.length * 25 + (conflicts.length > 0 ? 25 : 0));
      let summary = `Análisis legal: ${flaggedClauses.length} observación(es), riesgo ${riskScore}/100.`;

      if (c.env.AI) {
        try {
          const aiOut = (await c.env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
            messages: [
              { role: 'system', content: 'Eres un abogado corporativo senior. Resume riesgos contractuales en máximo 3 líneas en español.' },
              { role: 'user', content: contractText.slice(0, 3000) },
            ],
          })) as { response?: string } | undefined;
          if (aiOut?.response?.trim()) summary = aiOut.response.trim();
        } catch {
          // Graceful deterministic fallback
        }
      }

      return c.json({
        ok: true,
        riskScore,
        flaggedClauses,
        conflictsFound: conflicts,
        summary,
      });
    });
}
