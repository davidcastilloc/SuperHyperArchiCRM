import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, FileText, Globe, Lock, Search, Upload } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { useLocale } from '../../lib/marketProfile';
import type { createRpcClient } from '../../lib/rpc';
import { INPUT_CLS, readApiError, SELECT_CLS } from '../../views/phase2-format';

export const MAX_KB_UPLOAD_BYTES = 10 * 1024 * 1024;
type KbMimeType = 'text/plain' | 'text/markdown' | 'application/pdf';

export interface KbDocItem {
  readonly id: string; readonly tenantId: string; readonly orgId: string; readonly category: string;
  readonly title: string; readonly contentText: string; readonly keywords: readonly string[];
  readonly isPublic: boolean; readonly priority: number; readonly isActive: boolean; readonly version: number;
}
export interface KbSearchHitItem {
  readonly id: string; readonly orgId: string; readonly category: string; readonly title: string; readonly contentText: string;
  readonly isPublic: boolean; readonly priority: number; readonly rrfScore: number; readonly lexicalRank: number | null; readonly vectorRank: number | null;
}

const CATEGORIES = ['general', 'faq', 'catalog', 'policies', 'sop', 'pricing'] as const;
const COPY = {
  es: {
    heading: 'Base de Conocimiento (KB) & Búsqueda Híbrida', limitBadge: 'Máx 10 MiB · .txt / .md / .pdf',
    titlePh: 'Título del documento (ej. Política de Garantías)', keywordsPh: 'Palabras clave (separadas por coma)',
    publicToggle: 'Visible para Customer Concierge público', contentPh: 'O pega el contenido en texto / Markdown aquí...',
    uploadBtn: 'Subir e Indexar KB', searchPh: 'Probar consulta híbrida D1 + AI Search...', searchBtn: 'Probar búsqueda',
    staffAudience: 'Staff', publicAudience: 'Público', emptyDocs: 'Sin documentos indexados en esta base de conocimiento.',
    errTitle: 'Ingresa un título para el documento.', errEmpty: 'Selecciona un archivo válido o pega el contenido.',
    errTooLarge: 'El archivo excede el límite cliente de 10 MiB.', errMime: 'Formato no soportado. Usa .txt, .md, .markdown o .pdf.',
  },
  en: {
    heading: 'Knowledge Base (KB) & Hybrid Search', limitBadge: 'Max 10 MiB · .txt / .md / .pdf',
    titlePh: 'Document title (e.g. Warranty Policy)', keywordsPh: 'Keywords (comma-separated)',
    publicToggle: 'Public for Customer Concierge', contentPh: 'Or paste text / Markdown content here...',
    uploadBtn: 'Upload & Index KB', searchPh: 'Test hybrid D1 + AI Search query...', searchBtn: 'Test search',
    staffAudience: 'Staff', publicAudience: 'Public', emptyDocs: 'No indexed documents in this knowledge base yet.',
    errTitle: 'Document title is required.', errEmpty: 'Choose a file or paste document content.',
    errTooLarge: 'File exceeds the 10 MiB client upload limit.', errMime: 'Unsupported format. Use .txt, .md, .markdown, or .pdf.',
  },
} as const;

function detectKbMimeType(file: { name: string; type?: string }): KbMimeType | null {
  const lower = file.name.toLowerCase();
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) return 'application/pdf';
  if (file.type === 'text/markdown' || lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (file.type === 'text/plain' || lower.endsWith('.txt')) return 'text/plain';
  return null;
}

/** Validates <= 10 MiB upload limits and supported KB file formats before any RPC call. */
export function validateKbUploadInput(input: {
  title: string; contentText?: string; file?: { name: string; size: number; type?: string } | null; locale?: 'es' | 'en';
}): { valid: boolean; error?: string; mimeType: KbMimeType; byteLength: number } {
  const t = COPY[input.locale ?? 'es'];
  const textBytes = input.contentText ? new TextEncoder().encode(input.contentText).byteLength : 0;
  let mimeType: KbMimeType = 'text/plain';
  if (input.file) {
    const detected = detectKbMimeType(input.file);
    if (!detected) return { valid: false, error: t.errMime, mimeType, byteLength: input.file.size };
    mimeType = detected;
    if (input.file.size > MAX_KB_UPLOAD_BYTES) return { valid: false, error: t.errTooLarge, mimeType, byteLength: input.file.size };
  }
  if (textBytes > MAX_KB_UPLOAD_BYTES) return { valid: false, error: t.errTooLarge, mimeType, byteLength: textBytes };
  if (!input.title.trim()) return { valid: false, error: t.errTitle, mimeType, byteLength: Math.max(textBytes, input.file?.size ?? 0) };
  if ((!input.file || input.file.size <= 0) && !input.contentText?.trim()) return { valid: false, error: t.errEmpty, mimeType, byteLength: textBytes };
  return { valid: true, mimeType, byteLength: Math.max(textBytes, input.file?.size ?? 0) };
}

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer); let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i] ?? 0);
  return btoa(bin);
}

