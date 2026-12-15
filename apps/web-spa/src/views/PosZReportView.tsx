import { CheckCircle2, Clock, Download, Printer, Receipt, ShieldCheck, TriangleAlert, Usb } from 'lucide-react';
import { useState } from 'react';
import { encodeEscPosPlainText } from '@shac/ui';
import { useEffectiveCommerce } from '../lib/marketProfile';
import { formatDenominationSummary } from '../lib/posCashCount';
import type { ZReportSummary } from '../lib/posCheckoutHelpers';
import { getPosClosingStrings } from '../lib/posLocaleClosing';
import { formatCompactMoney, formatMinorUnits } from './phase2-format';

export interface PosZReportViewProps {
  report: ZReportSummary;
  activeCurrencies: readonly string[];
  locale: 'es' | 'en';
  isDualCurrency: boolean;
  onClose: () => void;
}

/** Encodes a closed Z-report plain-text summary into 80mm ESC/POS bytes with cutter & drawer pulse. */
export function buildZReportEscPosBytes(
  report: ZReportSummary,
  kickCashDrawer = true,
  locale: 'es' | 'en' = 'es',
): Uint8Array {
  const reg = report.registerId ?? 'POS';
  return encodeEscPosPlainText({
    title: locale === 'en' ? `Z-REPORT · ${reg}` : `REPORTE Z · ${reg}`,
    plainText: report.plainTextReport || `Z-REPORT ${report.registerId ?? ''}`.trim(),
    columns: 42,
    kickCashDrawer,
  });
}

function formatDurationLabel(durationSec?: number): string {
  const safe = Math.max(0, Math.trunc(durationSec ?? 0));
  const hours = String(Math.floor(safe / 3600)).padStart(2, '0');
  const mins = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  return `${hours}h ${mins}m`;
}

function resolveMethodCurrency(
  methodKey: string,
  configured: ReadonlyMap<string, { label: string; currency: string }>,
  fallbackCurrency: string,
): { label: string; currency: string } {
  const colonIdx = methodKey.indexOf(':');
  if (colonIdx > 0) {
    const ccy = methodKey.slice(0, colonIdx);
    const code = methodKey.slice(colonIdx + 1);
    const match = configured.get(code) ?? configured.get(methodKey);
    return { label: `${match ? match.label : code.replace(/_/g, ' ')} (${ccy})`, currency: ccy };
  }
  const match = configured.get(methodKey);
  if (match) return match;
  if (methodKey.endsWith('_VES') || methodKey === 'PAGO_MOVIL') return { label: methodKey.replace(/_/g, ' '), currency: 'VES' };
  return { label: methodKey.replace(/_/g, ' '), currency: fallbackCurrency };
}

