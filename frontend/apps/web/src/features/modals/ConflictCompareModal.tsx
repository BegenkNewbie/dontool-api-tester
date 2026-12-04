import { useState } from 'react';
import { Code2, SkipForward } from 'lucide-react';
import { InlineSpinner } from '../../components/LoadingIndicators.js';
import { Modal } from '../../components/Modal.js';
import { formatResourceTypeLabel, type ConflictItemDetail } from '../../lib/conflictDiff.js';

export type { ConflictItemDetail };

interface ConflictCompareModalProps {
  conflict: ConflictItemDetail | null;
  onClose: () => void;
  onResolve: (syncId: string, resolution: 'keep-local' | 'take-server' | 'skip') => void | Promise<void>;
}

export function ConflictCompareModal({
  conflict,
  onClose,
  onResolve,
}: ConflictCompareModalProps) {
  const [showRawJson, setShowRawJson] = useState(false);
  const [resolving, setResolving] = useState<'keep-local' | 'take-server' | 'skip' | null>(null);

  if (!conflict) return null;

  const handleAction = async (resolution: 'keep-local' | 'take-server' | 'skip') => {
    if (resolving) return;
    setResolving(resolution);
    try {
      await onResolve(conflict.syncId, resolution);
    } finally {
      setResolving(null);
    }
  };

  const typeLabel = formatResourceTypeLabel(conflict.resourceType);

  return (
    <Modal
      open={Boolean(conflict)}
      onClose={onClose}
      title={`Resolve Conflict · ${typeLabel}: ${conflict.name}`}
      subtitle={`${conflict.locationPath} · Local v${conflict.localVersion} vs Server v${conflict.serverVersion} (synced by ${conflict.serverUpdatedBy} at ${new Date(conflict.serverUpdatedAt).toLocaleTimeString()})`}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Changed sections summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="font-medium text-slate-600 dark:text-zinc-300">
              Changed parts ({conflict.changes.length}):
            </span>
            {conflict.changes.map((c) => (
              <span
                key={c.section}
                className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium text-[11px]"
              >
                {c.section}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowRawJson((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 text-[11px] text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 shrink-0"
          >
            <Code2 className="w-3 h-3" />
            {showRawJson ? 'Field View' : 'Raw JSON'}
          </button>
        </div>

        {showRawJson ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex flex-col border border-indigo-200 dark:border-indigo-900/60 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-indigo-50/70 dark:bg-indigo-950/40 border-b border-indigo-200 dark:border-indigo-900/60 flex items-center justify-between text-xs">
                <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                  Your Local Draft (v{conflict.localVersion})
                </span>
                <span className="text-[11px] text-indigo-600 dark:text-indigo-400">Local</span>
              </div>
              <pre className="p-3 text-[11px] font-mono text-slate-800 dark:text-zinc-200 bg-white dark:bg-zinc-950 overflow-auto max-h-72 whitespace-pre-wrap break-words">
                {conflict.localRawJson}
              </pre>
            </div>

            <div className="flex flex-col border border-amber-200 dark:border-amber-900/60 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-amber-50/70 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/60 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-900 dark:text-amber-200 truncate">
                  Server (v{conflict.serverVersion}) · {conflict.serverUpdatedBy}
                </span>
                <span className="text-[10px] font-mono text-amber-700 dark:text-amber-400 shrink-0">
                  {new Date(conflict.serverUpdatedAt).toLocaleTimeString()}
                </span>
              </div>
              <pre className="p-3 text-[11px] font-mono text-slate-800 dark:text-zinc-200 bg-white dark:bg-zinc-950 overflow-auto max-h-72 whitespace-pre-wrap break-words">
                {conflict.serverRawJson}
              </pre>
            </div>
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto space-y-3 pr-0.5">
            {conflict.changes.map((diff) => (
              <div
                key={diff.section}
                className="border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden"
              >
                <div className="flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-zinc-900/80 border-b border-slate-200 dark:border-zinc-800 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-zinc-100">{diff.section}</span>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">{diff.summary}</span>
                </div>

                {diff.rows && diff.rows.length > 0 ? (
                  <div className="divide-y divide-slate-200 dark:divide-zinc-800 text-xs">
                    {diff.rows.map((row) => (
                      <div key={row.key} className="grid grid-cols-1 md:grid-cols-12 gap-2 px-3 py-2 items-start">
                        <div className="md:col-span-4 flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 ${
                              row.status === 'added'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : row.status === 'removed'
                                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {row.status === 'added'
                              ? 'Server +'
                              : row.status === 'removed'
                                ? 'Local +'
                                : 'Modified'}
                          </span>
                          <span className="font-mono font-medium text-slate-800 dark:text-zinc-200 truncate">
                            {row.key}
                          </span>
                        </div>
                        <div className="md:col-span-4 px-2 py-1 rounded bg-indigo-50/60 dark:bg-indigo-950/30 font-mono text-[11px] text-indigo-900 dark:text-indigo-200 break-all">
                          <div className="text-[9px] uppercase text-indigo-500 mb-0.5">Local</div>
                          {row.localVal ?? <span className="italic opacity-60">(not present)</span>}
                        </div>
                        <div className="md:col-span-4 px-2 py-1 rounded bg-amber-50/60 dark:bg-amber-950/30 font-mono text-[11px] text-amber-900 dark:text-amber-200 break-all">
                          <div className="text-[9px] uppercase text-amber-500 mb-0.5">Server</div>
                          {row.serverVal ?? <span className="italic opacity-60">(not present)</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-zinc-800 text-xs">
                    <div className="p-3 bg-indigo-50/30 dark:bg-indigo-950/20">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1">
                        Your Local Draft (v{conflict.localVersion})
                      </div>
                      <div className="font-mono text-[11px] text-slate-800 dark:text-zinc-200 whitespace-pre-wrap break-words">
                        {diff.localValue}
                      </div>
                    </div>
                    <div className="p-3 bg-amber-50/30 dark:bg-amber-950/20">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">
                        Server (v{conflict.serverVersion} · {conflict.serverUpdatedBy})
                      </div>
                      <div className="font-mono text-[11px] text-slate-800 dark:text-zinc-200 whitespace-pre-wrap break-words">
                        {diff.serverValue}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
          <button
            type="button"
            disabled={resolving !== null}
            onClick={() => handleAction('skip')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50"
          >
            {resolving === 'skip' ? <InlineSpinner className="w-3.5 h-3.5" /> : <SkipForward className="w-3.5 h-3.5" />}
            {resolving === 'skip' ? 'Skipping...' : 'Skip (Keep Local Pending)'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={resolving !== null}
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={resolving !== null}
              onClick={() => handleAction('take-server')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50"
            >
              {resolving === 'take-server' && <InlineSpinner className="w-3.5 h-3.5" />}
              {resolving === 'take-server' ? 'Taking Server...' : `Take Server (${conflict.serverUpdatedBy})`}
            </button>
            <button
              type="button"
              disabled={resolving !== null}
              onClick={() => handleAction('keep-local')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
            >
              {resolving === 'keep-local' && <InlineSpinner className="w-3.5 h-3.5" />}
              {resolving === 'keep-local' ? 'Pushing Local...' : 'Keep Mine (Push Local)'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
