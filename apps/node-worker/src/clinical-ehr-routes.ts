import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const EncounterSchema = z.object({
  clientMutationId: z.string().min(1).optional(),
  patientPartyId: z.string().min(1),
  chiefComplaint: z.string().min(1).max(240),
  attendingDoctor: z.string().max(120).optional(),
  vitals: z.object({
    bpSystolic: z.number().int().min(40).max(300).optional(),
    bpDiastolic: z.number().int().min(20).max(200).optional(),
    heartRate: z.number().int().min(20).max(250).optional(),
    respiratoryRate: z.number().int().min(6).max(80).optional(),
    tempC: z.number().min(30).max(45).optional(),
    spo2Pct: z.number().int().min(40).max(100).optional(),
    weightKg: z.number().positive().max(400).optional(),
    heightCm: z.number().positive().max(260).optional(),
    bmi: z.number().positive().max(120).optional(),
  }).default({}),
  dictationText: z.string().max(4000).default(''),
});

const SignNoteSchema = z.object({
  subjective: z.string().min(1).max(2000).optional(),
  assessment: z.string().min(1).max(2000).optional(),
  plan: z.string().min(1).max(2000).optional(),
});

const ManualNoteSchema = z.object({
  patientPartyId: z.string().min(1),
  encounterId: z.string().min(1).optional(),
  subjective: z.string().min(1).max(2000),
  objective: z.string().max(2000).default(''),
  assessment: z.string().min(1).max(2000),
  plan: z.string().max(2000).default(''),
  icd10: z.array(z.string()).default([]),
});

const ChartItemSchema = z.object({
  patientPartyId: z.string().min(1),
  itemKind: z.enum(['allergy', 'medical_history', 'medication', 'care_plan', 'odontogram_tooth']),
  title: z.string().min(1).max(240),
  severity: z.string().max(40).optional(),
});

const PrescriptionSchema = z.object({
  clientMutationId: z.string().min(1).optional(),
  patientPartyId: z.string().min(1),
  medicationName: z.string().min(1).max(160),
  dosage: z.string().min(1).max(120),
  sigInstructions: z.string().min(1).max(240),
  quantity: z.number().int().positive().default(1),
  daysSupply: z.number().int().positive().default(30),
});

const LabOrRcmSchema = z.object({
  clientMutationId: z.string().min(1).optional(),
  kind: z.enum(['lab_order', 'rcm_claim']),
  patientPartyId: z.string().min(1),
  titleOrModality: z.string().min(1).max(160),
  priority: z.enum(['ROUTINE', 'URGENT', 'STAT']).default('ROUTINE'),
  attachmentName: z.string().max(180).optional(),
  totalChargeMinor: z.number().int().nonnegative().default(0),
  insurerPaidMinor: z.number().int().nonnegative().default(0),
  copayMinor: z.number().int().nonnegative().default(0),
  deductibleMinor: z.number().int().nonnegative().default(0),
  insurerName: z.string().max(120).optional(),
  policyNumber: z.string().max(80).optional(),
  diagnosisCodes: z.array(z.string()).default([]),
});

export interface SoapDraft {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  icd10: string[];
}

export function parseAiSoapDraft(rawAiText: string, fallback: SoapDraft): SoapDraft {
  const trimmed = rawAiText.trim();
  if (!trimmed) return fallback;
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
      return {
        subjective: typeof parsed.subjective === 'string' && parsed.subjective.trim() ? parsed.subjective.trim() : fallback.subjective,
        objective: typeof parsed.objective === 'string' && parsed.objective.trim() ? parsed.objective.trim() : fallback.objective,
        assessment: typeof parsed.assessment === 'string' && parsed.assessment.trim() ? parsed.assessment.trim() : fallback.assessment,
        plan: typeof parsed.plan === 'string' && parsed.plan.trim() ? parsed.plan.trim() : fallback.plan,
        icd10: Array.isArray(parsed.icd10) && parsed.icd10.every((x) => typeof x === 'string')
          ? (parsed.icd10 as string[])
          : fallback.icd10,
      };
    } catch {
      // fall through to plain text
    }
  }
  return { ...fallback, assessment: trimmed.slice(0, 600) };
}

const ORG_SUBTREE_FILTER =
  `(org_id = ?4 OR org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3)))`;

