import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  Folder as FolderIcon,
  FolderOpen,
  GitCompare,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { InlineSpinner } from '../../components/LoadingIndicators.js';
import { Modal } from '../../components/Modal.js';
import {
  buildConflictFromServerData,
  buildResourceLocationPath,
  buildSimulatedConflictDetail,
  formatResourceTypeLabel,
  type ConflictItemDetail,
} from '../../lib/conflictDiff.js';
import { controlApi } from '../../lib/controlClient.js';
import type { PendingSyncRecord, PendingSyncSnapshot } from '../../lib/db.js';
import { METHOD_TEXT_CLASSES } from '../../lib/methodColors.js';
import { buildPullSummaryItems, buildResetSummaryItems, type PullSummaryItem } from '../../lib/pullSummary.js';
import { findAutoReconcilablePendingItems } from '../../lib/pullReconcile.js';
import { buildEnvironmentSnapshot, buildRequestSnapshot } from '../../lib/syncDiff.js';
import {
  buildHierarchyTree,
  buildSyncTree,
  collectCascadeDescendantSyncIds,
  type ResourceTreeNode,
  type SyncTreeNode,
} from '../../lib/syncTree.js';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';
import { ConflictCompareModal } from './ConflictCompareModal.js';
import { SyncDiffPreview } from './SyncDiffPreview.js';

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
}

interface SyncBatchResult {
  autoMerged: Array<{
    syncId: string;
    resourceType: PendingSyncRecord['resourceType'];
    name: string;
    locationPath: string;
    action: string;
    syncedBy: string;
  }>;
  conflicts: ConflictItemDetail[];
  skipped: Array<{ syncId: string; name: string; resourceType: PendingSyncRecord['resourceType'] }>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatTimeColon(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

type SyncConfirmAction =
  | { type: 'ignore-selected'; items: PendingSyncRecord[] }
  | { type: 'ignore-single'; item: PendingSyncRecord }
  | { type: 'restore-all'; items: PendingSyncRecord[] }
  | { type: 'restore-selected'; items: PendingSyncRecord[] }
  | { type: 'restore-single'; item: PendingSyncRecord }
  | { type: 'delete-ignored'; item: PendingSyncRecord }
  | { type: 'delete-ignored-selected'; items: PendingSyncRecord[] };

export function SyncModal({ open, onClose }: SyncModalProps) {
  if (!open) return null;
  return <SyncModalContent onClose={onClose} />;
}

function SyncModalContent({ onClose }: { onClose: () => void }) {
  const {
    workspaces,
    activeWorkspaceId,
    pendingSync,
    requests,
    collections,
    folders,
    environments,
    markSyncItemsResolved,
    applySyncedVersions,
    setSyncItemIgnored,
    mergePulledRemoteData,
    replaceWorkspaceFromServer,
    promoteLocalWorkspaceToRemoteId,
    deleteCollection,
    deleteFolder,
    deleteRequest,
    deleteEnvironments,
    showToast,
  } = useWorkspaceStore();
  const { session, remoteWorkspaces, getValidToken, bootstrapRemote } = useAuthStore();

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const activeRemoteWs = remoteWorkspaces.find((w) => w.id === activeWorkspaceId);
  const isViewer = activeRemoteWs?.role === 'viewer';
  const isRemoteLinked =
    Boolean(session) &&
    (Boolean(activeRemoteWs) || UUID_REGEX.test(activeWorkspaceId));

  const activeItems = useMemo(() => pendingSync.filter((p) => !p.ignored), [pendingSync]);
  const ignoredItems = useMemo(() => pendingSync.filter((p) => Boolean(p.ignored)), [pendingSync]);

  const [tab, setTab] = useState<'pending' | 'ignored'>('pending');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    pendingSync
      .filter((p) => !p.ignored)
      .forEach((p) => {
        init[p.id] = true;
      });
    return init;
  });
  const [simulateConflict, setSimulateConflict] = useState(false);
  const [result, setResult] = useState<SyncBatchResult | null>(null);
  const [inspectConflict, setInspectConflict] = useState<ConflictItemDetail | null>(null);
  const [conflictServerMap, setConflictServerMap] = useState<
    Record<string, { serverData: Record<string, unknown> | null; pullSnapshot?: Parameters<typeof mergePulledRemoteData>[1] }>
  >({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() =>
    localStorage.getItem(`api-space-last-sync:${activeWorkspaceId}`),
  );
  const [busy, setBusy] = useState<'pull' | 'push' | null>(null);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirmResetLocal, setConfirmResetLocal] = useState(false);
  const [confirmAction, setConfirmAction] = useState<SyncConfirmAction | null>(null);
  const [inspectDiffItem, setInspectDiffItem] = useState<PendingSyncRecord | null>(null);
  const [inspectPullDiff, setInspectPullDiff] = useState<PullSummaryItem | null>(null);
  const [pullSummary, setPullSummary] = useState<PullSummaryItem[] | null>(null);
  const [pullSummaryKind, setPullSummaryKind] = useState<'pull' | 'reset'>('pull');
  const [ignoredSelectedIds, setIgnoredSelectedIds] = useState<Record<string, boolean>>({});
  const [collapsedTreeKeys, setCollapsedTreeKeys] = useState<Record<string, boolean>>({});
  const [collapsedPullKeys, setCollapsedPullKeys] = useState<Record<string, boolean>>({});

  const pullSummaryTree = useMemo(
    () =>
      buildHierarchyTree(
        pullSummary ?? [],
        (p) => ({
          resourceType: p.resourceType,
          resourceId: p.id,
          name: p.name,
          parentCollectionId: p.parentCollectionId,
          parentFolderId: p.parentFolderId,
        }),
        collections,
        folders,
        requests,
      ),
    [pullSummary, collections, folders, requests],
  );

  const chosenIgnoredItems = useMemo(
    () => ignoredItems.filter((p) => ignoredSelectedIds[p.id]),
    [ignoredItems, ignoredSelectedIds],
  );

  const applyCascadeSelection = (
    prev: Record<string, boolean>,
    pool: PendingSyncRecord[],
    itemId: string,
    checked: boolean,
  ): Record<string, boolean> => {
    const targetIds = collectCascadeDescendantSyncIds([itemId], pool, folders, requests);
    const next = { ...prev };
    for (const id of targetIds) {
      next[id] = checked;
    }
    return next;
  };

  const activeTree = useMemo(
    () => buildSyncTree(activeItems, collections, folders, requests),
    [activeItems, collections, folders, requests],
  );
  const ignoredTree = useMemo(
    () => buildSyncTree(ignoredItems, collections, folders, requests),
    [ignoredItems, collections, folders, requests],
  );

