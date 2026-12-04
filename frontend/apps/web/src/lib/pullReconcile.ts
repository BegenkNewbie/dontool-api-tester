import type { Collection, Environment, Folder, HttpMethod, RequestTemplate, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord } from './db.js';
import type { PullSummaryItem } from './pullSummary.js';
import { areTemplatesEquivalent } from './smartMergeImport.js';

export interface PullRemoteDataPayload {
  collections: Array<{ id: string; workspace_id: string; name: string; sort_key: number; version: number }>;
  folders: Array<{
    id: string;
    workspace_id: string;
    collection_id: string;
    parent_id: string | null;
    name: string;
    sort_key: number;
    version: number;
  }>;
  requests: Array<{
    id: string;
    workspace_id: string;
    collection_id: string;
    folder_id: string | null;
    name: string;
    method: HttpMethod;
    template: RequestTemplate;
    sort_key: number;
    version: number;
    updated_at: string;
  }>;
  environments: Array<{ id: string; workspace_id: string; name: string; version: number }>;
  environmentVariables: Array<{
    id: string;
    workspace_id: string;
    environment_id: string;
    key: string;
    value: string;
    enabled: boolean;
  }>;
}

export interface AutoReconcileResult {
  resolvedSyncIds: string[];
  versionUpdates: {
    cols: Collection[];
    flds: Folder[];
    reqs: SavedRequest[];
  };
  summaryItems: PullSummaryItem[];
}

function areEnvVariablesEquivalent(
  localVars: Environment['variables'],
  remoteVars: PullRemoteDataPayload['environmentVariables'],
): boolean {
  if (localVars.length !== remoteVars.length) return false;
  const sortedLocal = [...localVars].sort((a, b) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
  const sortedRemote = [...remoteVars].sort((a, b) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
  for (let i = 0; i < sortedLocal.length; i++) {
    const lv = sortedLocal[i]!;
    const rv = sortedRemote[i]!;
    if (lv.key !== rv.key || lv.value !== rv.value || lv.enabled !== rv.enabled) {
      return false;
    }
  }
  return true;
}

/**
 * Finds pending `upsert` items in Ready to Sync (`!ignored`) whose local state
 * is already 100% identical to the pulled server version, so they can be safely
 * auto-resolved without losing local edits.
 */
export function findAutoReconcilablePendingItems(params: {
  pendingItems: PendingSyncRecord[];
  pull: PullRemoteDataPayload;
  localCols: Collection[];
  localFolders: Folder[];
  localReqs: SavedRequest[];
  localEnvs: Environment[];
}): AutoReconcileResult {
  const { pendingItems, pull, localCols, localFolders, localReqs, localEnvs } = params;

  const colMap = new Map(localCols.map((c) => [c.id, c]));
  const fldMap = new Map(localFolders.map((f) => [f.id, f]));
  const reqMap = new Map(localReqs.map((r) => [r.id, r]));
  const envMap = new Map(localEnvs.map((e) => [e.id, e]));

  const remoteColMap = new Map(pull.collections.map((c) => [c.id, c]));
  const remoteFldMap = new Map(pull.folders.map((f) => [f.id, f]));
  const remoteReqMap = new Map(pull.requests.map((r) => [r.id, r]));
  const remoteEnvMap = new Map(pull.environments.map((e) => [e.id, e]));

  const resolvedSyncIds: string[] = [];
  const versionUpdates: AutoReconcileResult['versionUpdates'] = { cols: [], flds: [], reqs: [] };
  const summaryItems: PullSummaryItem[] = [];

  for (const item of pendingItems) {
    // Strict guard: never auto-reconcile ignored/local-only items or deletes
    if (item.ignored || item.action !== 'upsert') continue;

    if (item.resourceType === 'collection') {
      const lc = colMap.get(item.resourceId);
      const rc = remoteColMap.get(item.resourceId);
      if (lc && rc && lc.name === rc.name) {
        resolvedSyncIds.push(item.id);
        if (lc.version !== rc.version) {
          versionUpdates.cols.push({ ...lc, version: rc.version });
        }
        summaryItems.push({
          id: rc.id,
          resourceType: 'collection',
          name: rc.name,
          action: 'auto-resolved',
          locationPath: 'Workspace Root',
          changeSummary: ['Already identical on server (auto-resolved)'],
        });
      }
      continue;
    }

    if (item.resourceType === 'folder') {
      const lf = fldMap.get(item.resourceId);
      const rf = remoteFldMap.get(item.resourceId);
      if (
        lf &&
        rf &&
        lf.name === rf.name &&
        lf.collectionId === rf.collection_id &&
        (lf.parentId ?? null) === (rf.parent_id ?? null)
      ) {
        resolvedSyncIds.push(item.id);
        if (lf.version !== rf.version) {
          versionUpdates.flds.push({ ...lf, version: rf.version });
        }
        const colName = remoteColMap.get(rf.collection_id)?.name ?? colMap.get(rf.collection_id)?.name ?? 'Collection';
        summaryItems.push({
          id: rf.id,
          resourceType: 'folder',
          name: rf.name,
          action: 'auto-resolved',
          locationPath: colName,
          parentCollectionId: rf.collection_id,
          parentFolderId: rf.parent_id,
          changeSummary: ['Already identical on server (auto-resolved)'],
        });
      }
      continue;
    }

    if (item.resourceType === 'request') {
      const lr = reqMap.get(item.resourceId);
      const rr = remoteReqMap.get(item.resourceId);
      if (
        lr &&
        rr &&
        lr.name === rr.name &&
        lr.method === rr.method &&
        lr.collectionId === rr.collection_id &&
        (lr.folderId ?? null) === (rr.folder_id ?? null) &&
        areTemplatesEquivalent(lr.template, rr.template)
      ) {
        resolvedSyncIds.push(item.id);
        if (lr.version !== rr.version || lr.updatedAt !== rr.updated_at) {
          versionUpdates.reqs.push({ ...lr, version: rr.version, updatedAt: rr.updated_at });
        }
        const colName = remoteColMap.get(rr.collection_id)?.name ?? colMap.get(rr.collection_id)?.name ?? 'Collection';
        summaryItems.push({
          id: rr.id,
          resourceType: 'request',
          name: rr.name,
          action: 'auto-resolved',
          method: rr.method,
          url: rr.template.url,
          locationPath: colName,
          parentCollectionId: rr.collection_id,
          parentFolderId: rr.folder_id,
          changeSummary: ['Already identical on server (auto-resolved)'],
        });
      }
      continue;
    }

    if (item.resourceType === 'environment') {
      const le = envMap.get(item.resourceId);
      const re = remoteEnvMap.get(item.resourceId);
      const remoteVars = pull.environmentVariables.filter((v) => v.environment_id === item.resourceId);
      if (le && re && le.name === re.name && areEnvVariablesEquivalent(le.variables, remoteVars)) {
        resolvedSyncIds.push(item.id);
        summaryItems.push({
          id: re.id,
          resourceType: 'environment',
          name: re.name,
          action: 'auto-resolved',
          locationPath: 'Environments',
          changeSummary: ['Already identical on server (auto-resolved)'],
        });
      }
    }
  }

  return { resolvedSyncIds, versionUpdates, summaryItems };
}
