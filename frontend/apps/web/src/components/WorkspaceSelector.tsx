import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Trash2 } from 'lucide-react';
import type { Workspace } from '@api-space/shared';
import { ConfirmDialog } from './ConfirmDialog.js';
import { InlineSpinner } from './LoadingIndicators.js';

interface WorkspaceSelectorProps {
  workspaces: Workspace[];
  activeWorkspaceId: string;
  onSelect: (workspaceId: string) => void;
  onCreate: (name: string) => Promise<void> | void;
  onDelete: (workspaceId: string) => Promise<void> | void;
}

export function WorkspaceSelector({
  workspaces,
  activeWorkspaceId,
  onSelect,
  onCreate,
  onDelete,
}: WorkspaceSelectorProps) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Workspace | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      await onCreate(newName.trim());
      setNewName('');
      setAdding(false);
      setOpen(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative min-w-0">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="Active workspace"
          aria-expanded={open}
          style={{
            backgroundColor: 'var(--as-header-chip-bg)',
            borderColor: 'var(--as-header-chip-border)',
            color: 'var(--as-header-text)',
          }}
          className="flex items-center justify-between gap-1.5 sm:gap-2 max-w-[108px] sm:max-w-52 px-2 sm:px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
        >
          <span className="truncate">{activeWs?.name ?? 'Workspace'}</span>
          <span
            style={{
              backgroundColor: 'var(--as-header-chip-bg)',
              color: 'var(--as-header-muted)',
            }}
            className="hidden sm:inline-block px-1 py-0.2 rounded text-[9px] font-mono uppercase shrink-0"
          >
            {activeWs?.kind === 'personal' ? 'Personal' : 'Org'}
          </span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
        </button>

        {open && (
          <div className="absolute left-0 mt-1.5 z-50 w-64 rounded-lg border shadow-xl overflow-hidden bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-zinc-100">
            <div className="max-h-64 overflow-y-auto p-1 text-xs space-y-0.5">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                return (
                  <div
                    key={ws.id}
                    className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded ${isActive
                        ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 font-medium'
                        : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800'
                      }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(ws.id);
                        setOpen(false);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      {isActive ? (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <span className="w-3.5 shrink-0" />
                      )}
                      <span className="truncate flex-1">{ws.name}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-mono uppercase shrink-0 ${ws.kind === 'personal'
                            ? 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'
                            : 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                          }`}
                      >
                        {ws.kind === 'personal' ? 'Personal' : 'Org'}
                      </span>
                    </button>

                    {workspaces.length > 1 && ws.kind !== 'personal' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(false);
                          setPendingDelete(ws);
                        }}
                        aria-label={`Delete workspace ${ws.name}`}
                        title="Delete workspace"
                        className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-500 transition-opacity"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="p-2 border-t border-slate-200 dark:border-zinc-800">
              {adding ? (
                <form onSubmit={handleCreate} className="flex gap-1.5">
                  <input
                    autoFocus
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
                    placeholder="Organization name"
                    className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={creating || !newName.trim()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {creating && <InlineSpinner className="w-3 h-3" />}
                    {creating ? 'Creating...' : 'Add'}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Organization
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Workspace"
        message={`Are you sure you want to delete "${pendingDelete?.name}"? All collections, requests, environments, and history inside this workspace will be permanently removed.`}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) onDelete(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </>
  );
}