  const getAfterSnapshot = (item: PendingSyncRecord): PendingSyncSnapshot | undefined => {
    if (item.action === 'delete') return undefined;
    if (item.resourceType === 'collection') {
      const c = collections.find((x) => x.id === item.resourceId);
      return c ? { name: c.name } : undefined;
    }
    if (item.resourceType === 'folder') {
      const f = folders.find((x) => x.id === item.resourceId);
      return f ? { name: f.name } : undefined;
    }
    if (item.resourceType === 'request') {
      const r = requests.find((x) => x.id === item.resourceId);
      return r ? buildRequestSnapshot(r) : undefined;
    }
    const e = environments.find((x) => x.id === item.resourceId);
    return e ? buildEnvironmentSnapshot(e) : undefined;
  };

  const chosenItems = useMemo(
    () => activeItems.filter((p) => selectedIds[p.id]),
    [activeItems, selectedIds],
  );

  const buildSyncEntryPayload = (item: PendingSyncRecord) => {
    if (item.action === 'delete') {
      return { resourceType: item.resourceType, resourceId: item.resourceId, action: 'delete' as const };
    }
    if (item.resourceType === 'collection') {
      const c = collections.find((x) => x.id === item.resourceId);
      return {
        resourceType: 'collection' as const,
        resourceId: item.resourceId,
        action: 'upsert' as const,
        expectedVersion: item.createdLocally ? undefined : (item.baseVersion ?? Math.max(1, (c?.version ?? 2) - 1)),
        data: { name: c?.name ?? item.name, sortKey: c?.sortKey ?? 0 },
      };
    }
    if (item.resourceType === 'folder') {
      const f = folders.find((x) => x.id === item.resourceId);
      return {
        resourceType: 'folder' as const,
        resourceId: item.resourceId,
        action: 'upsert' as const,
        expectedVersion: item.createdLocally ? undefined : (item.baseVersion ?? Math.max(1, (f?.version ?? 2) - 1)),
        data: {
          collectionId: f?.collectionId,
          parentId: f?.parentId ?? null,
          name: f?.name ?? item.name,
          sortKey: f?.sortKey ?? 0,
        },
      };
    }
    if (item.resourceType === 'request') {
      const r = requests.find((x) => x.id === item.resourceId);
      return {
        resourceType: 'request' as const,
        resourceId: item.resourceId,
        action: 'upsert' as const,
        expectedVersion: item.createdLocally ? undefined : (item.baseVersion ?? Math.max(1, (r?.version ?? 2) - 1)),
        data: {
          collectionId: r?.collectionId,
          folderId: r?.folderId ?? null,
          name: r?.name ?? item.name,
          method: r?.method ?? 'GET',
          template: r?.template,
          sortKey: r?.sortKey ?? 0,
        },
      };
    }
    const e = environments.find((x) => x.id === item.resourceId);
    return {
      resourceType: 'environment' as const,
      resourceId: item.resourceId,
      action: 'upsert' as const,
      expectedVersion: item.createdLocally ? undefined : (item.baseVersion ?? Math.max(1, (e?.version ?? 2) - 1)),
      data: { name: e?.name ?? item.name, variables: e?.variables ?? [] },
    };
  };

