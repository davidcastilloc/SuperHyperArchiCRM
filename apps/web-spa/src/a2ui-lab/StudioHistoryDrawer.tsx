import { useState } from 'react';
import type { StudioBlueprintRevision } from '@shac/kernel';
import { History, RotateCcw, Upload } from 'lucide-react';
import type { InstanceStudioState } from './instance-studio-store';
import { getStudioCopy, type StudioLocale } from './studio-chrome-i18n';

export interface StudioHistoryDrawerProps {
  studio: InstanceStudioState;
  canPublish: boolean;
  defaultPresetLabel?: string;
  currentRevision?: StudioBlueprintRevision | null;
  isLoading?: boolean;
  history: StudioBlueprintRevision[];
  locale?: StudioLocale;
  onPublish: (note?: string) => Promise<void>;
  onRollback: (targetRevisionId: string | null, note?: string) => Promise<void>;
}

function formatIsoShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

/** Multi-tenant Studio publish, revision history, and rollback panel inside DevTools. */
export function StudioHistoryDrawer({
  studio,
  canPublish,
  defaultPresetLabel,
  currentRevision = null,
  isLoading = false,
  history,
  locale = 'es',
  onPublish,
  onRollback,
}: StudioHistoryDrawerProps) {
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const t = getStudioCopy(locale).history;

  async function handlePublish() {
    setPending(true);
    setFeedback(null);
    try {
      await onPublish(note);
      setNote('');
      setFeedback({ kind: 'ok', text: t.publishedSuccess });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : t.publishError });
    } finally {
      setPending(false);
    }
  }

  async function handleRollback(targetRevisionId: string | null, label: string) {
    setPending(true);
    setFeedback(null);
    try {
      await onRollback(targetRevisionId, label);
      setFeedback({
        kind: 'ok',
        text: targetRevisionId === null ? t.restoredFactory : `${t.restoredPrefix} (${label}).`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : t.restoreError });
    } finally {
      setPending(false);
    }
  }

  const rev = studio.publishedRevision ?? (currentRevision ? {
    version: currentRevision.version,
    revisionId: currentRevision.revisionId,
    publishedAt: currentRevision.publishedAt,
    publishedBy: currentRevision.publishedBy,
    ...(currentRevision.note ? { note: currentRevision.note } : {}),
  } : null);

  const statusHeading = rev
    ? `${t.publishedPrefix}${rev.version}`
    : isLoading
      ? t.loading
      : (defaultPresetLabel ? `${t.unpublishedDefaults} ${defaultPresetLabel})` : t.unpublishedGeneric);

  return (
    <div className="flex flex-col gap-2 text-[11px] text-zinc-300" data-slot="studio-history-drawer">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-zinc-100">{statusHeading}</span>
          {rev ? (
            <span className="text-zinc-500">
              · {rev.publishedBy} · {formatIsoShort(rev.publishedAt)}
              {rev.note ? ` · "${rev.note}"` : ''}
            </span>
          ) : null}
        </div>
        {studio.remoteDirty ? (
          <span className="rounded border border-amber-700/70 bg-amber-950/60 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
            {t.draftBadge}
          </span>
        ) : (
          <span className="rounded border border-emerald-800/70 bg-emerald-950/50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
            {t.syncedBadge}
          </span>
        )}
      </div>

      {canPublish ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t.notePlaceholder}
              className="min-w-48 flex-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-100 outline-none focus:border-zinc-600"
            />
            <button
              type="button"
              disabled={pending}
              onClick={() => void handlePublish()}
              className="inline-flex items-center gap-1 rounded bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Upload className="size-3" /> {t.publishOrg}
            </button>
            <button
              type="button"
              disabled={pending || (!rev && !studio.remoteDirty)}
              onClick={() => void handleRollback(null, t.restoreFactoryAction)}
              className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <RotateCcw className="size-3" /> {t.restoreFactory}
            </button>
          </div>

          {feedback ? (
            <p className={feedback.kind === 'err' ? 'text-red-400' : 'text-emerald-400'}>{feedback.text}</p>
          ) : null}

          <div className="flex flex-col gap-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              <History className="size-3" /> {t.historyHeading} ({history.length})
            </span>
            {history.length === 0 ? (
              <p className="text-zinc-500">{t.noHistory}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {history.map((item) => (
                  <div
                    key={item.revisionId}
                    className="flex items-center justify-between gap-2 rounded border border-zinc-800/80 bg-zinc-950/70 px-2 py-1"
                  >
                    <span className="truncate font-mono text-[10px] text-zinc-300">
                      v{item.version} · {item.publishedBy} · {formatIsoShort(item.publishedAt)}
                      {item.note ? ` · ${item.note}` : ''}
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void handleRollback(item.revisionId, `v${item.version}`)}
                      className="shrink-0 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {t.restore}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="rounded border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 text-zinc-400">
          {t.adminOnlyPrefix} <code className="text-zinc-200">iam.orgs.write</code> {t.adminOnlySuffix}
        </div>
      )}
    </div>
  );
}
