import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Vote } from 'lucide-react';
import { DataTable, EmptyState, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

export interface CondoUnitItem {
  id: string;
  unit_number: string;
  floor_label?: string | null;
  current_status: string;
  monthly_rent_minor: number;
  meta?: { aliquotPct?: number; areaSqm?: number; unitType?: string; unitStatus?: string };
}

export interface CondoPollItem {
  id: string;
  title: string;
  body_or_details_json: string;
  status: string;
}

/** Interactive Polls tab (fixing blank state + aliquot quorum creator) and Condo Units directory tab. */
export function CondoPollsPanel({
  rpc,
  polls,
  onStatus,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  polls: CondoPollItem[];
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [pollTitle, setPollTitle] = useState('');
  const [optionsText, setOptionsText] = useState('A favor, En contra, Abstención');
  const [closeDate, setCloseDate] = useState('');
  const [quorumPct, setQuorumPct] = useState('51');

  const createPollMutation = useMutation({
    mutationFn: async () => {
      const options = optionsText.split(',').map((s) => s.trim()).filter(Boolean);
      const safeOpts = options.length >= 2 ? options : ['A favor', 'En contra'];
      const res = await rpc.api.condo['hub-items'].$post({
        json: {
          itemKind: 'community_poll',
          title: pollTitle.trim(),
          details: { options: safeOpts, votes: safeOpts.map(() => 0), closeDate: closeDate.trim(), quorumPct: Number(quorumPct) || 51 },
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setPollTitle('');
      void qc.invalidateQueries({ queryKey: ['condo', 'overview'] });
      onStatus('Votación comunitaria publicada.');
    },
    onError: (e: Error) => onError(e.message),
  });

  const voteMutation = useMutation({
    mutationFn: async (vars: { id: string; optionIndex: number }) => {
      const res = await rpc.api.condo['hub-items'][':id'].vote.$post(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify({ optionIndex: vars.optionIndex }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['condo', 'overview'] }); onStatus('Voto contabilizado por alícuota.'); },
    onError: (e: Error) => onError(e.message),
  });

  function submitPoll(e: FormEvent) {
    e.preventDefault();
    if (!pollTitle.trim()) return;
    createPollMutation.mutate();
  }

  return (
    <div className="space-y-4" data-slot="condo-polls-panel">
      <form onSubmit={submitPoll} className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1 text-xs lg:col-span-2"><span className="font-medium text-muted-foreground">Tema de Votación</span><input value={pollTitle} onChange={(e) => setPollTitle(e.target.value)} placeholder="Ej. Cambio luminarias lobby" className={`${INPUT_CLS} w-full`} required /></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Opciones (coma)</span><input value={optionsText} onChange={(e) => setOptionsText(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cierre</span><input type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Quórum %</span><input type="number" min={1} max={100} value={quorumPct} onChange={(e) => setQuorumPct(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
        </div>
        <button type="submit" disabled={createPollMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground"><Plus className="size-3.5" /><span>Crear Votación</span></button>
      </form>

      {polls.length === 0 ? (
        <EmptyState icon={<Vote className="size-7" />} title="Sin votaciones activas" description="Crea la primera consulta vecinal con quórum por alícuota arriba." />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {polls.map((p) => {
            let parsed: { options?: string[]; votes?: number[]; closeDate?: string; quorumPct?: number } = {};
            try { parsed = JSON.parse(p.body_or_details_json || '{}'); } catch { parsed = {}; }
            const options = parsed.options ?? ['A favor', 'En contra'];
            const votes = parsed.votes ?? options.map(() => 0);
            const totalVotes = Math.max(1, votes.reduce((a, b) => a + b, 0));
            return (
              <div key={p.id} className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">{p.title}</h3>
                    <p className="font-mono text-[11px] text-muted-foreground">Quórum: {parsed.quorumPct ?? 51}%{parsed.closeDate ? ` · Cierre: ${parsed.closeDate}` : ''}</p>
                  </div>
                  <StatusBadge label={p.status} tone="info" />
                </div>
                <div className="space-y-2">
                  {options.map((opt, idx) => {
                    const count = votes[idx] ?? 0;
                    const pct = Math.round((count / totalVotes) * 100);
                    return (
                      <button key={opt} type="button" onClick={() => voteMutation.mutate({ id: p.id, optionIndex: idx })} className="w-full rounded-lg border border-border bg-muted/30 p-2 text-left text-xs hover:bg-muted/60">
                        <div className="flex justify-between font-medium"><span>{opt}</span><span className="font-mono tabular-nums">{count} votos ({pct}%)</span></div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Condo Units table exposing aliquot %, m², floor, unit type & occupancy/delinquency status. */
export function CondoUnitsTable({ units, onCreateUnit }: { units: CondoUnitItem[]; onCreateUnit: () => void }) {
  return (
    <DataTable
      columns={[
        { id: 'num', header: 'Unidad / Torre', cell: (u) => <div><p className="font-mono text-xs font-semibold">{u.unit_number}</p><p className="text-[11px] text-muted-foreground">{u.floor_label ?? 'Torre A'}</p></div> },
        { id: 'type', header: 'Tipo & Área', cell: (u) => <span className="text-xs">{u.meta?.unitType ?? 'Apartamento'}{u.meta?.areaSqm ? ` · ${u.meta.areaSqm} m²` : ''}</span> },
        { id: 'aliq', header: 'Alícuota %', align: 'right', cell: (u) => <span className="font-mono text-xs tabular-nums">{(u.meta?.aliquotPct ?? 0).toFixed(2)}%</span> },
        { id: 'hoa', header: 'Cuota / Canon', align: 'right', cell: (u) => <span className="font-mono text-xs tabular-nums">{formatMinorUnits(u.monthly_rent_minor, 'USD')}</span> },
        { id: 'st', header: 'Estado', cell: (u) => <StatusBadge label={u.meta?.unitStatus === 'delinquent' ? 'Morosa' : u.current_status === 'OCCUPIED' ? 'Ocupada' : 'Vacante / Activa'} tone={u.meta?.unitStatus === 'delinquent' ? 'error' : u.current_status === 'OCCUPIED' ? 'success' : 'info'} appearance="dot" /> },
      ]}
      data={units}
      getRowId={(u) => u.id}
      emptyTitle="Sin unidades registradas en el condominio"
      emptyActionLabel="Nueva Unidad"
      onEmptyAction={onCreateUnit}
    />
  );
}