  const handleCheckUpdates = async () => {
    setBusy('pull');
    try {
      const token = await getValidToken();
      if (token && isRemoteLinked) {
        let pull = await controlApi.pullWorkspace(token, activeWorkspaceId, lastSyncedAt || undefined);
        const initialSummary = buildPullSummaryItems(pull, collections, folders, requests, environments, {
          pendingItems: pendingSync,
        });
        if (
          lastSyncedAt &&
          initialSummary.some(
            (s) =>
              (s.resourceType === 'collection' || s.resourceType === 'folder') &&
              s.action === 'created' &&
              !s.skippedStatus,
          )
        ) {
          // Collections & folders are always pulled in full, while requests are filtered by `since`.
          // Re-pull without `since` so requests inside newly restored collections/folders are included.
          pull = await controlApi.pullWorkspace(token, activeWorkspaceId);
        }
        const reconcile = findAutoReconcilablePendingItems({
          pendingItems: pendingSync,
          pull,
          localCols: collections,
          localFolders: folders,
          localReqs: requests,
          localEnvs: environments,
        });
        const summary = buildPullSummaryItems(pull, collections, folders, requests, environments, {
          pendingItems: pendingSync,
          resolvedSyncIds: new Set(reconcile.resolvedSyncIds),
        });
        const mergedCount = await mergePulledRemoteData(activeWorkspaceId, pull);
        const now = pull.serverTime || new Date().toISOString();
        localStorage.setItem(`api-space-last-sync:${activeWorkspaceId}`, now);
        setLastSyncedAt(now);
        const combinedSummary = [...summary, ...reconcile.summaryItems];
        setPullSummaryKind('pull');
        setPullSummary(combinedSummary.length > 0 ? combinedSummary : null);
        const autoNote =
          reconcile.resolvedSyncIds.length > 0
            ? ` (${reconcile.resolvedSyncIds.length} pending item(s) auto-resolved)`
            : '';
        showToast('success', `Pulled ${mergedCount} remote update(s) from Dontool - API Cloud${autoNote}`);
      } else {
        const now = new Date().toISOString();
        localStorage.setItem(`api-space-last-sync:${activeWorkspaceId}`, now);
        setLastSyncedAt(now);
        if (simulateConflict && activeItems.length > 0) {
          setResult({
            autoMerged: [],
            conflicts: [buildSimulatedConflictDetail(activeItems[0]!, collections, folders, requests, environments)],
            skipped: [],
          });
          showToast('info', 'Simulated 1 conflict from server check');
        } else {
          showToast('success', 'Workspace is up to date (Local Mode)');
        }
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Pull failed');
    } finally {
      setBusy(null);
    }
  };

  const handleResetLocalFromServer = async () => {
    setBusy('pull');
    try {
      const token = await getValidToken();
      if (!token || !isRemoteLinked) return;
      const pull = await controlApi.pullWorkspace(token, activeWorkspaceId);
      const resetSummary = buildResetSummaryItems(pull, collections, folders, requests, environments);
      const count = await replaceWorkspaceFromServer(activeWorkspaceId, pull);
      const now = pull.serverTime || new Date().toISOString();
      localStorage.setItem(`api-space-last-sync:${activeWorkspaceId}`, now);
      setLastSyncedAt(now);
      setConfirmResetLocal(false);
      setPullSummaryKind('reset');
      setPullSummary(resetSummary.length > 0 ? resetSummary : null);
      showToast(
        'success',
        resetSummary.length > 0
          ? `Reset local cache with ${count} item(s) (${resetSummary.length} difference(s) reverted)`
          : `Reset complete (${count} item(s)) — local data was already identical to server`,
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Reset from server failed');
    } finally {
      setBusy(null);
    }
  };

  const handleRunSync = async () => {
    if (chosenItems.length === 0) return;
    setBusy('push');
    try {
      const token = await getValidToken();
      if (token && (isRemoteLinked || (activeWs && activeWs.kind === 'shared'))) {
        let targetWorkspaceId = activeWorkspaceId;
        if (!isRemoteLinked && activeWs) {
          const { workspace } = await controlApi.createWorkspace(token, activeWs.name);
          await promoteLocalWorkspaceToRemoteId(activeWs.id, workspace);
          await bootstrapRemote();
          targetWorkspaceId = workspace.id;
        }

        const orderWeight: Record<PendingSyncRecord['resourceType'], number> = {
          collection: 0,
          folder: 1,
          request: 2,
          environment: 3,
        };
        const orderedItems = [...chosenItems].sort(
          (a, b) => orderWeight[a.resourceType] - orderWeight[b.resourceType],
        );
        const payload = orderedItems.map(buildSyncEntryPayload);
        const itemByResource = new Map(orderedItems.map((i) => [i.resourceId, i]));

        const allAutoMerged: SyncBatchResult['autoMerged'] = [];
        const allConflicts: ConflictItemDetail[] = [];
        const nextServerMap: typeof conflictServerMap = {};

        // Send per-type chunks (max 100/chunk) to avoid FK violations and
        // Cloudflare Worker subrequest limits (backend now does bulk upserts).
        const CHUNK_SIZE = 100;
        const typeOrder: Array<PendingSyncRecord['resourceType']> = ['collection', 'folder', 'request', 'environment'];
        const payloadByType = new Map<PendingSyncRecord['resourceType'], typeof payload>();
        for (const type of typeOrder) {
          payloadByType.set(type, payload.filter((p) => p.resourceType === type));
        }
        const orderedChunks: (typeof payload)[] = [];
        for (const type of typeOrder) {
          const items = payloadByType.get(type) ?? [];
          if (type === 'folder') {
            // Topologically group folders by depth (0 -> 1 -> 2 ...) so parent folders
            // are always committed to PostgreSQL before their child folders.
            const folderById = new Map(folders.map((f) => [f.id, f]));
            const depthCache = new Map<string, number>();
            const getDepth = (id: string, seen = new Set<string>()): number => {
              if (depthCache.has(id)) return depthCache.get(id)!;
              if (seen.has(id)) return 0;
              seen.add(id);
              const f = folderById.get(id);
              const d = f?.parentId && folderById.has(f.parentId) ? getDepth(f.parentId, seen) + 1 : 0;
              depthCache.set(id, d);
              return d;
            };
            const byDepth = new Map<number, typeof payload>();
            for (const p of items) {
              const d = p.action === 'delete' ? 999 : getDepth(p.resourceId);
              const arr = byDepth.get(d) ?? [];
              arr.push(p);
              byDepth.set(d, arr);
            }
            const sortedDepths = Array.from(byDepth.keys()).sort((a, b) => a - b);
            for (const d of sortedDepths) {
              const group = byDepth.get(d) ?? [];
              for (let i = 0; i < group.length; i += CHUNK_SIZE) {
                orderedChunks.push(group.slice(i, i + CHUNK_SIZE));
              }
            }
          } else {
            for (let i = 0; i < items.length; i += CHUNK_SIZE) {
              orderedChunks.push(items.slice(i, i + CHUNK_SIZE));
            }
          }
        }

        setSyncProgress({ done: 0, total: payload.length });
        let processedCount = 0;

        for (const chunk of orderedChunks) {
          const res = await controlApi.syncWorkspace(token, targetWorkspaceId, chunk);
          const resolvedSyncIdsInChunk: string[] = [];

          for (const m of res.autoMerged) {
            const item = itemByResource.get(m.clientId)!;
            const syncId =
              targetWorkspaceId !== activeWorkspaceId
                ? `${targetWorkspaceId}:${m.resourceType}:${item?.resourceId ?? m.clientId}`
                : item?.id ?? m.clientId;
            resolvedSyncIdsInChunk.push(syncId);
            allAutoMerged.push({
              syncId: item?.id ?? m.clientId,
              resourceType: m.resourceType,
              name: item?.name ?? m.clientId,
              locationPath: item ? buildResourceLocationPath(item, collections, folders, requests) : 'Workspace',
              action: m.action,
              syncedBy: m.syncedBy,
            });
          }

          // Incremental checkpoint: mark resolved & sync local versions immediately after each chunk succeeds
          // so a failure on a later chunk never forces re-syncing already committed items.
          if (resolvedSyncIdsInChunk.length > 0) {
            await markSyncItemsResolved(resolvedSyncIdsInChunk);
            await applySyncedVersions(
              targetWorkspaceId,
              res.autoMerged
                .filter((m) => m.version > 0)
                .map((m) => ({
                  resourceType: m.resourceType as PendingSyncRecord['resourceType'],
                  resourceId: m.clientId,
                  version: m.version,
                })),
            );
          }

          for (const c of res.conflicts) {
            const item = itemByResource.get(c.clientId)!;
            nextServerMap[item.id] = { serverData: c.serverData };
            allConflicts.push(
              buildConflictFromServerData({
                item,
                serverVersion: c.serverVersion,
                serverUpdatedBy: c.serverUpdatedBy,
                serverUpdatedAt: c.serverUpdatedAt,
                serverData: c.serverData,
                collections,
                folders,
                requests,
                environments,
              }),
            );
          }

          processedCount += chunk.length;
          setSyncProgress({ done: processedCount, total: payload.length });
        }
        setConflictServerMap(nextServerMap);

        const now = new Date().toISOString();
        localStorage.setItem(`api-space-last-sync:${targetWorkspaceId}`, now);
        setLastSyncedAt(now);
        setResult({ autoMerged: allAutoMerged, conflicts: allConflicts, skipped: [] });
        showToast(
          allConflicts.length === 0 ? 'success' : 'info',
          allConflicts.length === 0
            ? `Synced ${allAutoMerged.length} item(s) to Dontool - API Cloud`
            : `${allAutoMerged.length} synced, ${allConflicts.length} conflict(s) need review`,
        );
        return;
      }

      // Phase 1 Local Fallback / Simulation
      const autoMerged: SyncBatchResult['autoMerged'] = [];
      const conflicts: ConflictItemDetail[] = [];

      chosenItems.forEach((item, idx) => {
        const locationPath = buildResourceLocationPath(item, collections, folders, requests);
        if (simulateConflict && idx === 0 && item.action === 'upsert') {
          conflicts.push(buildSimulatedConflictDetail(item, collections, folders, requests, environments));
        } else {
          autoMerged.push({
            syncId: item.id,
            resourceType: item.resourceType,
            name: item.name,
            locationPath,
            action: item.action === 'delete' ? 'delete' : item.createdLocally ? 'create' : 'update',
            syncedBy: 'You (Local Staging)',
          });
        }
      });

      if (autoMerged.length > 0) {
        await markSyncItemsResolved(autoMerged.map((m) => m.syncId));
      }
      const now = new Date().toISOString();
      localStorage.setItem(`api-space-last-sync:${activeWorkspaceId}`, now);
      setLastSyncedAt(now);
      setResult({ autoMerged, conflicts, skipped: [] });
      showToast(
        conflicts.length === 0 ? 'success' : 'info',
        conflicts.length === 0
          ? `Synced ${autoMerged.length} item(s)`
          : `${autoMerged.length} merged, ${conflicts.length} conflict(s) need review`,
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setBusy(null);
      setSyncProgress(null);
    }
  };

  const handleResolveConflict = async (
    syncId: string,
    resolution: 'keep-local' | 'take-server' | 'skip',
  ) => {
    const target = result?.conflicts.find((c) => c.syncId === syncId);
    const token = await getValidToken();

    if (resolution !== 'skip' && target) {
      if (token && isRemoteLinked) {
        const pendingItem = pendingSync.find((p) => p.id === syncId);
        if (resolution === 'keep-local' && pendingItem) {
          const entry = buildSyncEntryPayload(pendingItem);
          const res = await controlApi.syncWorkspace(token, activeWorkspaceId, [
            { ...entry, expectedVersion: target.serverVersion },
          ]);
          if (res.autoMerged.length > 0) {
            await applySyncedVersions(
              activeWorkspaceId,
              res.autoMerged
                .filter((m) => m.version > 0)
                .map((m) => ({
                  resourceType: m.resourceType as PendingSyncRecord['resourceType'],
                  resourceId: m.clientId,
                  version: m.version,
                })),
            );
          }
        } else if (resolution === 'take-server') {
          await markSyncItemsResolved([syncId]);
          const pull = await controlApi.pullWorkspace(token, activeWorkspaceId);
          await mergePulledRemoteData(activeWorkspaceId, pull);
        }
      }
      await markSyncItemsResolved([syncId]);
    }

    setResult((prev) => {
      if (!prev) return null;
      return {
        autoMerged:
          resolution !== 'skip' && target
            ? [
              ...prev.autoMerged,
              {
                syncId: target.syncId,
                resourceType: target.resourceType,
                name: target.name,
                locationPath: target.locationPath,
                action: resolution,
                syncedBy: resolution === 'keep-local' ? session?.user.displayName || 'You' : target.serverUpdatedBy,
              },
            ]
            : prev.autoMerged,
        conflicts: prev.conflicts.filter((c) => c.syncId !== syncId),
        skipped:
          resolution === 'skip' && target
            ? [...prev.skipped, { syncId: target.syncId, name: target.name, resourceType: target.resourceType }]
            : prev.skipped,
      };
    });
    setInspectConflict(null);
    showToast(
      'info',
      resolution === 'skip'
        ? 'Conflict skipped (kept in local pending list)'
        : `Conflict resolved (${resolution})`,
    );
  };

  const renderActionLabel = (item: PendingSyncRecord) => {
    if (item.action === 'delete') return { text: 'DELETE', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' };
    if (item.createdLocally) return { text: 'CREATE', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' };
    return { text: 'UPDATE', cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' };
  };

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={`Sync Organization: ${activeWs?.name ?? 'Workspace'}`}
        subtitle={
          isRemoteLinked
            ? isViewer
              ? `Connected as ${session?.user.email} (Read-only). You can pull latest updates from Dontool - API Cloud.`
              : `Connected as ${session?.user.email}. Only selected changes are pushed to Dontool - API Cloud.`
            : 'Local staging mode. Sign in to Dontool - API Cloud to sync this Organization with your team.'
        }
        maxWidthClass="max-w-3xl"
      >
        {!result ? (
          <div className="space-y-4">
            <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-800">
              <div className="flex items-center gap-2 text-xs font-medium shrink-0">
                <button
                  type="button"
                  onClick={() => setTab('pending')}
                  className={`px-3 py-2 border-b-2 transition-colors whitespace-nowrap ${tab === 'pending'
                    ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
                    }`}
                >
                  Ready to Sync ({activeItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('ignored')}
                  className={`px-3 py-2 border-b-2 transition-colors whitespace-nowrap ${tab === 'ignored'
                    ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
                    }`}
                >
                  Ignored / Local-Only ({ignoredItems.length})
                </button>
              </div>
              <div className="flex items-center gap-2 pb-1.5 shrink-0">
                {lastSyncedAt && (
                  <span className="text-[10px] text-slate-400 dark:text-zinc-500 font-mono whitespace-nowrap">
                    Last pull: {formatTimeColon(lastSyncedAt)}
                  </span>
                )}
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleCheckUpdates}
                  title="Pull incremental updates from server (delta since last sync)"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {busy === 'pull' ? <InlineSpinner /> : <CloudDownload className="w-3.5 h-3.5" />}
                  {busy === 'pull' ? 'Checking...' : 'Check Updates (Pull)'}
                </button>
                {isRemoteLinked && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirmResetLocal((v) => !v)}
                    title="Clear local duplicates and pull a clean 1:1 copy from Dontool - API Cloud"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 dark:border-amber-800/70 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Local
                  </button>
                )}
              </div>
            </div>

            {confirmResetLocal && (
              <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-amber-900 dark:text-amber-200">
                  Clear local cache for this organization (removes local duplicates) and pull a clean copy from Dontool - API Cloud? Team members are unaffected.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmResetLocal(false)}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleResetLocalFromServer}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-50"
                  >
                    {busy === 'pull' && <InlineSpinner className="w-3 h-3" />}
                    {busy === 'pull' ? 'Pulling...' : 'Confirm Reset & Pull'}
                  </button>
                </div>
              </div>
            )}

            {pullSummary && pullSummary.length > 0 && (
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    {pullSummaryKind === 'reset'
                      ? `Reset Local: ${pullSummary.length} Difference(s) Reverted from Server`
                      : `Pulled ${pullSummary.length} Update(s) from Server`}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPullSummary(null)}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                    title="Dismiss pull summary"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-emerald-200/60 dark:divide-emerald-900/50 border border-emerald-200/70 dark:border-emerald-900/50 rounded bg-white dark:bg-zinc-900">
                  {(() => {
                    const renderPullRow = (pItem: PullSummaryItem, depth: number, hasChildren?: boolean, nodeKey?: string, isCollapsed?: boolean) => (
                      <div
                        key={`${pItem.resourceType}:${pItem.id}`}
                        style={{ paddingLeft: `${10 + depth * 18}px` }}
                        className="flex items-center justify-between gap-2 pr-2.5 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-zinc-800/40"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {hasChildren && nodeKey && (
                              <button
                                type="button"
                                onClick={() => setCollapsedPullKeys((p) => ({ ...p, [nodeKey]: !p[nodeKey] }))}
                                className="p-0.5 -ml-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 shrink-0"
                              >
                                {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            )}
                            <span className="px-1.5 py-0.2 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 shrink-0">
                              {formatResourceTypeLabel(pItem.resourceType)}
                            </span>
                            {pItem.method && (
                              <span className={`font-mono text-[10px] font-semibold shrink-0 ${METHOD_TEXT_CLASSES[pItem.method as keyof typeof METHOD_TEXT_CLASSES] ?? ''}`}>
                                {pItem.method}
                              </span>
                            )}
                            <span className="truncate font-medium text-slate-800 dark:text-zinc-200">{pItem.name}</span>
                            <span
                              className={`text-[10px] font-mono px-1 rounded shrink-0 ${pItem.action === 'created'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : pItem.action === 'auto-resolved'
                                  ? 'bg-teal-500/15 text-teal-600 dark:text-teal-400'
                                  : pItem.action === 'reverted'
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : pItem.action === 'removed' || pItem.action === 'server-deleted'
                                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                      : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                }`}
                            >
                              {pItem.action === 'created'
                                ? 'NEW'
                                : pItem.action === 'auto-resolved'
                                  ? 'AUTO-RESOLVED'
                                  : pItem.action === 'reverted'
                                    ? 'REVERTED'
                                    : pItem.action === 'removed'
                                      ? 'REMOVED'
                                      : pItem.action === 'server-deleted'
                                        ? 'DELETED ON SERVER'
                                        : 'UPDATED'}
                            </span>
                            {pItem.skippedStatus && (
                              <span className="text-[10px] font-mono px-1 rounded shrink-0 bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                {pItem.skippedStatus === 'ignored' ? 'SKIPPED (IGNORED)' : 'SKIPPED (LOCAL PENDING)'}
                              </span>
                            )}
                          </div>
                          {pItem.url && (
                            <div className="text-[10px] text-slate-400 dark:text-zinc-500 truncate mt-0.5 font-mono">
                              {pItem.url}
                            </div>
                          )}
                          {pItem.changeSummary.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {pItem.changeSummary.map((s) => (
                                <span key={s} className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                                  {s}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        {pItem.beforeSnapshot && pItem.afterSnapshot && (
                          <button
                            type="button"
                            onClick={() => setInspectPullDiff(pItem)}
                            className="px-2 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-[10px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
                          >
                            Diff
                          </button>
                        )}
                      </div>
                    );

                    const renderPullNode = (node: ResourceTreeNode<PullSummaryItem>): React.ReactNode => {
                      const hasChildren = node.children.length > 0;
                      const nodeKey = `pull:${node.key}`;
                      const isCollapsed = Boolean(collapsedPullKeys[nodeKey]);
                      return (
                        <div key={nodeKey}>
                          {node.item ? (
                            renderPullRow(node.item, node.depth, hasChildren, nodeKey, isCollapsed)
                          ) : (
                            <div
                              style={{ paddingLeft: `${10 + node.depth * 18}px` }}
                              className="flex items-center gap-1.5 pr-2.5 py-1.5 text-xs bg-slate-50/70 dark:bg-zinc-900/60"
                            >
                              {hasChildren && (
                                <button
                                  type="button"
                                  onClick={() => setCollapsedPullKeys((p) => ({ ...p, [nodeKey]: !p[nodeKey] }))}
                                  className="p-0.5 -ml-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 shrink-0"
                                >
                                  {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                              )}
                              <span className="px-1.5 py-0.2 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 shrink-0">
                                {formatResourceTypeLabel(node.resourceType)}
                              </span>
                              <span className="truncate font-semibold text-slate-600 dark:text-zinc-300">{node.name}</span>
                            </div>
                          )}
                          {hasChildren && !isCollapsed && node.children.map((child) => renderPullNode(child))}
                        </div>
                      );
                    };

                    return (
                      <>
                        {pullSummaryTree.roots.map((root) => renderPullNode(root))}
                        {pullSummaryTree.environments.length > 0 && (
                          <div>
                            <div className="px-2.5 py-1 bg-slate-50/70 dark:bg-zinc-900/60 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                              Environments
                            </div>
                            {pullSummaryTree.environments.map((envItem) => renderPullRow(envItem, 0))}
                          </div>
                        )}
                        {pullSummaryTree.orphans.map((orf) => renderPullRow(orf, 0))}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {tab === 'pending' ? (
              activeItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                  Everything is up to date. No pending local changes to sync.
                </div>
              ) : (
                <>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Local changes queued for Dontool - API Cloud. Uncheck to skip for now, or ignore to keep local-only on this device.
                  </p>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-zinc-300 font-medium">
                      {chosenItems.length} of {activeItems.length} change(s) selected
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          const all: Record<string, boolean> = {};
                          activeItems.forEach((p) => {
                            all[p.id] = true;
                          });
                          setSelectedIds(all);
                        }}
                        className="text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIds({})}
                        className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
                      >
                        Clear
                      </button>
                      {chosenItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'ignore-selected', items: chosenItems })}
                          className="text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          Ignore Selected
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200/70 dark:divide-zinc-800/70">
                    {(() => {
                      const renderPendingItemRow = (item: PendingSyncRecord, depth: number) => {
                        const badge = renderActionLabel(item);
                        const reqObj = item.resourceType === 'request'
                          ? requests.find((r) => r.id === item.resourceId)
                          : undefined;
                        const canDiff = item.action === 'upsert' && Boolean(item.beforeSnapshot);
                        return (
                          <div
                            key={item.id}
                            style={{ paddingLeft: `${12 + depth * 18}px` }}
                            className="flex items-center justify-between gap-3 pr-3 py-2 text-xs bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                          >
                            <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedIds[item.id])}
                                onChange={(e) =>
                                  setSelectedIds((p) =>
                                    applyCascadeSelection(p, activeItems, item.id, e.target.checked),
                                  )
                                }
                                className="h-3.5 w-3.5 accent-indigo-600 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="px-1.5 py-0.5 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 shrink-0">
                                    {formatResourceTypeLabel(item.resourceType)}
                                  </span>
                                  {reqObj && (
                                    <span className={`font-mono text-[10px] font-semibold shrink-0 ${METHOD_TEXT_CLASSES[reqObj.method]}`}>
                                      {reqObj.method}
                                    </span>
                                  )}
                                  <span className="truncate font-medium text-slate-800 dark:text-zinc-200">
                                    {item.name}
                                  </span>
                                </div>
                                {reqObj?.template.url && (
                                  <div className="text-[10px] text-slate-400 dark:text-zinc-500 truncate mt-0.5 font-mono">
                                    {reqObj.template.url}
                                  </div>
                                )}
                                {item.changeSummary && item.changeSummary.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {item.changeSummary.map((summary) => (
                                      <span
                                        key={summary}
                                        className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300"
                                      >
                                        {summary}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </label>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {canDiff && (
                                <button
                                  type="button"
                                  onClick={() => setInspectDiffItem(item)}
                                  title="Open Before & After diff viewer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-[10px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                                >
                                  Diff
                                </button>
                              )}
                              <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${badge.cls}`}>
                                {badge.text}
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'ignore-single', item })}
                                title="Ignore item (keep local only)"
                                className="p-1 rounded text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      };

                      const renderNode = (node: SyncTreeNode): React.ReactNode => {
                        const hasChildren = node.children.length > 0;
                        const isCollapsed = Boolean(collapsedTreeKeys[`pending:${node.key}`]);
                        return (
                          <div key={node.key} className="divide-y divide-slate-200/50 dark:divide-zinc-800/50">
                            {node.item ? (
                              <div className="relative">
                                {hasChildren && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCollapsedTreeKeys((p) => ({
                                        ...p,
                                        [`pending:${node.key}`]: !isCollapsed,
                                      }))
                                    }
                                    style={{ left: `${4 + node.depth * 22}px` }}
                                    className="absolute top-2.5 z-10 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                                    aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                                  >
                                    {isCollapsed ? (
                                      <ChevronRight className="w-3 h-3" />
                                    ) : (
                                      <ChevronDown className="w-3 h-3" />
                                    )}
                                  </button>
                                )}
                                {renderPendingItemRow(node.item, node.depth + (hasChildren ? 0.6 : 0))}
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  hasChildren &&
                                  setCollapsedTreeKeys((p) => ({
                                    ...p,
                                    [`pending:${node.key}`]: !isCollapsed,
                                  }))
                                }
                                style={{ paddingLeft: `${10 + node.depth * 22}px` }}
                                className="w-full flex items-center gap-1.5 pr-3 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 bg-slate-50/80 dark:bg-zinc-950/50 hover:bg-slate-100/70 dark:hover:bg-zinc-900/60 text-left"
                              >
                                {hasChildren ? (
                                  isCollapsed ? (
                                    <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                                  )
                                ) : null}
                                {node.resourceType === 'collection' ? (
                                  <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                                ) : (
                                  <FolderIcon className="w-3 h-3 shrink-0 text-slate-400" />
                                )}
                                <span className="truncate">{node.name}</span>
                              </button>
                            )}
                            {!isCollapsed && node.children.map((child) => renderNode(child))}
                          </div>
                        );
                      };

                      return (
                        <>
                          {activeTree.roots.map((root) => renderNode(root))}
                          {activeTree.environments.map((envItem) => renderPendingItemRow(envItem, 0))}
                          {activeTree.orphans.length > 0 && (
                            <div className="divide-y divide-slate-200/50 dark:divide-zinc-800/50">
                              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 bg-slate-50/70 dark:bg-zinc-950/50">
                                Deleted / Unlinked Items
                              </div>
                              {activeTree.orphans.map((orphan) => renderPendingItemRow(orphan, 0))}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {!isRemoteLinked && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={simulateConflict}
                        onChange={(e) => setSimulateConflict(e.target.checked)}
                        className="accent-indigo-600"
                      />
                      Preview 409 Conflict Compare UI on first item (Phase 1 local simulation)
                    </label>
                  )}
                </>
              )
            ) : ignoredItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                No ignored items. Use the eye-off icon on any pending item to keep it local-only.
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Kept only on this device—excluded from cloud sync and the Sync badge count.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 dark:text-zinc-300 font-medium">
                    {chosenIgnoredItems.length} of {ignoredItems.length} item(s) selected
                  </span>
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const all: Record<string, boolean> = {};
                        ignoredItems.forEach((p) => {
                          all[p.id] = true;
                        });
                        setIgnoredSelectedIds(all);
                      }}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setIgnoredSelectedIds({})}
                      className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
                    >
                      Clear
                    </button>
                    {chosenIgnoredItems.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'restore-selected', items: chosenIgnoredItems })}
                          className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                        >
                          Restore Selected ({chosenIgnoredItems.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'delete-ignored-selected', items: chosenIgnoredItems })}
                          className="text-rose-600 dark:text-rose-400 hover:underline font-medium"
                        >
                          Delete Selected ({chosenIgnoredItems.length})
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'restore-all', items: ignoredItems })}
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 font-medium"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore All
                    </button>
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200/70 dark:divide-zinc-800/70">
                  {(() => {
                    const renderIgnoredItemRow = (item: PendingSyncRecord, depth: number) => {
                      const reqObj = item.resourceType === 'request'
                        ? requests.find((r) => r.id === item.resourceId)
                        : undefined;
                      return (
                        <div
                          key={item.id}
                          style={{ paddingLeft: `${12 + depth * 22}px` }}
                          className="flex items-center justify-between gap-3 pr-3 py-2 text-xs bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                        >
                          <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(ignoredSelectedIds[item.id])}
                              onChange={(e) =>
                                setIgnoredSelectedIds((p) =>
                                  applyCascadeSelection(p, ignoredItems, item.id, e.target.checked),
                                )
                              }
                              className="h-3.5 w-3.5 accent-indigo-600 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-500 shrink-0">
                                  {formatResourceTypeLabel(item.resourceType)}
                                </span>
                                {reqObj && (
                                  <span className={`font-mono text-[10px] font-semibold shrink-0 ${METHOD_TEXT_CLASSES[reqObj.method]}`}>
                                    {reqObj.method}
                                  </span>
                                )}
                                <span className="truncate font-medium text-slate-700 dark:text-zinc-300">
                                  {item.name}
                                </span>
                              </div>
                              {reqObj?.template.url && (
                                <div className="text-[10px] text-slate-400 truncate mt-0.5 font-mono">
                                  {reqObj.template.url}
                                </div>
                              )}
                            </div>
                          </label>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ type: 'restore-single', item })}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
                            >
                              <Eye className="w-3 h-3" />
                              Move to Sync
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ type: 'delete-ignored', item })}
                              title="Delete item from Ignored list and sidebar"
                              aria-label={`Delete ${item.name}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900/60 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    };

                    const renderIgnoredNode = (node: SyncTreeNode): React.ReactNode => {
                      const hasChildren = node.children.length > 0;
                      const isCollapsed = Boolean(collapsedTreeKeys[`ignored:${node.key}`]);
                      return (
                        <div key={node.key} className="divide-y divide-slate-200/50 dark:divide-zinc-800/50">
                          {node.item ? (
                            <div className="relative">
                              {hasChildren && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCollapsedTreeKeys((p) => ({
                                      ...p,
                                      [`ignored:${node.key}`]: !isCollapsed,
                                    }))
                                  }
                                  style={{ left: `${4 + node.depth * 22}px` }}
                                  className="absolute top-2.5 z-10 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                                  aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              {renderIgnoredItemRow(node.item, node.depth + (hasChildren ? 0.6 : 0))}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                hasChildren &&
                                setCollapsedTreeKeys((p) => ({
                                  ...p,
                                  [`ignored:${node.key}`]: !isCollapsed,
                                }))
                              }
                              style={{ paddingLeft: `${10 + node.depth * 22}px` }}
                              className="w-full flex items-center gap-1.5 pr-3 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 bg-slate-50/80 dark:bg-zinc-950/50 hover:bg-slate-100/70 dark:hover:bg-zinc-900/60 text-left"
                            >
                              {hasChildren ? (
                                isCollapsed ? (
                                  <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                                ) : (
                                  <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                                )
                              ) : null}
                              {node.resourceType === 'collection' ? (
                                <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                              ) : (
                                <FolderIcon className="w-3 h-3 shrink-0 text-slate-400" />
                              )}
                              <span className="truncate">{node.name}</span>
                            </button>
                          )}
                          {!isCollapsed && node.children.map((child) => renderIgnoredNode(child))}
                        </div>
                      );
                    };

                    return (
                      <>
                        {ignoredTree.roots.map((root) => renderIgnoredNode(root))}
                        {ignoredTree.environments.map((envItem) => renderIgnoredItemRow(envItem, 0))}
                        {ignoredTree.orphans.length > 0 && (
                          <div className="divide-y divide-slate-200/50 dark:divide-zinc-800/50">
                            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 bg-slate-50/70 dark:bg-zinc-950/50">
                              Deleted / Unlinked Items
                            </div>
                            {ignoredTree.orphans.map((orphan) => renderIgnoredItemRow(orphan, 0))}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {busy === 'push' && syncProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-medium">
                  <span className="text-slate-600 dark:text-zinc-300">
                    Syncing to Dontool - API Cloud...
                  </span>
                  <span className="font-mono text-indigo-600 dark:text-indigo-400">
                    {syncProgress.done} / {syncProgress.total} (
                    {syncProgress.total > 0
                      ? Math.min(100, Math.round((syncProgress.done / syncProgress.total) * 100))
                      : 0}
                    %)
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-indigo-600 dark:bg-indigo-500 transition-transform duration-300 ease-out will-change-transform"
                    style={{
                      transform: `scaleX(${syncProgress.total > 0
                        ? Math.max(0.02, Math.min(1, syncProgress.done / syncProgress.total))
                        : 0
                        })`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                Close
              </button>
              {!isViewer && tab === 'pending' && activeItems.length > 0 && (
                <button
                  type="button"
                  disabled={chosenItems.length === 0 || busy !== null}
                  onClick={handleRunSync}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  {busy === 'push'
                    ? syncProgress
                      ? `Syncing (${syncProgress.done}/${syncProgress.total})...`
                      : 'Syncing...'
                    : `Sync Selected (${chosenItems.length})`}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                Auto-Merged ({result.autoMerged.length})
              </div>
              {result.autoMerged.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400">No auto-merged items.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800 text-xs">
                  {result.autoMerged.map((m) => (
                    <div key={m.syncId} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-slate-500">
                            {formatResourceTypeLabel(m.resourceType)}
                          </span>
                          <span className="truncate font-medium text-slate-800 dark:text-zinc-200">
                            {m.name}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.locationPath}</div>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400 shrink-0">
                        {m.syncedBy}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {result.conflicts.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="w-4 h-4" />
                  Conflicts ({result.conflicts.length}) — Action Required
                </div>
                <div className="border border-amber-200 dark:border-amber-900/60 rounded-lg divide-y divide-amber-200 dark:divide-amber-900/60 text-xs">
                  {result.conflicts.map((c) => (
                    <div key={c.syncId} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-amber-50/40 dark:bg-amber-950/20">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                            {formatResourceTypeLabel(c.resourceType)}
                          </span>
                          <span className="font-medium text-slate-900 dark:text-zinc-100 truncate">
                            {c.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {c.locationPath} · Changed: {c.changes.map((x) => x.section).join(', ')}
                        </div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-400">
                          Local v{c.localVersion} vs Server v{c.serverVersion} (by {c.serverUpdatedBy})
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectConflict(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-amber-800 dark:text-amber-200 hover:bg-amber-50 shrink-0"
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        Compare
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.skipped.length > 0 && (
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                Skipped ({result.skipped.length}): {result.skipped.map((s) => s.name).join(', ')} — kept in local pending list.
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConflictCompareModal
        conflict={inspectConflict}
        onClose={() => setInspectConflict(null)}
        onResolve={handleResolveConflict}
      />

      <SyncDiffPreview
        item={inspectDiffItem}
        afterSnapshot={inspectDiffItem ? getAfterSnapshot(inspectDiffItem) : undefined}
        locationPath={
          inspectDiffItem
            ? buildResourceLocationPath(inspectDiffItem, collections, folders, requests)
            : undefined
        }
        onClose={() => setInspectDiffItem(null)}
      />

      <SyncDiffPreview
        item={
          inspectPullDiff
            ? {
              id: inspectPullDiff.id,
              workspaceId: activeWorkspaceId,
              resourceType: inspectPullDiff.resourceType,
              resourceId: inspectPullDiff.id,
              action: 'upsert',
              name: inspectPullDiff.name,
              updatedAt: '',
              beforeSnapshot: inspectPullDiff.beforeSnapshot,
            }
            : null
        }
        afterSnapshot={inspectPullDiff?.afterSnapshot}
        locationPath={inspectPullDiff?.locationPath}
        onClose={() => setInspectPullDiff(null)}
      />

      {confirmAction && (
        <ConfirmDialog
          open
          title={
            confirmAction.type === 'ignore-selected'
              ? `Ignore ${confirmAction.items.length} Selected Change(s)?`
              : confirmAction.type === 'ignore-single'
                ? `Keep "${confirmAction.item.name}" Local-Only?`
                : confirmAction.type === 'restore-all'
                  ? `Restore All ${confirmAction.items.length} Item(s) to Sync?`
                  : confirmAction.type === 'restore-selected'
                    ? `Restore ${confirmAction.items.length} Selected Item(s) to Sync?`
                    : confirmAction.type === 'delete-ignored-selected'
                      ? `Delete ${confirmAction.items.length} Selected Item(s)?`
                      : confirmAction.type === 'delete-ignored'
                        ? `Delete "${confirmAction.item.name}"?`
                        : `Move "${confirmAction.item.name}" to Ready to Sync?`
          }
          message={
            confirmAction.type === 'ignore-selected'
              ? `These ${confirmAction.items.length} item(s) will move to Ignored / Local-Only. They stay on this device, won't be pushed to Dontool - API Cloud, and won't count toward the Sync badge. You can restore them anytime.`
              : confirmAction.type === 'ignore-single'
                ? `This ${formatResourceTypeLabel(confirmAction.item.resourceType).toLowerCase()} will move to Ignored / Local-Only. It stays on this device and won't be pushed to Dontool - API Cloud until you move it back.`
                : confirmAction.type === 'restore-all'
                  ? `All ${confirmAction.items.length} local-only item(s) will return to Ready to Sync, count toward the Sync badge, and be eligible to push to Dontool - API Cloud.`
                  : confirmAction.type === 'restore-selected'
                    ? `These ${confirmAction.items.length} selected item(s) will return to Ready to Sync and be eligible to push to Dontool - API Cloud.`
                    : confirmAction.type === 'delete-ignored-selected'
                      ? `These ${confirmAction.items.length} selected item(s) will be removed from Ignored / Local-Only (and from your sidebar if still present locally).`
                      : confirmAction.type === 'delete-ignored'
                        ? confirmAction.item.action === 'delete'
                          ? `Remove this deleted entry from Ignored / Local-Only?`
                          : confirmAction.item.createdLocally
                            ? `This local-only ${formatResourceTypeLabel(confirmAction.item.resourceType).toLowerCase()} will be permanently removed from both this list and your sidebar.`
                            : `This ${formatResourceTypeLabel(confirmAction.item.resourceType).toLowerCase()} will be removed from your sidebar and queued as a DELETE for cloud sync.`
                        : `This ${formatResourceTypeLabel(confirmAction.item.resourceType).toLowerCase()} will return to Ready to Sync and be included in future cloud syncs.`
          }
          confirmLabel={
            confirmAction.type === 'ignore-selected'
              ? `Ignore (${confirmAction.items.length})`
              : confirmAction.type === 'ignore-single'
                ? 'Move to Local-Only'
                : confirmAction.type === 'restore-all'
                  ? `Restore All (${confirmAction.items.length})`
                  : confirmAction.type === 'restore-selected'
                    ? `Restore (${confirmAction.items.length})`
                    : confirmAction.type === 'delete-ignored-selected'
                      ? `Delete (${confirmAction.items.length})`
                      : confirmAction.type === 'delete-ignored'
                        ? 'Delete Permanently'
                        : 'Move to Sync'
          }
          confirmVariant={
            confirmAction.type === 'delete-ignored' || confirmAction.type === 'delete-ignored-selected'
              ? 'danger'
              : confirmAction.type === 'ignore-selected' || confirmAction.type === 'ignore-single'
                ? 'amber'
                : 'primary'
          }
          onCancel={() => setConfirmAction(null)}
          onConfirm={async () => {
            const action = confirmAction;
            setConfirmAction(null);
            if (action.type === 'ignore-selected') {
              await setSyncItemIgnored(action.items.map((i) => i.id), true);
              setSelectedIds({});
              showToast('info', `Moved ${action.items.length} item(s) to Ignored / Local-Only`);
            } else if (action.type === 'ignore-single') {
              await setSyncItemIgnored([action.item.id], true);
              setSelectedIds((prev) => {
                const next = { ...prev };
                delete next[action.item.id];
                return next;
              });
              showToast('info', `Moved "${action.item.name}" to Ignored / Local-Only`);
            } else if (action.type === 'restore-all' || action.type === 'restore-selected') {
              await setSyncItemIgnored(action.items.map((i) => i.id), false);
              setSelectedIds((prev) => {
                const next = { ...prev };
                action.items.forEach((i) => {
                  next[i.id] = true;
                });
                return next;
              });
              setIgnoredSelectedIds({});
              setTab('pending');
              showToast('success', `Restored ${action.items.length} item(s) to Ready to Sync`);
            } else if (action.type === 'delete-ignored-selected') {
              const tombstones = action.items.filter((i) => i.action === 'delete').map((i) => i.id);
              if (tombstones.length > 0) {
                const cascadeIds = collectCascadeDescendantSyncIds(
                  tombstones,
                  pendingSync,
                  folders,
                  requests,
                );
                await markSyncItemsResolved(cascadeIds);
                localStorage.removeItem(`api-space-last-sync:${activeWorkspaceId}`);
                setLastSyncedAt(null);
              }
              for (const target of action.items.filter((i) => i.action !== 'delete')) {
                if (target.resourceType === 'collection') await deleteCollection(target.resourceId);
                else if (target.resourceType === 'folder') await deleteFolder(target.resourceId);
                else if (target.resourceType === 'request') await deleteRequest(target.resourceId);
                else await deleteEnvironments([target.resourceId]);
              }
              setIgnoredSelectedIds({});
              showToast('success', `Deleted ${action.items.length} item(s) from Ignored list`);
            } else if (action.type === 'delete-ignored') {
              const target = action.item;
              if (target.action === 'delete') {
                const cascadeIds = collectCascadeDescendantSyncIds(
                  [target.id],
                  pendingSync,
                  folders,
                  requests,
                );
                await markSyncItemsResolved(cascadeIds);
                localStorage.removeItem(`api-space-last-sync:${activeWorkspaceId}`);
                setLastSyncedAt(null);
              } else if (target.resourceType === 'collection') {
                await deleteCollection(target.resourceId);
              } else if (target.resourceType === 'folder') {
                await deleteFolder(target.resourceId);
              } else if (target.resourceType === 'request') {
                await deleteRequest(target.resourceId);
              } else {
                await deleteEnvironments([target.resourceId]);
              }
              showToast('success', `Deleted "${target.name}" from Ignored list and sidebar`);
            } else {
              await setSyncItemIgnored([action.item.id], false);
              setSelectedIds((prev) => ({ ...prev, [action.item.id]: true }));
              showToast('success', `Moved "${action.item.name}" to Ready to Sync`);
            }
          }}
        />
      )}
    </>
  );
}
