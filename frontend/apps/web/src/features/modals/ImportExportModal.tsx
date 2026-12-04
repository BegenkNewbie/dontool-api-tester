import { useRef, useState } from 'react';
import { Download, FolderOpen } from 'lucide-react';
import { InlineSpinner } from '../../components/LoadingIndicators.js';
import { Modal } from '../../components/Modal.js';
import { controlApi } from '../../lib/controlClient.js';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';
import {
  dryRunImportJson,
  parseCurlCommand,
  type ImportDryRunResult,
} from '../../lib/importExport.js';
import {
  buildOpenCollectionFiles,
  dryRunImportOpenCollectionFiles,
  dryRunImportOpenCollectionYaml,
  dryRunImportOpenCollectionZip,
  exportOpenCollectionZip,
  isOpenCollectionZip,
} from '../../lib/openCollection.js';
import {
  desktopPickOpenCollectionFolder,
  desktopSaveOpenCollectionFolder,
} from '../../lib/desktopBridge.js';
import { hasWailsRuntime } from '../../lib/runtimeConfig.js';
import { dryRunWorkspaceArchiveZip, type ArchiveDryRunResult } from '../../lib/archiveImport.js';
import { buildSelectiveExport, type SelectiveExportSelection } from '../../lib/selectiveExport.js';
import { ProvisionResultsPanel, type WorkspaceProvisionSummary } from './ProvisionResultsPanel.js';
import { SelectiveExportPanel, type SelectiveExportOptions } from './SelectiveExportPanel.js';

interface ImportExportModalProps {
  open: boolean;
  onClose: () => void;
}

export function ImportExportModal({ open, onClose }: ImportExportModalProps) {
  if (!open) return null;
  return <ImportExportModalContent open={open} onClose={onClose} />;
}