/** Uploads a validated KB document (text, markdown, or base64 PDF) to POST /api/ai/kb/docs. */
export async function submitKbUpload(
  rpc: ReturnType<typeof createRpcClient>,
  input: { title: string; category?: string; mimeType?: KbMimeType; contentText?: string; contentBase64?: string; keywords?: string[]; isPublic?: boolean; orgId?: string },
) {
  const res = await rpc.api.ai.kb.docs.$post({ json: input } as never);
  if (!res.ok) throw await readApiError(res);
  return res.json();
}

/** Executes hybrid D1 + AI Search preview against POST /api/ai/kb/search. */
export async function searchKbPreview(rpc: ReturnType<typeof createRpcClient>, input: { query: string; audience?: 'staff' | 'public'; orgId?: string }) {
  const res = await rpc.api.ai.kb.search.$post({ json: input } as never);
  if (!res.ok) throw await readApiError(res);
  return res.json();
}

/** Tenant-scoped KB document uploader (<= 10 MiB), hybrid search tester, and prefix list. */
export function KnowledgeBaseUploader({
  rpc, tenantId, orgId, locale: localeProp, initialDocs, initialSearch = null,
}: {
  rpc: ReturnType<typeof createRpcClient>; tenantId: string; orgId?: string; locale?: 'es' | 'en';
  initialDocs?: readonly KbDocItem[]; initialSearch?: { mode: 'hybrid-rrf' | 'sql-deterministic'; results: readonly KbSearchHitItem[] } | null;
}) {
  const [ctxLocale] = useLocale();
  const locale = localeProp ?? ctxLocale;
  const t = COPY[locale];
  const qc = useQueryClient();
  const [form, setForm] = useState({ category: 'policies', title: '', keywords: '', contentText: '', isPublic: true });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [searchState, setSearchState] = useState<{ query: string; audience: 'staff' | 'public' }>({ query: '', audience: 'staff' });
  const [preview, setPreview] = useState(initialSearch);

  const docsQuery = useQuery({
    queryKey: ['ai', 'kb', 'docs', tenantId, orgId ?? 'all'],
    initialData: initialDocs ? { ok: true as const, items: initialDocs } : undefined,
    queryFn: async () => { const r = await rpc.api.ai.kb.docs.$get(); if (!r.ok) throw await readApiError(r); return r.json() as Promise<{ ok: true; items: readonly KbDocItem[] }>; },
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      const check = validateKbUploadInput({ title: form.title, contentText: form.contentText, file: selectedFile, locale });
      if (!check.valid) throw new Error(check.error ?? t.errEmpty);
      const kwList = form.keywords.split(',').map((k) => k.trim()).filter(Boolean);
      const fileData = selectedFile
        ? (check.mimeType === 'application/pdf' ? { contentBase64: bufferToBase64(await selectedFile.arrayBuffer()) } : { contentText: await selectedFile.text() })
        : { contentText: form.contentText.trim() };
      return submitKbUpload(rpc, { title: form.title.trim(), category: form.category, mimeType: check.mimeType, isPublic: form.isPublic, ...(kwList.length ? { keywords: kwList } : {}), ...(orgId ? { orgId } : {}), ...fileData });
    },
    onSuccess: (out) => { setForm((p) => ({ ...p, title: '', keywords: '', contentText: '' })); setSelectedFile(null); setFeedback({ tone: 'ok', text: `${out.prefix} (v${out.version})` }); void qc.invalidateQueries({ queryKey: ['ai', 'kb', 'docs'] }); },
    onError: (err) => setFeedback({ tone: 'error', text: (err as Error).message }),
  });

  const searchMutation = useMutation({
    mutationFn: () => searchKbPreview(rpc, { query: searchState.query.trim(), audience: searchState.audience, ...(orgId ? { orgId } : {}) }),
    onSuccess: (res) => { setFeedback(null); setPreview({ mode: res.mode, results: res.results }); },
    onError: (err) => setFeedback({ tone: 'error', text: (err as Error).message }),
  });

  function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) { setSelectedFile(null); return; }
    const check = validateKbUploadInput({ title: form.title || file.name, file, locale });
    if (!check.valid) { setSelectedFile(null); setFeedback({ tone: 'error', text: check.error ?? t.errTooLarge }); e.target.value = ''; return; }
    setFeedback(null);
    if (!form.title.trim()) setForm((p) => ({ ...p, title: file.name.replace(/\.[^.]+$/, '') }));
    setSelectedFile(file);
  }

  const docs = docsQuery.data?.items ?? [];
  const CATEGORY_LABELS: Record<(typeof CATEGORIES)[number], { es: string; en: string }> = {
    general: { es: 'General', en: 'General' },
    faq: { es: 'Preguntas frecuentes', en: 'FAQ' },
    catalog: { es: 'Catálogo', en: 'Catalog' },
    policies: { es: 'Políticas', en: 'Policies' },
    sop: { es: 'Procedimientos (SOP)', en: 'SOP' },
    pricing: { es: 'Precios', en: 'Pricing' },
  };
  return (
    <section data-slot="kb-uploader" className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold text-foreground"><BookOpen className="size-4 text-primary" />{t.heading}</h3><StatusBadge label={t.limitBadge} tone="info" /></div>
      {feedback ? <p role={feedback.tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-3 py-1.5 text-xs ${feedback.tone === 'error' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-status-success-border bg-status-success-bg font-mono text-status-success-text'}`}>{feedback.text}</p> : null}
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); uploadMutation.mutate(); }} className="grid gap-2 sm:grid-cols-2">
        <select aria-label="category" value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} className={SELECT_CLS}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c][locale]}</option>)}</select>
        <input type="text" value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder={t.titlePh} className={INPUT_CLS} />
        <input type="text" value={form.keywords} onChange={(e) => setForm((p) => ({ ...p, keywords: e.target.value }))} placeholder={t.keywordsPh} className={INPUT_CLS} />
        <input type="file" accept=".txt,.md,.markdown,.pdf" onChange={onFileChange} className="h-9 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground" />
        <label className="sm:col-span-2 flex items-center gap-2 text-xs text-foreground"><input type="checkbox" name="isPublic" checked={form.isPublic} onChange={(e) => setForm((p) => ({ ...p, isPublic: e.target.checked }))} />{t.publicToggle}</label>
        <textarea rows={2} value={form.contentText} onChange={(e) => setForm((p) => ({ ...p, contentText: e.target.value }))} placeholder={t.contentPh} className="sm:col-span-2 rounded-md border border-input bg-background p-2.5 text-xs text-foreground" />
        <button type="submit" disabled={uploadMutation.isPending} className="sm:col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"><Upload className="size-3.5" />{t.uploadBtn}</button>
      </form>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <input type="search" value={searchState.query} onChange={(e) => setSearchState((p) => ({ ...p, query: e.target.value }))} placeholder={t.searchPh} className={`${INPUT_CLS} flex-1 min-w-44`} />
        <select aria-label="audience" value={searchState.audience} onChange={(e) => setSearchState((p) => ({ ...p, audience: e.target.value as 'staff' | 'public' }))} className={SELECT_CLS}><option value="staff">{t.staffAudience}</option><option value="public">{t.publicAudience}</option></select>
        <button type="button" disabled={searchMutation.isPending || !searchState.query.trim()} onClick={() => searchMutation.mutate()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-45"><Search className="size-3.5" />{t.searchBtn}</button>
      </div>
      {preview ? (
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
          <StatusBadge label={preview.mode} tone="info" className="font-mono" />
          {preview.results.map((hit) => <div key={hit.id} className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5"><span className="font-medium text-foreground">{hit.title}</span><span className="font-mono text-[10px] text-muted-foreground">L:{hit.lexicalRank ?? '-'} V:{hit.vectorRank ?? '-'}</span></div>)}
        </div>
      ) : null}
      <div className="divide-y divide-border rounded-lg border border-border text-xs">
        {docs.length === 0 ? <p className="p-3 text-muted-foreground">{t.emptyDocs}</p> : docs.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0 space-y-0.5"><p className="flex items-center gap-1.5 font-medium text-foreground"><FileText className="size-3.5 text-primary" />{d.title}</p><p className="font-mono text-[10px] text-muted-foreground">{`kb/${d.tenantId || tenantId}/${d.orgId}/${d.id}`}</p></div>
            <div className="flex items-center gap-1.5"><StatusBadge label={d.category} tone="neutral" /><StatusBadge label={d.isPublic ? t.publicAudience : t.staffAudience} tone={d.isPublic ? 'success' : 'warning'} icon={d.isPublic ? <Globe className="size-3" /> : <Lock className="size-3" />} /><span className="font-mono text-[10px] text-muted-foreground">v{d.version}</span></div>
          </div>
        ))}
      </div>
    </section>
  );
}
