import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  MoreHorizontal,
  Plus,
  Search,
} from 'lucide-react';
import type { Folder, SavedRequest } from '@api-space/shared';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';
import { METHOD_TEXT_CLASSES } from '../../lib/methodColors.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { buildSelectiveExport, downloadNativeJsonFile } from '../../lib/selectiveExport.js';
import { MoveToModal } from '../modals/MoveToModal.js';
import { TreeContextMenu, type TreeMenuTarget } from './TreeContextMenu.js';

interface SidebarPanelProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  onOpenEnvironments: () => void;
}

export function SidebarPanel({
  searchInputRef,
  onOpenEnvironments,
}: SidebarPanelProps) {
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const collections = useWorkspaceStore((s) => s.collections);
  const folders = useWorkspaceStore((s) => s.folders);
  const requests = useWorkspaceStore((s) => s.requests);
  const history = useWorkspaceStore((s) => s.history);
  const activeRequestId = useWorkspaceStore(
    (s) => s.tabs.find((t) => t.tabId === s.activeTabId)?.requestId ?? null,
  );
  const searchQuery = useWorkspaceStore((s) => s.searchQuery);
  const setSearchQuery = useWorkspaceStore((s) => s.setSearchQuery);
  const openRequestTab = useWorkspaceStore((s) => s.openRequestTab);
  const createCollection = useWorkspaceStore((s) => s.createCollection);
  const renameCollection = useWorkspaceStore((s) => s.renameCollection);
  const duplicateCollection = useWorkspaceStore((s) => s.duplicateCollection);
  const deleteCollection = useWorkspaceStore((s) => s.deleteCollection);
  const createFolder = useWorkspaceStore((s) => s.createFolder);
  const renameFolder = useWorkspaceStore((s) => s.renameFolder);
  const duplicateFolder = useWorkspaceStore((s) => s.duplicateFolder);
  const deleteFolder = useWorkspaceStore((s) => s.deleteFolder);
  const createRequest = useWorkspaceStore((s) => s.createRequest);
  const renameRequest = useWorkspaceStore((s) => s.renameRequest);
  const duplicateRequest = useWorkspaceStore((s) => s.duplicateRequest);
  const deleteRequest = useWorkspaceStore((s) => s.deleteRequest);
  const bulkDeleteTreeItems = useWorkspaceStore((s) => s.bulkDeleteTreeItems);
  const moveTreeItems = useWorkspaceStore((s) => s.moveTreeItems);
  const reorderCollections = useWorkspaceStore((s) => s.reorderCollections);
  const draftRequestIds = useWorkspaceStore((s) => s.draftRequestIds);
  const sidebarPosition = useWorkspaceStore((s) => s.sidebarPosition);
  const clearHistory = useWorkspaceStore((s) => s.clearHistory);

  const [section, setSection] = useState<'collections' | 'history'>('collections');
  const [sortBy, setSortBy] = useState<'az' | 'za' | 'order'>('az');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedCols, setSelectedCols] = useState<Record<string, boolean>>({});
  const [selectedFolders, setSelectedFolders] = useState<Record<string, boolean>>({});
  const [selectedReqs, setSelectedReqs] = useState<Record<string, boolean>>({});
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [moveModalTarget, setMoveModalTarget] = useState<{ folderIds: string[]; requestIds: string[] } | null>(null);
  const [expandedCols, setExpandedCols] = useState<Record<string, boolean>>({});
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [focusedNode, setFocusedNode] = useState<{ kind: 'collection' | 'folder' | 'request'; id: string } | null>(null);
  const [activeNode, setActiveNode] = useState<{ kind: 'collection' | 'folder'; id: string } | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const treeContainerRef = useRef<HTMLDivElement | null>(null);

  const scrollTreeNodeToTop = (kind: 'collection' | 'folder', id: string, depth = 0) => {
    requestAnimationFrame(() => {
      const container = treeContainerRef.current;
      const target = container?.querySelector<HTMLElement>(`[data-tree-node="${kind}:${id}"]`);
      if (!container || !target) return;
      const stickyOffset = kind === 'collection' ? 0 : (depth + 1) * 28;
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      const nextTop = container.scrollTop + (tRect.top - cRect.top) - stickyOffset;
      container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
    });
  };
  const [newColName, setNewColName] = useState('');
  const [addingCol, setAddingCol] = useState(false);

  const [menuTarget, setMenuTarget] = useState<TreeMenuTarget | null>(null);
  const [editing, setEditing] = useState<{ kind: 'collection' | 'folder' | 'request'; id: string; value: string } | null>(null);
  const [creatingSub, setCreatingSub] = useState<{ collectionId: string; parentId: string | null; value: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TreeMenuTarget | null>(null);
  const [dragItem, setDragItem] = useState<{ kind: 'collection' | 'folder' | 'request'; id: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ kind: 'collection' | 'folder'; id: string } | null>(null);

  useEffect(() => {
    setSelectMode(false);
    setSelectedCols({});
    setSelectedFolders({});
    setSelectedReqs({});
    setExpandedCols({});
    setExpandedFolders({});
    setFocusedNode(null);
    setActiveNode(null);
    setEditing(null);
    setCreatingSub(null);
    setPendingDelete(null);
    setConfirmBulkDelete(false);
    setMoveModalTarget(null);
    setMenuTarget(null);
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!focusedNode || searchQuery.trim() !== '') return;
    let timerId: number | undefined;
    const rafId = requestAnimationFrame(() => {
      const target = treeContainerRef.current?.querySelector<HTMLElement>(
        `[data-tree-node="${focusedNode.kind}:${focusedNode.id}"]`,
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      timerId = window.setTimeout(() => setFocusedNode(null), 1800);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [focusedNode, searchQuery]);

  const handleExpandAll = () => {
    const nextCols: Record<string, boolean> = {};
    for (const c of collections) nextCols[c.id] = true;
    const nextFolders: Record<string, boolean> = {};
    for (const f of folders) nextFolders[f.id] = true;
    setExpandedCols(nextCols);
    setExpandedFolders(nextFolders);
    setSection('collections');
  };

  const handleCollapseAll = () => {
    const nextCols: Record<string, boolean> = {};
    for (const c of collections) nextCols[c.id] = false;
    const nextFolders: Record<string, boolean> = {};
    for (const f of folders) nextFolders[f.id] = false;
    setExpandedCols(nextCols);
    setExpandedFolders(nextFolders);
    setSection('collections');
  };

  const canDropOn = (targetKind: 'collection' | 'folder', targetId: string): boolean => {
    if (!dragItem) return false;
    if (dragItem.kind === 'collection') return targetKind === 'collection' && dragItem.id !== targetId;
    if (dragItem.kind === 'folder') return !(targetKind === 'folder' && dragItem.id === targetId);
    return true;
  };

  const handleTreeDrop = async (targetKind: 'collection' | 'folder', targetId: string, targetCollectionId: string) => {
    const dragged = dragItem;
    setDragItem(null);
    setDropTarget(null);
    if (!dragged || !canDropOn(targetKind, targetId)) return;

    if (dragged.kind === 'collection' && targetKind === 'collection') {
      setSortBy('order');
      await reorderCollections(dragged.id, targetId);
      return;
    }

    const ok = await moveTreeItems({
      folderIds: dragged.kind === 'folder' ? [dragged.id] : [],
      requestIds: dragged.kind === 'request' ? [dragged.id] : [],
      targetCollectionId,
      targetParentFolderId: targetKind === 'folder' ? targetId : null,
    });

    if (ok) {
      setExpandedCols((p) => ({ ...p, [targetCollectionId]: true }));
      if (targetKind === 'folder') {
        setExpandedFolders((p) => ({ ...p, [targetId]: true }));
      }
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const autoExpandSmallWorkspace = collections.length <= 2 && requests.length <= 40;

  const sortNamed = <T extends { name: string; sortKey: number }>(items: T[]): T[] => {
    if (sortBy === 'order') return items;
    return [...items].sort((a, b) =>
      sortBy === 'az'
        ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        : b.name.localeCompare(a.name, undefined, { sensitivity: 'base' }),
    );
  };

  const sortedCollections = useMemo(() => sortNamed(collections), [collections, sortBy]);

  const { foldersByParent, requestsByParent } = useMemo(() => {
    const fMap = new Map<string, Folder[]>();
    for (const f of folders) {
      const k = `${f.collectionId}:${f.parentId ?? '__root__'}`;
      const list = fMap.get(k);
      if (list) list.push(f);
      else fMap.set(k, [f]);
    }
    const rMap = new Map<string, SavedRequest[]>();
    for (const r of requests) {
      const k = `${r.collectionId}:${r.folderId ?? '__root__'}`;
      const list = rMap.get(k);
      if (list) list.push(r);
      else rMap.set(k, [r]);
    }
    return { foldersByParent: fMap, requestsByParent: rMap };
  }, [folders, requests]);

  const { collectionById, folderById } = useMemo(() => {
    const cMap = new Map(collections.map((c) => [c.id, c]));
    const fMap = new Map(folders.map((f) => [f.id, f]));
    return { collectionById: cMap, folderById: fMap };
  }, [collections, folders]);

  const getPathBreadcrumb = (collectionId: string, folderId: string | null): string => {
    const colName = collectionById.get(collectionId)?.name ?? 'Collection';
    const parts: string[] = [];
    let curId = folderId;
    let guard = 0;
    while (curId && guard < 16) {
      const f = folderById.get(curId);
      if (!f) break;
      parts.unshift(f.name);
      curId = f.parentId;
      guard += 1;
    }
    return parts.length > 0 ? `${colName} / ${parts.join(' / ')}` : colName;
  };

  const searchResults = useMemo(() => {
    if (!q) return null;
    const matchedCols = collections
      .filter((c) => c.name.toLowerCase().includes(q))
      .slice(0, 30);
    const matchedFolders = folders
      .filter((f) => f.name.toLowerCase().includes(q))
      .slice(0, 40);
    const matchedReqs: SavedRequest[] = [];
    for (const r of requests) {
      if (
        r.name.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q) ||
        r.template.url.toLowerCase().includes(q)
      ) {
        matchedReqs.push(r);
        if (matchedReqs.length >= 100) break;
      }
    }
    return { matchedCols, matchedFolders, matchedReqs };
  }, [q, collections, folders, requests]);

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    const created = await createCollection(newColName);
    setExpandedCols((p) => ({ ...p, [created.id]: true }));
    setNewColName('');
    setAddingCol(false);
  };

  const commitRename = async () => {
    if (!editing) return;
    const { kind, id, value } = editing;
    setEditing(null);
    if (!value.trim()) return;
    if (kind === 'collection') await renameCollection(id, value);
    else if (kind === 'folder') await renameFolder(id, value);
    else await renameRequest(id, value);
  };

  const commitSubCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingSub || !creatingSub.value.trim()) {
      setCreatingSub(null);
      return;
    }
    const created = await createFolder(creatingSub.collectionId, creatingSub.parentId, creatingSub.value);
    setExpandedCols((p) => ({ ...p, [creatingSub.collectionId]: true }));
    if (creatingSub.parentId) {
      setExpandedFolders((p) => ({ ...p, [creatingSub.parentId!]: true }));
    }
    setExpandedFolders((p) => ({ ...p, [created.id]: true }));
    setCreatingSub(null);
    setActiveNode({ kind: 'folder', id: created.id });
    setFocusedNode({ kind: 'folder', id: created.id });
  };

  const openMenuFromButton = (
    e: React.MouseEvent,
    target: Omit<TreeMenuTarget, 'x' | 'y'>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenuTarget({ ...target, x: rect.left, y: rect.bottom + 4 });
  };

  const openMenuFromContext = (
    e: React.MouseEvent,
    target: Omit<TreeMenuTarget, 'x' | 'y'>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuTarget({ ...target, x: e.clientX, y: e.clientY });
  };

  const renderRequestRow = (
    req: SavedRequest,
    indentClass = 'px-1.5',
    onCustomClick?: () => void,
  ) => {
    const isRenaming = editing?.kind === 'request' && editing.id === req.id;
    const isDraft = Boolean(draftRequestIds[req.id]);
    const isReqFocused = focusedNode?.kind === 'request' && focusedNode.id === req.id;
    return (
      <div
        key={req.id}
        data-tree-node={`request:${req.id}`}
        draggable={!isRenaming && !selectMode}
        onDragStart={(e) => {
          e.stopPropagation();
          setDragItem({ kind: 'request', id: req.id });
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDropTarget(null);
        }}
        onContextMenu={(e) =>
          openMenuFromContext(e, {
            kind: 'request',
            id: req.id,
            collectionId: req.collectionId,
            name: req.name,
          })
        }
        onClick={() => {
          if (selectMode) {
            setSelectedReqs((p) => ({ ...p, [req.id]: !p[req.id] }));
          } else if (!isRenaming) {
            if (onCustomClick) {
              onCustomClick();
            } else {
              openRequestTab(req);
            }
          }
        }}
        style={
          isReqFocused || (activeRequestId === req.id && !selectMode)
            ? {
                backgroundColor: isReqFocused
                  ? 'color-mix(in srgb, var(--as-accent) 22%, var(--as-sidebar-bg))'
                  : 'color-mix(in srgb, var(--as-accent) 16%, var(--as-sidebar-bg))',
                boxShadow: 'inset 3px 0 0 var(--as-accent)',
              }
            : undefined
        }
        className={`group flex items-center justify-between ${indentClass} py-1 rounded cursor-pointer text-xs transition-colors ${activeRequestId === req.id && !selectMode && !isReqFocused
          ? 'font-semibold'
          : isReqFocused
            ? 'font-semibold text-slate-900 dark:text-white'
            : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-200/50 dark:hover:bg-zinc-800/50'
          }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {selectMode && (
            <input
              type="checkbox"
              checked={Boolean(selectedReqs[req.id])}
              onChange={() => { }}
              className="h-3.5 w-3.5 accent-indigo-600 shrink-0 pointer-events-none"
            />
          )}
          <span className={`w-10 shrink-0 font-mono text-[10px] font-semibold ${METHOD_TEXT_CLASSES[req.method]}`}>
            {req.method}
          </span>
          {isRenaming ? (
            <input
              autoFocus
              type="text"
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onClick={(e) => e.stopPropagation()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setEditing(null);
              }}
              className="flex-1 min-w-0 px-1 py-0.5 text-xs rounded border border-indigo-500 bg-white dark:bg-zinc-950 focus:outline-none"
            />
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 flex-1" title={req.name}>
              <span
                className={`truncate ${isDraft ? 'italic text-slate-500 dark:text-zinc-400' : ''}`}
                style={
                  (activeRequestId === req.id && !selectMode) || isReqFocused
                    ? { color: 'var(--as-accent)' }
                    : undefined
                }
              >
                {req.name}
              </span>
              {isDraft && (
                <span className="shrink-0 px-1 py-0.2 rounded text-[9px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  Draft
                </span>
              )}
            </div>
          )}
        </div>
        {!isRenaming && (
          <button
            type="button"
            onClick={(e) =>
              openMenuFromButton(e, {
                kind: 'request',
                id: req.id,
                collectionId: req.collectionId,
                name: req.name,
              })
            }
            aria-label={`Actions for ${req.name}`}
            className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  };

  const renderFolderTree = (collectionId: string, parentId: string | null, depth: number) => {
    if (depth > 16) return null;
    const key = `${collectionId}:${parentId ?? '__root__'}`;
    const childFolders: Folder[] = sortNamed(foldersByParent.get(key) ?? []);
    const childRequests = sortNamed(requestsByParent.get(key) ?? []);
    const showInlineSubInput =
      creatingSub && creatingSub.collectionId === collectionId && creatingSub.parentId === parentId;

    return (
      <div className="pl-2.5 space-y-0.5 as-tree-reveal">
        {showInlineSubInput && (
          <form onSubmit={commitSubCollection} className="flex gap-1 px-1.5 py-1">
            <input
              autoFocus
              type="text"
              value={creatingSub.value}
              onChange={(e) => setCreatingSub({ ...creatingSub, value: e.target.value })}
              onKeyDown={(e) => e.key === 'Escape' && setCreatingSub(null)}
              placeholder="Sub-collection name"
              className="flex-1 min-w-0 px-2 py-0.5 text-xs rounded border border-indigo-500 bg-white dark:bg-zinc-950 focus:outline-none"
            />
            <button type="submit" className="px-2 py-0.5 text-[11px] rounded bg-indigo-600 text-white">
              Add
            </button>
          </form>
        )}

        {childFolders.map((fld) => {
          const isExpanded = expandedFolders[fld.id] ?? autoExpandSmallWorkspace;
          const isRenaming = editing?.kind === 'folder' && editing.id === fld.id;
          const isDropHere = dropTarget?.kind === 'folder' && dropTarget.id === fld.id;
          const isFocused =
            (focusedNode?.kind === 'folder' && focusedNode.id === fld.id) ||
            (activeNode?.kind === 'folder' && activeNode.id === fld.id);
          return (
            <div key={fld.id} className="space-y-0.5 relative">
              <div
                data-tree-node={`folder:${fld.id}`}
                style={{
                  top: `${(depth + 1) * 28}px`,
                  zIndex: Math.max(10, 29 - depth),
                  backgroundColor: isFocused
                    ? 'color-mix(in srgb, var(--as-accent) 18%, var(--as-sidebar-bg))'
                    : 'var(--as-sidebar-bg)',
                  ...(isFocused && !isDropHere ? { boxShadow: 'inset 2px 0 0 var(--as-accent)' } : {}),
                }}
                draggable={!isRenaming && !selectMode}
                onDragStart={(e) => {
                  e.stopPropagation();
                  setDragItem({ kind: 'folder', id: fld.id });
                }}
                onDragEnd={() => {
                  setDragItem(null);
                  setDropTarget(null);
                }}
                onDragOver={(e) => {
                  if (!canDropOn('folder', fld.id)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (!isDropHere) setDropTarget({ kind: 'folder', id: fld.id });
                }}
                onDragLeave={() => {
                  if (isDropHere) setDropTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleTreeDrop('folder', fld.id, collectionId);
                }}
                onContextMenu={(e) =>
                  openMenuFromContext(e, {
                    kind: 'folder',
                    id: fld.id,
                    collectionId,
                    name: fld.name,
                  })
                }
                className={`sticky h-7 group flex items-center justify-between px-1.5 transition-colors border-b border-transparent ${isDropHere
                  ? 'ring-1 ring-indigo-500 bg-indigo-500/10'
                  : isFocused
                    ? 'border-slate-200/70 dark:border-zinc-800/70'
                    : isExpanded
                      ? 'border-slate-200/60 dark:border-zinc-800/60 hover:bg-slate-200/50 dark:hover:bg-zinc-800/50'
                      : 'hover:bg-slate-200/50 dark:hover:bg-zinc-800/50'
                  }`}
              >
                {isRenaming ? (
                  <input
                    autoFocus
                    type="text"
                    value={editing.value}
                    onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded border border-indigo-500 bg-white dark:bg-zinc-950 focus:outline-none"
                  />
                ) : (
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    {selectMode && (
                      <input
                        type="checkbox"
                        checked={Boolean(selectedFolders[fld.id])}
                        onChange={() => setSelectedFolders((p) => ({ ...p, [fld.id]: !p[fld.id] }))}
                        className="h-3.5 w-3.5 accent-indigo-600 shrink-0 cursor-pointer"
                      />
                    )}
                    <button
                      type="button"
                      title={fld.name}
                      onClick={() => {
                        const nextExpanded = !isExpanded;
                        setExpandedFolders((p) => ({ ...p, [fld.id]: nextExpanded }));
                        setActiveNode({ kind: 'folder', id: fld.id });
                        if (!nextExpanded) {
                          scrollTreeNodeToTop('folder', fld.id, depth);
                        }
                      }}
                      className={`flex items-center gap-1.5 min-w-0 flex-1 text-left text-xs font-medium ${isFocused ? 'text-slate-900 dark:text-white font-semibold' : 'text-slate-600 dark:text-zinc-300'}`}
                    >
                      <ChevronRight
                        className={`w-3 h-3 shrink-0 text-slate-400 transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`}
                      />
                      <span className="truncate">{fld.name}</span>
                    </button>
                  </div>
                )}

                {!isRenaming && (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      title="New request"
                      onClick={async () => {
                        setExpandedFolders((p) => ({ ...p, [fld.id]: true }));
                        const created = await createRequest(collectionId, fld.id, 'New Request');
                        setFocusedNode({ kind: 'request', id: created.id });
                      }}
                      className="p-0.5 rounded text-slate-500 hover:text-indigo-600"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) =>
                        openMenuFromButton(e, {
                          kind: 'folder',
                          id: fld.id,
                          collectionId,
                          name: fld.name,
                        })
                      }
                      aria-label={`Actions for ${fld.name}`}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {isExpanded && renderFolderTree(collectionId, fld.id, depth + 1)}
            </div>
          );
        })}
        {childRequests.map((req) => renderRequestRow(req, 'pl-4 pr-1.5'))}
      </div>
    );
  };

  return (
    <aside
      className={`flex flex-col h-full select-none ${sidebarPosition === 'right' ? 'border-l' : 'border-r'
        }`}
      style={{
        backgroundColor: 'var(--as-sidebar-bg)',
        borderColor: 'var(--as-border)',
      }}
    >
      <div className="p-2.5 border-b space-y-2" style={{ borderColor: 'var(--as-border)' }}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${requests.length} requests (Ctrl+K)`}
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAddingCol((v) => !v)}
            className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">New Collection</span>
          </button>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'az' | 'za' | 'order')}
            aria-label="Sort collections"
            title="Sort collections"
            className="shrink-0 px-1.5 py-1 text-xs rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 focus:outline-none"
          >
            <option value="az">A–Z</option>
            <option value="za">Z–A</option>
            <option value="order">Order</option>
          </select>
          <button
            type="button"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedCols({});
              setSelectedFolders({});
              setSelectedReqs({});
            }}
            title="Select multiple items"
            aria-label="Toggle multi-select"
            className={`shrink-0 p-1.5 rounded-md border transition-colors ${selectMode
              ? 'border-indigo-500 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300'
              : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:text-indigo-600'
              }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
          </button>
        </div>

        {selectMode && (() => {
          const cCount = Object.values(selectedCols).filter(Boolean).length;
          const fCount = Object.values(selectedFolders).filter(Boolean).length;
          const rCount = Object.values(selectedReqs).filter(Boolean).length;
          const total = cCount + fCount + rCount;
          const movableCount = fCount + rCount;
          return (
            <div className="space-y-1.5 pt-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400 whitespace-nowrap font-medium">
                  {total} selected
                </span>
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      const nextCols: Record<string, boolean> = {};
                      for (const col of sortedCollections) {
                        if (!q || col.name.toLowerCase().includes(q)) {
                          nextCols[col.id] = true;
                        }
                      }
                      setSelectedCols(nextCols);
                    }}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Select All
                  </button>
                  <span className="text-slate-300 dark:text-zinc-700">|</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCols({});
                      setSelectedFolders({});
                      setSelectedReqs({});
                    }}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={total === 0}
                  onClick={() => {
                    const colIds = new Set(Object.entries(selectedCols).filter(([, v]) => v).map(([k]) => k));
                    const fldIds = new Set(Object.entries(selectedFolders).filter(([, v]) => v).map(([k]) => k));
                    const reqIds = new Set(Object.entries(selectedReqs).filter(([, v]) => v).map(([k]) => k));
                    const state = useWorkspaceStore.getState();
                    const payload = buildSelectiveExport(
                      {
                        collections: state.collections,
                        folders: state.folders,
                        requests: state.requests,
                        environments: state.environments,
                      },
                      {
                        collectionIds: colIds,
                        folderIds: fldIds,
                        requestIds: reqIds,
                        environmentIds: new Set(),
                      },
                    );
                    downloadNativeJsonFile(payload, 'api-space-selection');
                    state.showToast('success', `Exported ${payload.requests.length} request(s) to JSON`);
                  }}
                  title="Export selected items (inclusive) to JSON"
                  className="px-2 py-1 rounded bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-40 whitespace-nowrap text-center"
                >
                  Export ({total})
                </button>
                <button
                  type="button"
                  disabled={movableCount === 0}
                  onClick={() =>
                    setMoveModalTarget({
                      folderIds: Object.entries(selectedFolders).filter(([, v]) => v).map(([k]) => k),
                      requestIds: Object.entries(selectedReqs).filter(([, v]) => v).map(([k]) => k),
                    })
                  }
                  title="Move selected sub-collections and requests"
                  className="px-2 py-1 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-40 whitespace-nowrap text-center"
                >
                  Move ({movableCount})
                </button>
                <button
                  type="button"
                  disabled={total === 0}
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-2 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-500 disabled:opacity-40 whitespace-nowrap text-center"
                >
                  Delete ({total})
                </button>
              </div>
            </div>
          );
        })()}

        {addingCol && (
          <form onSubmit={handleCreateCollection} className="flex gap-1.5">
            <input
              autoFocus
              type="text"
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setAddingCol(false)}
              placeholder="Collection name"
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-medium rounded bg-indigo-600 text-white hover:bg-indigo-500"
            >
              Add
            </button>
          </form>
        )}
      </div>

      <div className="flex border-b text-xs font-medium" style={{ borderColor: 'var(--as-border)' }}>
        <button
          type="button"
          onClick={() => setSection('collections')}
          className={`flex-1 py-2 text-center border-b-2 transition-colors ${section === 'collections'
            ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
            }`}
        >
          Collections ({collections.length})
        </button>
        <button
          type="button"
          onClick={() => setSection('history')}
          className={`flex-1 py-2 text-center border-b-2 transition-colors ${section === 'history'
            ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
            }`}
        >
          History ({history.length})
        </button>
      </div>

      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={treeContainerRef}
          onScroll={(e) => {
            const scrolled = e.currentTarget.scrollTop > 120;
            if (scrolled !== showScrollTop) setShowScrollTop(scrolled);
          }}
          className="flex-1 overflow-y-auto px-2 pb-2 pt-0 space-y-0.5"
        >
        {section === 'collections' ? (
          searchResults ? (
            searchResults.matchedCols.length === 0 &&
              searchResults.matchedFolders.length === 0 &&
              searchResults.matchedReqs.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
                No collections, folders, or requests match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="space-y-3">
                {searchResults.matchedCols.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      Collections ({searchResults.matchedCols.length})
                    </div>
                    {searchResults.matchedCols.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        title={c.name}
                        onClick={() => {
                          setSearchQuery('');
                          setExpandedCols((p) => ({ ...p, [c.id]: true }));
                          setActiveNode({ kind: 'collection', id: c.id });
                          setFocusedNode({ kind: 'collection', id: c.id });
                        }}
                        className="w-full flex items-center gap-2 px-2 py-1 rounded text-left text-xs font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-200/60 dark:hover:bg-zinc-800/60"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{c.name}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.matchedFolders.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      Sub-collections ({searchResults.matchedFolders.length})
                    </div>
                    {searchResults.matchedFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        title={f.name}
                        onClick={() => {
                          setSearchQuery('');
                          setExpandedCols((p) => ({ ...p, [f.collectionId]: true }));
                          // Expand ancestor chain
                          const nextExp: Record<string, boolean> = { [f.id]: true };
                          let cur = f.parentId;
                          let guard = 0;
                          while (cur && guard < 16) {
                            nextExp[cur] = true;
                            cur = folderById.get(cur)?.parentId ?? null;
                            guard += 1;
                          }
                          setExpandedFolders((p) => ({ ...p, ...nextExp }));
                          setActiveNode({ kind: 'folder', id: f.id });
                          setFocusedNode({ kind: 'folder', id: f.id });
                        }}
                        className="w-full px-2 py-1 rounded text-left hover:bg-slate-200/60 dark:hover:bg-zinc-800/60"
                      >
                        <div className="text-xs font-medium text-slate-800 dark:text-zinc-200 truncate">
                          {f.name}
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-zinc-500 truncate">
                          {getPathBreadcrumb(f.collectionId, f.parentId)}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.matchedReqs.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      Requests ({searchResults.matchedReqs.length}
                      {searchResults.matchedReqs.length === 100 ? '+' : ''})
                    </div>
                    {searchResults.matchedReqs.map((req) => (
                      <div key={req.id} className="space-y-0">
                        {renderRequestRow(req, 'px-1.5', () => {
                          openRequestTab(req);
                          setSearchQuery('');
                          setExpandedCols((p) => ({ ...p, [req.collectionId]: true }));
                          if (req.folderId) {
                            const nextExp: Record<string, boolean> = {};
                            let cur: string | null = req.folderId;
                            let guard = 0;
                            while (cur && guard < 16) {
                              nextExp[cur] = true;
                              cur = folderById.get(cur)?.parentId ?? null;
                              guard += 1;
                            }
                            setExpandedFolders((p) => ({ ...p, ...nextExp }));
                            setActiveNode({ kind: 'folder', id: req.folderId });
                          } else {
                            setActiveNode({ kind: 'collection', id: req.collectionId });
                          }
                          setFocusedNode({ kind: 'request', id: req.id });
                        })}
                        <div className="pl-12 pr-2 pb-1 text-[10px] text-slate-400 dark:text-zinc-500 truncate">
                          {getPathBreadcrumb(req.collectionId, req.folderId)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          ) : collections.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
              No collections yet. Create one or import a `.zip` / Postman JSON.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-end gap-2 px-1.5 pb-1 text-[11px] text-slate-500 dark:text-zinc-400">
                <button
                  type="button"
                  onClick={handleExpandAll}
                  className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                  title="Expand all collections & sub-collections"
                >
                  <ChevronsUpDown className="w-3 h-3" />
                  Expand All
                </button>
                <span className="text-slate-300 dark:text-zinc-700">·</span>
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                  title="Collapse all collections & sub-collections"
                >
                  <ChevronsDownUp className="w-3 h-3" />
                  Collapse All
                </button>
              </div>
              {sortedCollections.map((col) => {
              const isExpanded = expandedCols[col.id] ?? autoExpandSmallWorkspace;
              const isRenaming = editing?.kind === 'collection' && editing.id === col.id;
              const isDropHere = dropTarget?.kind === 'collection' && dropTarget.id === col.id;
              const isFocused =
                (focusedNode?.kind === 'collection' && focusedNode.id === col.id) ||
                (activeNode?.kind === 'collection' && activeNode.id === col.id);
              return (
                <div key={col.id} className="space-y-0.5 relative">
                  <div
                    data-tree-node={`collection:${col.id}`}
                    style={{
                      zIndex: 30,
                      backgroundColor: isFocused
                        ? 'color-mix(in srgb, var(--as-accent) 18%, var(--as-sidebar-bg))'
                        : 'var(--as-sidebar-bg)',
                      ...(isFocused && !isDropHere ? { boxShadow: 'inset 2px 0 0 var(--as-accent)' } : {}),
                    }}
                    draggable={!isRenaming && !selectMode}
                    onDragStart={(e) => {
                      e.stopPropagation();
                      setDragItem({ kind: 'collection', id: col.id });
                    }}
                    onDragEnd={() => {
                      setDragItem(null);
                      setDropTarget(null);
                    }}
                    onDragOver={(e) => {
                      if (!canDropOn('collection', col.id)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (!isDropHere) setDropTarget({ kind: 'collection', id: col.id });
                    }}
                    onDragLeave={() => {
                      if (isDropHere) setDropTarget(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleTreeDrop('collection', col.id, col.id);
                    }}
                    onContextMenu={(e) =>
                      openMenuFromContext(e, {
                        kind: 'collection',
                        id: col.id,
                        collectionId: col.id,
                        name: col.name,
                      })
                    }
                    className={`sticky top-0 h-7 group flex items-center justify-between px-1.5 transition-colors border-b border-transparent ${isDropHere
                      ? 'ring-1 ring-indigo-500 bg-indigo-500/10'
                      : isFocused
                        ? 'border-slate-200/70 dark:border-zinc-800/70'
                        : isExpanded
                          ? 'border-slate-200/60 dark:border-zinc-800/60 hover:bg-slate-200/60 dark:hover:bg-zinc-800/60'
                          : 'hover:bg-slate-200/60 dark:hover:bg-zinc-800/60'
                      }`}
                  >
                    {isRenaming ? (
                      <input
                        autoFocus
                        type="text"
                        value={editing.value}
                        onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                        className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded border border-indigo-500 bg-white dark:bg-zinc-950 focus:outline-none"
                      />
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {selectMode && (
                          <input
                            type="checkbox"
                            checked={Boolean(selectedCols[col.id])}
                            onChange={() => setSelectedCols((p) => ({ ...p, [col.id]: !p[col.id] }))}
                            className="h-3.5 w-3.5 accent-indigo-600 shrink-0 cursor-pointer"
                          />
                        )}
                        <button
                          type="button"
                          title={col.name}
                          onClick={() => {
                            const nextExpanded = !isExpanded;
                            setExpandedCols((p) => ({ ...p, [col.id]: nextExpanded }));
                            setActiveNode({ kind: 'collection', id: col.id });
                            if (!nextExpanded) {
                              scrollTreeNodeToTop('collection', col.id, 0);
                            }
                          }}
                          className={`flex items-center gap-1.5 min-w-0 flex-1 text-left text-xs font-semibold ${isFocused ? 'text-slate-900 dark:text-white' : 'text-slate-800 dark:text-zinc-200'}`}
                        >
                          <ChevronRight
                            className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`}
                          />
                          <span className="truncate">{col.name}</span>
                        </button>
                      </div>
                    )}

                    {!isRenaming && (
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                        <button
                          type="button"
                          title="New request in collection"
                          onClick={async () => {
                            setExpandedCols((p) => ({ ...p, [col.id]: true }));
                            const created = await createRequest(col.id, null, 'New Request');
                            setFocusedNode({ kind: 'request', id: created.id });
                          }}
                          className="p-0.5 rounded text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) =>
                            openMenuFromButton(e, {
                              kind: 'collection',
                              id: col.id,
                              collectionId: col.id,
                              name: col.name,
                            })
                          }
                          aria-label={`Actions for ${col.name}`}
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  {isExpanded && renderFolderTree(col.id, null, 0)}
                </div>
              );
            })}
            </>
          )
        ) : history.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
            Redacted local request history will appear here after you send a request.
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex justify-end px-1 pb-1">
              <button
                type="button"
                onClick={clearHistory}
                className="text-[11px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
              >
                Clear history
              </button>
            </div>
            {history.map((h) => (
              <div
                key={h.id}
                className="px-2 py-1.5 rounded border border-slate-200/70 dark:border-zinc-800/70 bg-white dark:bg-zinc-900/80 text-xs space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-mono text-[10px] font-semibold ${METHOD_TEXT_CLASSES[h.method]}`}>
                    {h.method}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 dark:text-zinc-400">
                    {h.status ? `${h.status} · ${h.durationMs}ms` : h.errorCode || 'ERR'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-700 dark:text-zinc-300 truncate" title={h.url}>
                  {h.url}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>

        {showScrollTop && (
          <button
            type="button"
            onClick={() => treeContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Scroll sidebar to top"
            title="Scroll to top"
            style={{
              backgroundColor: 'var(--as-canvas-bg)',
              borderColor: 'var(--as-border)',
              color: 'var(--as-accent)',
            }}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-7 h-7 rounded-full border shadow-md flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="p-2 border-t" style={{ borderColor: 'var(--as-border)' }}>
        <button
          type="button"
          onClick={onOpenEnvironments}
          className="w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-600 dark:text-zinc-300 hover:bg-slate-200/60 dark:hover:bg-zinc-800 transition-colors"
        >
          Manage Environments &amp; Overrides
        </button>
      </div>

      <TreeContextMenu
        target={menuTarget}
        onClose={() => setMenuTarget(null)}
        onNewRequest={async () => {
          if (!menuTarget) return;
          setExpandedCols((p) => ({ ...p, [menuTarget.collectionId]: true }));
          if (menuTarget.kind === 'folder') {
            setExpandedFolders((p) => ({ ...p, [menuTarget.id]: true }));
            const created = await createRequest(menuTarget.collectionId, menuTarget.id, 'New Request');
            setFocusedNode({ kind: 'request', id: created.id });
          } else {
            const created = await createRequest(menuTarget.collectionId, null, 'New Request');
            setFocusedNode({ kind: 'request', id: created.id });
          }
        }}
        onNewSubCollection={() => {
          if (!menuTarget) return;
          setExpandedCols((p) => ({ ...p, [menuTarget.collectionId]: true }));
          if (menuTarget.kind === 'folder') {
            setExpandedFolders((p) => ({ ...p, [menuTarget.id]: true }));
          }
          setCreatingSub({
            collectionId: menuTarget.collectionId,
            parentId: menuTarget.kind === 'folder' ? menuTarget.id : null,
            value: '',
          });
        }}
        onRename={() => {
          if (!menuTarget) return;
          setEditing({ kind: menuTarget.kind, id: menuTarget.id, value: menuTarget.name });
        }}
        onDuplicate={() => {
          if (!menuTarget) return;
          if (menuTarget.kind === 'collection') duplicateCollection(menuTarget.id);
          else if (menuTarget.kind === 'folder') duplicateFolder(menuTarget.id);
          else duplicateRequest(menuTarget.id);
        }}
        onExport={() => {
          if (!menuTarget) return;
          const state = useWorkspaceStore.getState();
          const payload = buildSelectiveExport(
            {
              collections: state.collections,
              folders: state.folders,
              requests: state.requests,
              environments: state.environments,
            },
            {
              collectionIds: menuTarget.kind === 'collection' ? new Set([menuTarget.id]) : new Set(),
              folderIds: menuTarget.kind === 'folder' ? new Set([menuTarget.id]) : new Set(),
              requestIds: menuTarget.kind === 'request' ? new Set([menuTarget.id]) : new Set(),
              environmentIds: new Set(),
            },
          );
          const slug = menuTarget.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export';
          downloadNativeJsonFile(payload, slug);
          state.showToast(
            'success',
            `Exported "${menuTarget.name}" (${payload.requests.length} request(s))`,
          );
        }}
        onMoveTo={() => {
          if (!menuTarget || menuTarget.kind === 'collection') return;
          setMoveModalTarget(
            menuTarget.kind === 'folder'
              ? { folderIds: [menuTarget.id], requestIds: [] }
              : { folderIds: [], requestIds: [menuTarget.id] },
          );
        }}
        onDelete={() => {
          if (!menuTarget) return;
          setPendingDelete(menuTarget);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Delete ${pendingDelete?.kind === 'folder' ? 'Sub-collection' : pendingDelete?.kind ?? 'Item'}`}
        message={`Are you sure you want to delete "${pendingDelete?.name}"?${pendingDelete?.kind !== 'request'
          ? ' All nested sub-collections and requests inside it will also be removed.'
          : ''
          }`}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          if (target.kind === 'collection') await deleteCollection(target.id);
          else if (target.kind === 'folder') await deleteFolder(target.id);
          else await deleteRequest(target.id);
        }}
      />
      <ConfirmDialog
        open={confirmBulkDelete}
        title="Delete Selected Items"
        message="Are you sure you want to delete all selected collections, sub-collections, and requests? Nested items inside selected collections/sub-collections will also be removed."
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={async () => {
          setConfirmBulkDelete(false);
          await bulkDeleteTreeItems({
            collectionIds: Object.entries(selectedCols).filter(([, v]) => v).map(([k]) => k),
            folderIds: Object.entries(selectedFolders).filter(([, v]) => v).map(([k]) => k),
            requestIds: Object.entries(selectedReqs).filter(([, v]) => v).map(([k]) => k),
          });
          setSelectedCols({});
          setSelectedFolders({});
          setSelectedReqs({});
          setSelectMode(false);
        }}
      />

      <MoveToModal
        open={Boolean(moveModalTarget)}
        folderIds={moveModalTarget?.folderIds ?? []}
        requestIds={moveModalTarget?.requestIds ?? []}
        onClose={() => setMoveModalTarget(null)}
        onMoved={() => {
          setSelectedCols({});
          setSelectedFolders({});
          setSelectedReqs({});
          setSelectMode(false);
        }}
      />
    </aside>
  );
}
