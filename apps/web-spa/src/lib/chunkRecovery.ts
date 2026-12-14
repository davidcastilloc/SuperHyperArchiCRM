import { lazy, type ComponentType } from 'react';
import { isDynamicImportError } from '@shac/ui';

const CHUNK_RELOAD_STORAGE_KEY = 'shac:chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export interface ChunkReloadOptions {
  readonly nowMs?: number;
  readonly online?: boolean;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  readonly reload?: () => void;
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Triggers at most one reload within the cooldown window when online after a stale chunk error. */
export function attemptOneShotChunkReload(options: ChunkReloadOptions = {}): boolean {
  const online =
    options.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  if (!online) return false;

  const nowMs = options.nowMs ?? Date.now();
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  try {
    const rawLast = storage?.getItem(CHUNK_RELOAD_STORAGE_KEY);
    if (rawLast) {
      const lastAt = Number(rawLast);
      if (Number.isFinite(lastAt) && nowMs - lastAt >= 0 && nowMs - lastAt < CHUNK_RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    storage?.setItem(CHUNK_RELOAD_STORAGE_KEY, String(nowMs));
  } catch {
    // Ignore storage access restriction errors and still allow recovery reload.
  }

  const doReload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') window.location.reload();
    });
  doReload();
  return true;
}

/** Wraps React.lazy to reload once automatically when a deployed chunk hash disappears. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithChunkRecovery<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    loader().catch((err: unknown) => {
      if (isDynamicImportError(err) && attemptOneShotChunkReload()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }),
  );
}

/** Registers a global Vite preloadError listener to recover stale HTML tabs transparently. */
export function installVitePreloadErrorRecovery(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onPreloadError = (event: Event) => {
    if (attemptOneShotChunkReload()) {
      event.preventDefault();
    }
  };
  window.addEventListener('vite:preloadError', onPreloadError);
  return () => window.removeEventListener('vite:preloadError', onPreloadError);
}
