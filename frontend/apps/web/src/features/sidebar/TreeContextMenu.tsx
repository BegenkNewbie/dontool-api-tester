import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Download, FilePlus, FolderInput, FolderPlus, Pencil, Trash2 } from 'lucide-react';

export interface TreeMenuTarget {
  kind: 'collection' | 'folder' | 'request';
  id: string;
  collectionId: string;
  name: string;
  x: number;
  y: number;
}

interface TreeContextMenuProps {
  target: TreeMenuTarget | null;
  onClose: () => void;
  onNewRequest: () => void;
  onNewSubCollection: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onMoveTo: () => void;
  onDelete: () => void;
}

export function TreeContextMenu({
  target,
  onClose,
  onNewRequest,
  onNewSubCollection,
  onRename,
  onDuplicate,
  onExport,
  onMoveTo,
  onDelete,
}: TreeContextMenuProps) {
  useEffect(() => {
    if (!target) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleClick = () => onClose();
    window.addEventListener('keydown', handleKey);
    window.addEventListener('click', handleClick);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('click', handleClick);
    };
  }, [target, onClose]);

  if (!target) return null;

  const left = Math.min(target.x, window.innerWidth - 190);
  const top = Math.min(target.y, window.innerHeight - 250);

  return createPortal(
    <div
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-44 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-xl py-1 text-xs"
    >
      {target.kind !== 'request' && (
        <>
          <button
            type="button"
            onClick={() => {
              onClose();
              onNewRequest();
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <FilePlus className="w-3.5 h-3.5 text-slate-400" />
            New Request
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onNewSubCollection();
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <FolderPlus className="w-3.5 h-3.5 text-slate-400" />
            New Sub-collection
          </button>
          <div className="my-1 border-t border-slate-200 dark:border-zinc-800" />
        </>
      )}

      <button
        type="button"
        onClick={() => {
          onClose();
          onRename();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
      >
        <Pencil className="w-3.5 h-3.5 text-slate-400" />
        Rename
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onDuplicate();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
      >
        <Copy className="w-3.5 h-3.5 text-slate-400" />
        Duplicate
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onExport();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
      >
        <Download className="w-3.5 h-3.5 text-slate-400" />
        Export JSON
      </button>

      {target.kind !== 'collection' && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onMoveTo();
          }}
          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
        >
          <FolderInput className="w-3.5 h-3.5 text-slate-400" />
          Move to...
        </button>
      )}

      <div className="my-1 border-t border-slate-200 dark:border-zinc-800" />

      <button
        type="button"
        onClick={() => {
          onClose();
          onDelete();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
      >
        <Trash2 className="w-3.5 h-3.5" />
        Delete
      </button>
    </div>,
    document.body,
  );
}
