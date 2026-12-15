import { useSyncExternalStore } from 'react';
import type { Spec } from '@json-render/core';
import type { StudioBlueprintRevision } from '@shac/kernel';
import { isDarkColor, themeSpecToCssVars, type ThemeSpec } from './theme-engine';
import type { EditableVocabKey, VerticalPovId } from './vertical-pov-themes';

export type { EditableVocabKey, VerticalPovId };

export interface NavItemOverride {
  label?: string;
  hidden?: boolean;
}

export interface InstanceActionLog {
  action: string;
  route: string;
  mode: 'dry-run' | 'live';
  timestamp: string;
  params: Record<string, unknown>;
  result?: unknown;
  state: Record<string, unknown>;
}

export interface InstanceStudioState {
  activePovOverride: VerticalPovId | null;
  theme: ThemeSpec | null;
  vocabulary: Partial<Record<EditableVocabKey, string>>;
  navOverrides: Record<string, NavItemOverride>;
  routeSurfaces: Record<string, Spec>;
  classicRoutes: Record<string, boolean>;
  liveMutationsEnabled: boolean;
  actionLog: InstanceActionLog[];
  publishedRevision: Omit<StudioBlueprintRevision, 'blueprint'> | null;
  remoteDirty: boolean;
}

export interface AgentMetaSnapshot {
  pathname: string;
  editionPreset: string;
  branchName: string;
}

const STORAGE_KEY = 'shac.instance.studio.v2';
const EMPTY_STATE: InstanceStudioState = {
  activePovOverride: null,
  theme: null,
  vocabulary: {},
  navOverrides: {},
  routeSurfaces: {},
  classicRoutes: {},
  liveMutationsEnabled: false,
  actionLog: [],
  publishedRevision: null,
  remoteDirty: false,
};

const listeners = new Set<() => void>();
let state: InstanceStudioState = readPersisted();

function readPersisted(): InstanceStudioState {
  if (typeof localStorage === 'undefined') return EMPTY_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const p = JSON.parse(raw) as Partial<InstanceStudioState>;
    return {
      activePovOverride: p.activePovOverride ?? null,
      theme: p.theme ?? null,
      vocabulary: p.vocabulary ?? {},
      navOverrides: p.navOverrides ?? {},
      routeSurfaces: p.routeSurfaces ?? {},
      classicRoutes: p.classicRoutes ?? {},
      liveMutationsEnabled: Boolean(p.liveMutationsEnabled),
      actionLog: Array.isArray(p.actionLog) ? p.actionLog.slice(0, 20) : [],
      publishedRevision: p.publishedRevision ?? null,
      remoteDirty: Boolean(p.remoteDirty),
    };
  } catch {
    return EMPTY_STATE;
  }
}

function commit(next: InstanceStudioState) {
  state = next;
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* noop */ }
  }
  for (const fn of listeners) fn();
}

export function useInstanceStudio(): InstanceStudioState {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => state, () => EMPTY_STATE);
}

export function setActivePovOverride(pov: VerticalPovId | null) {
  commit({ ...state, activePovOverride: pov, theme: null, routeSurfaces: {}, remoteDirty: true });
}

export function setInstanceTheme(theme: ThemeSpec | null) { commit({ ...state, theme, remoteDirty: true }); }

export function setInstanceVocabulary(patch: Partial<Record<EditableVocabKey, string>>) {
  const nextVocab = { ...state.vocabulary, ...patch };
  for (const [k, v] of Object.entries(nextVocab)) {
    if (!v || !v.trim()) delete nextVocab[k as EditableVocabKey];
  }
  commit({ ...state, vocabulary: nextVocab, remoteDirty: true });
}

export function setNavItemOverride(href: string, patch: NavItemOverride) {
  const prev = state.navOverrides[href] ?? {};
  const merged: NavItemOverride = { ...prev, ...patch };
  if (merged.label !== undefined && !merged.label.trim()) delete merged.label;
  const next = { ...state.navOverrides };
  if (!merged.label && !merged.hidden) delete next[href];
  else next[href] = merged;
  commit({ ...state, navOverrides: next, remoteDirty: true });
}

