import {
  catProducts, chunkRowsForD1Insert, comOrderLines, comOrders,
  commThreadsAndMessages, crmParties, wmsValuationAndLandedCosts, type ShacD1Database,
} from '@shac/db-d1';
import { AppError, sha256Hex } from '@shac/kernel';
import { and, asc, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { searchTenantKnowledgeBase, type AiSearchLike } from './ai-search-kb.js';
import { escalateConversationToHuman } from './handoff-and-learning.js';
import type { AiChannelKind, LlmToolDefinition } from './ports.js';

export {
  buildExecutiveHandoffSummary, escalateConversationToHuman, proposeFaqFromResolvedHandoff,
  type EscalateConversationInput, type EscalateConversationResult, type ExecutiveHandoffSummary,
  type ExecutiveHandoffSummaryInput, type HandoffUrgency, type ProposeFaqFromHandoffInput,
  type ProposeFaqFromHandoffResult, type ProposedFaqDiff,
} from './handoff-and-learning.js';

export const CUSTOMER_PUBLIC_TOOL_NAMES = [
  'catalog_public_search', 'kb_search', 'lead_capture', 'quote_request_draft', 'order_status_verify', 'handoff_escalate',
] as const;

export type CustomerPublicToolName = (typeof CUSTOMER_PUBLIC_TOOL_NAMES)[number];
export type QualitativeStockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export interface CustomerHandoffEvent {
  readonly tenantId: string; readonly orgId: string; readonly conversationId: string | null; readonly visitorId: string | null;
  readonly reason: string; readonly summaryPoints: readonly string[]; readonly customerName: string | null;
  readonly customerContact: string | null; readonly urgency: 'low' | 'normal' | 'high'; readonly escalatedAt: number;
}

export interface CustomerPublicToolsContext {
  readonly db: ShacD1Database; readonly tenantId: string; readonly orgId: string;
  readonly exposeExactStock?: boolean; readonly lowStockThreshold?: number;
  readonly aiSearch?: AiSearchLike; readonly forceDeterministicKb?: boolean; readonly kbOrgScoped?: boolean;
  readonly conversationId?: string; readonly visitorId?: string; readonly channel?: AiChannelKind;
  readonly currency?: string; readonly nowSec?: number;
  readonly onEscalate?: (event: CustomerHandoffEvent) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;
  readonly getStockByProductIds?: (productIds: readonly string[]) => Promise<Record<string, number>>;
}

export interface CustomerPublicToolkit {
  readonly definitions: readonly LlmToolDefinition[];
  executeTool(name: string, argsJson: string): Promise<unknown>;
}

const TOOL_NAME_SET = new Set<string>(CUSTOMER_PUBLIC_TOOL_NAMES);
const catalogSearchSchema = z.object({ query: z.string().trim().max(120).default(''), categoryId: z.string().trim().min(1).max(80).optional(), limit: z.number().int().min(1).max(25).default(10) });
const kbSearchSchema = z.object({ query: z.string().trim().min(1).max(500), maxContextTokens: z.number().int().min(64).max(2000).default(1000) });
const leadCaptureSchema = z.object({ displayName: z.string().trim().min(1).max(160), email: z.string().trim().email().max(160).optional(), phone: z.string().trim().min(4).max(40).optional(), companyName: z.string().trim().max(160).optional(), inquiryNote: z.string().trim().min(1).max(2000).default('Customer concierge inquiry') });
const quoteLineSchema = z.object({ sku: z.string().trim().min(1).max(64).optional(), productId: z.string().trim().min(1).max(80).optional(), quantity: z.number().int().min(1).max(10_000).default(1) }).refine((v) => Boolean(v.sku || v.productId), { message: 'sku or productId required' });
const quoteDraftSchema = z.object({ items: z.array(quoteLineSchema).min(1).max(25), customerName: z.string().trim().min(1).max(160).optional(), customerEmail: z.string().trim().email().max(160).optional(), customerPhone: z.string().trim().min(4).max(40).optional(), notes: z.string().trim().max(1000).optional() });
const orderVerifySchema = z.object({ orderNumber: z.string().trim().min(1).max(64), email: z.string().trim().max(160).optional(), phoneLast4: z.string().trim().max(24).optional() });
const handoffSchema = z.object({ reason: z.string().trim().min(1).max(500), summaryPoints: z.array(z.string().trim().min(1).max(300)).min(1).max(5).optional(), customerName: z.string().trim().max(160).optional(), customerContact: z.string().trim().max(160).optional(), urgency: z.enum(['low', 'normal', 'high']).default('normal') });

export const CUSTOMER_PUBLIC_TOOL_DEFINITIONS: readonly LlmToolDefinition[] = [
  { name: 'catalog_public_search', description: 'Search public products, prices, and availability.', readOnlyHint: true, parametersSchema: { type: 'object', properties: { query: { type: 'string' }, categoryId: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 25 } } } },
  { name: 'kb_search', description: 'Search public knowledge base FAQs, hours, and policies.', readOnlyHint: true, parametersSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' }, maxContextTokens: { type: 'integer', minimum: 64, maximum: 2000 } } } },
  { name: 'lead_capture', description: 'Save customer contact details and inquiry note for follow-up.', parametersSchema: { type: 'object', required: ['displayName'], properties: { displayName: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, companyName: { type: 'string' }, inquiryNote: { type: 'string' } } } },
  { name: 'quote_request_draft', description: 'Create a server-priced draft quote from catalog SKUs and quantities.', parametersSchema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' }, productId: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } } } }, customerName: { type: 'string' }, customerEmail: { type: 'string' }, customerPhone: { type: 'string' }, notes: { type: 'string' } } } },
  { name: 'order_status_verify', description: 'Verify order or quote status with orderNumber plus email or phoneLast4.', readOnlyHint: true, parametersSchema: { type: 'object', required: ['orderNumber'], properties: { orderNumber: { type: 'string' }, email: { type: 'string' }, phoneLast4: { type: 'string' } } } },
  { name: 'handoff_escalate', description: 'Escalate conversation to a human staff member with summary points.', parametersSchema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' }, summaryPoints: { type: 'array', items: { type: 'string' } }, customerName: { type: 'string' }, customerContact: { type: 'string' }, urgency: { type: 'string', enum: ['low', 'normal', 'high'] } } } },
];

const parseJsonArgs = (raw: string): unknown => { if (!raw.trim()) return {}; try { return JSON.parse(raw) as unknown; } catch { throw new AppError('INVALID_TOOL_ARGS', 400, 'Invalid JSON arguments'); } };
const parseJsonObj = (raw: string | null | undefined): Record<string, unknown> => { if (!raw) return {}; try { const v = JSON.parse(raw) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
function parseCustomStock(raw: string): number { const rec = parseJsonObj(raw); for (const k of ['stockQty', 'onHandQty', 'stock'] as const) { const v = rec[k]; if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v; } return 0; }
function timingSafeHexEqual(a: string, b: string): boolean { if (a.length !== b.length || !a.length) return false; let d = 0; for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function mulSafeInt(a: number, b: number, label: string): number { const p = BigInt(a) * BigInt(b); if (p < 0n || p > BigInt(Number.MAX_SAFE_INTEGER)) throw new AppError('INTEGER_OVERFLOW', 400, `${label} overflow`); return Number(p); }

async function runCatalogSearch(ctx: CustomerPublicToolsContext, args: z.infer<typeof catalogSearchSchema>) {
  const conds = [eq(catProducts.tenantId, ctx.tenantId), eq(catProducts.isActive, true), isNull(catProducts.deletedAt)];
  if (args.categoryId) conds.push(eq(catProducts.categoryId, args.categoryId));
  for (const tok of args.query.replace(/[\\%_]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 4)) {
    const pat = `%${tok}%`;
    conds.push(or(like(catProducts.name, pat), like(catProducts.sku, pat), like(catProducts.subtitle, pat), like(catProducts.description, pat))!);
  }
  const productsQuery = ctx.db.select({
    id: catProducts.id, sku: catProducts.sku, name: catProducts.name, subtitle: catProducts.subtitle, description: catProducts.description,
    itemKind: catProducts.itemKind, salesUom: catProducts.salesUom, basePriceMinor: catProducts.basePriceMinor, primaryCurrency: catProducts.primaryCurrency,
    taxRateBps: catProducts.taxRateBps, customFields: catProducts.customFields,
  }).from(catProducts).where(and(...conds)).orderBy(asc(catProducts.name), asc(catProducts.sku)).limit(args.limit);

  let rows: Awaited<typeof productsQuery>;
  const stockMap = new Map<string, number>();
  if (ctx.getStockByProductIds) {
    rows = await productsQuery;
    const ext = rows.length > 0 ? await ctx.getStockByProductIds(rows.map((r) => r.id)) : {};
    for (const [k, v] of Object.entries(ext)) { if (Number.isInteger(v) && v >= 0) stockMap.set(k, v); }
  } else {
    const stockQuery = ctx.db.select({ productId: wmsValuationAndLandedCosts.productId, totalMicros: sql<number>`COALESCE(SUM(${wmsValuationAndLandedCosts.remainingQtyMicros}), 0)` })
      .from(wmsValuationAndLandedCosts).where(and(eq(wmsValuationAndLandedCosts.tenantId, ctx.tenantId), eq(wmsValuationAndLandedCosts.recordKind, 'valuation_layer'), isNull(wmsValuationAndLandedCosts.deletedAt)))
      .groupBy(wmsValuationAndLandedCosts.productId);
    const [prodRows, stockRows] = await ctx.db.batch([productsQuery, stockQuery]);
    rows = prodRows;
    for (const sr of stockRows) { if (sr.productId) { const m = Number(sr.totalMicros ?? 0); stockMap.set(sr.productId, m <= 0 ? 0 : Math.max(1, Math.floor(m / 1_000_000))); } }
  }

  const threshold = ctx.lowStockThreshold ?? 5;
  const items = rows.map((r) => {
    const qty = stockMap.has(r.id) ? stockMap.get(r.id)! : parseCustomStock(r.customFields);
    const availability: QualitativeStockStatus = qty <= 0 ? 'OUT_OF_STOCK' : qty <= threshold ? 'LOW_STOCK' : 'IN_STOCK';
    return {
      id: r.id, sku: r.sku, name: r.name, subtitle: r.subtitle, description: r.description, itemKind: r.itemKind, salesUom: r.salesUom,
      basePriceMinor: r.basePriceMinor, primaryCurrency: r.primaryCurrency, taxRateBps: r.taxRateBps, availability, ...(ctx.exposeExactStock === true ? { stockQty: qty } : {}),
    };
  });
  return { items, count: items.length, exposeExactStock: Boolean(ctx.exposeExactStock) };
}

async function runKbSearch(ctx: CustomerPublicToolsContext, args: z.infer<typeof kbSearchSchema>) {
  const res = await searchTenantKnowledgeBase({
    db: ctx.db, tenantId: ctx.tenantId, orgId: ctx.kbOrgScoped ? ctx.orgId : undefined, query: args.query,
    audience: 'public', maxContextTokens: args.maxContextTokens, forceDeterministic: ctx.forceDeterministicKb, aiSearch: ctx.aiSearch,
  });
  return { mode: res.mode, items: res.results.map((r) => ({ id: r.id, category: r.category, title: r.title, contentText: r.contentText })), promptContext: res.promptContext };
}

async function runLeadCapture(ctx: CustomerPublicToolsContext, args: z.infer<typeof leadCaptureSchema>, nowSec: number) {
  const normEmail = args.email ? args.email.trim().toLowerCase() : null;
  const emailHash = normEmail ? await sha256Hex(normEmail) : null;
  const normPhone = args.phone ? args.phone.trim() : null;
  const existing = emailHash || normPhone
    ? (await ctx.db.select({ id: crmParties.id, version: crmParties.version, lifecycleStage: crmParties.lifecycleStage, displayName: crmParties.displayName, primaryEmail: crmParties.primaryEmail, emailHash: crmParties.emailHash, primaryPhone: crmParties.primaryPhone, legalName: crmParties.legalName })
      .from(crmParties).where(and(eq(crmParties.tenantId, ctx.tenantId), isNull(crmParties.deletedAt), emailHash ? eq(crmParties.emailHash, emailHash) : eq(crmParties.primaryPhone, normPhone!))).limit(1))[0]
    : undefined;
  const partyId = existing?.id ?? `pty_${crypto.randomUUID()}`;
  const messageId = `msg_${crypto.randomUUID()}`;
  const msgStmt = ctx.db.insert(commThreadsAndMessages).values({ id: messageId, tenantId: ctx.tenantId, orgId: ctx.orgId, threadKind: 'concierge_inquiry', subject: `Concierge Lead: ${args.displayName}`, partyId, senderId: ctx.visitorId ?? partyId, senderType: 'customer', body: args.inquiryNote, isConfidential: false, sentAt: nowSec, createdAt: nowSec, updatedAt: nowSec });
  if (!existing) {
    const insertParty = ctx.db.insert(crmParties).values({ id: partyId, tenantId: ctx.tenantId, orgId: ctx.orgId, partyKind: 'person', rolesMaskJson: '["customer"]', displayName: args.displayName, legalName: args.companyName ?? null, primaryEmail: normEmail, emailHash, primaryPhone: normPhone, lifecycleStage: 'lead', leadSource: ctx.channel ?? 'customer_concierge', isActive: true, createdAt: nowSec, updatedAt: nowSec });
    await ctx.db.batch([insertParty, msgStmt]);
  } else if (existing.lifecycleStage === 'lead') {
    const fillPhone = !existing.primaryPhone && normPhone ? normPhone : existing.primaryPhone;
    const fillEmail = !existing.primaryEmail && normEmail ? normEmail : existing.primaryEmail;
    const fillHash = !existing.emailHash && emailHash ? emailHash : existing.emailHash;
    const fillLegal = !existing.legalName && args.companyName ? args.companyName : existing.legalName;
    const updateLead = ctx.db.update(crmParties).set({ displayName: args.displayName, primaryEmail: fillEmail, emailHash: fillHash, primaryPhone: fillPhone, legalName: fillLegal, version: existing.version + 1, updatedAt: nowSec }).where(and(eq(crmParties.tenantId, ctx.tenantId), eq(crmParties.id, partyId)));
    await ctx.db.batch([updateLead, msgStmt]);
  } else {
    await msgStmt;
  }
  return { ok: true, status: 'captured' as const, isNewLead: !existing, messageId };
}

async function runQuoteDraft(ctx: CustomerPublicToolsContext, args: z.infer<typeof quoteDraftSchema>, nowSec: number) {
  const skus = Array.from(new Set(args.items.map((i) => i.sku).filter((s): s is string => Boolean(s))));
  const prodIds = Array.from(new Set(args.items.map((i) => i.productId).filter((s): s is string => Boolean(s))));
  const matchConds = [...(skus.length > 0 ? [inArray(catProducts.sku, skus)] : []), ...(prodIds.length > 0 ? [inArray(catProducts.id, prodIds)] : [])];
  const prodRows = await ctx.db.select({ id: catProducts.id, sku: catProducts.sku, name: catProducts.name, salesUom: catProducts.salesUom, basePriceMinor: catProducts.basePriceMinor, primaryCurrency: catProducts.primaryCurrency })
    .from(catProducts).where(and(eq(catProducts.tenantId, ctx.tenantId), eq(catProducts.isActive, true), isNull(catProducts.deletedAt), or(...matchConds)!));

  const bySku = new Map(prodRows.map((p) => [p.sku, p]));
  const byId = new Map(prodRows.map((p) => [p.id, p]));
  const orderId = `ord_${crypto.randomUUID()}`;
  const orderNumber = `QT-${String(nowSec).slice(-4)}${orderId.slice(4, 8).toUpperCase()}`;
  let grandTotalBig = 0n;
  let expectedCurrency: string | null = null;
  const lineRows = args.items.map((item, idx) => {
    const prod = (item.productId ? byId.get(item.productId) : undefined) ?? (item.sku ? bySku.get(item.sku) : undefined);
    if (!prod) throw new AppError('NOT_FOUND', 404, `Product not found for quote: ${item.sku ?? item.productId}`);
    if (expectedCurrency === null) expectedCurrency = prod.primaryCurrency;
    else if (prod.primaryCurrency !== expectedCurrency) throw new AppError('CURRENCY_MISMATCH', 400, 'All items in a quote must use the same currency');
    const lineTotalMinor = mulSafeInt(prod.basePriceMinor, item.quantity, 'lineTotalMinor');
    grandTotalBig += BigInt(lineTotalMinor);
    return {
      id: `ln_${crypto.randomUUID()}`, tenantId: ctx.tenantId, orgId: ctx.orgId, orderId, lineNo: idx + 1, productId: prod.id, sku: prod.sku, name: prod.name,
      qtyMicros: mulSafeInt(item.quantity, 1_000_000, 'qtyMicros'), uom: prod.salesUom, basePriceMinor: prod.basePriceMinor, unitPriceMinor: prod.basePriceMinor,
      pricingSourceLayer: 'BASE_PRICE', taxRateBps: 0, taxMinor: 0, lineTotalMinor, createdAt: nowSec, updatedAt: nowSec, quantity: item.quantity,
    };
  });
  if (grandTotalBig > BigInt(Number.MAX_SAFE_INTEGER)) throw new AppError('INTEGER_OVERFLOW', 400, 'grandTotalMinor overflow');
  const grandTotalMinor = Number(grandTotalBig);
  const currency = expectedCurrency ?? ctx.currency ?? 'USD';
  const orderStmt = ctx.db.insert(comOrders).values({
    id: orderId, tenantId: ctx.tenantId, orgId: ctx.orgId, orderNumber, orderKind: 'quote', channelId: ctx.channel ?? 'concierge', partyId: null,
    customerSnapshotJson: JSON.stringify({ displayName: args.customerName ?? null, email: args.customerEmail?.toLowerCase() ?? null, phone: args.customerPhone ?? null, notes: args.notes ?? null }),
    currency, subtotalExemptMinor: grandTotalMinor, grandTotalMinor, fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid', status: 'draft', createdAt: nowSec, updatedAt: nowSec,
  });
  const lineStmts = chunkRowsForD1Insert(lineRows.map(({ quantity: _q, ...dbRow }) => dbRow), 20).map((chunk) => ctx.db.insert(comOrderLines).values(chunk));
  await ctx.db.batch([orderStmt, ...lineStmts]);
  return {
    ok: true, orderId, orderNumber, orderKind: 'quote', status: 'draft', currency, grandTotalMinor, quoteUrl: `/quote/${orderNumber}`,
    lines: lineRows.map((l) => ({ productId: l.productId, sku: l.sku, name: l.name, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, lineTotalMinor: l.lineTotalMinor })),
  };
}

async function runOrderVerify(ctx: CustomerPublicToolsContext, args: z.infer<typeof orderVerifySchema>) {
  const rawEmail = args.email?.trim().toLowerCase() ?? '';
  const hasEmail = rawEmail.length > 0;
  const normEmail = hasEmail && rawEmail.includes('@') ? rawEmail : null;
  const rawPhone = args.phoneLast4?.trim() ?? '';
  const hasPhone = rawPhone.length > 0;
  const phoneDigits = rawPhone.replace(/\D/g, '');
  const validLast4 = phoneDigits.length === 4 ? phoneDigits : null;
  if ((!normEmail && !validLast4) || (hasEmail && !normEmail) || (hasPhone && !validLast4)) return { verified: false as const };

  const row = (await ctx.db.select({
    orderNumber: comOrders.orderNumber, orderKind: comOrders.orderKind, status: comOrders.status, fulfillmentStatus: comOrders.fulfillmentStatus,
    paymentStatus: comOrders.paymentStatus, currency: comOrders.currency, grandTotalMinor: comOrders.grandTotalMinor, partyId: comOrders.partyId,
    customerSnapshotJson: comOrders.customerSnapshotJson, partyPrimaryEmail: crmParties.primaryEmail, partyEmailHash: crmParties.emailHash,
    partyPrimaryPhone: crmParties.primaryPhone, partySecondaryPhone: crmParties.secondaryPhone,
  }).from(comOrders).leftJoin(crmParties, and(eq(crmParties.id, comOrders.partyId), eq(crmParties.tenantId, ctx.tenantId), isNull(crmParties.deletedAt)))
    .where(and(eq(comOrders.tenantId, ctx.tenantId), eq(comOrders.orderNumber, args.orderNumber), isNull(comOrders.deletedAt))).limit(1))[0];
  if (!row) return { verified: false as const };

  const snap = parseJsonObj(row.customerSnapshotJson);
  const snapEmail = typeof snap.email === 'string' ? snap.email.trim().toLowerCase() : null;
  const snapPhone = typeof snap.phone === 'string' ? snap.phone : null;
  const emailHash = normEmail ? await sha256Hex(normEmail) : null;
  const partyEmailMatched = Boolean(normEmail && ((typeof row.partyEmailHash === 'string' && emailHash && timingSafeHexEqual(row.partyEmailHash, emailHash)) || row.partyPrimaryEmail?.trim().toLowerCase() === normEmail));
  const emailMatched = partyEmailMatched || Boolean(normEmail && snapEmail === normEmail);
  const matchesLast4 = (p: string | null | undefined) => { const d = typeof p === 'string' ? p.replace(/\D/g, '') : ''; return Boolean(validLast4 && d.length >= 4 && d.slice(-4) === validLast4); };
  const partyPhoneMatched = Boolean(validLast4 && (matchesLast4(row.partyPrimaryPhone) || matchesLast4(row.partySecondaryPhone)));
  const phoneMatched = partyPhoneMatched || matchesLast4(snapPhone);
  if ((normEmail && !emailMatched) || (validLast4 && !phoneMatched)) return { verified: false as const };

  const partyMatched = Boolean(row.partyId) && (!normEmail || partyEmailMatched) && (!validLast4 || partyPhoneMatched) && (partyEmailMatched || partyPhoneMatched);
  const safeOrderPat = `%${row.orderNumber.replace(/[\\%_"]/g, '')}%`;
  const noteRows = await ctx.db.select({ subject: commThreadsAndMessages.subject, body: commThreadsAndMessages.body, sentAt: commThreadsAndMessages.sentAt, linkedObjectRefJson: commThreadsAndMessages.linkedObjectRefJson })
    .from(commThreadsAndMessages).where(and(
      eq(commThreadsAndMessages.tenantId, ctx.tenantId), eq(commThreadsAndMessages.isConfidential, false), isNull(commThreadsAndMessages.deletedAt),
      partyMatched ? eq(commThreadsAndMessages.partyId, row.partyId!) : like(commThreadsAndMessages.linkedObjectRefJson, safeOrderPat),
    )).orderBy(desc(commThreadsAndMessages.sentAt)).limit(5);
  const publicNotes = (partyMatched ? noteRows : noteRows.filter((n) => parseJsonObj(n.linkedObjectRefJson).orderNumber === row.orderNumber))
    .map(({ subject, body, sentAt }) => ({ subject, body, sentAt }));
  return {
    verified: true as const, orderNumber: row.orderNumber, orderKind: row.orderKind, status: row.status, fulfillmentStatus: row.fulfillmentStatus,
    paymentStatus: row.paymentStatus, currency: row.currency, grandTotalMinor: row.grandTotalMinor, quoteUrl: row.orderKind === 'quote' ? `/quote/${row.orderNumber}` : null, publicNotes,
  };
}

async function runHandoffEscalate(ctx: CustomerPublicToolsContext, args: z.infer<typeof handoffSchema>, nowSec: number) {
  const summaryPoints = args.summaryPoints?.length ? args.summaryPoints : [args.reason];
  const event: CustomerHandoffEvent = {
    tenantId: ctx.tenantId, orgId: ctx.orgId, conversationId: ctx.conversationId ?? null, visitorId: ctx.visitorId ?? null,
    reason: args.reason, summaryPoints, customerName: args.customerName ?? null, customerContact: args.customerContact ?? null, urgency: args.urgency, escalatedAt: nowSec,
  };
  const escalation = await escalateConversationToHuman({
    db: ctx.db, tenantId: ctx.tenantId, orgId: ctx.orgId, conversationId: ctx.conversationId ?? null,
    visitorId: ctx.visitorId ?? null, channel: ctx.channel, reason: args.reason, summaryPoints,
    customerName: args.customerName ?? null, customerContact: args.customerContact ?? null, urgency: args.urgency, nowSec,
  });
  const hookOut = ctx.onEscalate ? await ctx.onEscalate(event) : undefined;
  return {
    ok: true, ...escalation, messageId: escalation.transcriptMessageId,
    conversationId: ctx.conversationId ?? null, summaryPoints, ...(hookOut ?? {}),
  };
}

/** Builds the hard-firewalled 6-tool public toolkit for Customer Concierge. */
export function buildCustomerPublicToolkit(ctx: CustomerPublicToolsContext): CustomerPublicToolkit {
  return {
    definitions: CUSTOMER_PUBLIC_TOOL_DEFINITIONS,
    async executeTool(name: string, argsJson: string): Promise<unknown> {
      if (!TOOL_NAME_SET.has(name)) throw new AppError('PUBLIC_TOOL_NOT_ALLOWED', 403, `Tool not allowed: ${name}`);
      const rawArgs = parseJsonArgs(argsJson);
      const nowSec = ctx.nowSec ?? Math.floor(Date.now() / 1000);
      const parse = <S extends z.ZodTypeAny>(schema: S): z.infer<S> => { const r = schema.safeParse(rawArgs); if (!r.success) throw new AppError('VALIDATION_ERROR', 400, `Invalid arguments for ${name}`, r.error.flatten()); return r.data as z.infer<S>; };
      switch (name as CustomerPublicToolName) {
        case 'catalog_public_search': return runCatalogSearch(ctx, parse(catalogSearchSchema));
        case 'kb_search': return runKbSearch(ctx, parse(kbSearchSchema));
        case 'lead_capture': return runLeadCapture(ctx, parse(leadCaptureSchema), nowSec);
        case 'quote_request_draft': return runQuoteDraft(ctx, parse(quoteDraftSchema), nowSec);
        case 'order_status_verify': return runOrderVerify(ctx, parse(orderVerifySchema));
        case 'handoff_escalate': return runHandoffEscalate(ctx, parse(handoffSchema), nowSec);
      }
    },
  };
}
