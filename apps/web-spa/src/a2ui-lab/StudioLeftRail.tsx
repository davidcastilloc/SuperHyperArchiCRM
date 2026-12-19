import { useState } from 'react';
import type { Spec } from '@json-render/core';
import { ArrowDown, ArrowUp, Eye, EyeOff, Layers, ListTree, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { NavItemOverride } from './instance-studio-store';
import { getStudioCopy, localizeBlueprintLabel, type StudioLocale } from './studio-chrome-i18n';
import {
  COMPONENT_BLUEPRINTS, insertComponentIntoSpec, listTreeOutline,
  moveElementOrder, removeElementFromSpec,
} from './studio-ops';

export interface EditableNavItem {
  id: string;
  href: string;
  label: string;
  group?: string;
}

export interface StudioLeftRailProps {
  spec: Spec;
  selectedKey: string;
  onSelect: (key: string) => void;
  onCommitSpec: (nextSpec: Spec) => void;
  navItems?: EditableNavItem[];
  navOverrides?: Record<string, NavItemOverride>;
  onNavOverride?: (href: string, patch: NavItemOverride) => void;
  onClearNavOverrides?: () => void;
  locale?: StudioLocale;
}

export function StudioLeftRail({
  spec, selectedKey, onSelect, onCommitSpec,
  navItems, navOverrides, onNavOverride, onClearNavOverrides, locale = 'es',
}: StudioLeftRailProps) {
  const [tab, setTab] = useState<'layers' | 'menu'>('layers');
  const [targetContainer, setTargetContainer] = useState<string>(spec.root);
  const outline = listTreeOutline(spec);
  const containers = outline.filter((n) => n.isContainer);
  const activeContainer = spec.elements[targetContainer] ? targetContainer : spec.root;
  const hasMenuEditor = Boolean(navItems && onNavOverride);
  const t = getStudioCopy(locale).leftRail;

  return (
    <aside
      className="flex h-full w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-[#111113] text-xs text-zinc-300"
      data-slot="studio-left-rail"
    >
      <div className="flex h-9 items-center justify-between border-b border-zinc-800/80 px-2">
        {hasMenuEditor ? (
          <div className="flex items-center gap-1" role="tablist" aria-label={t.panelAria}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'layers'}
              onClick={() => setTab('layers')}
              className={tab === 'layers' ? 'inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-1 text-[11px] font-semibold text-white' : 'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-400 hover:text-white'}
            >
              <Layers className="size-3" /> {t.layers}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'menu'}
              onClick={() => setTab('menu')}
              className={tab === 'menu' ? 'inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-1 text-[11px] font-semibold text-white' : 'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-400 hover:text-white'}
            >
              <ListTree className="size-3" /> {t.menu} ({navItems?.length ?? 0})
            </button>
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <Layers className="size-3.5" /> {t.layers}
          </span>
        )}
        <span className="font-mono text-[10px] text-zinc-500">{tab === 'layers' ? outline.length : navItems?.length}</span>
      </div>

      {tab === 'menu' && navItems && onNavOverride ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800/60 px-2.5 py-1.5 text-[10px] text-zinc-500">
            <span>{t.menuHint}</span>
            {onClearNavOverrides ? (
              <button type="button" onClick={onClearNavOverrides} className="inline-flex items-center gap-1 text-zinc-400 hover:text-white">
                <RotateCcw className="size-2.5" /> {t.reset}
              </button>
            ) : null}
          </div>
          <div className="shac-ide-scroll flex-1 space-y-1.5 overflow-y-auto p-2">
            {navItems.map((item) => {
              const ov = navOverrides?.[item.href];
              const isHidden = Boolean(ov?.hidden);
              return (
                <div key={item.href} className="flex items-center gap-1.5 rounded border border-zinc-800/80 bg-zinc-950/60 px-2 py-1">
                  <button
                    type="button"
                    aria-label={isHidden ? `${t.showPrefix} ${item.href}` : `${t.hidePrefix} ${item.href}`}
                    onClick={() => onNavOverride(item.href, { hidden: !isHidden })}
                    className={isHidden ? 'text-zinc-600 hover:text-zinc-300' : 'text-emerald-400 hover:text-emerald-300'}
                  >
                    {isHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                  <input
                    type="text"
                    aria-label={`${t.routeLabelAria} ${item.href}`}
                    placeholder={item.label}
                    value={ov?.label ?? ''}
                    onChange={(e) => onNavOverride(item.href, { label: e.target.value })}
                    className="min-w-0 flex-1 bg-transparent text-[11px] text-zinc-200 placeholder:text-zinc-500 outline-none"
                  />
                  <span className="shrink-0 font-mono text-[9px] text-zinc-600">{item.href}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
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
                      <button type="button" aria-label={`${t.moveUp} ${node.key}`} onClick={() => onCommitSpec(moveElementOrder(spec, node.key, 'up'))} className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white"><ArrowUp className="size-3" /></button>
                      <button type="button" aria-label={`${t.moveDown} ${node.key}`} onClick={() => onCommitSpec(moveElementOrder(spec, node.key, 'down'))} className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white"><ArrowDown className="size-3" /></button>
                      <button type="button" aria-label={`${t.remove} ${node.key}`} onClick={() => onCommitSpec(removeElementFromSpec(spec, node.key))} className="rounded p-0.5 text-zinc-400 hover:bg-red-950 hover:text-red-400"><Trash2 className="size-3" /></button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="border-t border-zinc-800/80 p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{t.insert}</span>
              <select
                aria-label={t.targetContainerAria}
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
                  <span className="truncate">{localizeBlueprintLabel(bp.id, bp.label, locale)}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
