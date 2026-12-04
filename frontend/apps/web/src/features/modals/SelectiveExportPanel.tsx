import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FolderOutput, Search } from 'lucide-react';
import type { Collection, Environment, Folder, SavedRequest } from '@api-space/shared';
import { METHOD_BADGE_CLASSES } from '../../lib/methodColors.js';
import type { SelectiveExportSelection } from '../../lib/selectiveExport.js';
import { hasWailsRuntime } from '../../lib/runtimeConfig.js';

export type ExportFormatOption = 'native-json' | 'opencollection-zip' | 'opencollection-folder';

export interface SelectiveExportOptions {
  format: ExportFormatOption;
  includeSecrets: boolean;
}

interface SelectiveExportPanelProps {
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
  onExport: (selection: SelectiveExportSelection, options: SelectiveExportOptions) => void;
}

export function SelectiveExportPanel({
  collections,
  folders,
  requests,
  environments,
  onExport,
}: SelectiveExportPanelProps) {
  const [search, setSearch] = useState('');
  const [selectedCols, setSelectedCols] = useState<Set<string>>(() => new Set(collections.map((c) => c.id)));
  const [selectedFlds, setSelectedFlds] = useState<Set<string>>(() => new Set());
  const [selectedReqs, setSelectedReqs] = useState<Set<string>>(() => new Set());
  const [selectedEnvs, setSelectedEnvs] = useState<Set<string>>(() => new Set(environments.map((e) => e.id)));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [exportFormat, setExportFormat] = useState<'native-json' | 'opencollection'>('native-json');
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const canSaveFolder = hasWailsRuntime();

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const q = search.trim().toLowerCase();
  const filteredEnvs = useMemo(
    () => (q ? environments.filter((e) => e.name.toLowerCase().includes(q)) : environments),
    [environments, q],
  );
  const filteredCols = useMemo(() => {
    if (!q) return collections;
    return collections.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        folders.some((f) => f.collectionId === c.id && f.name.toLowerCase().includes(q)) ||
        requests.some((r) => r.collectionId === c.id && r.name.toLowerCase().includes(q)),
    );
  }, [collections, folders, requests, q]);

  const handleSelectAll = () => {
    setSelectedCols(new Set(collections.map((c) => c.id)));
    setSelectedEnvs(new Set(environments.map((e) => e.id)));
    setSelectedFlds(new Set());
    setSelectedReqs(new Set());
  };

  const handleClearAll = () => {
    setSelectedCols(new Set());
    setSelectedFlds(new Set());
    setSelectedReqs(new Set());
    setSelectedEnvs(new Set());
  };

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const totalSelected = selectedCols.size + selectedFlds.size + selectedReqs.size + selectedEnvs.size;

  const renderFolderBranch = (collectionId: string, parentId: string | null, depth: number) => {
    const childFolders = folders.filter((f) => f.collectionId === collectionId && f.parentId === parentId);
    const childReqs = requests.filter((r) => r.collectionId === collectionId && r.folderId === parentId);
    return (
      <>
        {childFolders.map((fld) => {
          const isExp = expanded.has(fld.id) || Boolean(q);
          const colChecked = selectedCols.has(collectionId);
          const checked = colChecked || selectedFlds.has(fld.id);
          return (
            <div key={fld.id}>
              <div
                className="flex items-center gap-1.5 py-1 pr-2 hover:bg-slate-50 dark:hover:bg-zinc-900/60"
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
              >
                <button type="button" onClick={() => toggleExpand(fld.id)} className="text-slate-400">
                  {isExp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                </button>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={colChecked}
                  onChange={() => toggleSet(setSelectedFlds, fld.id)}
                  className="accent-indigo-600 h-3.5 w-3.5"
                />
                <span className="truncate text-slate-700 dark:text-zinc-300">{fld.name}</span>
              </div>
              {isExp && renderFolderBranch(collectionId, fld.id, depth + 1)}
            </div>
          );
        })}
        {childReqs.map((req) => {
          const parentChecked =
            selectedCols.has(collectionId) || (req.folderId ? selectedFlds.has(req.folderId) : false);
          return (
            <label
              key={req.id}
              className="flex items-center gap-2 py-1 pr-2 hover:bg-slate-50 dark:hover:bg-zinc-900/60 cursor-pointer"
              style={{ paddingLeft: `${depth * 14 + 22}px` }}
            >
              <input
                type="checkbox"
                checked={parentChecked || selectedReqs.has(req.id)}
                disabled={parentChecked}
                onChange={() => toggleSet(setSelectedReqs, req.id)}
                className="accent-indigo-600 h-3.5 w-3.5"
              />
              <span className={`font-mono text-[9px] px-1 py-0.5 rounded shrink-0 ${METHOD_BADGE_CLASSES[req.method]}`}>
                {req.method}
              </span>
              <span className="truncate text-slate-600 dark:text-zinc-400">{req.name}</span>
            </label>
          );
        })}
      </>
    );
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[160px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter collections, sub-collections, or environments..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={handleSelectAll} className="text-indigo-600 dark:text-indigo-400 hover:underline">
            Select All
          </button>
          <span className="text-slate-300 dark:text-zinc-700">|</span>
          <button type="button" onClick={handleClearAll} className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200">
            Clear
          </button>
        </div>
      </div>

      <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800">
        {filteredEnvs.length > 0 && (
          <div className="p-2 space-y-1 bg-slate-50/50 dark:bg-zinc-900/30">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Environments ({filteredEnvs.length})
              </span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedEnvs((prev) => {
                      const next = new Set(prev);
                      filteredEnvs.forEach((e) => next.add(e.id));
                      return next;
                    })
                  }
                  className="text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  All
                </button>
                <span className="text-slate-300 dark:text-zinc-700">|</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedEnvs((prev) => {
                      const next = new Set(prev);
                      filteredEnvs.forEach((e) => next.delete(e.id));
                      return next;
                    })
                  }
                  className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
                >
                  None
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {filteredEnvs.map((env) => (
                <label
                  key={env.id}
                  className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800/60 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedEnvs.has(env.id)}
                    onChange={() => toggleSet(setSelectedEnvs, env.id)}
                    className="accent-indigo-600 h-3.5 w-3.5"
                  />
                  <span className="truncate text-slate-700 dark:text-zinc-200">{env.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="py-1">
          <div className="flex items-center justify-between px-3 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Collections &amp; Requests ({filteredCols.length})
            </span>
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setSelectedCols((prev) => {
                    const next = new Set(prev);
                    filteredCols.forEach((c) => next.add(c.id));
                    return next;
                  })
                }
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                All
              </button>
              <span className="text-slate-300 dark:text-zinc-700">|</span>
              <button
                type="button"
                onClick={() => {
                  const visibleIds = new Set(filteredCols.map((c) => c.id));
                  setSelectedCols((prev) => {
                    const next = new Set(prev);
                    visibleIds.forEach((id) => next.delete(id));
                    return next;
                  });
                  setSelectedFlds((prev) => {
                    const next = new Set(prev);
                    folders.filter((f) => visibleIds.has(f.collectionId)).forEach((f) => next.delete(f.id));
                    return next;
                  });
                  setSelectedReqs((prev) => {
                    const next = new Set(prev);
                    requests.filter((r) => visibleIds.has(r.collectionId)).forEach((r) => next.delete(r.id));
                    return next;
                  });
                }}
                className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
              >
                None
              </button>
            </div>
          </div>
          {filteredCols.map((col) => {
            const isExp = expanded.has(col.id) || Boolean(q);
            return (
              <div key={col.id}>
                <div className="flex items-center gap-1.5 px-2 py-1 hover:bg-slate-50 dark:hover:bg-zinc-900/60">
                  <button type="button" onClick={() => toggleExpand(col.id)} className="text-slate-400">
                    {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  <input
                    type="checkbox"
                    checked={selectedCols.has(col.id)}
                    onChange={() => toggleSet(setSelectedCols, col.id)}
                    className="accent-indigo-600 h-3.5 w-3.5"
                  />
                  <span className="font-medium text-slate-800 dark:text-zinc-100 truncate">{col.name}</span>
                </div>
                {isExp && renderFolderBranch(col.id, null, 1)}
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-slate-200 dark:border-zinc-800 p-0.5 bg-slate-50 dark:bg-zinc-950">
            <button
              type="button"
              onClick={() => setExportFormat('native-json')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                exportFormat === 'native-json'
                  ? 'bg-white dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
            >
              Native v1 (.json)
            </button>
            <button
              type="button"
              onClick={() => setExportFormat('opencollection')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                exportFormat === 'opencollection'
                  ? 'bg-white dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
            >
              OpenCollection (YAML)
            </button>
          </div>

          {exportFormat === 'opencollection' ? (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSecrets}
                onChange={(e) => setIncludeSecrets(e.target.checked)}
                className="accent-indigo-600 h-3.5 w-3.5"
              />
              Include secret values
            </label>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-zinc-400">
              Secret variable values are automatically stripped.
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-2">
          {exportFormat === 'opencollection' && canSaveFolder && (
            <button
              type="button"
              disabled={totalSelected === 0}
              onClick={() =>
                onExport(
                  {
                    collectionIds: selectedCols,
                    folderIds: selectedFlds,
                    requestIds: selectedReqs,
                    environmentIds: selectedEnvs,
                  },
                  { format: 'opencollection-folder', includeSecrets },
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-indigo-500/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 disabled:opacity-40"
            >
              <FolderOutput className="w-3.5 h-3.5" />
              Export to Folder...
            </button>
          )}
          <button
            type="button"
            disabled={totalSelected === 0}
            onClick={() =>
              onExport(
                {
                  collectionIds: selectedCols,
                  folderIds: selectedFlds,
                  requestIds: selectedReqs,
                  environmentIds: selectedEnvs,
                },
                {
                  format: exportFormat === 'opencollection' ? 'opencollection-zip' : 'native-json',
                  includeSecrets,
                },
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            {exportFormat === 'opencollection'
              ? `Export OpenCollection .zip (${totalSelected})`
              : `Export Selected (${totalSelected})`}
          </button>
        </div>
      </div>
    </div>
  );
}