function ImportExportModalContent({ open, onClose }: ImportExportModalProps) {
  const {
    activeWorkspaceId,
    collections,
    folders,
    requests,
    environments,
    importItems,
    importArchiveBundles,
    promoteLocalWorkspaceToRemoteId,
    updateActiveTabDraft,
    showToast,
  } = useWorkspaceStore();
  const { session, getValidToken, bootstrapRemote } = useAuthStore();

  const [mode, setMode] = useState<'file' | 'curl' | 'export'>('file');
  const [rawInput, setRawInput] = useState('');
  const [jsonPreview, setJsonPreview] = useState<ImportDryRunResult | null>(null);
  const [zipPreview, setZipPreview] = useState<ArchiveDryRunResult | null>(null);
  const [selectedWsIds, setSelectedWsIds] = useState<Record<string, boolean>>({});
  const [keepSecretOverrides, setKeepSecretOverrides] = useState(true);
  const [upsertByName, setUpsertByName] = useState(true);
  const [provisionMembers, setProvisionMembers] = useState(false);
  const [provisionSummaries, setProvisionSummaries] = useState<WorkspaceProvisionSummary[] | null>(null);
  const [busy, setBusy] = useState<'parse' | 'import' | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const resetPreviews = () => {
    setError(null);
    setJsonPreview(null);
    setZipPreview(null);
    setProvisionSummaries(null);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    resetPreviews();
    setBusy('parse');

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        if (isOpenCollectionZip(buf)) {
          const fallbackName = file.name.replace(/\.zip$/i, '') || 'Imported OpenCollection';
          setJsonPreview(dryRunImportOpenCollectionZip(buf, activeWorkspaceId, fallbackName));
          return;
        }
        const res = dryRunWorkspaceArchiveZip(buf);
        const selection: Record<string, boolean> = {};
        res.workspaces.forEach((w) => {
          selection[w.workspace.id] = true;
        });
        setSelectedWsIds(selection);
        setZipPreview(res);
        return;
      }

      const text = await file.text();
      setRawInput(text);
      if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
        setJsonPreview(dryRunImportOpenCollectionYaml(text, activeWorkspaceId, file.name));
        return;
      }
      runJsonDryRun(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse import file.');
    } finally {
      setBusy(null);
    }
  };

  const handlePickOpenCollectionFolder = async () => {
    if (busy) return;
    if (hasWailsRuntime()) {
      resetPreviews();
      setBusy('parse');
      try {
        const res = await desktopPickOpenCollectionFolder();
        if (!res || res.cancelled) return;
        if (res.error) {
          setError(res.error);
          return;
        }
        setJsonPreview(
          dryRunImportOpenCollectionFiles(
            res.files || {},
            activeWorkspaceId,
            res.folderName || 'Imported OpenCollection',
          ),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to read OpenCollection folder.');
      } finally {
        setBusy(null);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleFolderInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    resetPreviews();
    setBusy('parse');
    try {
      const files: Record<string, string> = {};
      for (const f of Array.from(fileList)) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const lower = rel.toLowerCase();
        if (!lower.endsWith('.yml') && !lower.endsWith('.yaml')) continue;
        files[rel] = await f.text();
      }
      setJsonPreview(dryRunImportOpenCollectionFiles(files, activeWorkspaceId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse OpenCollection folder.');
    } finally {
      setBusy(null);
      e.target.value = '';
    }
  };

  const runJsonDryRun = (text: string) => {
    resetPreviews();
    if (!text.trim()) return;
    try {
      const trimmed = text.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        setJsonPreview(dryRunImportJson(text, activeWorkspaceId));
      } else {
        setJsonPreview(dryRunImportOpenCollectionYaml(text, activeWorkspaceId));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse import content.');
    }
  };

  const handleConfirmJsonImport = async () => {
    if (!jsonPreview || busy) return;
    setBusy('import');
    try {
      await importItems(
        {
          collections: jsonPreview.collections,
          folders: jsonPreview.folders,
          requests: jsonPreview.requests,
          environments: jsonPreview.environments,
        },
        upsertByName,
      );
      resetPreviews();
      setRawInput('');
      onClose();
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmZipImport = async () => {
    if (!zipPreview || busy) return;
    const chosen = zipPreview.workspaces.filter((w) => selectedWsIds[w.workspace.id]);
    if (chosen.length === 0) {
      setError('Select at least one workspace to import.');
      return;
    }
    setBusy('import');
    setError(null);
    setImportStatus('Importing workspaces...');
    try {
      await importArchiveBundles(chosen, keepSecretOverrides, upsertByName);

      // If logged in to Nhost Cloud, automatically register newly imported non-UUID workspaces on cloud
      const token = await getValidToken();
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (token) {
        setImportStatus('Registering on Cloud...');
        const latestWs = useWorkspaceStore.getState().workspaces;
        let promotedAny = false;
        for (const b of chosen) {
          const localWs = latestWs.find(
            (w) => w.id === b.workspace.id || w.name.trim().toLowerCase() === b.workspace.name.trim().toLowerCase(),
          );
          if (localWs && !uuidRegex.test(localWs.id)) {
            try {
              const { workspace } = await controlApi.createWorkspace(token, localWs.name);
              await promoteLocalWorkspaceToRemoteId(localWs.id, workspace);
              promotedAny = true;
            } catch {
              // Keep local if cloud creation fails
            }
          }
        }
        if (promotedAny) {
          await bootstrapRemote();
          showToast('success', 'Imported & registered on Dontool - API Cloud. Click Sync to push items.');
        }

        if (provisionMembers) {
          const updatedWsList = useWorkspaceStore.getState().workspaces;
          const summaries: WorkspaceProvisionSummary[] = [];
          let hadProvisionError = false;
          for (const b of chosen) {
            if (b.members.length === 0) continue;
            const targetWs = updatedWsList.find(
              (w) =>
                uuidRegex.test(w.id) &&
                (w.id === b.workspace.id || w.name.trim().toLowerCase() === b.workspace.name.trim().toLowerCase()),
            );
            if (!targetWs) continue;
            const CHUNK_SIZE = 5;
            const allResults: WorkspaceProvisionSummary['results'] = [];
            for (let i = 0; i < b.members.length; i += CHUNK_SIZE) {
              const chunk = b.members.slice(i, i + CHUNK_SIZE);
              setImportStatus(
                `Provisioning ${targetWs.name} (${Math.min(i + CHUNK_SIZE, b.members.length)}/${b.members.length})...`,
              );
              try {
                const provRes = await controlApi.provisionMembers(token, targetWs.id, chunk);
                allResults.push(...provRes.results);
              } catch (provErr) {
                hadProvisionError = true;
                const msg = provErr instanceof Error ? provErr.message : 'Member provisioning failed.';
                setError(msg);
                for (const m of chunk) {
                  allResults.push({
                    email: m.email,
                    displayName: m.displayName || m.email.split('@')[0] || 'Developer',
                    role: m.role,
                    status: 'FAILED',
                    error: msg,
                  });
                }
              }
            }
            if (allResults.length > 0) {
              summaries.push({ workspaceId: targetWs.id, workspaceName: targetWs.name, results: allResults });
            }
          }
          if (summaries.length > 0) {
            setZipPreview(null);
            setProvisionSummaries(summaries);
            return;
          }
          if (hadProvisionError) {
            return;
          }
        }
      }

      resetPreviews();
      onClose();
    } finally {
      setBusy(null);
      setImportStatus(null);
    }
  };

  const handleImportCurl = () => {
    setError(null);
    try {
      const parsed = parseCurlCommand(rawInput);
      updateActiveTabDraft({ method: parsed.method, template: parsed.template });
      showToast('success', 'Imported cURL into active tab');
      setRawInput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid cURL command.');
    }
  };

  const handleDownloadSelectiveExport = async (
    selection: SelectiveExportSelection,
    options: SelectiveExportOptions,
  ) => {
    const payload = buildSelectiveExport({ collections, folders, requests, environments }, selection);
    const dateSlug = new Date().toISOString().slice(0, 10);

    if (options.format === 'opencollection-folder') {
      const files = buildOpenCollectionFiles(payload, { includeSecrets: options.includeSecrets });
      const res = await desktopSaveOpenCollectionFolder(files, `opencollection-${dateSlug}`);
      if (!res || res.cancelled) return;
      if (res.error) {
        setError(res.error);
        return;
      }
      showToast('success', `Exported ${res.count ?? Object.keys(files).length} OpenCollection YAML file(s)`);
      return;
    }

    if (options.format === 'opencollection-zip') {
      const zipBytes = exportOpenCollectionZip(payload, { includeSecrets: options.includeSecrets });
      const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `api-space-opencollection-${dateSlug}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        'success',
        `Exported OpenCollection .zip (${payload.collections.length} collection(s), ${payload.requests.length} request(s))`,
      );
      return;
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `api-space-export-${dateSlug}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(
      'success',
      `Exported ${payload.collections.length} collection(s), ${payload.requests.length} request(s), ${payload.environments.length} env(s)`,
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import & Export"
      subtitle="Supports OpenCollection (YAML / Folder / .zip), Workspace Archive, Postman v2.1, Native v1, and cURL."
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex gap-1 border-b border-slate-200 dark:border-zinc-800 text-xs font-medium">
          {(
            [
              ['file', 'Import Zip / JSON / YAML'],
              ['curl', 'Import cURL'],
              ['export', 'Export'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                resetPreviews();
              }}
              className={`px-3 py-2 border-b-2 transition-colors ${mode === id
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
                }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'file' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer">
                {busy === 'parse' ? <InlineSpinner /> : <Download className="w-3.5 h-3.5" />}
                {busy === 'parse' ? 'Reading...' : 'Choose .zip, JSON, or YAML'}
                <input
                  type="file"
                  accept=".zip,.json,.yml,.yaml,application/zip,application/json,text/yaml"
                  disabled={busy !== null}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                disabled={busy !== null}
                onClick={handlePickOpenCollectionFolder}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                OpenCollection Folder
              </button>
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                onChange={handleFolderInputChange}
                className="hidden"
              />
            </div>

            {!zipPreview && (
              <>
                <textarea
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  rows={5}
                  placeholder="Or paste collections/environments JSON, Postman v2.1, or Dontool - API Native JSON..."
                  className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => runJsonDryRun(rawInput)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  >
                    Dry-run Preview
                  </button>
                  {jsonPreview && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleConfirmJsonImport}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {busy === 'import' && <InlineSpinner />}
                      {busy === 'import'
                        ? 'Importing...'
                        : `Confirm Import (${jsonPreview.requests.length} requests)`}
                    </button>
                  )}
                </div>
              </>
            )}

            {zipPreview && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs space-y-3">
                <div className="font-semibold text-slate-900 dark:text-zinc-100">
                  Workspace Archive Ready ({zipPreview.workspaces.length} workspace)
                </div>

                <div className="space-y-2">
                  {zipPreview.workspaces.map((b) => (
                    <label
                      key={b.workspace.id}
                      className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedWsIds[b.workspace.id])}
                        onChange={(e) =>
                          setSelectedWsIds((p) => ({ ...p, [b.workspace.id]: e.target.checked }))
                        }
                        className="mt-0.5 accent-indigo-600"
                      />
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900 dark:text-zinc-100">
                          {b.workspace.name}
                        </div>
                        <div className="text-slate-600 dark:text-zinc-400">
                          {b.collections.length} collections · {b.folders.length} folders ·{' '}
                          {b.requests.length} requests · {b.environments.length} environments
                          {b.members.length > 0 ? ` · ${b.members.length} members` : ''}
                        </div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-400">
                          Converted &lt;&lt;var&gt;&gt; → &#123;&#123;var&#125;&#125; · Stripped{' '}
                          {b.stats.strippedResponsesCount} saved responses · Kept{' '}
                          {b.stats.inertScriptsCount} scripts inert · {b.stats.secretVarsCount} secret vars
                        </div>
                      </div>
                    </label>
                  ))}
                </div>

                <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={upsertByName}
                    onChange={(e) => setUpsertByName(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Upsert / replace existing workspaces with the same name (prevents duplicates)
                </label>

                <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepSecretOverrides}
                    onChange={(e) => setKeepSecretOverrides(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Keep secret variable values locally in browser Personal Overrides (never synced)
                </label>

                {session && zipPreview.workspaces.some((w) => w.members.length > 0) && (
                  <label className="flex items-start gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={provisionMembers}
                      onChange={(e) => setProvisionMembers(e.target.checked)}
                      className="mt-0.5 accent-indigo-600"
                    />
                    <span>
                      Import &amp; provision members from <code>members.json</code> (creates accounts with unique
                      temporary passwords, forces password change on first login, and exports CSV)
                    </span>
                  </label>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={resetPreviews}
                    className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleConfirmZipImport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {busy === 'import' && <InlineSpinner />}
                    {busy === 'import' ? (importStatus || 'Importing & Registering...') : 'Import Selected Workspaces'}
                  </button>
                </div>
              </div>
            )}

            {provisionSummaries && (
              <ProvisionResultsPanel
                summaries={provisionSummaries}
                retrying={busy === 'import'}
                onRetryFailed={async () => {
                  const token = await getValidToken();
                  if (!token) return;
                  setBusy('import');
                  setError(null);
                  try {
                    const nextSummaries: WorkspaceProvisionSummary[] = [];
                    for (const wsSum of provisionSummaries) {
                      const failed = wsSum.results.filter((r) => r.status === 'FAILED');
                      if (failed.length === 0) {
                        nextSummaries.push(wsSum);
                        continue;
                      }
                      const retryMap = new Map<string, (typeof failed)[number]>();
                      for (let i = 0; i < failed.length; i += 5) {
                        const chunk = failed.slice(i, i + 5).map((f) => ({
                          email: f.email,
                          displayName: f.displayName,
                          role: f.role,
                        }));
                        const res = await controlApi.provisionMembers(token, wsSum.workspaceId, chunk);
                        for (const item of res.results) retryMap.set(item.email, item);
                      }
                      nextSummaries.push({
                        ...wsSum,
                        results: wsSum.results.map((r) => retryMap.get(r.email) ?? r),
                      });
                    }
                    setProvisionSummaries(nextSummaries);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Retry failed.');
                  } finally {
                    setBusy(null);
                  }
                }}
                onDone={() => {
                  resetPreviews();
                  onClose();
                }}
              />
            )}

            {jsonPreview && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs space-y-2">
                <div className="font-semibold text-slate-800 dark:text-zinc-200">
                  Dry-run ready ({jsonPreview.format})
                </div>
                <p className="text-slate-600 dark:text-zinc-400">
                  {jsonPreview.collections.length} collection(s), {jsonPreview.folders.length} folder(s),{' '}
                  {jsonPreview.requests.length} request(s), {jsonPreview.environments.length} environment(s).
                </p>
                <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={upsertByName}
                    onChange={(e) => setUpsertByName(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Smart Auto-Merge into active workspace (matches by name &amp; hierarchy, keeps unrelated items)
                </label>
                {jsonPreview.warnings.map((w, idx) => (
                  <p key={idx} className="text-amber-700 dark:text-amber-400">
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {mode === 'curl' && (
          <div className="space-y-3">
            <textarea
              autoFocus
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              rows={6}
              placeholder={`curl -X POST "https://api.example.com/items" -H "Content-Type: application/json" -d '{"name":"test"}'`}
              className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleImportCurl}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-500"
              >
                Load into Active Tab
              </button>
            </div>
          </div>
        )}

        {mode === 'export' && (
          <SelectiveExportPanel
            key={activeWorkspaceId}
            collections={collections}
            folders={folders}
            requests={requests}
            environments={environments}
            onExport={handleDownloadSelectiveExport}
          />
        )}

        {error && (
          <div className="p-2.5 rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
