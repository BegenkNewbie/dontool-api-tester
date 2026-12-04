import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Folder as FolderIcon, FolderInput, Search } from 'lucide-react';
import type { Folder } from '@api-space/shared';
import { Modal } from '../../components/Modal.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface MoveToModalProps {
  open: boolean;
  folderIds: string[];
  requestIds: string[];
  onClose: () => void;
  onMoved?: () => void;
}

export function MoveToModal({
  open,
  folderIds,
  requestIds,
  onClose,
  onMoved,
}: MoveToModalProps) {
  if (!open) return null;
  return (
    <MoveToModalContent
      open={open}
      folderIds={folderIds}
      requestIds={requestIds}
      onClose={onClose}
      onMoved={onMoved}
    />
  );
}

function MoveToModalContent({
  open,
  folderIds,
  requestIds,
  onClose,
  onMoved,
}: MoveToModalProps) {
  const collections = useWorkspaceStore((s) => s.collections);
  const folders = useWorkspaceStore((s) => s.folders);
  const moveTreeItems = useWorkspaceStore((s) => s.moveTreeItems);

  const [query, setQuery] = useState('');
  const [expandedCols, setExpandedCols] = useState<Record<string, boolean>>({});
  const [selectedDest, setSelectedDest] = useState<{
    collectionId: string;
    folderId: string | null;
    label: string;
  } | null>(null);

  // Exclude moved folders and their descendants from valid destinations
  const blockedFolderIds = useMemo(() => {
    const blocked = new Set(folderIds);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && blocked.has(f.parentId) && !blocked.has(f.id)) {
          blocked.add(f.id);
          added = true;
        }
      }
    }
    return blocked;
  }, [folders, folderIds]);

  const sortedCols = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...collections]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .filter((c) => {
        if (!q) return true;
        if (c.name.toLowerCase().includes(q)) return true;
        return folders.some(
          (f) => f.collectionId === c.id && !blockedFolderIds.has(f.id) && f.name.toLowerCase().includes(q),
        );
      });
  }, [collections, folders, query, blockedFolderIds]);

  const renderSubFolders = (collectionId: string, parentId: string | null, colName: string, depth: number) => {
    if (depth > 15) return null;
    const children: Folder[] = folders
      .filter((f) => f.collectionId === collectionId && f.parentId === parentId && !blockedFolderIds.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    if (children.length === 0) return null;

    return (
      <div className="pl-4 space-y-0.5">
        {children.map((fld) => {
          const isSelected =
            selectedDest?.collectionId === collectionId && selectedDest.folderId === fld.id;
          return (
            <div key={fld.id}>
              <button
                type="button"
                onClick={() =>
                  setSelectedDest({
                    collectionId,
                    folderId: fld.id,
                    label: `${colName} / ${fld.name}`,
                  })
                }
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left text-xs ${
                  isSelected
                    ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 font-medium'
                    : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800/60'
                }`}
              >
                <FolderIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{fld.name}</span>
              </button>
              {renderSubFolders(collectionId, fld.id, `${colName} / ${fld.name}`, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  const handleConfirm = async () => {
    if (!selectedDest) return;
    const ok = await moveTreeItems({
      folderIds,
      requestIds,
      targetCollectionId: selectedDest.collectionId,
      targetParentFolderId: selectedDest.folderId,
    });
    if (ok) {
      onMoved?.();
      onClose();
    }
  };

  const totalCount = folderIds.length + requestIds.length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Move ${totalCount} Item(s)`}
      subtitle="Select a destination collection or sub-collection."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter destination collections..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg p-1.5 space-y-0.5">
          {sortedCols.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
              No matching collections.
            </div>
          ) : (
            sortedCols.map((col) => {
              const isExpanded = expandedCols[col.id] ?? Boolean(query.trim());
              const isSelected =
                selectedDest?.collectionId === col.id && selectedDest.folderId === null;
              return (
                <div key={col.id} className="space-y-0.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setExpandedCols((p) => ({ ...p, [col.id]: !isExpanded }))}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                      aria-label={`Expand ${col.name}`}
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDest({
                          collectionId: col.id,
                          folderId: null,
                          label: col.name,
                        })
                      }
                      className={`flex-1 flex items-center gap-2 px-2 py-1 rounded text-left text-xs font-medium ${
                        isSelected
                          ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200'
                          : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800/60'
                      }`}
                    >
                      <span className="truncate">{col.name}</span>
                    </button>
                  </div>
                  {isExpanded && renderSubFolders(col.id, null, col.name, 0)}
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
            {selectedDest ? `Destination: ${selectedDest.label}` : 'Pick a destination'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedDest}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40"
            >
              <FolderInput className="w-3.5 h-3.5" />
              Move Here
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
