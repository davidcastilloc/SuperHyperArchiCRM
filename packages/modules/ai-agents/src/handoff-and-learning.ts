import {
  aiConversations, assertOrgScope, autoInboxOps, commNotifications, commThreadsAndMessages,
  iamOrganizations, kernelAiProposals, type ShacD1Database,
} from '@shac/db-d1';
import { AppError } from '@shac/kernel';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AiChannelKind } from './ports.js';

export type HandoffUrgency = 'low' | 'normal' | 'high';

export interface ExecutiveHandoffSummaryInput {
  readonly reason: string;
  readonly summaryPoints?: readonly string[];
  readonly visitorId?: string | null;
  readonly customerName?: string | null;
  readonly customerContact?: string | null;
  readonly urgency?: HandoffUrgency;
  readonly assistantProposal?: string | null;
  readonly llmBullets?: readonly string[] | null;
}

export interface ExecutiveHandoffSummary {
  readonly bullets: readonly [string, string, string];
  readonly text: string;
}

export interface EscalateConversationInput extends ExecutiveHandoffSummaryInput {
  readonly db: ShacD1Database;
  readonly tenantId: string;
  readonly orgId: string;
  readonly conversationId?: string | null;
  readonly channel?: AiChannelKind;
  readonly partyId?: string | null;
  readonly recipientUserId?: string;
  readonly transcript?: string | readonly { readonly role: string; readonly content: string }[];
  readonly nowSec?: number;
}

export interface EscalateConversationResult {
  readonly handedOff: true;
  readonly status: 'handed_off';
  readonly summaryBullets: readonly [string, string, string];
  readonly summaryText: string;
  readonly transcriptMessageId: string;
  readonly summaryMessageId: string;
  readonly inboxOpId: string;
  readonly notificationId: string;
}

export interface ProposeFaqFromHandoffInput {
  readonly db: ShacD1Database;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly staffActorId: string;
  readonly actorOrgId?: string;
  readonly actorOrgPath?: string;
  readonly resolutionTitle?: string;
  readonly resolutionAnswer: string;
  readonly category?: string;
  readonly keywords?: readonly string[];
  readonly modelId?: string;
  readonly nowSec?: number;
}

export interface ProposedFaqDiff {
  readonly category: string;
  readonly title: string;
  readonly contentText: string;
  readonly keywords: readonly string[];
  readonly isPublic: true;
  readonly orgId: string;
}

export interface ProposeFaqFromHandoffResult {
  readonly ok: true;
  readonly conversationId: string;
  readonly status: 'closed';
  readonly proposal: {
    readonly proposalId: string;
    readonly targetCommandId: 'ai.kb.upsert';
    readonly riskLevel: 'YELLOW';
    readonly disposition: 'PENDING';
    readonly proposedDiff: ProposedFaqDiff;
  };
}

function formatVisitorLabel(ev: Pick<ExecutiveHandoffSummaryInput, 'customerName' | 'customerContact' | 'visitorId'>): string {
  const [name, contact, visitor] = [ev.customerName?.trim(), ev.customerContact?.trim(), ev.visitorId?.trim()];
  if (name && contact) return `${name} (${contact})`;
  if (name) return visitor ? `${name} [${visitor}]` : name;
  if (contact) return visitor ? `${contact} [${visitor}]` : contact;
  return visitor || 'Visitante anonimo';
}

const ensurePrefix = (raw: string, prefix: string): string =>
  raw.trim().startsWith(prefix) ? raw.trim() : `${prefix} ${raw.trim()}`;

/** Builds a deterministic 3-bullet executive summary with optional LLM enrichment override. */
export function buildExecutiveHandoffSummary(event: ExecutiveHandoffSummaryInput): ExecutiveHandoffSummary {
  const urgency: HandoffUrgency = event.urgency ?? 'normal';
  const llm = (event.llmBullets ?? []).map((b) => b.trim()).filter(Boolean);
  if (llm.length >= 3) {
    const bullets: readonly [string, string, string] = [
      ensurePrefix(llm[0]!, '1. Visitante/Cliente:'),
      ensurePrefix(llm[1]!, '2. Solicitud:'),
      ensurePrefix(llm[2]!, '3. Propuesta/Estado del asistente:'),
    ];
    return { bullets, text: bullets.join('\n') };
  }
  const reasonText = event.reason.trim() || 'Solicitud de atencion humana';
  const extra = (event.summaryPoints ?? []).map((p) => p.trim()).filter((p) => p.length > 0 && p !== reasonText);
  const proposal = event.assistantProposal?.trim()
    || (extra.length > 0 ? `${extra.join('; ')} — Escalado a soporte humano (urgencia: ${urgency})` : `Escalado a soporte humano (urgencia: ${urgency})`);
  const bullets: readonly [string, string, string] = [
    `1. Visitante/Cliente: ${formatVisitorLabel(event)}`,
    `2. Solicitud: ${reasonText}`,
    `3. Propuesta/Estado del asistente: ${proposal}`,
  ];
  return { bullets, text: bullets.join('\n') };
}

