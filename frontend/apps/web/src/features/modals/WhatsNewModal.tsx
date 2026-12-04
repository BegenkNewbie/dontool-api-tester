import { useState } from 'react';
import { Bug, CheckCircle2, History, RefreshCw, Wrench } from 'lucide-react';
import { Modal } from '../../components/Modal.js';
import type { ReleaseNoteEntry, VersionManifest } from '../../hooks/useVersionCheck.js';

interface WhatsNewModalProps {
  open: boolean;
  onClose: () => void;
  manifest: VersionManifest | null;
  currentVersion: string;
  currentBuildId: string;
  updateAvailable: boolean;
  onReload: () => void;
}

function ReleaseSections({ entry }: { entry: ReleaseNoteEntry }) {
  const whatsNew = entry.whatsNew ?? [];
  const changes = entry.changes ?? [];
  const bugFixes = entry.bugFixes ?? [];

  return (
    <div className="space-y-3 text-xs">
      {whatsNew.length > 0 && (
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
            <CheckCircle2 className="w-3.5 h-3.5" />
            What&apos;s New
          </div>
          <ul className="space-y-1 pl-5 list-disc text-slate-700 dark:text-zinc-300">
            {whatsNew.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {changes.length > 0 && (
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
            <Wrench className="w-3.5 h-3.5" />
            What&apos;s Changed
          </div>
          <ul className="space-y-1 pl-5 list-disc text-slate-700 dark:text-zinc-300">
            {changes.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {bugFixes.length > 0 && (
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
            <Bug className="w-3.5 h-3.5" />
            Bug Fixes
          </div>
          <ul className="space-y-1 pl-5 list-disc text-slate-700 dark:text-zinc-300">
            {bugFixes.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function WhatsNewModal({
  open,
  onClose,
  manifest,
  currentVersion,
  currentBuildId,
  updateAvailable,
  onReload,
}: WhatsNewModalProps) {
  const [showHistory, setShowHistory] = useState(false);

  if (!open) return null;

  const history = manifest?.history ?? [];
  const activeVersion = manifest?.version ?? currentVersion;
  const activeBuild = manifest?.buildId ?? currentBuildId;

  return (
    <Modal
      open
      onClose={onClose}
      title={`Release Notes · v${activeVersion}`}
      subtitle={`Build ${activeBuild}${updateAvailable ? ' · New version available on server' : ''}`}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        {manifest ? (
          <div className="max-h-80 overflow-y-auto pr-1 space-y-4">
            <ReleaseSections entry={manifest} />

            {showHistory && history.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Previous Releases
                </div>
                {history.map((h) => (
                  <div
                    key={h.buildId}
                    className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200">
                      <span>v{h.version}</span>
                      <span className="font-mono text-[10px] text-slate-400">{h.buildId}</span>
                    </div>
                    <ReleaseSections entry={h} />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Running Dontool - API v{currentVersion} ({currentBuildId}).
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
          {history.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400"
            >
              <History className="w-3.5 h-3.5" />
              {showHistory ? 'Hide History' : `Release History (${history.length})`}
            </button>
          ) : (
            <span className="text-[11px] font-mono text-slate-400">v{currentVersion}</span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Close
            </button>
            {updateAvailable && (
              <button
                type="button"
                onClick={onReload}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reload Now
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
