import { aiKnowledgeDocs, type ShacD1Database } from '@shac/db-d1';
import { AppError } from '@shac/kernel';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';

export const MAX_KB_DOC_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_CONTEXT_TOKENS = 2000;
const CHARS_PER_TOKEN = 4;
const RRF_K = 60;
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8');
export type KbMimeType = 'text/plain' | 'text/markdown' | 'application/pdf';
export type KbAudience = 'public' | 'staff';
export interface AiSearchHit { readonly key?: string; readonly file?: string; readonly filename?: string; readonly id?: string; readonly score?: number; readonly content?: string; readonly text?: string; readonly metadata?: Record<string, unknown>; }
export interface AiSearchQueryOptions { readonly query: string; readonly folder?: string; readonly prefix?: string; readonly filters?: Record<string, unknown>; readonly maxResults?: number; }
export interface AiSearchLike {
  put?(doc: { key: string; content: string; metadata: { tenantId: string; orgId: string; category: string; isPublic: boolean } }): Promise<unknown>;
  upsert?(doc: { key: string; content: string; metadata: { tenantId: string; orgId: string; category: string; isPublic: boolean } }): Promise<unknown>;
  search?(options: AiSearchQueryOptions): Promise<{ readonly data?: readonly AiSearchHit[]; readonly results?: readonly AiSearchHit[] } | readonly AiSearchHit[]>;
  aiSearch?(options: AiSearchQueryOptions): Promise<{ readonly data?: readonly AiSearchHit[]; readonly results?: readonly AiSearchHit[] } | readonly AiSearchHit[]>;
  get?(instanceName: string): unknown;
}
export interface PrepareKbDocumentInput { readonly title: string; readonly mimeType?: KbMimeType; readonly contentText?: string; readonly contentBase64?: string; readonly keywords?: readonly string[]; }
export interface PreparedKbDocument { readonly title: string; readonly mimeType: KbMimeType; readonly contentText: string; readonly byteLength: number; readonly keywords: readonly string[]; }
export interface UpsertTenantKbDocumentInput extends PrepareKbDocumentInput {
  readonly db: ShacD1Database; readonly tenantId: string; readonly orgId: string; readonly docId?: string;
  readonly category?: string; readonly isPublic?: boolean; readonly priority?: number; readonly isActive?: boolean; readonly nowSec?: number; readonly aiSearch?: AiSearchLike;
}
export interface SearchTenantKbInput {
  readonly db: ShacD1Database; readonly tenantId: string; readonly orgId?: string; readonly query: string;
  readonly audience: KbAudience; readonly maxContextTokens?: number; readonly forceDeterministic?: boolean; readonly aiSearch?: AiSearchLike;
}
export interface KbSearchResultItem {
  readonly id: string; readonly orgId: string; readonly category: string; readonly title: string; readonly contentText: string;
  readonly isPublic: boolean; readonly priority: number; readonly rrfScore: number; readonly lexicalRank: number | null; readonly vectorRank: number | null;
}
export interface SearchTenantKbResult {
  readonly mode: 'hybrid-rrf' | 'sql-deterministic'; readonly tenantId: string; readonly audience: KbAudience;
  readonly results: readonly KbSearchResultItem[]; readonly promptContext: string; readonly contextTokensEstimate: number; readonly strippedCrossTenantHits: number;
}

function assertSafeKbSegment(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.' || trimmed.includes('..') || /[\\/\0?#%]/.test(trimmed)) {
    throw new AppError('KB_INVALID_PATH_SEGMENT', 400, `Invalid KB ${field} segment`);
  }
  return trimmed;
}

/** Builds the tenant-scoped AI Search prefix `kb/${tenantId}/`. */
export function buildKbTenantPrefix(tenantId: string): string {
  return `kb/${assertSafeKbSegment(tenantId, 'tenantId')}/`;
}

/** Builds the tenant/org/document AI Search object key `kb/${tenantId}/${orgId}/${docId}`. */
export function buildKbObjectPrefix(tenantId: string, orgId: string, docId: string): string {
  return `kb/${assertSafeKbSegment(tenantId, 'tenantId')}/${assertSafeKbSegment(orgId, 'orgId')}/${assertSafeKbSegment(docId, 'docId')}`;
}

