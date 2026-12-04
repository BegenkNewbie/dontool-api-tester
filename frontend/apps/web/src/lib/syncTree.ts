import type { Collection, Folder, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord } from './db.js';

export interface TreeMetaItem {
  resourceType: PendingSyncRecord['resourceType'];
  resourceId: string;
  name: string;
  parentCollectionId?: string;
  parentFolderId?: string | null;
}

export interface ResourceTreeNode<T> {
  key: string;
  resourceType: PendingSyncRecord['resourceType'];
  resourceId: string;
  name: string;
  depth: number;
  item?: T;
  children: ResourceTreeNode<T>[];
}

export interface BuiltResourceTree<T> {
  roots: ResourceTreeNode<T>[];
  environments: T[];
  orphans: T[];
}

export type SyncTreeNode = ResourceTreeNode<PendingSyncRecord>;
export type BuiltSyncTree = BuiltResourceTree<PendingSyncRecord>;

export function buildHierarchyTree<T>(
  items: T[],
  getMeta: (item: T) => TreeMetaItem,
  collections: Collection[],
  folders: Folder[],
  requests: SavedRequest[],
): BuiltResourceTree<T> {
  const colMap = new Map(collections.map((c) => [c.id, c]));
  const fldMap = new Map(folders.map((f) => [f.id, f]));
  const reqMap = new Map(requests.map((r) => [r.id, r]));

  const colNodes = new Map<string, ResourceTreeNode<T>>();
  const fldNodes = new Map<string, ResourceTreeNode<T>>();
  const folderMetaMap = new Map<string, { entry: T; meta: TreeMetaItem }>();
  for (const entry of items) {
    const meta = getMeta(entry);
    if (meta.resourceType === 'folder') {
      folderMetaMap.set(meta.resourceId, { entry, meta });
    }
  }
  const environments: T[] = [];
  const orphans: T[] = [];

  const ensureCollectionNode = (collectionId: string, entry?: T, meta?: TreeMetaItem): ResourceTreeNode<T> => {
    let node = colNodes.get(collectionId);
    if (!node) {
      const col = colMap.get(collectionId);
      node = {
        key: `collection:${collectionId}`,
        resourceType: 'collection',
        resourceId: collectionId,
        name: meta?.name ?? col?.name ?? 'Collection',
        depth: 0,
        item: entry,
        children: [],
      };
      colNodes.set(collectionId, node);
    } else if (entry !== undefined && meta) {
      node.item = entry;
      node.name = meta.name;
    }
    return node;
  };

  const ensureFolderNode = (
    folderId: string,
    entry?: T,
    meta?: TreeMetaItem,
    visited = new Set<string>(),
  ): ResourceTreeNode<T> | null => {
    const fallback = folderMetaMap.get(folderId);
    const resolvedEntry = entry ?? fallback?.entry;
    const resolvedMeta = meta ?? fallback?.meta;

    const existing = fldNodes.get(folderId);
    if (existing) {
      if (resolvedEntry !== undefined && resolvedMeta) {
        existing.item = resolvedEntry;
        existing.name = resolvedMeta.name;
      }
      return existing;
    }
    if (visited.has(folderId)) return null;
    visited.add(folderId);

    const fld = fldMap.get(folderId);
    const colId = fld?.collectionId ?? resolvedMeta?.parentCollectionId;
    const pFldId = fld ? fld.parentId : (resolvedMeta?.parentFolderId ?? null);
    if (!colId) return null;

    const parentNode = pFldId
      ? ensureFolderNode(pFldId, undefined, undefined, visited)
      : ensureCollectionNode(colId);
    if (!parentNode) return null;

    const node: ResourceTreeNode<T> = {
      key: `folder:${folderId}`,
      resourceType: 'folder',
      resourceId: folderId,
      name: resolvedMeta?.name ?? fld?.name ?? 'Sub-collection',
      depth: parentNode.depth + 1,
      item: resolvedEntry,
      children: [],
    };
    fldNodes.set(folderId, node);
    parentNode.children.push(node);
    return node;
  };

  // Pass 1: Collections
  for (const entry of items) {
    const meta = getMeta(entry);
    if (meta.resourceType === 'collection') {
      ensureCollectionNode(meta.resourceId, entry, meta);
    }
  }

  // Pass 2: Folders
  for (const entry of items) {
    const meta = getMeta(entry);
    if (meta.resourceType === 'folder') {
      const node = ensureFolderNode(meta.resourceId, entry, meta);
      if (!node) orphans.push(entry);
    }
  }

  // Pass 3: Requests & Environments
  for (const entry of items) {
    const meta = getMeta(entry);
    if (meta.resourceType === 'environment') {
      environments.push(entry);
      continue;
    }
    if (meta.resourceType !== 'request') continue;
    const req = reqMap.get(meta.resourceId);
    const colId = req?.collectionId ?? meta.parentCollectionId;
    const fldId = req ? req.folderId : (meta.parentFolderId ?? null);
    if (!colId) {
      orphans.push(entry);
      continue;
    }
    const parentNode = fldId
      ? ensureFolderNode(fldId) ?? ensureCollectionNode(colId)
      : ensureCollectionNode(colId);
    parentNode.children.push({
      key: `request:${meta.resourceId}`,
      resourceType: 'request',
      resourceId: meta.resourceId,
      name: meta.name,
      depth: parentNode.depth + 1,
      item: entry,
      children: [],
    });
  }

  const sortRec = (nodes: ResourceTreeNode<T>[]) => {
    nodes.sort((a, b) => {
      const rank = (t: PendingSyncRecord['resourceType']) => (t === 'folder' ? 0 : 1);
      const r = rank(a.resourceType) - rank(b.resourceType);
      return r !== 0 ? r : a.name.localeCompare(b.name);
    });
    nodes.forEach((n) => sortRec(n.children));
  };

  const roots = Array.from(colNodes.values()).sort((a, b) => a.name.localeCompare(b.name));
  roots.forEach((r) => sortRec(r.children));

  return { roots, environments, orphans };
}

