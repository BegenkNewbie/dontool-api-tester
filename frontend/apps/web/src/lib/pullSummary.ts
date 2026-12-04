import type { Collection, Environment, Folder, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord, PendingSyncSnapshot } from './db.js';
import { buildEnvironmentSnapshot, buildRequestSnapshot, computeSyncChangeSummary } from './syncDiff.js';

export interface PullSummaryItem {
  id: string;
  resourceType: PendingSyncRecord['resourceType'];
  name: string;
  action: 'created' | 'updated' | 'auto-resolved' | 'reverted' | 'removed' | 'server-deleted';
  skippedStatus?: 'pending' | 'ignored';
  method?: string;
  url?: string;
  locationPath: string;
  parentCollectionId?: string;
  parentFolderId?: string | null;
  changeSummary: string[];
  beforeSnapshot?: PendingSyncSnapshot;
  afterSnapshot?: PendingSyncSnapshot;
}

export interface PullRemotePayload {
  collections: Array<{ id: string; name: string }>;
  folders: Array<{ id: string; collection_id: string; parent_id: string | null; name: string }>;
  requests: Array<{
    id: string;
    collection_id: string;
    folder_id: string | null;
    name: string;
    method: SavedRequest['method'];
    template: SavedRequest['template'];
    sort_key: number;
    version: number;
    updated_at: string;
  }>;
  activeRequestIds?: string[];
  environments: Array<{ id: string; name: string; version?: number }>;
  environmentVariables: Array<{
    id: string;
    environment_id: string;
    key: string;
    value: string;
    enabled: boolean;
  }>;
}

