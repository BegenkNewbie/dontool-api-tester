import type { Collection, Environment, Folder, RequestTemplate, SavedRequest } from '@api-space/shared';
import type { PendingSyncSnapshot } from './db.js';
import { buildEnvironmentSnapshot, buildRequestSnapshot } from './syncDiff.js';

export interface SmartMergeResult {
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
  createdIds: Set<string>;
  changedIds: Set<string>;
  beforeSnapshots: Map<string, PendingSyncSnapshot>;
  afterSnapshots: Map<string, PendingSyncSnapshot>;
}

function normalizeRows(rows: Array<{ key: string; value: string; enabled: boolean }>) {
  return rows.map((r) => `${r.enabled ? 1 : 0}:${r.key}=${r.value}`).join('|');
}

function normalizeBody(body: RequestTemplate['body']): string {
  if (body.type === 'none') return 'none';
  if (body.type === 'json') return `json:${body.raw}`;
  if (body.type === 'text') return `text:${body.contentType}:${body.raw}`;
  if (body.type === 'urlencoded') return `urlencoded:${normalizeRows(body.rows)}`;
  return `multipart:${body.fields.map((f) => `${f.enabled ? 1 : 0}:${f.kind}:${f.key}=${f.kind === 'file' ? f.fileName ?? '' : f.value}`).join('|')}`;
}

export function areTemplatesEquivalent(a: RequestTemplate, b: RequestTemplate): boolean {
  if (a.url !== b.url) return false;
  if (normalizeRows(a.params) !== normalizeRows(b.params)) return false;
  if (normalizeRows(a.headers) !== normalizeRows(b.headers)) return false;
  if (normalizeBody(a.body) !== normalizeBody(b.body)) return false;
  if (JSON.stringify(a.auth) !== JSON.stringify(b.auth)) return false;
  const exA = (a.extractors ?? []).map((e) => `${e.enabled ? 1 : 0}:${e.jsonPath}->${e.targetVar}`).join('|');
  const exB = (b.extractors ?? []).map((e) => `${e.enabled ? 1 : 0}:${e.jsonPath}->${e.targetVar}`).join('|');
  return exA === exB;
}

/**
 * Merges imported items into an existing workspace without deleting unrelated items.
 * Preserves DB foreign-key hierarchy (collections -> folders -> requests) and
 * remaps IDs safely when importing across workspaces or into Personal Workspace.
 */
