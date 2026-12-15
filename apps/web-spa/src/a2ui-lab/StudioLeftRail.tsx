import { useState } from 'react';
import type { Spec } from '@json-render/core';
import { ArrowDown, ArrowUp, Layers, Plus, Trash2 } from 'lucide-react';
import {
  COMPONENT_BLUEPRINTS, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec,
} from './studio-ops';

export interface StudioLeftRailProps {
  spec: Spec;
  selectedKey: string;
  onSelect: (key: string) => void;
  onCommitSpec: (nextSpec: Spec) => void;
}

export function StudioLeftRail({ spec, selectedKey, onSelect, onCommitSpec }: StudioLeftRailProps) {
  const [targetContainer, setTargetContainer] = useState<string>(spec.root);
  const outline = listTreeOutline(spec);
  const containers = outline.filter((n) => n.isContainer);
  const activeContainer = spec.elements[targetContainer] ? targetContainer : spec.root;

  return (
    <aside
      className="flex h-full w-60 shrink-0 flex-col border-r border-zinc-800/80 bg-[#111113] text-xs text-zinc-300"
      data-slot="studio-left-rail"
    >
      <div className="flex h-9 items-center justify-between border-b border-zinc-800/80 px-3">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          <Layers className="size-3.5" /> Capas
        </span>
        <span className="font-mono text-[10px] text-zinc-500">{outline.length}</span>
      </div>

      <div className="shac-ide-scroll flex-1 overflow-y-auto px-1.5 py-2">
        {outline.map((node) => {
          const isSelected = node.key === selectedKey;
          return (
            <div
              key={node.key}
              style={{ paddingLeft: `${Math.min(node.depth, 5) * 10 + 8}px` }}
              className={isSelected
                ? 'group flex items-center justify-between gap-1 rounded bg-zinc-800/90 py-1 pr-1 text-zinc-50'
                : 'group flex items-center justify-between gap-1 rounded py-1 pr-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}
            >
              <button type="button" onClick={() => onSelect(node.key)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">{node.type}</span>
                <span className="truncate text-[11px]">{node.summary}</span>
              </button>
              {!node.isRoot ? (
                <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`Subir ${node.key}`}
                    onClick={() => onCommitSpec(moveElementOrder(spec, node.key, 'up'))}
                    className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white"
                  >
                    <ArrowUp className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Bajar ${node.key}`}
                    onClick={() => onCommitSpec(moveElementOrder(spec, node.key, 'down'))}
                    className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white"
                  >
                    <ArrowDown className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Eliminar ${node.key}`}
                    onClick={() => onCommitSpec(removeElementFromSpec(spec, node.key))}
                    className="rounded p-0.5 text-zinc-400 hover:bg-red-950 hover:text-red-400"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </span>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="border-t border-zinc-800/80 p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Insertar</span>
          <select
            aria-label="Contenedor destino"
            value={activeContainer}
            onChange={(e) => setTargetContainer(e.target.value)}
            className="max-w-28 truncate rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 outline-none"
          >
            {containers.map((c) => <option key={c.key} value={c.key}>{c.key}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {COMPONENT_BLUEPRINTS.map((bp) => (
            <button
              key={bp.id}
              type="button"
              onClick={() => {
                const res = insertComponentIntoSpec(spec, activeContainer, bp.id);
                onSelect(res.insertedKey);
                onCommitSpec(res.spec);
              }}
              className="inline-flex items-center justify-center gap-1 rounded border border-zinc-800/90 bg-zinc-950/70 px-1.5 py-1 text-[11px] text-zinc-300 hover:border-zinc-600 hover:bg-zinc-900 hover:text-white"
            >
              <Plus className="size-2.5 text-zinc-500" />
              <span className="truncate">{bp.label}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