export function buildPullSummaryItems(
  pull: PullRemotePayload,
  localCols: Collection[],
  localFolders: Folder[],
  localReqs: SavedRequest[],
  localEnvs: Environment[],
  options?: {
    pendingItems?: PendingSyncRecord[];
    resolvedSyncIds?: Set<string>;
  },
): PullSummaryItem[] {
  const colMap = new Map(localCols.map((c) => [c.id, c]));
  const fldMap = new Map(localFolders.map((f) => [f.id, f]));
  const reqMap = new Map(localReqs.map((r) => [r.id, r]));
  const envMap = new Map(localEnvs.map((e) => [e.id, e]));
  const pendingByResource = new Map((options?.pendingItems ?? []).map((p) => [p.resourceId, p]));
  const resolveSkippedStatus = (resourceId: string): 'pending' | 'ignored' | undefined => {
    const p = pendingByResource.get(resourceId);
    if (!p || options?.resolvedSyncIds?.has(p.id)) return undefined;
    return p.ignored ? 'ignored' : 'pending';
  };

  const remoteColNames = new Map(pull.collections.map((c) => [c.id, c.name]));
  const remoteFldMap = new Map(pull.folders.map((f) => [f.id, f]));

  const resolvePath = (collectionId: string, folderId: string | null): string => {
    const parts: string[] = [];
    const colName = remoteColNames.get(collectionId) ?? colMap.get(collectionId)?.name;
    if (colName) parts.push(colName);
    const chain: string[] = [];
    let cur = folderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const rf = remoteFldMap.get(cur);
      const lf = fldMap.get(cur);
      const name = rf?.name ?? lf?.name;
      if (!name) break;
      chain.unshift(name);
      cur = rf ? rf.parent_id : lf?.parentId ?? null;
    }
    return [...parts, ...chain].join(' / ') || 'Workspace Root';
  };

  const items: PullSummaryItem[] = [];

  for (const rc of pull.collections) {
    const prev = colMap.get(rc.id);
    const skippedStatus = resolveSkippedStatus(rc.id);
    if (!prev) {
      items.push({
        id: rc.id,
        resourceType: 'collection',
        name: rc.name,
        action: 'created',
        ...(skippedStatus ? { skippedStatus } : {}),
        locationPath: 'Workspace Root',
        changeSummary: ['New collection'],
      });
    } else if (prev.name !== rc.name) {
      const beforeSnapshot = { name: prev.name };
      const afterSnapshot = { name: rc.name };
      items.push({
        id: rc.id,
        resourceType: 'collection',
        name: rc.name,
        action: 'updated',
        ...(skippedStatus ? { skippedStatus } : {}),
        locationPath: 'Workspace Root',
        changeSummary: computeSyncChangeSummary('collection', beforeSnapshot, afterSnapshot),
        beforeSnapshot,
        afterSnapshot,
      });
    }
  }

  for (const rf of pull.folders) {
    const prev = fldMap.get(rf.id);
    const loc = resolvePath(rf.collection_id, rf.parent_id);
    const skippedStatus = resolveSkippedStatus(rf.id);
    if (!prev) {
      items.push({
        id: rf.id,
        resourceType: 'folder',
        name: rf.name,
        action: 'created',
        ...(skippedStatus ? { skippedStatus } : {}),
        locationPath: loc,
        parentCollectionId: rf.collection_id,
        parentFolderId: rf.parent_id,
        changeSummary: ['New sub-collection'],
      });
    } else if (
      prev.name !== rf.name ||
      prev.collectionId !== rf.collection_id ||
      (prev.parentId ?? null) !== (rf.parent_id ?? null)
    ) {
      const prevLoc = resolvePath(prev.collectionId, prev.parentId);
      const beforeSnapshot = { name: prev.name, locationKey: prevLoc };
      const afterSnapshot = { name: rf.name, locationKey: loc };
      const summary = computeSyncChangeSummary('folder', beforeSnapshot, afterSnapshot);
      if (prev.collectionId !== rf.collection_id || (prev.parentId ?? null) !== (rf.parent_id ?? null)) {
        summary.push('Moved location');
      }
      items.push({
        id: rf.id,
        resourceType: 'folder',
        name: rf.name,
        action: 'updated',
        ...(skippedStatus ? { skippedStatus } : {}),
        locationPath: loc,
        parentCollectionId: rf.collection_id,
        parentFolderId: rf.parent_id,
        changeSummary: summary,
        beforeSnapshot,
        afterSnapshot,
      });
    }
  }

  for (const rr of pull.requests) {
    const prev = reqMap.get(rr.id);
    const loc = resolvePath(rr.collection_id, rr.folder_id);
    const skippedStatus = resolveSkippedStatus(rr.id);
    const nextReq: SavedRequest = {
      id: rr.id,
      workspaceId: prev?.workspaceId ?? '',
      collectionId: rr.collection_id,
      folderId: rr.folder_id,
      name: rr.name,
      method: rr.method,
      template: rr.template,
      sortKey: rr.sort_key,
      version: rr.version,
      updatedAt: rr.updated_at,
    };
    const afterSnapshot = { ...buildRequestSnapshot(nextReq), locationKey: loc };
    if (!prev) {
      items.push({
        id: rr.id,
        resourceType: 'request',
        name: rr.name,
        action: 'created',
        ...(skippedStatus ? { skippedStatus } : {}),
        method: rr.method,
        url: rr.template.url,
        locationPath: loc,
        parentCollectionId: rr.collection_id,
        parentFolderId: rr.folder_id,
        changeSummary: ['New request'],
        afterSnapshot,
      });
    } else {
      const prevLoc = resolvePath(prev.collectionId, prev.folderId);
      const beforeSnapshot = { ...buildRequestSnapshot(prev), locationKey: prevLoc };
      const diffSummary = computeSyncChangeSummary('request', beforeSnapshot, afterSnapshot);
      if (
        (prev.collectionId !== rr.collection_id || (prev.folderId ?? null) !== (rr.folder_id ?? null)) &&
        !diffSummary.includes('Moved location')
      ) {
        diffSummary.unshift('Moved location');
      }
      if (diffSummary.length > 0) {
        items.push({
          id: rr.id,
          resourceType: 'request',
          name: rr.name,
          action: 'updated',
          ...(skippedStatus ? { skippedStatus } : {}),
          method: rr.method,
          url: rr.template.url,
          locationPath: loc,
          parentCollectionId: rr.collection_id,
          parentFolderId: rr.folder_id,
          changeSummary: diffSummary,
          beforeSnapshot,
          afterSnapshot,
        });
      }
    }
  }

  for (const re of pull.environments) {
    const prev = envMap.get(re.id);
    const skippedStatus = resolveSkippedStatus(re.id);
    const vars = pull.environmentVariables
      .filter((v) => v.environment_id === re.id)
      .map((v) => ({
        id: v.id,
        key: v.key,
        value: v.value,
        enabled: v.enabled,
        isSecret: false,
      }));
    const nextEnv: Environment = {
      id: re.id,
      workspaceId: prev?.workspaceId ?? '',
      name: re.name,
      variables: vars,
    };
    const afterSnapshot = buildEnvironmentSnapshot(nextEnv);
    if (!prev) {
      items.push({
        id: re.id,
        resourceType: 'environment',
        name: re.name,
        action: 'created',
        ...(skippedStatus ? { skippedStatus } : {}),
        locationPath: 'Environments',
        changeSummary: [`${vars.length} variable(s)`],
        afterSnapshot,
      });
    } else {
      const beforeSnapshot = buildEnvironmentSnapshot(prev);
      const diffSummary = computeSyncChangeSummary('environment', beforeSnapshot, afterSnapshot);
      if (diffSummary.length > 0) {
        items.push({
          id: re.id,
          resourceType: 'environment',
          name: re.name,
          action: 'updated',
          ...(skippedStatus ? { skippedStatus } : {}),
          locationPath: 'Environments',
          changeSummary: diffSummary,
          beforeSnapshot,
          afterSnapshot,
        });
      }
    }
  }

  if (options) {
    const remoteColIds = new Set(pull.collections.map((c) => c.id));
    const remoteFldIds = new Set(pull.folders.map((f) => f.id));
    const remoteEnvIds = new Set(pull.environments.map((e) => e.id));
    const remoteReqIds = Array.isArray(pull.activeRequestIds) ? new Set(pull.activeRequestIds) : null;

    for (const c of localCols) {
      if (!remoteColIds.has(c.id) && !pendingByResource.has(c.id)) {
        items.push({
          id: c.id,
          resourceType: 'collection',
          name: c.name,
          action: 'server-deleted',
          locationPath: 'Workspace Root',
          changeSummary: ['Deleted on server (removed locally)'],
        });
      }
    }
    for (const f of localFolders) {
      if (!remoteFldIds.has(f.id) && !pendingByResource.has(f.id)) {
        items.push({
          id: f.id,
          resourceType: 'folder',
          name: f.name,
          action: 'server-deleted',
          locationPath: resolvePath(f.collectionId, f.parentId),
          parentCollectionId: f.collectionId,
          parentFolderId: f.parentId,
          changeSummary: ['Deleted on server (removed locally)'],
        });
      }
    }
    if (remoteReqIds) {
      for (const r of localReqs) {
        if (!remoteReqIds.has(r.id) && !pendingByResource.has(r.id)) {
          items.push({
            id: r.id,
            resourceType: 'request',
            name: r.name,
            action: 'server-deleted',
            method: r.method,
            url: r.template.url,
            locationPath: resolvePath(r.collectionId, r.folderId),
            parentCollectionId: r.collectionId,
            parentFolderId: r.folderId,
            changeSummary: ['Deleted on server (removed locally)'],
          });
        }
      }
    }
    for (const e of localEnvs) {
      if (!remoteEnvIds.has(e.id) && !pendingByResource.has(e.id)) {
        items.push({
          id: e.id,
          resourceType: 'environment',
          name: e.name,
          action: 'server-deleted',
          locationPath: 'Environments',
          changeSummary: ['Deleted on server (removed locally)'],
        });
      }
    }
  }

  return items;
}