function formatTranscriptBody(opts: EscalateConversationInput, visitorLabel: string): string {
  const points = (opts.summaryPoints ?? []).map((p) => p.trim()).filter(Boolean);
  const base = `Solicitante: ${visitorLabel}\nCanal: ${opts.channel ?? 'widget'}\nSolicitud: ${opts.reason.trim()}${points.length ? `\n${points.map((p) => `- ${p}`).join('\n')}` : ''}`;
  if (typeof opts.transcript === 'string' && opts.transcript.trim()) return `${base}\n\nTranscript:\n${opts.transcript.trim()}`;
  if (Array.isArray(opts.transcript) && opts.transcript.length > 0) return `${base}\n\nTranscript:\n${opts.transcript.map((m) => `${m.role}: ${m.content}`).join('\n')}`;
  return base;
}

/** Persists public transcript, confidential 3-bullet summary, inbox op, notification, and conversation status in 1 D1 batch. */
export async function escalateConversationToHuman(opts: EscalateConversationInput): Promise<EscalateConversationResult> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const urgency: HandoffUrgency = opts.urgency ?? 'normal';
  const summary = buildExecutiveHandoffSummary(opts);
  const transcriptBody = formatTranscriptBody(opts, formatVisitorLabel(opts));
  const [transcriptMessageId, summaryMessageId, inboxOpId, notificationId] = [
    `msg_${crypto.randomUUID()}`, `msg_${crypto.randomUUID()}`, `inb_${crypto.randomUUID()}`, `ntf_${crypto.randomUUID()}`,
  ];
  const linkedObjectRefJson = JSON.stringify({ conversationId: opts.conversationId ?? null, visitorId: opts.visitorId ?? null, urgency });
  const msgBase = { tenantId: opts.tenantId, orgId: opts.orgId, channelId: opts.channel ?? null, partyId: opts.partyId ?? null, linkedObjectRefJson, sentAt: nowSec, createdAt: nowSec, updatedAt: nowSec };

  const stmts = [
    opts.db.insert(commThreadsAndMessages).values({ ...msgBase, id: transcriptMessageId, threadKind: 'concierge_handoff', subject: 'Customer Concierge Transcript', senderId: opts.visitorId?.trim() || 'visitor', senderType: 'customer', body: transcriptBody, isConfidential: false }),
    opts.db.insert(commThreadsAndMessages).values({ ...msgBase, id: summaryMessageId, threadKind: 'concierge_handoff_summary', subject: 'Handoff 3-Point Executive Summary', senderId: 'customer_concierge', senderType: 'ai_agent', body: summary.text, isConfidential: true }),
    opts.db.insert(autoInboxOps).values({
      id: inboxOpId, tenantId: opts.tenantId, orgId: opts.orgId, channelId: opts.channel ?? null,
      senderEmailOrHandle: opts.customerContact?.trim() || opts.visitorId?.trim() || opts.customerName?.trim() || 'visitor',
      subject: `[AI Handoff${urgency === 'high' ? ' URGENT' : ''}] ${opts.reason.trim().slice(0, 120)}`,
      rawBody: summary.text, extractedIntent: 'AI_HANDOFF',
      extractedEntitiesJson: JSON.stringify({ conversationId: opts.conversationId ?? null, visitorId: opts.visitorId ?? null, customerName: opts.customerName ?? null, customerContact: opts.customerContact ?? null, urgency, bullets: summary.bullets }),
      status: 'NEW', createdAt: nowSec, updatedAt: nowSec,
    }),
    opts.db.insert(commNotifications).values({
      id: notificationId, tenantId: opts.tenantId, orgId: opts.orgId, recipientUserId: opts.recipientUserId?.trim() || 'staff_team',
      notificationType: 'AI_HANDOFF', severity: urgency === 'high' ? 'WARN' : 'INFO',
      title: urgency === 'high' ? 'Urgent AI Concierge Handoff' : 'AI Concierge Handoff',
      body: summary.text, actionUrl: '/automation', channelsJson: '["in_app"]', createdAt: nowSec, updatedAt: nowSec,
    }),
    ...(opts.conversationId
      ? [opts.db.update(aiConversations).set({ status: 'handed_off', handoffSummary: summary.text, updatedAt: nowSec, version: sql`${aiConversations.version} + 1` })
          .where(and(eq(aiConversations.tenantId, opts.tenantId), eq(aiConversations.id, opts.conversationId), isNull(aiConversations.deletedAt)))]
      : []),
  ] as const;

  await opts.db.batch(stmts as unknown as Parameters<ShacD1Database['batch']>[0]);
  return { handedOff: true, status: 'handed_off', summaryBullets: summary.bullets, summaryText: summary.text, transcriptMessageId, summaryMessageId, inboxOpId, notificationId };
}

