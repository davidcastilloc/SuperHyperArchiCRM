import { useState } from 'react';
import { Check, Code2, Copy, Palette, Save } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { useLocale } from '../../lib/marketProfile';
import { INPUT_CLS } from '../../views/phase2-format';

export interface WhiteLabelConfigState {
  readonly brandColor: string;
  readonly welcomeMessage: string;
  readonly brandLogoUrl: string;
  readonly requirePreChatForm: boolean;
  readonly exposeExactStock: boolean;
  readonly allowedOriginsText: string;
}

const SAFE_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const COPY = {
  es: {
    heading: 'Widget White-Label & Código Embebible', badge: 'Customer Concierge',
    colorLabel: 'Color de marca (HEX)', welcomeLabel: 'Mensaje de bienvenida', logoLabel: 'URL del logotipo (opcional)',
    originsLabel: 'Orígenes CORS permitidos (https://..., uno por línea)',
    preChatLabel: 'Solicitar registro previo (nombre + correo/teléfono) antes de chatear',
    stockLabel: 'Exponer cantidad exacta de stock al cliente (desactivado: solo Disponible / Agotado)',
    scriptLabel: 'Snippet <script> flotante (Shadow DOM < 8 KiB)', iframeLabel: 'Snippet <iframe> directo (/chat?embed=1)',
    copy: 'Copiar', copied: 'Copiado', saveBtn: 'Guardar Widget & White-Label',
  },
  en: {
    heading: 'White-Label Widget & Embed Snippets', badge: 'Customer Concierge',
    colorLabel: 'Brand color (HEX)', welcomeLabel: 'Welcome message', logoLabel: 'Brand logo URL (optional)',
    originsLabel: 'Allowed CORS origins (https://..., one per line)',
    preChatLabel: 'Require pre-chat visitor form (name + email/phone) before chatting',
    stockLabel: 'Expose exact stock quantity to customers (off: In Stock / Out of Stock only)',
    scriptLabel: 'Floating <script> snippet (Shadow DOM < 8 KiB)', iframeLabel: 'Direct <iframe> snippet (/chat?embed=1)',
    copy: 'Copy', copied: 'Copied', saveBtn: 'Save Widget & White-Label',
  },
} as const;

function sanitizeHttpBaseUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'https://app.shac.local';
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return 'https://app.shac.local';
  }
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeUrlAttr(val: string): string {
  return val.replace(/"/g, '%22').replace(/'/g, '%27').replace(/</g, '%3C').replace(/>/g, '%3E');
}

/** Builds XSS-escaped <script> and <iframe> embed snippets for external storefronts. */
export function buildEmbedWidgetSnippets(input: {
  baseUrl: string; tenantId: string; orgId?: string; brandColor?: string; displayName?: string;
}): { scriptSnippet: string; iframeSnippet: string; safeBrandColor: string; safeIframeUrl: string } {
  const safeBase = sanitizeHttpBaseUrl(input.baseUrl);
  const cleanColor = input.brandColor?.trim() ?? '';
  const safeBrandColor = SAFE_HEX_RE.test(cleanColor) ? cleanColor : '#0f172a';
  const tenantId = input.tenantId.trim() || 'default';
  const orgId = input.orgId?.trim() || '';
  const safeTitle = escapeHtmlAttr(input.displayName?.trim() || 'Customer Concierge');
  const orgAttr = orgId ? ` data-org-id="${escapeHtmlAttr(orgId)}"` : '';
  const orgQuery = orgId ? `&orgId=${encodeURIComponent(orgId)}` : '';
  const safeIframeUrl = escapeUrlAttr(`${safeBase}/chat?embed=1&tenantId=${encodeURIComponent(tenantId)}${orgQuery}`);

  const scriptSnippet = `<script src="${escapeUrlAttr(`${safeBase}/shac-widget.js`)}" data-tenant-id="${escapeHtmlAttr(tenantId)}"${orgAttr} data-api-base="${escapeUrlAttr(safeBase)}" data-brand-color="${safeBrandColor}" data-title="${safeTitle}" defer></script>`;
  const iframeSnippet = `<iframe src="${safeIframeUrl}" title="${safeTitle}" style="width:100%;height:560px;border:0;border-radius:12px" loading="lazy"></iframe>`;
  return { scriptSnippet, iframeSnippet, safeBrandColor, safeIframeUrl };
}

/** White-label branding editor and copyable <script>/<iframe> embed generator. */
export function WhiteLabelWidgetCard({
  tenantId, orgId, displayName, baseUrl, value, onChange, onSave, saving = false, locale: localeProp, disabled = false,
}: {
  tenantId: string; orgId?: string; displayName: string; baseUrl?: string;
  value: WhiteLabelConfigState; onChange: (next: WhiteLabelConfigState) => void;
  onSave?: () => void; saving?: boolean; locale?: 'es' | 'en'; disabled?: boolean;
}) {
  const [ctxLocale] = useLocale();
  const t = COPY[localeProp ?? ctxLocale];
  const [copiedSlot, setCopiedSlot] = useState<'script' | 'iframe' | null>(null);
  const resolvedBase = baseUrl ?? (typeof window !== 'undefined' ? window.location.origin : 'https://app.shac.local');
  const snippets = buildEmbedWidgetSnippets({
    baseUrl: resolvedBase, tenantId, orgId, brandColor: value.brandColor, displayName,
  });

  function copySnippet(slot: 'script' | 'iframe', text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedSlot(slot);
  }

  return (
    <section data-slot="white-label-widget-card" className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Palette className="size-4 text-primary" />{t.heading}</h3>
        <StatusBadge label={t.badge} tone="info" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-medium text-foreground">
          <span>{t.colorLabel}</span>
          <div className="flex items-center gap-2">
            <input type="color" name="brandColor" aria-label={t.colorLabel} disabled={disabled} value={snippets.safeBrandColor} onChange={(e) => onChange({ ...value, brandColor: e.target.value })} className="h-9 w-12 cursor-pointer rounded border border-input bg-background p-0.5" />
            <input type="text" value={value.brandColor} disabled={disabled} onChange={(e) => onChange({ ...value, brandColor: e.target.value })} placeholder="#0f172a" className={`${INPUT_CLS} flex-1 font-mono text-xs`} />
          </div>
        </label>
        <label className="space-y-1 text-xs font-medium text-foreground">
          <span>{t.logoLabel}</span>
          <input type="url" name="brandLogoUrl" disabled={disabled} value={value.brandLogoUrl} onChange={(e) => onChange({ ...value, brandLogoUrl: e.target.value })} placeholder="https://cdn.acme.com/logo.svg" className={`${INPUT_CLS} w-full`} />
        </label>
        <label className="sm:col-span-2 space-y-1 text-xs font-medium text-foreground">
          <span>{t.welcomeLabel}</span>
          <input type="text" name="welcomeMessage" disabled={disabled} value={value.welcomeMessage} onChange={(e) => onChange({ ...value, welcomeMessage: e.target.value })} className={`${INPUT_CLS} w-full`} />
        </label>
        <label className="sm:col-span-2 space-y-1 text-xs font-medium text-foreground">
          <span>{t.originsLabel}</span>
          <textarea name="allowedOrigins" rows={2} disabled={disabled} value={value.allowedOriginsText} onChange={(e) => onChange({ ...value, allowedOriginsText: e.target.value })} placeholder="https://shop.acme.com" className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground" />
        </label>
        <label className="sm:col-span-2 flex items-center gap-2 text-xs text-foreground">
          <input type="checkbox" name="requirePreChatForm" disabled={disabled} checked={value.requirePreChatForm} onChange={(e) => onChange({ ...value, requirePreChatForm: e.target.checked })} />
          {t.preChatLabel}
        </label>
        <label className="sm:col-span-2 flex items-center gap-2 text-xs text-foreground">
          <input type="checkbox" name="exposeExactStock" disabled={disabled} checked={value.exposeExactStock} onChange={(e) => onChange({ ...value, exposeExactStock: e.target.checked })} />
          {t.stockLabel}
        </label>
      </div>
      {([['script', t.scriptLabel, snippets.scriptSnippet], ['iframe', t.iframeLabel, snippets.iframeSnippet]] as const).map(([slot, label, code]) => (
        <div key={slot} className="space-y-1 rounded-lg border border-border bg-muted/30 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground"><Code2 className="size-3.5 text-primary" />{label}</span>
            <button type="button" onClick={() => copySnippet(slot, code)} className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted">
              {copiedSlot === slot ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
              {copiedSlot === slot ? t.copied : t.copy}
            </button>
          </div>
          <pre className="overflow-x-auto rounded bg-background p-2 font-mono text-[11px] text-foreground"><code>{code}</code></pre>
        </div>
      ))}
      {onSave ? (
        <button type="button" disabled={saving || disabled} onClick={onSave} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50">
          <Save className="size-3.5" />{t.saveBtn}
        </button>
      ) : null}
    </section>
  );
}
