import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { PendingSyncRecord, PendingSyncSnapshot } from '../../lib/db.js';
import { formatResourceTypeLabel } from '../../lib/conflictDiff.js';
import { buildBeforeAfterRows, buildSideBySideRows, computeLineDiff } from '../../lib/syncDiff.js';

interface SyncDiffModalProps {
  item: PendingSyncRecord | null;
  afterSnapshot?: PendingSyncSnapshot;
  locationPath?: string;
  onClose: () => void;
}

export function SyncDiffPreview({ item, afterSnapshot, locationPath, onClose }: SyncDiffModalProps) {
  const [fullscreen, setFullscreen] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [viewMode, setViewMode] = useState<'side-by-side' | 'unified'>('side-by-side');

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  const rows = useMemo(() => {
    if (!item) return [];
    return buildBeforeAfterRows(item.resourceType, item.beforeSnapshot, afterSnapshot);
  }, [item, afterSnapshot]);

  if (!item) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 shadow-2xl overflow-hidden transition-all ${
          fullscreen ? 'w-[98vw] h-[95vh]' : 'w-full max-w-5xl max-h-[86vh]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-1.5 py-0.5 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 shrink-0">
                {formatResourceTypeLabel(item.resourceType)}
              </span>
              <h3 className="text-sm font-semibold truncate">{item.name}</h3>
            </div>
            {locationPath && (
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">{locationPath}</p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <div className="inline-flex rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('side-by-side')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  viewMode === 'side-by-side'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Side-by-Side
              </button>
              <button
                type="button"
                onClick={() => setViewMode('unified')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  viewMode === 'unified'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Unified
              </button>
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-300 cursor-pointer select-none px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900">
              <input
                type="checkbox"
                checked={onlyChanged}
                onChange={(e) => setOnlyChanged(e.target.checked)}
                className="h-3.5 w-3.5 accent-indigo-600"
              />
              <span>Changed lines only</span>
            </label>

            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? 'Exit Full View' : 'Full View'}
              className="p-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close diff preview"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {rows.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
              No field-level diff recorded for this item.
            </div>
          ) : (
            rows.map((row) => {
              const lineDiff = computeLineDiff(row.before, row.after);
              const changedCount = lineDiff.filter((l) => l.kind !== 'same').length;

              return (
                <div
                  key={row.field}
                  className="rounded-lg border border-slate-200 dark:border-zinc-800 overflow-hidden"
                >
                  <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100/80 dark:bg-zinc-800/70 border-b border-slate-200 dark:border-zinc-800 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-zinc-200">{row.field}</span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-zinc-400">
                      {changedCount} changed line(s)
                    </span>
                  </div>

                  {viewMode === 'side-by-side' ? (
                    <div className="font-mono text-[11.5px] leading-relaxed bg-white dark:bg-zinc-950/60 overflow-x-auto">
                      <div className="grid grid-cols-2 border-b border-slate-200 dark:border-zinc-800 text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 bg-slate-50/70 dark:bg-zinc-900/50">
                        <div className="px-3 py-1 border-r border-slate-200 dark:border-zinc-800">Before</div>
                        <div className="px-3 py-1">After</div>
                      </div>
                      {(() => {
                        const pairs = buildSideBySideRows(lineDiff);
                        const visiblePairs = onlyChanged ? pairs.filter((p) => p.changed) : pairs;
                        if (visiblePairs.length === 0) {
                          return <div className="px-3 py-2 text-slate-400 italic">No line differences.</div>;
                        }
                        return visiblePairs.map((pair, idx) => (
                          <div key={idx} className="grid grid-cols-2 border-b border-slate-100 dark:border-zinc-900/60 last:border-b-0">
                            <div
                              className={`grid grid-cols-[34px_16px_1fr] px-2 py-0.5 border-r border-slate-200 dark:border-zinc-800 whitespace-pre-wrap break-all ${
                                pair.left?.kind === 'removed'
                                  ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : !pair.left
                                    ? 'bg-slate-50/50 dark:bg-zinc-900/30 text-slate-400'
                                    : 'text-slate-600 dark:text-zinc-400'
                              }`}
                            >
                              <span className="text-[10px] text-slate-400 dark:text-zinc-600 select-none text-right pr-2">
                                {pair.left?.beforeLine ?? ''}
                              </span>
                              <span className="select-none font-bold text-center">
                                {pair.left?.kind === 'removed' ? '−' : ' '}
                              </span>
                              <span>{pair.left ? pair.left.text || ' ' : ''}</span>
                            </div>

                            <div
                              className={`grid grid-cols-[34px_16px_1fr] px-2 py-0.5 whitespace-pre-wrap break-all ${
                                pair.right?.kind === 'added'
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : !pair.right
                                    ? 'bg-slate-50/50 dark:bg-zinc-900/30 text-slate-400'
                                    : 'text-slate-600 dark:text-zinc-400'
                              }`}
                            >
                              <span className="text-[10px] text-slate-400 dark:text-zinc-600 select-none text-right pr-2">
                                {pair.right?.afterLine ?? ''}
                              </span>
                              <span className="select-none font-bold text-center">
                                {pair.right?.kind === 'added' ? '+' : ' '}
                              </span>
                              <span>{pair.right ? pair.right.text || ' ' : ''}</span>
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  ) : (
                    <div className="font-mono text-[11.5px] leading-relaxed overflow-x-auto bg-white dark:bg-zinc-950/60">
                      {(() => {
                        const visibleLines = onlyChanged ? lineDiff.filter((l) => l.kind !== 'same') : lineDiff;
                        if (visibleLines.length === 0) {
                          return <div className="px-3 py-2 text-slate-400 italic">No line differences.</div>;
                        }
                        return visibleLines.map((line, idx) => (
                          <div
                            key={idx}
                            className={`grid grid-cols-[38px_38px_18px_1fr] px-2 py-0.5 whitespace-pre-wrap break-all ${
                              line.kind === 'removed'
                                ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                : line.kind === 'added'
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : 'text-slate-600 dark:text-zinc-400'
                            }`}
                          >
                            <span className="text-[10px] text-slate-400 dark:text-zinc-600 select-none text-right pr-2">
                              {line.beforeLine ?? ''}
                            </span>
                            <span className="text-[10px] text-slate-400 dark:text-zinc-600 select-none text-right pr-2">
                              {line.afterLine ?? ''}
                            </span>
                            <span className="select-none font-bold text-center">
                              {line.kind === 'removed' ? '−' : line.kind === 'added' ? '+' : ' '}
                            </span>
                            <span>{line.text || ' '}</span>
                          </div>
                        ));
                      })()}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