export function buildSmartMergePlan(
  targetWorkspaceId: string,
  existing: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
  incoming: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
): SmartMergeResult {
  const createdIds = new Set<string>();
  const changedIds = new Set<string>();
  const beforeSnapshots = new Map<string, PendingSyncSnapshot>();
  const afterSnapshots = new Map<string, PendingSyncSnapshot>();
  const colIdMap = new Map<string, string>();
  const fldIdMap = new Map<string, string>();

  // 1. Merge Collections by name (case-insensitive)
  const existingColByName = new Map(existing.collections.map((c) => [c.name.trim().toLowerCase(), c]));
  const mergedCols: Collection[] = [];
  for (const c of incoming.collections) {
    const match = existingColByName.get(c.name.trim().toLowerCase());
    if (match) {
      colIdMap.set(c.id, match.id);
      if (match.name !== c.name.trim()) {
        changedIds.add(match.id);
        beforeSnapshots.set(match.id, { name: match.name });
        afterSnapshots.set(match.id, { name: c.name.trim() });
        mergedCols.push({ ...match, name: c.name.trim(), version: match.version + 1 });
      } else {
        mergedCols.push(match);
      }
    } else {
      const newId = `col-${crypto.randomUUID().slice(0, 8)}`;
      colIdMap.set(c.id, newId);
      createdIds.add(newId);
      mergedCols.push({ ...c, id: newId, workspaceId: targetWorkspaceId, version: 1 });
    }
  }

  // 2. Merge Folders topologically by (collectionId, parentId, name)
  const fldKey = (colId: string, parentId: string | null, name: string) =>
    `${colId}::${parentId ?? 'root'}::${name.trim().toLowerCase()}`;
  const existingFldByKey = new Map(
    existing.folders.map((f) => [fldKey(f.collectionId, f.parentId, f.name), f]),
  );

  const incomingFldById = new Map(incoming.folders.map((f) => [f.id, f]));
  const getDepth = (f: Folder, seen = new Set<string>()): number => {
    if (!f.parentId || seen.has(f.id)) return 0;
    seen.add(f.id);
    const parent = incomingFldById.get(f.parentId);
    return parent ? getDepth(parent, seen) + 1 : 0;
  };
  const sortedIncomingFolders = [...incoming.folders].sort((a, b) => getDepth(a) - getDepth(b));

  const mergedFlds: Folder[] = [];
  for (const f of sortedIncomingFolders) {
    const targetColId = colIdMap.get(f.collectionId) ?? existing.collections[0]?.id;
    if (!targetColId) continue;
    const targetParentId = f.parentId ? (fldIdMap.get(f.parentId) ?? null) : null;
    const key = fldKey(targetColId, targetParentId, f.name);
    const match = existingFldByKey.get(key);
    if (match) {
      fldIdMap.set(f.id, match.id);
      if (match.name !== f.name.trim()) {
        changedIds.add(match.id);
        beforeSnapshots.set(match.id, { name: match.name });
        afterSnapshots.set(match.id, { name: f.name.trim() });
        mergedFlds.push({ ...match, name: f.name.trim(), version: match.version + 1 });
      } else {
        mergedFlds.push(match);
      }
    } else {
      const newId = `fld-${crypto.randomUUID().slice(0, 8)}`;
      fldIdMap.set(f.id, newId);
      createdIds.add(newId);
      const created: Folder = {
        ...f,
        id: newId,
        workspaceId: targetWorkspaceId,
        collectionId: targetColId,
        parentId: targetParentId,
        version: 1,
      };
      existingFldByKey.set(key, created);
      mergedFlds.push(created);
    }
  }

  // 3. Merge Requests by (collectionId, folderId, name, method)
  const reqKey = (colId: string, fldId: string | null, name: string, method: string) =>
    `${colId}::${fldId ?? 'root'}::${method}::${name.trim().toLowerCase()}`;
  const existingReqByKey = new Map(
    existing.requests.map((r) => [reqKey(r.collectionId, r.folderId, r.name, r.method), r]),
  );

  const now = new Date().toISOString();
  const mergedReqs: SavedRequest[] = [];
  for (const r of incoming.requests) {
    const targetColId = colIdMap.get(r.collectionId) ?? existing.collections[0]?.id;
    if (!targetColId) continue;
    const targetFldId = r.folderId ? (fldIdMap.get(r.folderId) ?? null) : null;
    const match = existingReqByKey.get(reqKey(targetColId, targetFldId, r.name, r.method));
    if (match) {
      if (!areTemplatesEquivalent(match.template, r.template) || match.name !== r.name.trim()) {
        const updatedReq: SavedRequest = {
          ...match,
          name: r.name.trim(),
          template: structuredClone(r.template),
          sortKey: r.sortKey,
          version: match.version + 1,
          updatedAt: now,
        };
        changedIds.add(match.id);
        beforeSnapshots.set(match.id, buildRequestSnapshot(match));
        afterSnapshots.set(match.id, buildRequestSnapshot(updatedReq));
        mergedReqs.push(updatedReq);
      }
    } else {
      const newId = `req-${crypto.randomUUID().slice(0, 8)}`;
      createdIds.add(newId);
      mergedReqs.push({
        ...r,
        id: newId,
        workspaceId: targetWorkspaceId,
        collectionId: targetColId,
        folderId: targetFldId,
        version: 1,
        updatedAt: now,
      });
    }
  }

  // 4. Merge Environments by name + merge variables by key
  const existingEnvByName = new Map(existing.environments.map((e) => [e.name.trim().toLowerCase(), e]));
  const mergedEnvs: Environment[] = [];
  for (const e of incoming.environments) {
    const match = existingEnvByName.get(e.name.trim().toLowerCase());
    if (match) {
      const varMap = new Map(match.variables.map((v) => [v.key, v]));
      let changed = match.name !== e.name.trim();
      for (const iv of e.variables) {
        const cur = varMap.get(iv.key);
        const incomingIsBlankSecret = Boolean(iv.isSecret) && iv.value === '';
        if (cur && incomingIsBlankSecret && cur.value !== '') {
          // Do not overwrite an existing non-empty variable with a redacted export secret
          continue;
        }
        if (!cur || cur.value !== iv.value || cur.enabled !== iv.enabled) {
          changed = true;
        }
        varMap.set(
          iv.key,
          cur
            ? { ...cur, value: iv.value, enabled: iv.enabled, isSecret: iv.isSecret ?? cur.isSecret }
            : { ...iv, id: `var-${crypto.randomUUID().slice(0, 8)}` },
        );
      }
      if (changed) {
        const updatedEnv: Environment = {
          ...match,
          name: e.name.trim(),
          variables: Array.from(varMap.values()),
        };
        changedIds.add(match.id);
        beforeSnapshots.set(match.id, buildEnvironmentSnapshot(match));
        afterSnapshots.set(match.id, buildEnvironmentSnapshot(updatedEnv));
        mergedEnvs.push(updatedEnv);
      }
    } else {
      const newId = `env-${crypto.randomUUID().slice(0, 8)}`;
      createdIds.add(newId);
      mergedEnvs.push({
        ...e,
        id: newId,
        workspaceId: targetWorkspaceId,
        variables: e.variables.map((v) => ({ ...v, id: `var-${crypto.randomUUID().slice(0, 8)}` })),
      });
    }
  }

  return {
    collections: mergedCols,
    folders: mergedFlds,
    requests: mergedReqs,
    environments: mergedEnvs,
    createdIds,
    changedIds,
    beforeSnapshots,
    afterSnapshots,
  };
}

