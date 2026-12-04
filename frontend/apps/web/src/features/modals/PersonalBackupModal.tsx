import { useState } from 'react';
import { CloudDownload, CloudUpload, Download } from 'lucide-react';
import { InlineSpinner } from '../../components/LoadingIndicators.js';
import { Modal } from '../../components/Modal.js';
import { controlApi } from '../../lib/controlClient.js';
import { exportNativeV1 } from '../../lib/importExport.js';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface PersonalBackupModalProps {
  open: boolean;
  onClose: () => void;
}

export function PersonalBackupModal({ open, onClose }: PersonalBackupModalProps) {
  const {
    workspaces,
    activeWorkspaceId,
    collections,
    folders,
    requests,
    environments,
    mergePulledRemoteData,
    showToast,
  } = useWorkspaceStore();
  const { session, personalWorkspaceId, getValidToken } = useAuthStore();

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() =>
    localStorage.getItem(`api-space-personal-backup:${activeWorkspaceId}`),
  );
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);

  if (!open) return null;

  const handleCloudBackup = async () => {
    setBusy('backup');
    try {
      const token = await getValidToken();
      if (token && personalWorkspaceId) {
        const changes = [
          ...collections.map((c) => ({
            resourceType: 'collection' as const,
            resourceId: c.id,
            action: 'upsert' as const,
            data: { name: c.name, sortKey: c.sortKey },
          })),
          ...folders.map((f) => ({
            resourceType: 'folder' as const,
            resourceId: f.id,
            action: 'upsert' as const,
            data: {
              collectionId: f.collectionId,
              parentId: f.parentId,
              name: f.name,
              sortKey: f.sortKey,
            },
          })),
          ...requests.map((r) => ({
            resourceType: 'request' as const,
            resourceId: r.id,
            action: 'upsert' as const,
            data: {
              collectionId: r.collectionId,
              folderId: r.folderId,
              name: r.name,
              method: r.method,
              template: r.template,
              sortKey: r.sortKey,
            },
          })),
          ...environments.map((e) => ({
            resourceType: 'environment' as const,
            resourceId: e.id,
            action: 'upsert' as const,
            data: { name: e.name, variables: e.variables },
          })),
        ];

        if (changes.length > 0) {
          await controlApi.syncWorkspace(token, personalWorkspaceId, changes);
        }
        const now = new Date().toISOString();
        localStorage.setItem(`api-space-personal-backup:${activeWorkspaceId}`, now);
        setLastBackupAt(now);
        showToast('success', `Backed up ${changes.length} item(s) to Dontool - API Cloud`);
      } else {
        const now = new Date().toISOString();
        localStorage.setItem(`api-space-personal-backup:${activeWorkspaceId}`, now);
        setLastBackupAt(now);
        showToast('info', 'Sign in to Dontool - API Cloud for cloud backup (or use Download Backup)');
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBusy(null);
    }
  };

  const handleCloudRestore = async () => {
    const token = await getValidToken();
    if (!token || !personalWorkspaceId) return;
    setBusy('restore');
    try {
      const pull = await controlApi.pullWorkspace(token, personalWorkspaceId);
      const count = await mergePulledRemoteData(activeWorkspaceId, pull);
      showToast('success', `Restored ${count} item(s) from Dontool - API Cloud`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadJson = () => {
    const payload = exportNativeV1({ collections, folders, requests, environments });
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeWs?.name ?? 'personal-workspace').toLowerCase().replace(/\s+/g, '-')}-backup.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'Downloaded personal backup file');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Personal Sync: ${activeWs?.name ?? 'Personal Workspace'}`}
      subtitle={
        session
          ? `Connected as ${session.user.email}. Sync saves your personal collections & requests privately.`
          : 'Workspace pribadi bersifat privat. Login ke Dontool - API Cloud untuk Cloud Sync atau download file .json.'
      }
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-1">
          <div className="font-medium text-slate-800 dark:text-zinc-200">
            Workspace Summary
          </div>
          <div className="text-slate-500 dark:text-zinc-400">
            {collections.length} Collection(s) · {folders.length} Sub-collection(s) · {requests.length} Request(s) · {environments.length} Environment(s)
          </div>
          <div className="text-[11px] text-slate-400 dark:text-zinc-500 pt-1">
            Last sync: {lastBackupAt ? new Date(lastBackupAt).toLocaleString() : 'Never synced'}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <Download className="w-3.5 h-3.5" />
            Download (.json)
          </button>

          <div className="flex items-center gap-2">
            {session && personalWorkspaceId && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleCloudRestore}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                {busy === 'restore' ? <InlineSpinner /> : <CloudDownload className="w-3.5 h-3.5" />}
                {busy === 'restore' ? 'Pulling...' : 'Pull'}
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleCloudBackup}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              {busy === 'backup' ? <InlineSpinner /> : <CloudUpload className="w-3.5 h-3.5" />}
              {busy === 'backup' ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