/** Screen 4C Post-Close Z-Report Dashboard with 80mm ESC/POS preview, WebSerial & .bin export. */
export function PosZReportView({ report, activeCurrencies, locale, isDualCurrency, onClose }: PosZReportViewProps) {
  const effective = useEffectiveCommerce();
  const c = getPosClosingStrings(locale).screen4c;
  const [hwStatus, setHwStatus] = useState<string | null>(null);

  const currencies = activeCurrencies.length > 0 ? activeCurrencies : [effective.currency.baseCurrency];
  const baseCurrency = currencies[0] ?? 'USD';
  const fmtAmt = (minor: number, cur: string) => (isDualCurrency ? formatMinorUnits(minor, cur) : formatCompactMoney(minor, cur));
  const methodMeta = new Map(effective.commerce.paymentMethods.map((m) => [m.key, { label: m.label, currency: m.currency }]));
  const methodEntries = Object.entries(report.salesByMethodMinor ?? {});

  const hasDiscrepancy = currencies.some((cur) => {
    const exp = report.expectedBalancesMinor[cur] ?? 0;
    const act = report.actualCountedBalancesMinor?.[cur] ?? 0;
    return (report.discrepancyBalancesMinor[cur] ?? act - exp) !== 0;
  });
  const isBalanced = !hasDiscrepancy && report.auditStatus !== 'approved_variance' && report.auditStatus !== 'pending_review';
  const statusLabel = isBalanced ? c.statusBalanced : report.auditStatus === 'approved_variance' ? c.statusApprovedVariance : c.statusPendingReview;
  const denomSummaries = currencies
    .map((cur) => ({ cur, summary: formatDenominationSummary(report.denominationCounts?.[cur] ?? {}, cur, locale) }))
    .filter((entry) => entry.summary.length > 0);

  async function handleWebSerialPrint() {
    const nav = navigator as Navigator & {
      serial?: { requestPort(): Promise<{ open(opts: { baudRate: number }): Promise<void>; writable?: WritableStream<Uint8Array>; close(): Promise<void> }> };
    };
    if (!nav.serial) {
      setHwStatus(locale === 'en' ? 'WebSerial unavailable; use Print 80mm or .bin.' : 'WebSerial no disponible; usa Imprimir 80mm o .bin.');
      return;
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      const writer = port.writable?.getWriter();
      if (writer) {
        await writer.write(buildZReportEscPosBytes(report, true, locale));
        writer.releaseLock();
      }
      await port.close();
      setHwStatus(locale === 'en' ? 'Z-Report sent via USB/Serial.' : 'Reporte Z enviado por USB/Serial.');
    } catch (err) {
      setHwStatus(err instanceof Error ? err.message : locale === 'en' ? 'Serial cancelled' : 'Puerto serial cancelado');
    }
  }

  function handleDownloadBin() {
    const bytes = buildZReportEscPosBytes(report, true, locale);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `z-report-${report.registerId ?? 'pos'}.escpos.bin`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground tabular-nums">
          <Receipt className="size-3.5 text-muted-foreground" /><span>{c.ticketsLabel}: {report.totalTickets ?? 0}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground tabular-nums">
          <Clock className="size-3.5 text-muted-foreground" /><span>{c.durationLabel}: {formatDurationLabel(report.shiftDurationSec)}</span>
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${isBalanced ? 'border-status-success-border bg-status-success-bg text-status-success-text' : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'}`}>
          {isBalanced ? <CheckCircle2 className="size-3.5" /> : <TriangleAlert className="size-3.5" />}<span>{statusLabel}</span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.55fr_1fr]">
        <div className="space-y-3">
          <section className="rounded-xl border border-border bg-muted/20 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-foreground">{c.reconciliationTitle}</h4>
              <span className="font-mono text-[11px] text-muted-foreground">{currencies.join(' / ')}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                    <th className="py-1.5 pr-2">{c.colCurrency}</th>
                    <th className="px-1.5 py-1.5 text-right">{c.colOpening}</th>
                    <th className="px-1.5 py-1.5 text-right">{c.colSales}</th>
                    <th className="px-1.5 py-1.5 text-right">{c.colExpenses}</th>
                    <th className="px-1.5 py-1.5 text-right">{c.colExpected}</th>
                    <th className="px-1.5 py-1.5 text-right">{c.colCounted}</th>
                    <th className="py-1.5 pl-1.5 text-right">{c.colVariance}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 font-mono tabular-nums">
                  {currencies.map((cur) => {
                    const opening = report.initialBalancesMinor?.[cur] ?? 0;
                    const sales = report.salesByCurrencyMinor?.[cur] ?? 0;
                    const expenses = report.expensesByCurrencyMinor?.[cur] ?? 0;
                    const exp = report.expectedBalancesMinor[cur] ?? 0;
                    const act = report.actualCountedBalancesMinor?.[cur] ?? 0;
                    const diff = report.discrepancyBalancesMinor[cur] ?? act - exp;
                    return (
                      <tr key={cur}>
                        <td className="py-2 pr-2 font-bold text-foreground">{cur}</td>
                        <td className="px-1.5 py-2 text-right text-muted-foreground">{fmtAmt(opening, cur)}</td>
                        <td className="px-1.5 py-2 text-right text-muted-foreground">{fmtAmt(sales, cur)}</td>
                        <td className="px-1.5 py-2 text-right text-muted-foreground">{fmtAmt(expenses, cur)}</td>
                        <td className="px-1.5 py-2 text-right">{fmtAmt(exp, cur)}</td>
                        <td className="px-1.5 py-2 text-right font-semibold">{fmtAmt(act, cur)}</td>
                        <td className={`py-2 pl-1.5 text-right font-bold ${diff === 0 ? 'text-status-success-text' : 'text-status-warning-text'}`}>
                          {diff > 0 ? `+${fmtAmt(diff, cur)}` : fmtAmt(diff, cur)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-muted/20 p-3">
            <h4 className="mb-2 text-xs font-semibold text-foreground">{c.methodsTitle}</h4>
            {methodEntries.length === 0 ? (
              <p className="text-xs text-muted-foreground">—</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {methodEntries.map(([key, amount]) => {
                  const meta = resolveMethodCurrency(key, methodMeta, baseCurrency);
                  return (
                    <div key={key} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-xs">
                      <span className="truncate text-muted-foreground">{meta.label}</span>
                      <span className="font-mono font-bold text-foreground tabular-nums">{fmtAmt(amount, meta.currency)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {denomSummaries.length > 0 || report.observations || report.auditedByName ? (
            <section className="space-y-2 rounded-xl border border-border bg-muted/20 p-3 text-xs">
              {denomSummaries.length > 0 ? (
                <div className="space-y-1">
                  <h4 className="font-semibold text-foreground">{c.denominationsTitle}</h4>
                  {denomSummaries.map(({ cur, summary }) => (
                    <p key={cur} className="font-mono text-[11px] text-muted-foreground tabular-nums">{isDualCurrency ? `${cur}: ` : ''}{summary}</p>
                  ))}
                </div>
              ) : null}
              {report.observations ? <p className="text-xs text-muted-foreground"><strong className="text-foreground">{locale === 'en' ? 'Note:' : 'Observación:'}</strong> {report.observations}</p> : null}
              {report.auditedByName ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-status-success-border bg-status-success-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-success-text">
                  <ShieldCheck className="size-3.5" /><span>{c.approvedByLabel}: {report.auditedByName}</span>
                </span>
              ) : null}
            </section>
          ) : null}
        </div>

        <div className="flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{c.preview80mmTitle}</h4>
            <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap rounded-xl border border-dashed border-border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed text-foreground tabular-nums">
              {report.plainTextReport}
            </pre>
            {hwStatus ? <p className="text-[11px] text-muted-foreground">{hwStatus}</p> : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90">
              <Printer className="size-3.5" /><span>{c.print80mmBtn}</span>
            </button>
            <button type="button" onClick={() => void handleWebSerialPrint()} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
              <Usb className="size-3.5" /><span>{c.usbSerialBtn}</span>
            </button>
            <button type="button" onClick={handleDownloadBin} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
              <Download className="size-3.5" /><span>{c.downloadBinBtn}</span>
            </button>
            <button type="button" onClick={onClose} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-semibold hover:bg-muted">
              {c.doneCloseBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
