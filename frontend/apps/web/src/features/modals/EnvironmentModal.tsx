import { useMemo, useState } from 'react';
import { Check, CheckSquare, Copy, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import type { Environment, EnvironmentVariable } from '@api-space/shared';
import { Modal } from '../../components/Modal.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { buildSelectiveExport, downloadNativeJsonFile } from '../../lib/selectiveExport.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface EnvironmentModalProps {
  open: boolean;
  onClose: () => void;
}

export function EnvironmentModal({ open, onClose }: EnvironmentModalProps) {
  if (!open) return null;
  return <EnvironmentModalContent open={open} onClose={onClose} />;
}

function EnvironmentModalContent({ open, onClose }: EnvironmentModalProps) {
  const {
    activeWorkspaceId,
    environments,
    activeEnvironmentId,
    personalOverrides,
    upsertEnvironment,
    duplicateEnvironment,
    deleteEnvironments,
    setPersonalOverrides,
    setActiveEnvironment,
    showToast,
  } = useWorkspaceStore();

  const [selectedId, setSelectedId] = useState<string | null>(
    activeEnvironmentId ?? environments[0]?.id ?? null,
  );
  const [envFilter, setEnvFilter] = useState('');
  const [newEnvName, setNewEnvName] = useState('');
  const [addingEnv, setAddingEnv] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);

  const sortedEnvs = useMemo(() => {
    const q = envFilter.trim().toLowerCase();
    return [...environments]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .filter((e) => !q || e.name.toLowerCase().includes(q));
  }, [environments, envFilter]);

  const selectedEnv =
    environments.find((e) => e.id === selectedId) ??
    environments.find((e) => e.id === activeEnvironmentId) ??
    sortedEnvs[0] ??
    null;

  const overrides = selectedEnv ? personalOverrides[selectedEnv.id] ?? [] : [];

  const handleCreateEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvName.trim()) return;
    const env: Environment = {
      id: `env-${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: activeWorkspaceId,
      name: newEnvName.trim(),
      variables: [
        {
          id: `v-${crypto.randomUUID().slice(0, 6)}`,
          key: 'base_url',
          value: 'https://api.example.com',
          enabled: true,
        },
      ],
    };
    await upsertEnvironment(env);
    setSelectedId(env.id);
    setActiveEnvironment(env.id);
    setNewEnvName('');
    setAddingEnv(false);
    showToast('success', `Environment "${env.name}" created`);
  };

  const updateVar = async (
    target: 'shared' | 'override',
    varId: string,
    patch: Partial<EnvironmentVariable>,
  ) => {
    if (!selectedEnv) return;
    if (target === 'shared') {
      await upsertEnvironment({
        ...selectedEnv,
        variables: selectedEnv.variables.map((v) => (v.id === varId ? { ...v, ...patch } : v)),
      });
    } else {
      await setPersonalOverrides(
        selectedEnv.id,
        overrides.map((v) => (v.id === varId ? { ...v, ...patch } : v)),
      );
    }
  };

  const removeVar = async (target: 'shared' | 'override', varId: string) => {
    if (!selectedEnv) return;
    if (target === 'shared') {
      await upsertEnvironment({
        ...selectedEnv,
        variables: selectedEnv.variables.filter((v) => v.id !== varId),
      });
    } else {
      await setPersonalOverrides(
        selectedEnv.id,
        overrides.filter((v) => v.id !== varId),
      );
    }
  };

  const addVar = async (target: 'shared' | 'override') => {
    if (!selectedEnv) return;
    const newVar: EnvironmentVariable = {
      id: `v-${crypto.randomUUID().slice(0, 6)}`,
      key: '',
      value: '',
      enabled: true,
    };
    if (target === 'shared') {
      await upsertEnvironment({ ...selectedEnv, variables: [...selectedEnv.variables, newVar] });
    } else {
      await setPersonalOverrides(selectedEnv.id, [...overrides, newVar]);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Environments & Personal Overrides"
      subtitle="Personal overrides stay local in your browser and take precedence over shared variables."
      maxWidthClass="max-w-4xl"
    >
      <div className="flex flex-col md:flex-row gap-4 h-[62vh] min-h-[360px]">
        {/* Left Master List */}
        <div className="w-full md:w-64 shrink-0 flex flex-col border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden bg-slate-50/60 dark:bg-zinc-950/60 max-h-48 md:max-h-none">
          <div className="p-2 border-b border-slate-200 dark:border-zinc-800 space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={envFilter}
                  onChange={(e) => setEnvFilter(e.target.value)}
                  placeholder={`Filter ${environments.length} envs...`}
                  className="w-full pl-7 pr-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setCheckedIds({});
                }}
                title="Select multiple environments"
                className={`p-1.5 rounded border text-xs transition-colors ${
                  selectMode
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:text-indigo-600'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setAddingEnv((v) => !v)}
                title="Create new environment"
                className="p-1.5 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:text-indigo-600"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {selectMode && (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                <span className="text-slate-500 dark:text-zinc-400">
                  {Object.values(checkedIds).filter(Boolean).length} selected
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, boolean> = {};
                      sortedEnvs.forEach((e) => {
                        all[e.id] = true;
                      });
                      setCheckedIds(all);
                    }}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    disabled={Object.values(checkedIds).filter(Boolean).length === 0}
                    onClick={() => {
                      const ids = Object.entries(checkedIds)
                        .filter(([, v]) => v)
                        .map(([k]) => k);
                      if (ids.length === 0) return;
                      const payload = buildSelectiveExport(
                        { collections: [], folders: [], requests: [], environments },
                        {
                          collectionIds: new Set(),
                          folderIds: new Set(),
                          requestIds: new Set(),
                          environmentIds: new Set(ids),
                        },
                      );
                      downloadNativeJsonFile(payload, 'api-space-environments');
                      showToast('success', `Exported ${ids.length} environment(s) (secrets stripped)`);
                    }}
                    className="px-2 py-0.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-40"
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    disabled={Object.values(checkedIds).filter(Boolean).length === 0}
                    onClick={() =>
                      setPendingDeleteIds(
                        Object.entries(checkedIds)
                          .filter(([, v]) => v)
                          .map(([k]) => k),
                      )
                    }
                    className="px-2 py-0.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-500 disabled:opacity-40"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}

            {addingEnv && (
              <form onSubmit={handleCreateEnv} className="flex gap-1.5">
                <input
                  autoFocus
                  type="text"
                  value={newEnvName}
                  onChange={(e) => setNewEnvName(e.target.value)}
                  placeholder="Environment name"
                  className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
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

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {sortedEnvs.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-slate-500 dark:text-zinc-400">
                No matching environments.
              </div>
            ) : (
              sortedEnvs.map((env) => {
                const isSelected = selectedEnv?.id === env.id;
                const isActive = activeEnvironmentId === env.id;
                return (
                  <button
                    key={env.id}
                    type="button"
                    onClick={() => {
                      if (selectMode) {
                        setCheckedIds((p) => ({ ...p, [env.id]: !p[env.id] }));
                      } else {
                        setSelectedId(env.id);
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-xs transition-colors ${isSelected && !selectMode
                        ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 font-medium'
                        : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-200/50 dark:hover:bg-zinc-800/50'
                      }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {selectMode && (
                        <input
                          type="checkbox"
                          checked={Boolean(checkedIds[env.id])}
                          onChange={() => {}}
                          className="h-3.5 w-3.5 accent-indigo-600 shrink-0 pointer-events-none"
                        />
                      )}
                      <span className="truncate">{env.name}</span>
                    </div>
                    {isActive && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" title="Active environment" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail Editor */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto pr-1 space-y-5">
          {!selectedEnv ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-zinc-400">
              Select or create an environment to edit its variables.
            </div>
          ) : (
            <>
              <div className="space-y-1.5 pb-3 border-b border-slate-200 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex items-center flex-1 min-w-[180px] max-w-sm">
                    <input
                      type="text"
                      value={selectedEnv.name}
                      onChange={(e) =>
                        upsertEnvironment({ ...selectedEnv, name: e.target.value })
                      }
                      aria-label="Environment name"
                      title="Edit environment name"
                      className="w-full h-8 text-sm font-semibold text-slate-900 dark:text-zinc-100 bg-slate-50/70 dark:bg-zinc-950/50 border border-slate-200 dark:border-zinc-700/80 hover:border-slate-300 dark:hover:border-zinc-600 rounded-md pl-2.5 pr-7 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
                    />
                    <Pencil className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2" />
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeEnvironmentId === selectedEnv.id ? (
                      <span className="h-8 inline-flex items-center gap-1 px-2.5 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
                        <Check className="w-3.5 h-3.5" /> Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveEnvironment(selectedEnv.id)}
                        className="h-8 px-3 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                      >
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const payload = buildSelectiveExport(
                          { collections: [], folders: [], requests: [], environments },
                          {
                            collectionIds: new Set(),
                            folderIds: new Set(),
                            requestIds: new Set(),
                            environmentIds: new Set([selectedEnv.id]),
                          },
                        );
                        downloadNativeJsonFile(payload, `env-${selectedEnv.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
                        showToast('success', `Exported environment "${selectedEnv.name}" (secrets stripped)`);
                      }}
                      aria-label={`Export ${selectedEnv.name}`}
                      title="Export environment as JSON"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const created = await duplicateEnvironment(selectedEnv.id);
                        if (created) setSelectedId(created.id);
                      }}
                      aria-label={`Duplicate ${selectedEnv.name}`}
                      title="Duplicate environment"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteIds([selectedEnv.id])}
                      aria-label={`Delete ${selectedEnv.name}`}
                      title="Delete environment"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {selectedEnv.variables.length} shared variable(s) · {overrides.length} local override(s)
                </p>
              </div>

              {/* Shared Variables */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                    Shared Variables
                  </h4>
                  <button
                    type="button"
                    onClick={() => addVar('shared')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add variable
                  </button>
                </div>

                {selectedEnv.variables.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">No shared variables.</p>
                ) : (
                  <div className="border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800 overflow-hidden">
                    {selectedEnv.variables.map((v) => (
                      <div key={v.id} className="flex items-center gap-2 px-2.5 py-1.5 bg-white dark:bg-zinc-900">
                        <input
                          type="checkbox"
                          checked={v.enabled}
                          onChange={(e) => updateVar('shared', v.id, { enabled: e.target.checked })}
                          className="h-3.5 w-3.5 accent-indigo-600 shrink-0"
                        />
                        <input
                          type="text"
                          value={v.key}
                          onChange={(e) => updateVar('shared', v.id, { key: e.target.value })}
                          placeholder="KEY"
                          className="w-2/5 min-w-0 text-xs font-mono bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
                        />
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-800 shrink-0" />
                        <input
                          type={v.isSecret ? 'password' : 'text'}
                          value={v.value}
                          onChange={(e) => updateVar('shared', v.id, { value: e.target.value })}
                          placeholder={v.isSecret ? 'Set in Personal Overrides below' : 'Value'}
                          className="flex-1 min-w-0 text-xs font-mono bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
                        />
                        <button
                          type="button"
                          onClick={() => removeVar('shared', v.id)}
                          aria-label="Remove variable"
                          className="p-1 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Personal Overrides */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                    Local Personal Overrides (Browser-only, never synced)
                  </h4>
                  <button
                    type="button"
                    onClick={() => addVar('override')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add override
                  </button>
                </div>

                {overrides.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    No local overrides set for this environment.
                  </p>
                ) : (
                  <div className="border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800 overflow-hidden">
                    {overrides.map((v) => (
                      <div key={v.id} className="flex items-center gap-2 px-2.5 py-1.5 bg-white dark:bg-zinc-900">
                        <input
                          type="checkbox"
                          checked={v.enabled}
                          onChange={(e) => updateVar('override', v.id, { enabled: e.target.checked })}
                          className="h-3.5 w-3.5 accent-indigo-600 shrink-0"
                        />
                        <input
                          type="text"
                          value={v.key}
                          onChange={(e) => updateVar('override', v.id, { key: e.target.value })}
                          placeholder="KEY"
                          className="w-2/5 min-w-0 text-xs font-mono bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
                        />
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-800 shrink-0" />
                        <input
                          type="password"
                          value={v.value}
                          onChange={(e) => updateVar('override', v.id, { value: e.target.value })}
                          placeholder="Local secret or override"
                          className="flex-1 min-w-0 text-xs font-mono bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
                        />
                        <button
                          type="button"
                          onClick={() => removeVar('override', v.id)}
                          aria-label="Remove override"
                          className="p-1 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(pendingDeleteIds && pendingDeleteIds.length > 0)}
        title="Delete Environment"
        message={
          pendingDeleteIds?.length === 1
            ? `Are you sure you want to delete "${
                environments.find((e) => e.id === pendingDeleteIds[0])?.name ?? 'this environment'
              }"?`
            : `Are you sure you want to delete ${pendingDeleteIds?.length ?? 0} selected environments?`
        }
        onCancel={() => setPendingDeleteIds(null)}
        onConfirm={async () => {
          if (pendingDeleteIds) {
            await deleteEnvironments(pendingDeleteIds);
            setCheckedIds({});
            setSelectMode(false);
          }
          setPendingDeleteIds(null);
        }}
      />
    </Modal>
  );
}