/** Mounts Clinical EHR Workspace: Encounters/Vitals, SOAP, Chart Items, eRx, Lab/Imaging + attachments & RCM 837. */
export function createClinicalEhrRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/clinical/overview', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.read');
      const tid = auth.actor.tenantId;
      const op = auth.actor.orgPath;
      const opLike = `${op}/%`;
      const oid = auth.actor.orgId;
      const [encRes, noteRes, rxRes, labRes, rcmRes, chartRes] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, patient_party_id, provider_staff_id, chief_complaint, vitals_json, custom_fields, status, started_at
           FROM med_encounters_and_vitals WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, encounter_id, patient_party_id, subjective, objective, assessment, plan, icd10_codes_json, status, created_at
           FROM med_clinical_notes WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, patient_party_id, prescriber_staff_id, medication_name, dosage, sig_instructions, status, created_at
           FROM med_prescriptions_and_erx WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, order_or_accession_no, patient_party_id, modality_or_category, priority, dicom_or_report_r2_key, abnormal_flag, status, created_at
           FROM med_labs_and_imaging WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, claim_or_check_number, patient_party_id, total_charge_minor, insurer_paid_minor, patient_responsibility_minor, scrubber_warnings_json, custom_fields, status, created_at
           FROM med_rcm_claims_and_era WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, patient_party_id, item_kind, title, severity, status, created_at
           FROM med_patient_chart_items WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 60`,
        ).bind(tid, op, opLike, oid),
      ]);
      return c.json({
        encounters: encRes?.results ?? [],
        notes: noteRes?.results ?? [],
        prescriptions: rxRes?.results ?? [],
        labs: labRes?.results ?? [],
        rcmClaims: rcmRes?.results ?? [],
        chartItems: chartRes?.results ?? [],
      });
    })
    .post('/clinical/chart-items', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = ChartItemSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid chart item', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO med_patient_chart_items
          (id, tenant_id, org_id, patient_party_id, item_kind, title, severity, status, recorded_by_staff_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ACTIVE', ?8, ?9, ?9)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.patientPartyId, d.itemKind, d.title.trim(), d.severity ?? null, auth.actor.id || 'usr_clinician', nowSec).run();
      return c.json({ ok: true, id, ...d }, 201);
    })
    .post('/clinical/notes', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = ManualNoteSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid SOAP note', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO med_clinical_notes
          (id, tenant_id, org_id, encounter_id, patient_party_id, author_staff_id, note_format, subjective, objective, assessment, plan, icd10_codes_json, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'SOAP', ?7, ?8, ?9, ?10, ?11, 'DRAFT', ?12, ?12)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.encounterId ?? `manual-${nowSec}`, d.patientPartyId, auth.actor.id || 'usr_clinician', d.subjective.trim(), d.objective.trim(), d.assessment.trim(), d.plan.trim(), JSON.stringify(d.icd10), nowSec).run();
      return c.json({ ok: true, id, status: 'DRAFT' }, 201);
    })
    .post('/clinical/encounters', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = EncounterSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid encounter input', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const encounterId = crypto.randomUUID();
      const noteId = crypto.randomUUID();
      const staffId = d.attendingDoctor?.trim() || auth.actor.id || 'usr_clinician';
      const bmi = d.vitals.bmi ?? (d.vitals.weightKg && d.vitals.heightCm ? Number((d.vitals.weightKg / Math.pow(d.vitals.heightCm / 100, 2)).toFixed(1)) : undefined);
      const vitalsPayload = { ...d.vitals, ...(bmi ? { bmi } : {}) };

      let soap: SoapDraft = {
        subjective: d.dictationText.trim() || `Motivo de consulta: ${d.chiefComplaint}`,
        objective: `Signos vitales — PA: ${d.vitals.bpSystolic ?? '—'}/${d.vitals.bpDiastolic ?? '—'} mmHg, FC: ${d.vitals.heartRate ?? '—'} lpm, FR: ${d.vitals.respiratoryRate ?? '—'} rpm, Temp: ${d.vitals.tempC ?? '—'} °C, SpO2: ${d.vitals.spo2Pct ?? '—'}%${bmi ? `, IMC: ${bmi}` : ''}`,
        assessment: `Evaluación clínica por ${d.chiefComplaint}`,
        plan: 'Plan terapéutico ambulatorio y seguimiento clínico.',
        icd10: ['R51.9'],
      };
      if (c.env.AI && d.dictationText.trim()) {
        try {
          const aiOut = (await c.env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
            messages: [
              { role: 'system', content: 'Eres un AI Scribe clínico. Resume el dictado médico en JSON con llaves subjective, objective, assessment, plan, icd10.' },
              { role: 'user', content: `${d.chiefComplaint}. Signos: ${JSON.stringify(vitalsPayload)}. Dictado: ${d.dictationText}` },
            ],
          })) as { response?: string } | undefined;
          if (aiOut?.response?.trim()) soap = parseAiSoapDraft(aiOut.response, soap);
        } catch { /* fallback to deterministic SOAP draft */ }
      }
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO med_encounters_and_vitals
            (id, tenant_id, org_id, patient_party_id, provider_staff_id, chief_complaint, vitals_json, custom_fields, started_at, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'IN_PROGRESS', ?9, ?9)`,
        ).bind(encounterId, auth.actor.tenantId, auth.actor.orgId, d.patientPartyId, staffId, d.chiefComplaint, JSON.stringify(vitalsPayload), JSON.stringify({ attendingDoctor: d.attendingDoctor ?? staffId }), nowSec),
        c.env.DB.prepare(
          `INSERT INTO med_clinical_notes
            (id, tenant_id, org_id, encounter_id, patient_party_id, author_staff_id, note_format, subjective, objective, assessment, plan, icd10_codes_json, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'SOAP', ?7, ?8, ?9, ?10, ?11, 'DRAFT', ?12, ?12)`,
        ).bind(noteId, auth.actor.tenantId, auth.actor.orgId, encounterId, d.patientPartyId, staffId, soap.subjective, soap.objective, soap.assessment, soap.plan, JSON.stringify(soap.icd10), nowSec),
      ]);
      return c.json({ ok: true, encounterId, noteId, status: 'DRAFT', soap }, 201);
    })
    .post('/clinical/notes/:id/sign', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const noteId = c.req.param('id').trim();
      const parsed = SignNoteSchema.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid sign note payload', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await c.env.DB.prepare(
        `UPDATE med_clinical_notes
         SET status = 'SIGNED', subjective = COALESCE(?1, subjective), assessment = COALESCE(?2, assessment), plan = COALESCE(?3, plan), updated_at = ?4
         WHERE id = ?5 AND tenant_id = ?6 AND ${ORG_SUBTREE_FILTER.replace('?4', '?9').replace('?1', '?6').replace('?2', '?7').replace('?3', '?8')} AND deleted_at IS NULL`,
      ).bind(d.subjective ?? null, d.assessment ?? null, d.plan ?? null, nowSec, noteId, auth.actor.tenantId, auth.actor.orgPath, `${auth.actor.orgPath}/%`, auth.actor.orgId).run();
      if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 404, `Clinical note '${noteId}' not found`);
      return c.json({ ok: true, noteId, status: 'SIGNED' }, 200);
    })
    .post('/clinical/prescriptions', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = PrescriptionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid prescription', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO med_prescriptions_and_erx
          (id, tenant_id, org_id, patient_party_id, prescriber_staff_id, medication_name, dosage, sig_instructions, quantity, days_supply, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'TRANSMITTED', ?11, ?11)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.patientPartyId, auth.actor.id || 'usr_clinician', d.medicationName, d.dosage, d.sigInstructions, d.quantity, d.daysSupply, nowSec).run();
      return c.json({ ok: true, id, ...d }, 201);
    })
    .post('/clinical/labs-and-rcm', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'cases', 'cases.records.write');
      const parsed = LabOrRcmSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid lab or RCM payload', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      if (d.kind === 'lab_order') {
        const acc = `ACC-${String(nowSec).slice(-6)}`;
        await c.env.DB.prepare(
          `INSERT INTO med_labs_and_imaging
            (id, tenant_id, org_id, record_kind, order_or_accession_no, patient_party_id, ordering_staff_id, modality_or_category, priority, dicom_or_report_r2_key, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'lab_order', ?4, ?5, ?6, ?7, ?8, ?9, 'ORDERED', ?10, ?10)`,
        ).bind(id, auth.actor.tenantId, auth.actor.orgId, acc, d.patientPartyId, auth.actor.id || 'usr_clinician', d.titleOrModality, d.priority, d.attachmentName ?? null, nowSec).run();
        return c.json({ ok: true, id, accessionNo: acc, priority: d.priority }, 201);
      }
      const scrubberWarnings: string[] = [];
      if (d.diagnosisCodes.length === 0) scrubberWarnings.push('Falta código CIE-10 principal para evitar glosa');
      if (d.totalChargeMinor <= 0) scrubberWarnings.push('El cargo total debe ser mayor a $0.00');
      const patientResponsibilityMinor = Math.max(0, d.totalChargeMinor - d.insurerPaidMinor);
      const claimNo = `CLM-${String(nowSec).slice(-6)}`;
      const rcmMeta = JSON.stringify({ insurerName: d.insurerName ?? '', policyNumber: d.policyNumber ?? '', copayMinor: d.copayMinor, deductibleMinor: d.deductibleMinor });
      await c.env.DB.prepare(
        `INSERT INTO med_rcm_claims_and_era
          (id, tenant_id, org_id, record_kind, claim_or_check_number, patient_party_id, diagnosis_codes_json, total_charge_minor, insurer_paid_minor, patient_responsibility_minor, scrubber_warnings_json, custom_fields, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'claim_837', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, claimNo, d.patientPartyId, JSON.stringify(d.diagnosisCodes), d.totalChargeMinor, d.insurerPaidMinor, patientResponsibilityMinor, JSON.stringify(scrubberWarnings), rcmMeta, scrubberWarnings.length > 0 ? 'NEEDS_REVIEW' : 'READY', nowSec).run();
      return c.json({ ok: true, id, claimNumber: claimNo, patientResponsibilityMinor, scrubberWarnings }, 201);
    });
}
