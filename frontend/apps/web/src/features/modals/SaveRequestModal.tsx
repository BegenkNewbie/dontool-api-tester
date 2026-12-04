import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FolderInput, X } from 'lucide-react';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface SaveRequestModalProps {
  open: boolean;
  initialName: string;
  onClose: () => void;
  onSave: (collectionId: string, folderId: string | null) => Promise<void>;
}

export function SaveRequestModal({ open, initialName, onClose, onSave }: SaveRequestModalProps) {
  const collections = useWorkspaceStore((s) => s.collections);
  const folders = useWorkspaceStore((s) => s.folders);
  const updateActiveTabDraft = useWorkspaceStore((s) => s.updateActiveTabDraft);

  const [name, setName] = useState(initialName);
  const [targetCollectionId, setTargetCollectionId] = useState<string>('');
  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setTargetCollectionId(collections[0]?.id ?? '');
    setTargetFolderId('');
  }, [open, initialName, collections]);

  const collectionFolders = useMemo(
    () => folders.filter((f) => f.collectionId === targetCollectionId),
    [folders, targetCollectionId],
  );

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCollectionId) return;
    setSaving(true);
    try {
      if (name.trim() && name.trim() !== initialName) {
        updateActiveTabDraft({ name: name.trim() });
      }
      await onSave(targetCollectionId, targetFolderId || null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <FolderInput className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Save Request to Collection
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save request dialog"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs">
          <div className="space-y-1">
            <label className="block font-medium text-slate-700 dark:text-zinc-300">
              Request Name
            </label>
            <input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Get User Profile"
              className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-medium text-slate-700 dark:text-zinc-300">
              Collection
            </label>
            <select
              value={targetCollectionId}
              onChange={(e) => {
                setTargetCollectionId(e.target.value);
                setTargetFolderId('');
              }}
              className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            >
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {collectionFolders.length > 0 && (
            <div className="space-y-1">
              <label className="block font-medium text-slate-700 dark:text-zinc-300">
                Sub-collection (Optional)
              </label>
              <select
                value={targetFolderId}
                onChange={(e) => setTargetFolderId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="">Collection Root</option>
                {collectionFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!targetCollectionId || saving}
              className="px-3.5 py-1.5 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-40"
            >
              {saving ? 'Saving...' : 'Save Request'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