function deriveFaqTitle(explicitTitle: string | undefined, handoffSummary: string | null, answer: string): string {
  if (explicitTitle?.trim()) return explicitTitle.trim().slice(0, 240);
  const reqMatch = handoffSummary?.match(/2\.\s*Solicitud:\s*([^\n]+)/i)?.[1]?.trim();
  return (reqMatch || answer.split(/[.!?\n]/)[0]?.trim() || 'FAQ from Resolved Concierge Handoff').slice(0, 240);
}

/** Closes a Customer Concierge handoff and creates a Ring 1 YELLOW `ai.kb.upsert` proposal card (<= 2 D1 round-trips). */
export async function proposeFaqFromResolvedHandoff(opts: ProposeFaqFromHandoffInput): Promise<ProposeFaqFromHandoffResult> {
  const contentText = opts.resolutionAnswer.trim();
  if (!contentText) throw new AppError('VALIDATION_ERROR', 400, 'resolutionAnswer is required');

  const conv = (await opts.db.select({
    id: aiConversations.id, tenantId: aiConversations.tenantId, orgId: aiConversations.orgId,
    agentKind: aiConversations.agentKind, handoffSummary: aiConversations.handoffSummary,
    version: aiConversations.version, orgTreePath: iamOrganizations.treePath,
  }).from(aiConversations)
    .leftJoin(iamOrganizations, and(eq(iamOrganizations.id, aiConversations.orgId), eq(iamOrganizations.tenantId, aiConversations.tenantId), isNull(iamOrganizations.deletedAt)))
    .where(and(eq(aiConversations.tenantId, opts.tenantId), eq(aiConversations.id, opts.conversationId), isNull(aiConversations.deletedAt))).limit(1))[0];

  if (!conv) throw new AppError('NOT_FOUND', 404, 'Conversation not found');
  if (opts.actorOrgPath) {
    const targetPath = opts.actorOrgId && conv.orgId === opts.actorOrgId ? opts.actorOrgPath : (conv.orgTreePath ?? '/__out_of_scope__');
    assertOrgScope({ tenantId: opts.tenantId, orgPath: opts.actorOrgPath }, conv.tenantId, targetPath);
  }
  if (conv.agentKind !== 'customer_concierge') throw new AppError('FORBIDDEN', 403, 'Only customer_concierge conversations can be resolved into FAQ proposals');

  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const title = deriveFaqTitle(opts.resolutionTitle, conv.handoffSummary, contentText);
  const category = opts.category?.trim().slice(0, 64) || 'faq';
  const keywords = Array.from(new Set((opts.keywords ?? []).map((k) => k.trim().slice(0, 64)).filter(Boolean))).slice(0, 50);
  const proposedDiff: ProposedFaqDiff = { category, title, contentText, keywords, isPublic: true, orgId: conv.orgId };
  const proposalId = `prop_${crypto.randomUUID()}`;

  await opts.db.batch([
    opts.db.update(aiConversations).set({ status: 'closed', assignedUserId: opts.staffActorId, updatedAt: nowSec, version: conv.version + 1 })
      .where(and(eq(aiConversations.tenantId, conv.tenantId), eq(aiConversations.id, conv.id), isNull(aiConversations.deletedAt))),
    opts.db.insert(kernelAiProposals).values({
      id: proposalId, tenantId: conv.tenantId, orgId: conv.orgId, ownerUserId: opts.staffActorId,
      agentId: 'staff_copilot', modelId: opts.modelId ?? 'handoff-learning-v1',
      messagesOrEmailJson: JSON.stringify([{ conversationId: conv.id, handoffSummary: conv.handoffSummary ?? null }]),
      targetCommandId: 'ai.kb.upsert', targetRecordId: null, proposedDiffJson: JSON.stringify(proposedDiff),
      confidenceBps: 9000, disposition: 'PENDING', createdAt: nowSec, updatedAt: nowSec,
    }),
  ]);

  return { ok: true, conversationId: conv.id, status: 'closed', proposal: { proposalId, targetCommandId: 'ai.kb.upsert', riskLevel: 'YELLOW', disposition: 'PENDING', proposedDiff } };
}