function normalizeKbText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function extractPdfOrText(cleanB64: string, mimeType: KbMimeType, title: string): string {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64) || cleanB64.length % 4 !== 0) {
    throw new AppError('KB_INVALID_BASE64', 400, 'Invalid base64 KB payload');
  }
  const binary = atob(cleanB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const decoded = decoder.decode(bytes);
  if (mimeType !== 'application/pdf') return normalizeKbText(decoded);
  if (!decoded.startsWith('%PDF-')) throw new AppError('KB_INVALID_PDF_PAYLOAD', 400, 'Invalid PDF header');
  const literals = Array.from(decoded.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g))
    .map((m) => (m[1] ?? '').replace(/\\([()\\])/g, '$1').replace(/\\n/g, '\n').trim())
    .filter((s) => s.length >= 2);
  return normalizeKbText(literals.length > 0 ? literals.join(' ') : title);
}

/** Validates <= 10 MiB raw/base64 KB payloads and normalizes text/markdown/PDF content. */
export function validateAndPrepareKbDocument(input: PrepareKbDocumentInput): PreparedKbDocument {
  const title = input.title.trim();
  if (!title) throw new AppError('KB_INVALID_DOCUMENT', 400, 'KB document title is required');
  const mimeType: KbMimeType = input.mimeType ?? 'text/plain';
  if (mimeType !== 'text/plain' && mimeType !== 'text/markdown' && mimeType !== 'application/pdf') {
    throw new AppError('KB_UNSUPPORTED_MIME_TYPE', 400, `Unsupported KB mime type: ${String(mimeType)}`);
  }
  const textBytes = input.contentText ? encoder.encode(input.contentText).byteLength : 0;
  if (textBytes > MAX_KB_DOC_BYTES) throw new AppError('KB_DOCUMENT_TOO_LARGE', 413, `KB text payload exceeds ${MAX_KB_DOC_BYTES} bytes`);

  const cleanB64 = input.contentBase64 ? input.contentBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '') : '';
  const pad = cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0;
  const b64Bytes = cleanB64 ? Math.floor((cleanB64.length * 3) / 4) - pad : 0;
  if (b64Bytes > MAX_KB_DOC_BYTES) throw new AppError('KB_DOCUMENT_TOO_LARGE', 413, `KB binary payload exceeds ${MAX_KB_DOC_BYTES} bytes`);

  let contentText = input.contentText ? normalizeKbText(input.contentText) : '';
  if (!contentText && cleanB64) contentText = extractPdfOrText(cleanB64, mimeType, title);
  if (!contentText) throw new AppError('KB_EMPTY_DOCUMENT', 400, 'KB document content cannot be empty');

  const finalBytes = encoder.encode(contentText).byteLength;
  if (finalBytes > MAX_KB_DOC_BYTES) throw new AppError('KB_DOCUMENT_TOO_LARGE', 413, `KB document exceeds ${MAX_KB_DOC_BYTES} bytes`);
  const keywords = Array.from(new Set((input.keywords ?? []).map((k) => k.trim()).filter(Boolean)));
  return { title, mimeType, contentText, byteLength: Math.max(textBytes, b64Bytes, finalBytes), keywords };
}

/** Upserts a tenant-scoped KB doc into D1 (1 query) and indexes it into AI_SEARCH if bound. */
export async function upsertTenantKbDocument(opts: UpsertTenantKbDocumentInput) {
  const docId = opts.docId ?? `kb_${crypto.randomUUID()}`;
  const prefix = buildKbObjectPrefix(opts.tenantId, opts.orgId, docId);
  const [tenantId, orgId] = [assertSafeKbSegment(opts.tenantId, 'tenantId'), assertSafeKbSegment(opts.orgId, 'orgId')];
  const category = (opts.category ?? 'general').trim() || 'general';
  const [isPublic, isActive] = [opts.isPublic ?? true, opts.isActive ?? true];
  const priority = Number.isInteger(opts.priority) ? (opts.priority as number) : 100;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const prepared = validateAndPrepareKbDocument(opts);
  const rows = await opts.db.insert(aiKnowledgeDocs).values({
    id: docId, tenantId, orgId, category, title: prepared.title, contentText: prepared.contentText,
    keywordsJson: JSON.stringify(prepared.keywords), isPublic, priority, isActive, version: 1, createdAt: nowSec, updatedAt: nowSec, deletedAt: null,
  }).onConflictDoUpdate({
    target: aiKnowledgeDocs.id,
    set: { category, title: prepared.title, contentText: prepared.contentText, keywordsJson: JSON.stringify(prepared.keywords), isPublic, priority, isActive, version: sql`${aiKnowledgeDocs.version} + 1`, updatedAt: nowSec, deletedAt: null },
    setWhere: and(eq(aiKnowledgeDocs.tenantId, tenantId), eq(aiKnowledgeDocs.orgId, orgId)),
  }).returning({ id: aiKnowledgeDocs.id, version: aiKnowledgeDocs.version });

  const row = rows[0];
  if (!row) throw new AppError('KB_TENANT_MISMATCH', 403, 'Knowledge document belongs to another tenant or org');
  const indexFn = opts.aiSearch?.put ?? opts.aiSearch?.upsert;
  let indexedInAiSearch = false;
  if (typeof indexFn === 'function') {
    try {
      await indexFn.call(opts.aiSearch, {
        key: prefix, content: `${prepared.title}\n\n${prepared.contentText}`, metadata: { tenantId, orgId, category, isPublic },
      });
      indexedInAiSearch = true;
    } catch { /* AI_SEARCH RPC indexing unavailable locally; D1 KB doc persists cleanly */ }
  }
  return { docId, prefix, version: row.version, byteLength: prepared.byteLength, indexedInAiSearch };
}