/**
 * Generates fresh IDs for every imported item while remapping all FK links
 * (`folders.collectionId`, `folders.parentId`, `requests.collectionId`, `requests.folderId`)
 * so `upsertByName = false` never creates orphaned folders/requests.
 */
export function buildCreateNewImportPlan(
  targetWorkspaceId: string,
  incoming: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
): SmartMergeResult {
  const createdIds = new Set<string>();
  const colIdMap = new Map<string, string>();
  const fldIdMap = new Map<string, string>();
  const now = new Date().toISOString();

  const cols: Collection[] = incoming.collections.map((c) => {
    const newId = `col-${crypto.randomUUID().slice(0, 8)}`;
    colIdMap.set(c.id, newId);
    createdIds.add(newId);
    return { ...c, id: newId, workspaceId: targetWorkspaceId, version: 1 };
  });

  const incomingFldById = new Map(incoming.folders.map((f) => [f.id, f]));
  const getDepth = (f: Folder, seen = new Set<string>()): number => {
    if (!f.parentId || seen.has(f.id)) return 0;
    seen.add(f.id);
    const parent = incomingFldById.get(f.parentId);
    return parent ? getDepth(parent, seen) + 1 : 0;
  };
  const sortedFolders = [...incoming.folders].sort((a, b) => getDepth(a) - getDepth(b));

  const flds: Folder[] = sortedFolders.map((f) => {
    const newId = `fld-${crypto.randomUUID().slice(0, 8)}`;
    fldIdMap.set(f.id, newId);
    createdIds.add(newId);
    return {
      ...f,
      id: newId,
      workspaceId: targetWorkspaceId,
      collectionId: colIdMap.get(f.collectionId) ?? cols[0]?.id ?? f.collectionId,
      parentId: f.parentId ? (fldIdMap.get(f.parentId) ?? null) : null,
      version: 1,
    };
  });

  const reqs: SavedRequest[] = incoming.requests.map((r) => {
    const newId = `req-${crypto.randomUUID().slice(0, 8)}`;
    createdIds.add(newId);
    return {
      ...r,
      id: newId,
      workspaceId: targetWorkspaceId,
      collectionId: colIdMap.get(r.collectionId) ?? cols[0]?.id ?? r.collectionId,
      folderId: r.folderId ? (fldIdMap.get(r.folderId) ?? null) : null,
      version: 1,
      updatedAt: now,
    };
  });

  const envs: Environment[] = incoming.environments.map((e) => {
    const newId = `env-${crypto.randomUUID().slice(0, 8)}`;
    createdIds.add(newId);
    return {
      ...e,
      id: newId,
      workspaceId: targetWorkspaceId,
      version: 1,
      variables: e.variables.map((v) => ({ ...v, id: `var-${crypto.randomUUID().slice(0, 8)}` })),
    };
  });

  return {
    collections: cols,
    folders: flds,
    requests: reqs,
    environments: envs,
    createdIds,
    changedIds: new Set<string>(),
    beforeSnapshots: new Map(),
    afterSnapshots: new Map(),
  };
}
