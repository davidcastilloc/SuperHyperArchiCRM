import { useState, type FormEvent } from 'react';
import { DataTable, StatusBadge } from '@shac/ui';
import { INPUT_CLS } from './phase2-format';

export const FDI_QUADRANTS = [
  ['18', '17', '16', '15', '14', '13', '12', '11'],
  ['21', '22', '23', '24', '25', '26', '27', '28'],
  ['48', '47', '46', '45', '44', '43', '42', '41'],
  ['31', '32', '33', '34', '35', '36', '37', '38'],
] as const;

export type ToothCondition = 'Sano' | 'Caries' | 'Restaurado' | 'Ausente' | 'Endodoncia';

export const TOOTH_STATUS_OPTIONS: ReadonlyArray<{
  value: ToothCondition;
  cls: string;
  tone: 'success' | 'error' | 'info' | 'neutral' | 'warning';
}> = [
  { value: 'Sano', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', tone: 'success' },
  { value: 'Caries', cls: 'border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-300', tone: 'error' },
  { value: 'Restaurado', cls: 'border-blue-500/40 bg-blue-500/15 text-blue-700 dark:text-blue-300', tone: 'info' },
  { value: 'Ausente', cls: 'border-border bg-muted text-muted-foreground line-through', tone: 'neutral' },
  { value: 'Endodoncia', cls: 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300', tone: 'warning' },
];

export interface OdontogramChartItem {
  readonly id: string;
  readonly patient_party_id: string;
  readonly item_kind: string;
  readonly title: string;
  readonly severity?: string | null;
}

export function buildOdontogramStateMap(items: readonly OdontogramChartItem[]): Record<string, ToothCondition> {
  const map: Record<string, ToothCondition> = {};
  for (const item of [...items].reverse()) {
    const match = /^FDI\s+(\d{2})\b/.exec(item.title);
    const tooth = match?.[1];
    const cond = TOOTH_STATUS_OPTIONS.find((o) => o.value === item.severity)?.value;
    if (tooth && cond) map[tooth] = cond;
  }
  return map;
}

/** Interactive FDI 32-tooth adult Odontogram persisted per patient in clinical chart items. */
export function ClinicalOdontogramPanel({
  activePatientId,
  items,
  pending,
  onSaveTooth,
}: {
  activePatientId: string;
  items: readonly OdontogramChartItem[];
  pending: boolean;
  onSaveTooth: (vars: { tooth: string; condition: ToothCondition; note: string }) => void;
}) {
  const [selectedTooth, setSelectedTooth] = useState('16');
  const [condition, setCondition] = useState<ToothCondition>('Sano');
  const [note, setNote] = useState('');

  const toothItems = items.filter((i) => i.item_kind === 'odontogram_tooth');
  const stateMap = buildOdontogramStateMap(toothItems);

  function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!activePatientId || pending) return;
    onSaveTooth({ tooth: selectedTooth, condition, note: note.trim() });
    setNote('');
  }

  return (
    <div className="space-y-4" data-slot="clinical-odontogram-panel">
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Odontograma Adulto FDI (32 piezas)</h3>
            <p className="text-xs text-muted-foreground">Selecciona una pieza dental, asigna su estado clínico y guarda la nota en la historia del paciente.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TOOTH_STATUS_OPTIONS.map((o) => (
              <StatusBadge key={o.value} label={o.value} tone={o.tone} />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {FDI_QUADRANTS.map((quad, qIdx) => (
            <div key={qIdx} className="grid grid-cols-8 gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-2">
              {quad.map((tooth) => {
                const current = stateMap[tooth] ?? 'Sano';
                const style = TOOTH_STATUS_OPTIONS.find((o) => o.value === current)?.cls ?? '';
                const isSelected = selectedTooth === tooth;
                return (
                  <button
                    key={tooth}
                    type="button"
                    onClick={() => { setSelectedTooth(tooth); setCondition(current); }}
                    className={`flex h-11 flex-col items-center justify-center rounded border font-mono text-[11px] font-semibold transition-all ${style} ${isSelected ? 'ring-2 ring-primary ring-offset-1' : ''}`}
                    title={`Pieza FDI ${tooth}: ${current}`}
                  >
                    <span>{tooth}</span>
                    <span className="text-[9px] font-normal">{current.slice(0, 4)}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 items-end gap-2.5 border-t border-border pt-3 sm:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Pieza FDI seleccionada</span>
            <input value={`FDI ${selectedTooth}`} readOnly className={`${INPUT_CLS} w-full font-mono font-semibold`} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Estado clínico</span>
            <select value={condition} onChange={(e) => setCondition(e.target.value as ToothCondition)} className={`${INPUT_CLS} w-full`}>
              {TOOTH_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Nota odontológica</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. Resina oclusal mesial" className={`${INPUT_CLS} w-full`} />
          </label>
          <button type="submit" disabled={!activePatientId || pending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50">
            Guardar Pieza {selectedTooth}
          </button>
        </form>
      </div>

      <DataTable
        columns={[
          { id: 'tooth', header: 'Hallazgo FDI', cell: (r) => <span className="font-mono text-xs font-medium">{r.title}</span> },
          { id: 'cond', header: 'Estado', cell: (r) => <StatusBadge label={r.severity ?? 'Sano'} tone={TOOTH_STATUS_OPTIONS.find((o) => o.value === r.severity)?.tone ?? 'success'} /> },
        ]}
        data={toothItems}
        getRowId={(r) => r.id}
        emptyTitle="Sin hallazgos odontológicos registrados"
      />
    </div>
  );
}