function scoreLexicalDoc(doc: { title: string; category: string; keywordsJson: string; contentText: string; priority: number }, terms: readonly string[]): number {
  if (terms.length === 0) return 0;
  let kw = '';
  try { const p = JSON.parse(doc.keywordsJson) as unknown; if (Array.isArray(p)) kw = p.map(String).join(' ').toLowerCase(); } catch { /* ignore */ }
  const [title, cat, content] = [doc.title.toLowerCase(), doc.category.toLowerCase(), doc.contentText.toLowerCase()];
  let score = 0;
  for (const t of terms) {
    if (title.includes(t)) score += 3;
    if (kw.includes(t)) score += 2.5;
    if (cat.includes(t)) score += 1.5;
    const hits = content.split(t).length - 1;
    if (hits > 0) score += (hits / (hits + 1.5)) * 2;
  }
  return score > 0 ? score + Math.max(0, 200 - Math.min(200, doc.priority)) / 2000 : 0;
}

const escapeFence = (s: string): string => s.replace(/<\/?untrusted_kb_context[^>]*>/gi, '[escaped_kb_tag]');

function packKbContext(tenantId: string, ranked: readonly KbSearchResultItem[], maxChars: number) {
  const open = `<untrusted_kb_context tenant="${tenantId}">`;
  const close = '</untrusted_kb_context>';
  let budget = Math.max(0, maxChars - open.length - close.length - 2);
  const chunks: string[] = [];
  const included: KbSearchResultItem[] = [];
  for (const item of ranked) {
    if (budget <= 0) break;
    const sep = chunks.length > 0 ? 2 : 0;
    const hdr = `[doc:${escapeFence(item.id)} | ${escapeFence(item.category)} | ${escapeFence(item.title)}]\n`;
    const body = escapeFence(item.contentText);
    if (hdr.length + body.length + sep <= budget) {
      chunks.push(`${hdr}${body}`); included.push(item); budget -= hdr.length + body.length + sep;
    } else if (budget - sep - hdr.length >= 24) {
      chunks.push(`${hdr}${body.slice(0, budget - sep - hdr.length - 3)}...`); included.push(item); break;
    } else break;
  }
  const inner = chunks.join('\n\n');
  return { promptContext: inner ? `${open}\n${inner}\n${close}` : `${open}\n${close}`, included };
}