export function clearNavOverrides() { commit({ ...state, navOverrides: {}, remoteDirty: true }); }

export function upsertRouteSurface(pathname: string, spec: Spec | null) {
  const next = { ...state.routeSurfaces };
  if (!spec) delete next[pathname];
  else next[pathname] = spec;
  const nextClassic = { ...state.classicRoutes };
  if (spec) delete nextClassic[pathname];
  commit({ ...state, routeSurfaces: next, classicRoutes: nextClassic, remoteDirty: true });
}

export function setClassicRouteMode(pathname: string, classic: boolean) {
  const nextClassic = { ...state.classicRoutes };
  if (!classic) delete nextClassic[pathname];
  else nextClassic[pathname] = true;
  commit({ ...state, classicRoutes: nextClassic, remoteDirty: true });
}

export function setLiveMutationsEnabled(liveMutationsEnabled: boolean) { commit({ ...state, liveMutationsEnabled }); }

export function recordInstanceAction(entry: InstanceActionLog) {
  commit({ ...state, actionLog: [entry, ...state.actionLog].slice(0, 20) });
}

export function clearInstanceActionLog() { commit({ ...state, actionLog: [] }); }

export function importPresentationBlueprint(patch: Partial<InstanceStudioState>) {
  commit({
    activePovOverride: patch.activePovOverride !== undefined ? patch.activePovOverride : state.activePovOverride,
    theme: patch.theme !== undefined ? patch.theme : state.theme,
    vocabulary: patch.vocabulary ?? state.vocabulary,
    navOverrides: patch.navOverrides ?? state.navOverrides,
    routeSurfaces: patch.routeSurfaces ?? state.routeSurfaces,
    classicRoutes: patch.classicRoutes ?? state.classicRoutes,
    liveMutationsEnabled: patch.liveMutationsEnabled ?? state.liveMutationsEnabled,
    actionLog: state.actionLog,
    publishedRevision: state.publishedRevision,
    remoteDirty: true,
  });
}

export function getInstanceStudioSnapshot(): InstanceStudioState { return state; }

export function hydrateTenantBlueprint(current: StudioBlueprintRevision | null, force = false) {
  const revMeta = current ? { version: current.version, revisionId: current.revisionId, publishedAt: current.publishedAt, publishedBy: current.publishedBy, ...(current.note ? { note: current.note } : {}) } : null;
  if (state.remoteDirty && !force) {
    commit({ ...state, publishedRevision: revMeta });
    return;
  }
  if (!current) {
    commit({ ...EMPTY_STATE, actionLog: state.actionLog, liveMutationsEnabled: state.liveMutationsEnabled, publishedRevision: null, remoteDirty: false });
    return;
  }
  const bp = current.blueprint;
  commit({
    ...state,
    activePovOverride: bp.activePovOverride ?? null,
    theme: bp.theme ?? null,
    vocabulary: bp.vocabulary ?? {},
    navOverrides: bp.navOverrides ?? {},
    routeSurfaces: (bp.routeSurfaces as Record<string, Spec>) ?? {},
    classicRoutes: bp.classicRoutes ?? {},
    publishedRevision: revMeta,
    remoteDirty: false,
  });
}

export function markBlueprintPublished(rev: StudioBlueprintRevision | null) {
  const revMeta = rev ? { version: rev.version, revisionId: rev.revisionId, publishedAt: rev.publishedAt, publishedBy: rev.publishedBy, ...(rev.note ? { note: rev.note } : {}) } : null;
  commit({ ...state, publishedRevision: revMeta, remoteDirty: false });
}

export function resetInstanceStudio() { commit({ ...EMPTY_STATE, publishedRevision: state.publishedRevision, remoteDirty: Boolean(state.publishedRevision) }); }