/**
 * Builds a diff-only summary for Reset Local:
 * - 'reverted': existed locally and on server, but differed (restored to server state, with Diff snapshots)
 * - 'created': existed on server only (restored/pulled)
 * - 'removed': existed locally only and was removed on reset
 */
export function buildResetSummaryItems(
  pull: PullRemotePayload,
  localCols: Collection[],
  localFolders: Folder[],
  localReqs: SavedRequest[],
  localEnvs: Environment[],
): PullSummaryItem[] {
  const pullItems = buildPullSummaryItems(pull, localCols, localFolders, localReqs, localEnvs).map((item) =>
    item.action === 'updated' ? { ...item, action: 'reverted' as const } : item,
  );

  const remoteColIds = new Set(pull.collections.map((c) => c.id));
  const remoteFldIds = new Set(pull.folders.map((f) => f.id));
  const remoteReqIds = new Set(pull.requests.map((r) => r.id));
  const remoteEnvIds = new Set(pull.environments.map((e) => e.id));

  const colMap = new Map(localCols.map((c) => [c.id, c]));
  const fldMap = new Map(localFolders.map((f) => [f.id, f]));

  const resolveLocalPath = (collectionId: string, folderId: string | null): string => {
    const parts: string[] = [];
    const colName = colMap.get(collectionId)?.name;
    if (colName) parts.push(colName);
    const chain: string[] = [];
    let cur = folderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const lf = fldMap.get(cur);
      if (!lf) break;
      chain.unshift(lf.name);
      cur = lf.parentId ?? null;
    }
    return [...parts, ...chain].join(' / ') || 'Workspace Root';
  };

  const removedItems: PullSummaryItem[] = [];
  for (const c of localCols) {
    if (!remoteColIds.has(c.id)) {
      removedItems.push({
        id: c.id,
        resourceType: 'collection',
        name: c.name,
        action: 'removed',
        locationPath: 'Workspace Root',
        changeSummary: ['Removed local-only item (not on server)'],
      });
    }
  }
  for (const f of localFolders) {
    if (!remoteFldIds.has(f.id)) {
      removedItems.push({
        id: f.id,
        resourceType: 'folder',
        name: f.name,
        action: 'removed',
        locationPath: resolveLocalPath(f.collectionId, f.parentId),
        parentCollectionId: f.collectionId,
        parentFolderId: f.parentId,
        changeSummary: ['Removed local-only item (not on server)'],
      });
    }
  }
  for (const r of localReqs) {
    if (!remoteReqIds.has(r.id)) {
      removedItems.push({
        id: r.id,
        resourceType: 'request',
        name: r.name,
        action: 'removed',
        method: r.method,
        url: r.template.url,
        locationPath: resolveLocalPath(r.collectionId, r.folderId),
        parentCollectionId: r.collectionId,
        parentFolderId: r.folderId,
        changeSummary: ['Removed local-only item (not on server)'],
      });
    }
  }
  for (const e of localEnvs) {
    if (!remoteEnvIds.has(e.id)) {
      removedItems.push({
        id: e.id,
        resourceType: 'environment',
        name: e.name,
        action: 'removed',
        locationPath: 'Environments',
        changeSummary: ['Removed local-only item (not on server)'],
      });
    }
  }

  return [...pullItems, ...removedItems];
}