export function buildSyncTree(
  items: PendingSyncRecord[],
  collections: Collection[],
  folders: Folder[],
  requests: SavedRequest[],
): BuiltSyncTree {
  return buildHierarchyTree(
    items,
    (item) => ({
      resourceType: item.resourceType,
      resourceId: item.resourceId,
      name: item.name,
      parentCollectionId: item.parentCollectionId,
      parentFolderId: item.parentFolderId,
    }),
    collections,
    folders,
    requests,
  );
}

export function collectCascadeDescendantSyncIds(
  seedSyncIds: string[],
  pendingSync: PendingSyncRecord[],
  folders: Folder[],
  requests: SavedRequest[],
): string[] {
  const result = new Set(seedSyncIds);
  const fldMap = new Map(folders.map((f) => [f.id, f]));
  const reqMap = new Map(requests.map((r) => [r.id, r]));

  const targetColIds = new Set<string>();
  const targetFolderIds = new Set<string>();

  for (const p of pendingSync) {
    if (!result.has(p.id)) continue;
    if (p.resourceType === 'collection') targetColIds.add(p.resourceId);
    if (p.resourceType === 'folder') targetFolderIds.add(p.resourceId);
  }

  // Expand nested folder descendants
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (
        (targetColIds.has(f.collectionId) || (f.parentId && targetFolderIds.has(f.parentId))) &&
        !targetFolderIds.has(f.id)
      ) {
        targetFolderIds.add(f.id);
        added = true;
      }
    }
    for (const p of pendingSync) {
      if (p.resourceType !== 'folder') continue;
      if (
        ((p.parentCollectionId && targetColIds.has(p.parentCollectionId)) ||
          (p.parentFolderId && targetFolderIds.has(p.parentFolderId))) &&
        !targetFolderIds.has(p.resourceId)
      ) {
        targetFolderIds.add(p.resourceId);
        added = true;
      }
    }
  }

  for (const p of pendingSync) {
    if (p.resourceType === 'folder' && targetFolderIds.has(p.resourceId)) {
      result.add(p.id);
    } else if (p.resourceType === 'request') {
      const r = reqMap.get(p.resourceId);
      const colId = r?.collectionId ?? p.parentCollectionId;
      const fldId = r ? r.folderId : p.parentFolderId;
      if ((colId && targetColIds.has(colId)) || (fldId && targetFolderIds.has(fldId))) {
        result.add(p.id);
      }
    }
  }

  void fldMap;
  return Array.from(result);
}

export function collectCascadeAncestorSyncIds(
  seedSyncIds: string[],
  pendingSync: PendingSyncRecord[],
  folders: Folder[],
  requests: SavedRequest[],
): string[] {
  const result = new Set(seedSyncIds);
  const fldMap = new Map(folders.map((f) => [f.id, f]));
  const reqMap = new Map(requests.map((r) => [r.id, r]));
  const pendingByResource = new Map(
    pendingSync.map((p) => [`${p.resourceType}:${p.resourceId}`, p]),
  );

  const includeFolderChain = (folderId: string | null | undefined, colId?: string) => {
    const visited = new Set<string>();
    let cur = folderId;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const f = fldMap.get(cur);
      const pendingFld = pendingByResource.get(`folder:${cur}`);
      if (pendingFld && pendingFld.ignored) result.add(pendingFld.id);
      cur = f ? f.parentId : pendingFld?.parentFolderId ?? null;
      if (!colId) colId = f?.collectionId ?? pendingFld?.parentCollectionId;
    }
    if (colId) {
      const pendingCol = pendingByResource.get(`collection:${colId}`);
      if (pendingCol && pendingCol.ignored) result.add(pendingCol.id);
    }
  };

  for (const p of pendingSync) {
    if (!result.has(p.id)) continue;
    if (p.resourceType === 'folder') {
      const f = fldMap.get(p.resourceId);
      includeFolderChain(f?.parentId ?? p.parentFolderId, f?.collectionId ?? p.parentCollectionId);
    } else if (p.resourceType === 'request') {
      const r = reqMap.get(p.resourceId);
      includeFolderChain(r?.folderId ?? p.parentFolderId, r?.collectionId ?? p.parentCollectionId);
    }
  }

  return Array.from(result);
}