const MANAGED_CSS_KEYS = [
  '--background', '--foreground', '--card', '--card-foreground', '--popover', '--popover-foreground',
  '--primary', '--primary-foreground', '--secondary', '--secondary-foreground', '--muted', '--muted-foreground',
  '--accent', '--accent-foreground', '--border', '--input', '--ring', '--radius', '--font-sans', '--font-mono',
  '--sidebar', '--sidebar-foreground', '--sidebar-primary', '--sidebar-primary-foreground',
  '--sidebar-accent', '--sidebar-accent-foreground', '--sidebar-border',
  '--shac-a2ui-bg', '--shac-a2ui-surface', '--shac-a2ui-surface-elevated', '--shac-a2ui-border',
  '--shac-a2ui-text', '--shac-a2ui-text-muted', '--shac-a2ui-accent', '--shac-a2ui-accent-fg',
  '--shac-a2ui-radius', '--shac-a2ui-font-display', '--shac-a2ui-font-mono',
  '--shac-a2ui-control-h', '--shac-a2ui-pad', '--shac-a2ui-gap',
];

export function applyInstanceThemeToDocument(theme: ThemeSpec | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!theme) {
    for (const k of MANAGED_CSS_KEYS) root.style.removeProperty(k);
    root.style.removeProperty('color-scheme');
    root.removeAttribute('data-shac-pov-theme');
    root.classList.remove('dark');
    return;
  }
  root.setAttribute('data-shac-pov-theme', 'active');
  const vars = themeSpecToCssVars(theme) as Record<string, string>;
  for (const [k, v] of Object.entries(vars)) {
    if (k.startsWith('--')) root.style.setProperty(k, v);
  }
  root.style.setProperty('--sidebar', theme.surface);
  root.style.setProperty('--sidebar-foreground', theme.text);
  root.style.setProperty('--sidebar-primary', theme.accent);
  root.style.setProperty('--sidebar-primary-foreground', theme.accentFg);
  root.style.setProperty('--sidebar-accent', theme.surfaceElevated);
  root.style.setProperty('--sidebar-accent-foreground', theme.text);
  root.style.setProperty('--sidebar-border', theme.border);
  const dark = isDarkColor(theme.bg);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.classList.toggle('dark', dark);
}

export interface ShacStudioAgentBridge {
  getBlueprint: () => { meta: AgentMetaSnapshot; studio: InstanceStudioState };
  switchVerticalPov: (pov: VerticalPovId | null) => void;
  patchTheme: (patch: Partial<ThemeSpec>) => void;
  patchVocabulary: (patch: Partial<Record<EditableVocabKey, string>>) => void;
  patchNav: (href: string, patch: NavItemOverride) => void;
  setScreenSpec: (pathname: string, spec: Spec | null) => void;
  setClassicMode: (pathname: string, classic: boolean) => void;
  exportJson: () => string;
  importJson: (raw: string) => void;
  reset: () => void;
}

export function installAgentPresentationBridge(getMeta: () => AgentMetaSnapshot): () => void {
  const host = (typeof window !== 'undefined' ? window : globalThis) as unknown as { __SHAC_STUDIO_AGENT__?: ShacStudioAgentBridge };
  const bridge: ShacStudioAgentBridge = {
    getBlueprint: () => ({ meta: getMeta(), studio: state }),
    switchVerticalPov: setActivePovOverride,
    patchTheme: (patch) => { if (state.theme) setInstanceTheme({ ...state.theme, ...patch }); },
    patchVocabulary: setInstanceVocabulary,
    patchNav: setNavItemOverride,
    setScreenSpec: upsertRouteSurface,
    setClassicMode: setClassicRouteMode,
    exportJson: () => JSON.stringify({ meta: getMeta(), studio: state }, null, 2),
    importJson: (raw) => importPresentationBlueprint(JSON.parse(raw) as Partial<InstanceStudioState>),
    reset: resetInstanceStudio,
  };
  host.__SHAC_STUDIO_AGENT__ = bridge;
  return () => {
    delete host.__SHAC_STUDIO_AGENT__;
  };
}
