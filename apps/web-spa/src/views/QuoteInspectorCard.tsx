import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, ExternalLink, Printer } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import type { UiLocale } from '../lib/posLocale';
import { formatMinorUnits, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';

export interface QuoteRowItem {
  id: string;
  orderNumber: string;
  partyName: string | null;
  currency: string;
  grandTotalMinor: number;
  status: string;
}

export function QuoteInspectorCard({
  rpc,
  locale,
  quote,
  branchName,
  isDualCurrency,
  secondaryCurrency,
  rateMicros,
  copiedOrder,
  onCopyLink,
  onConverted,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
  quote: QuoteRowItem;
  branchName: string;
  isDualCurrency: boolean;
  secondaryCurrency: string;
  rateMicros: number | null;
  copiedOrder: string | null;
  onCopyLink: (orderNumber: string) => void;
  onConverted: (orderNumber: string) => void;
  onError: (msg: string) => void;
}) {
  const s = getB2bMeshStrings(locale).quotes;
  const queryClient = useQueryClient();

  const convertMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.pos.orders[':id'].transition.$post(
        { param: { id: quote.id } },
        { init: { body: JSON.stringify({ action: 'convert_to_b2b_order' }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['pos', 'quotes'] });
      void queryClient.invalidateQueries({ queryKey: ['pos', 'orders'] });
      onConverted(data.orderNumber);
    },
    onError: (err: Error) => onError(err.message),
  });

  const statusTone = quote.status === 'cancelled' ? 'error' : quote.status === 'fulfilled' ? 'success' : 'info';
  const statusLabel = quote.status === 'fulfilled' ? 'Aprobada' : quote.status === 'cancelled' ? 'Rechazada' : 'Vigente';

  return (
    <aside
      data-slot="quote-inspector-card"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-overline font-semibold uppercase text-muted-foreground">{s.inspectorTitle}</p>
          <p className="font-mono text-sm font-bold text-foreground">{quote.orderNumber}</p>
          <p className="truncate text-xs text-muted-foreground">{quote.partyName ?? 'General'}</p>
        </div>
        <StatusBadge label={statusLabel} tone={statusTone} className="shrink-0 whitespace-nowrap" />
      </div>

      <div className="space-y-1.5 rounded-lg border-2 border-dashed border-input bg-muted/30 p-3 text-xs">
        <p className="text-muted-foreground">Emisor: <span className="font-medium text-foreground">{branchName}</span></p>
        <p className="font-mono text-base font-bold text-foreground tabular-nums">
          Total: {formatMinorUnits(quote.grandTotalMinor, quote.currency)}
        </p>
        {isDualCurrency && quote.currency === 'USD' ? (
          <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
            Equiv.: {rateMicros !== null ? formatMinorUnits(usdToVesMinor(quote.grandTotalMinor, rateMicros), secondaryCurrency) : '—'}
          </p>
        ) : null}
        <a
          href={`/quote/${quote.orderNumber}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex max-w-full items-center gap-1 truncate font-mono text-[11px] text-primary underline-offset-2 hover:underline"
        >
          <span className="truncate">URL: /quote/{quote.orderNumber}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      </div>

      <button
        type="button"
        disabled={convertMutation.isPending}
        onClick={() => convertMutation.mutate()}
        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-checkout px-3 text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
      >
        <CheckCircle2 className="size-3.5" />
        <span>{s.convertBtn}</span>
      </button>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onCopyLink(quote.orderNumber)}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"
        >
          <Copy className="size-3.5 text-muted-foreground" />
          <span>{copiedOrder === quote.orderNumber ? s.copied : s.copyLink}</span>
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"
        >
          <Printer className="size-3.5 text-muted-foreground" />
          <span>{s.printPdf}</span>
        </button>
      </div>
    </aside>
  );
}