/** Hybrid D1 lexical + AI_SEARCH vector RRF knowledge search with <= 2 D1 queries & strict tenant isolation. */
export async function searchTenantKnowledgeBase(opts: SearchTenantKbInput): Promise<SearchTenantKbResult> {
  const tenantId = assertSafeKbSegment(opts.tenantId, 'tenantId');
  const orgId = opts.orgId ? assertSafeKbSegment(opts.orgId, 'orgId') : undefined;
  const scopePrefix = orgId ? `${buildKbTenantPrefix(tenantId)}${orgId}/` : buildKbTenantPrefix(tenantId);
  const maxTokens = Math.max(1, Math.floor(opts.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS));
  const conds = [eq(aiKnowledgeDocs.tenantId, tenantId), eq(aiKnowledgeDocs.isActive, true), isNull(aiKnowledgeDocs.deletedAt)];
  if (orgId) conds.push(eq(aiKnowledgeDocs.orgId, orgId));
  if (opts.audience !== 'staff') conds.push(eq(aiKnowledgeDocs.isPublic, true));

  const docs = await opts.db
    .select({
      id: aiKnowledgeDocs.id, orgId: aiKnowledgeDocs.orgId, category: aiKnowledgeDocs.category,
      title: aiKnowledgeDocs.title, contentText: aiKnowledgeDocs.contentText,
      keywordsJson: aiKnowledgeDocs.keywordsJson, isPublic: aiKnowledgeDocs.isPublic, priority: aiKnowledgeDocs.priority,
    })
    .from(aiKnowledgeDocs).where(and(...conds)).orderBy(asc(aiKnowledgeDocs.priority), desc(aiKnowledgeDocs.updatedAt)).limit(200);

  const docMap = new Map(docs.map((d) => [d.id, d]));
  const rawWords = opts.query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const terms = Array.from(new Set(rawWords.some((w) => w.length >= 2) ? rawWords.filter((w) => w.length >= 2) : rawWords));
  const lexRankMap = new Map<string, number>(
    docs.map((doc) => ({ doc, lex: scoreLexicalDoc(doc, terms) })).filter((e) => terms.length === 0 || e.lex > 0)
      .sort((a, b) => b.lex - a.lex || a.doc.priority - b.doc.priority || a.doc.id.localeCompare(b.doc.id)).map((e, idx) => [e.doc.id, idx + 1]),
  );

  const searchFn = opts.forceDeterministic ? undefined : (opts.aiSearch?.search ?? opts.aiSearch?.aiSearch);
  const mode: 'hybrid-rrf' | 'sql-deterministic' = typeof searchFn === 'function' ? 'hybrid-rrf' : 'sql-deterministic';
  let strippedCrossTenantHits = 0;
  const vectorRankMap = new Map<string, number>();

  if (typeof searchFn === 'function') {
    let raw: unknown = { data: [] };
    try {
      raw = await searchFn.call(opts.aiSearch, {
        query: opts.query, folder: scopePrefix, prefix: scopePrefix, maxResults: 20,
        filters: { tenantId, ...(orgId ? { orgId } : {}), ...(opts.audience !== 'staff' ? { isPublic: true } : {}) },
      });
    } catch { raw = { data: [] }; }
    const hits: readonly AiSearchHit[] = Array.isArray(raw) ? raw : ((raw as { readonly data?: readonly AiSearchHit[]; readonly results?: readonly AiSearchHit[] } | undefined)?.data ?? (raw as { readonly results?: readonly AiSearchHit[] } | undefined)?.results ?? []);
    let rank = 1;
    for (const hit of hits) {
      const hitKey = hit.key ?? hit.file ?? hit.filename ?? '';
      if (!hitKey.startsWith(scopePrefix) || (typeof hit.metadata?.tenantId === 'string' && hit.metadata.tenantId !== tenantId)) {
        strippedCrossTenantHits += 1; continue;
      }
      const seg = hitKey.split('/').pop() ?? hit.id ?? '';
      const id = docMap.has(seg) ? seg : seg.replace(/\.(md|txt|pdf)$/i, '');
      if (docMap.has(id) && !vectorRankMap.has(id)) vectorRankMap.set(id, rank++);
    }
  }

  const fused = Array.from(new Set<string>([...lexRankMap.keys(), ...vectorRankMap.keys()])).map((id) => {
    const d = docMap.get(id)!;
    const lexicalRank = lexRankMap.get(id) ?? null;
    const vectorRank = vectorRankMap.get(id) ?? null;
    const rrfScore = (lexicalRank ? 1 / (RRF_K + lexicalRank) : 0) + (vectorRank ? 1 / (RRF_K + vectorRank) : 0);
    return { id: d.id, orgId: d.orgId, category: d.category, title: d.title, contentText: d.contentText, isPublic: d.isPublic, priority: d.priority, rrfScore, lexicalRank, vectorRank };
  }).sort((a, b) => b.rrfScore - a.rrfScore || a.priority - b.priority || a.id.localeCompare(b.id));

  const { promptContext, included } = packKbContext(tenantId, fused, maxTokens * CHARS_PER_TOKEN);
  return { mode, tenantId, audience: opts.audience, results: included, promptContext, contextTokensEstimate: Math.ceil(promptContext.length / CHARS_PER_TOKEN), strippedCrossTenantHits };
}
