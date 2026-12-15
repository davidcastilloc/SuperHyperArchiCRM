import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, BookOpenCheck, FileCheck2, Landmark, MoonStar, Receipt, Scale, ShieldCheck, Stethoscope, Table2, Wallet } from 'lucide-react';
import { AiCopilotBanner, DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { useMarketProfile } from '../lib/marketProfile';
import { getDefaultFinanceTab, shouldShowTrustEscrowTab } from '../lib/verticalProfiles';
import { ClinicRcmFinancePanel } from './ClinicRcmFinancePanel';
import { CondoHoaFinancePanel } from './CondoHoaFinancePanel';
import { FinanceApAndReconPanel } from './FinanceApAndReconPanel';
import { FinanceArPanel, type AgingSummary, type ArInvoiceItem } from './FinanceArPanel';
import { HospitalityNightAuditPanel } from './HospitalityNightAuditPanel';
import { LegalBillingFinancePanel } from './LegalBillingFinancePanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

type FinanceTab = 'ar' | 'trust' | 'coa' | 'gl' | 'ap' | 'recon' | 'night_audit' | 'hoa' | 'clinic_rcm' | 'legal_billing';

/** Full GAAP Accounting Suite: AR Aging, AP Vendors, COA/Trial Balance, GL & Legal-only Trust/IOLTA. */
export function FinanceView({ rpc, vocabulary }: Phase2ViewProps) {
  const profile = useMarketProfile();
  const queryClient = useQueryClient();
  const showTrust = shouldShowTrustEscrowTab(profile.editionPreset);
  const isLegal = profile.editionPreset === 'legal-psa';
  const isHospitality = profile.editionPreset === 'hospitality-pms';
  const isCondo = profile.editionPreset === 'property-condo';
  const isClinic = profile.editionPreset === 'clinic-practice';
  const [tab, setTab] = useState<FinanceTab>(() => getDefaultFinanceTab(profile.editionPreset));
  const [ledgerId, setLedgerId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [matterId, setMatterId] = useState('');
  const [bankId, setBankId] = useState(isLegal ? 'acc_trust_iolta' : 'acc_usd_cash');
  const [amountMajor, setAmountMajor] = useState('100.00');
  const [txKind, setTxKind] = useState<'DEPOSIT' | 'DISBURSEMENT'>('DEPOSIT');
  const [lastBalanceMinor, setLastBalanceMinor] = useState<number | null>(null);
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const trustLabel = isLegal ? 'Trust IOLTA' : 'Custodia & Escrow';
  const resolvedTab: FinanceTab =
    (tab === 'trust' && !showTrust)
    || (tab === 'night_audit' && !isHospitality)
    || (tab === 'hoa' && !isCondo)
    || (tab === 'clinic_rcm' && !isClinic)
    || (tab === 'legal_billing' && !isLegal) ? 'ar' : tab;

  const overviewQuery = useQuery({
    queryKey: ['finance', 'overview'],
    queryFn: async () => {
      const res = await rpc.api.finance.overview.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'finance-select'],
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const legalMattersQuery = useQuery({
    queryKey: ['legal', 'overview', 'finance-matters'],
    enabled: isLegal,
    queryFn: async () => {
      const res = await rpc.api.legal.overview.$get();
      return res.ok ? res.json() : { matters: [] };
    },
  });

  const parties = partiesQuery.data?.items ?? [];
  const activePartyId = partyId || parties[0]?.id || '';
  const matters = ((legalMattersQuery.data as { matters?: Array<{ id: string; reference_number: string; title: string }> } | undefined)?.matters ?? []);
  const effectiveMatterRef = matterId || matters[0]?.reference_number || (isLegal ? '' : 'ref_general');

  const trustMutation = useMutation({
    mutationFn: async () => {
      if (isLegal && !bankId.toLowerCase().includes('iolta') && !bankId.toLowerCase().includes('trust')) {
        throw new Error('Legal IOLTA exige una cuenta bancaria segregada Trust/IOLTA.');
      }
      const res = await rpc.api.finance.trust.transact.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          ...(ledgerId ? { ledgerId } : {}),
          ledgerKind: isLegal ? 'legal_iolta_trust' : 'property_escrow',
          partyId: activePartyId,
          matterOrLeaseId: effectiveMatterRef.trim() || 'ref_general',
          bankAccountId: bankId,
          currency: 'USD',
          txKind,
          amountMinor: parseMajorToMinor(amountMajor),
          description: `${txKind} desde consola GAAP Finanzas`,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setErrorMsg(null); setLastBalanceMinor(data.balanceMinor); setLedgerId(data.ledgerId);
      setFeedback(`Operación ${data.txKind} completada. Saldo en custodia: ${formatMinorUnits(data.balanceMinor, data.currency)}`);
      void queryClient.invalidateQueries({ queryKey: ['finance', 'overview'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => {
      const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const dataRec = overviewQuery.data as Record<string, unknown> | undefined;
  const accounts = (dataRec?.accounts ?? []) as Array<{ id: string; account_code: string; name: string; classification: string; normal_balance: string; current_balance_minor: number; currency: string }>;
  const journalEntries = (dataRec?.journalEntries ?? []) as Array<{ id: string; entry_number: string; description: string; total_debit_minor: number; total_credit_minor: number; status: string }>;
  const apBills = (dataRec?.apBills ?? []) as Array<{ id: string; bill_or_expense_no: string; vendorName?: string | null; category: string; currency: string; total_minor: number; balance_due_minor: number; due_date?: number | null; status: string }>;
  const arInvoices = (dataRec?.arInvoices ?? []) as ArInvoiceItem[];
  const agingSummary = dataRec?.agingSummary as AgingSummary | undefined;
  const reconciliations = (dataRec?.reconciliations ?? []) as Array<{ id: string; financial_account_id: string; statement_balance_minor: number; book_balance_minor: number; difference_minor: number; status: string }>;
  const trustLedgers = (dataRec?.trustLedgers ?? []) as Array<{ id: string; party_id: string; matter_or_lease_id: string; currency: string; balance_minor: number; status: string }>;
  const finAccounts = (dataRec?.finAccounts ?? []) as Array<{ id: string; code: string; name: string; currency: string }>;
  const trialBalanceTotals = dataRec?.trialBalanceTotals as { totalDebitMinor: number; totalCreditMinor: number; balanced: boolean } | undefined;

  function handleTrust(e: FormEvent) {
    e.preventDefault();
    trustMutation.mutate();
  }

  return (
    <section className="space-y-4" data-slot="finance-view">
      <PageHeader
        title={showTrust ? `Finanzas GAAP, CxC/CxP & ${trustLabel}` : 'Finanzas GAAP, CxC & Tesorería'}
        description="Cuentas por Cobrar (Aging 30/60/90), Cuentas por Pagar, Balance de Comprobación, Libro Mayor y Conciliación."
        onRefresh={() => void overviewQuery.refetch()}
        refreshing={overviewQuery.isFetching}
        actions={<StatusBadge label="Contabilidad GAAP" tone="success" icon={<ShieldCheck className="size-3" />} />}
      />

      <AiCopilotBanner
        title="Copiloto Financiero CFO"
        summary="Analiza cuentas por cobrar vencidas, facturas AP abiertas o cuadre contable."
        prompts={['Resumir facturas AP pendientes', 'Verificar cuadre de Balance de Comprobación']}
        onRunPrompt={(p) => aiMutation.mutate(p)}
        reply={aiReply}
        onClearReply={() => setAiReply(null)}
        loading={aiMutation.isPending}
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Por Cobrar (CxC)" value={formatMinorUnits(agingSummary?.totalOpenMinor ?? 0, 'USD')} />
        <KpiCard title="Facturas AP" value={apBills.length} />
        <KpiCard title="Asientos GL" value={journalEntries.length} />
        {showTrust ? (
          <KpiCard title={`Saldo ${trustLabel}`} value={lastBalanceMinor !== null ? formatMinorUnits(lastBalanceMinor, 'USD') : `${trustLedgers.length} cuentas`} />
        ) : (
          <KpiCard title="Cuentas COA" value={accounts.length} />
        )}
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{errorMsg}</div> : null}
      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      <SegmentedTabs
        activeId={resolvedTab}
        onSelect={(id) => setTab(id as FinanceTab)}
        className="w-full flex-wrap"
        tabs={[
          ...(showTrust ? [{ id: 'trust', label: trustLabel, count: trustLedgers.length, icon: <Landmark className="size-3.5" /> }] : []),
          { id: 'ar', label: 'Cuentas por Cobrar', count: arInvoices.length, icon: <Wallet className="size-3.5" /> },
          { id: 'ap', label: 'Cuentas por Pagar', count: apBills.length, icon: <Receipt className="size-3.5" /> },
          { id: 'coa', label: 'Balance Comprobación', count: accounts.length, icon: <Table2 className="size-3.5" /> },
          { id: 'gl', label: 'Libro Mayor GL', count: journalEntries.length, icon: <BookOpenCheck className="size-3.5" /> },
          { id: 'recon', label: 'Conciliación Bancaria', count: reconciliations.length, icon: <Scale className="size-3.5" /> },
          ...(isHospitality ? [{ id: 'night_audit', label: 'Auditoría Nocturna', icon: <MoonStar className="size-3.5" /> }] : []),
          ...(isCondo ? [{ id: 'hoa', label: 'Cuotas HOA & Morosidad', icon: <Building2 className="size-3.5" /> }] : []),
          ...(isClinic ? [{ id: 'clinic_rcm', label: 'Copagos & Superbill', icon: <Stethoscope className="size-3.5" /> }] : []),
          ...(isLegal ? [{ id: 'legal_billing', label: 'Minutas AR / LEDES', icon: <FileCheck2 className="size-3.5" /> }] : []),
        ]}
      />

      {resolvedTab === 'clinic_rcm' && isClinic ? (
        <ClinicRcmFinancePanel rpc={rpc} onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }} onError={(m) => setErrorMsg(m)} />
      ) : resolvedTab === 'legal_billing' && isLegal ? (
        <LegalBillingFinancePanel rpc={rpc} parties={parties} trustLedgers={trustLedgers} onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }} onError={(m) => setErrorMsg(m)} />
      ) : resolvedTab === 'night_audit' && isHospitality ? (
        <HospitalityNightAuditPanel rpc={rpc} onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }} onError={(m) => setErrorMsg(m)} />
      ) : resolvedTab === 'hoa' && isCondo ? (
        <CondoHoaFinancePanel rpc={rpc} arInvoices={arInvoices} onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }} onError={(m) => setErrorMsg(m)} />
      ) : resolvedTab === 'trust' && showTrust ? (
        <div className="space-y-4">
          <form onSubmit={handleTrust} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-12">
            <label className="min-w-0 space-y-1 text-xs lg:col-span-3">
              <span className="font-medium text-muted-foreground">{vocabulary.partySingular}</span>
              <select value={activePartyId} onChange={(e) => setPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>
                {parties.length === 0 ? <option value="">Sin registros</option> : null}
                {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-xs lg:col-span-3">
              <span className="font-medium text-muted-foreground">{isLegal ? 'Expediente / Caso Legal' : 'Referencia Caso / Contrato'}</span>
              {isLegal && matters.length > 0 ? (
                <select value={effectiveMatterRef} onChange={(e) => setMatterId(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`}>
                  {matters.map((m) => <option key={m.id} value={m.reference_number}>{m.reference_number} · {m.title}</option>)}
                </select>
              ) : (
                <input value={matterId} onChange={(e) => setMatterId(e.target.value)} placeholder={isLegal ? 'Crea un expediente en Legal Hub' : 'REF-001'} className={`${INPUT_CLS} w-full font-mono text-xs`} />
              )}
            </label>
            <label className="min-w-0 space-y-1 text-xs lg:col-span-3">
              <span className="font-medium text-muted-foreground">{isLegal ? 'Cuenta Bancaria IOLTA' : 'Cuenta Bancaria'}</span>
              <select value={bankId} onChange={(e) => setBankId(e.target.value)} className={`${INPUT_CLS} w-full text-xs`}>
                {isLegal ? (
                  <option value="acc_trust_iolta">Cuenta Fiduciaria IOLTA (USD)</option>
                ) : (
                  <option value="acc_usd_cash">Caja / Banco Operativo (USD)</option>
                )}
                {finAccounts.filter((fa) => !isLegal || fa.code.toLowerCase().includes('trust') || fa.name.toLowerCase().includes('iolta')).map((fa) => (
                  <option key={fa.id} value={fa.id}>{fa.code} · {fa.name}</option>
                ))}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-xs sm:col-span-2 lg:col-span-3">
              <span className="font-medium text-muted-foreground">Movimiento y Monto (USD)</span>
              <div className="grid grid-cols-2 gap-2">
                <select value={txKind} onChange={(e) => setTxKind(e.target.value as 'DEPOSIT' | 'DISBURSEMENT')} className={`${INPUT_CLS} min-w-0 w-full`}>
                  <option value="DEPOSIT">Depósito</option><option value="DISBURSEMENT">Desembolso</option>
                </select>
                <input value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder="100.00" className={`${INPUT_CLS} min-w-0 w-full font-mono tabular-nums`} />
              </div>
            </label>
            <div className="flex justify-end sm:col-span-2 lg:col-span-12">
              <button type="submit" disabled={trustMutation.isPending} className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground sm:w-auto">
                {trustMutation.isPending ? 'Procesando...' : `Registrar en ${trustLabel}`}
              </button>
            </div>
          </form>

          <DataTable
            columns={[
              { id: 'ref', header: 'Caso / Contrato', cell: (r) => <span className="font-mono text-xs">{r.matter_or_lease_id}</span> },
              { id: 'bal', header: 'Saldo Protegido', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.balance_minor, r.currency)}</span> },
              { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" appearance="dot" /> },
            ]}
            data={trustLedgers}
            getRowId={(r) => r.id}
            emptyTitle={`Sin cuentas en ${trustLabel}`}
            rowActions={(r) => [
              { id: 'dep', label: 'Depositar aquí', onSelect: () => { setLedgerId(r.id); setTxKind('DEPOSIT'); setPartyId(r.party_id); setMatterId(r.matter_or_lease_id); } },
              { id: 'disb', label: 'Desembolsar aquí', onSelect: () => { setLedgerId(r.id); setTxKind('DISBURSEMENT'); setPartyId(r.party_id); setMatterId(r.matter_or_lease_id); } },
            ]}
          />
        </div>
      ) : resolvedTab === 'ar' ? (
        <FinanceArPanel
          rpc={rpc}
          arInvoices={arInvoices}
          agingSummary={agingSummary}
          parties={parties}
          onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }}
          onError={(m) => setErrorMsg(m)}
        />
      ) : (
        <FinanceApAndReconPanel
          rpc={rpc}
          tab={resolvedTab as 'coa' | 'gl' | 'ap' | 'recon'}
          accounts={accounts}
          journalEntries={journalEntries}
          apBills={apBills}
          reconciliations={reconciliations}
          parties={parties}
          finAccounts={finAccounts}
          trialBalanceTotals={trialBalanceTotals}
          onFeedback={(m) => { setErrorMsg(null); setFeedback(m); }}
          onError={(m) => setErrorMsg(m)}
        />
      )}
    </section>
  );
}
