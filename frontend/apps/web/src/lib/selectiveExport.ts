import type { Collection, Environment, Folder, NativeExportV1, SavedRequest } from '@api-space/shared';
import { exportNativeV1 } from './importExport.js';

export interface SelectiveExportSelection {
  collectionIds: Set<string>;
  folderIds: Set<string>;
  requestIds: Set<string>;
  environmentIds: Set<string>;
}

/**
 * Builds a NativeExportV1 payload from selected items while preserving
 * foreign-key integrity (`collections` -> `folders` parent chain -> `requests`).
 */
export function buildSelectiveExport(
  source: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
  selection: SelectiveExportSelection,
): NativeExportV1 {
  const colById = new Map(source.collections.map((c) => [c.id, c]));
  const fldById = new Map(source.folders.map((f) => [f.id, f]));

  const includedColIds = new Set<string>(selection.collectionIds);
  const includedFldIds = new Set<string>(selection.folderIds);
  const includedReqIds = new Set<string>(selection.requestIds);

  // 1. Expand selected collections -> include all descendant folders & requests
  for (const fld of source.folders) {
    if (includedColIds.has(fld.collectionId)) {
      includedFldIds.add(fld.id);
    }
  }
  for (const req of source.requests) {
    if (includedColIds.has(req.collectionId)) {
      includedReqIds.add(req.id);
    }
  }

  // 2. Expand selected folders -> include descendant folders & requests inside them
  let added = true;
  while (added) {
    added = false;
    for (const fld of source.folders) {
      if (fld.parentId && includedFldIds.has(fld.parentId) && !includedFldIds.has(fld.id)) {
        includedFldIds.add(fld.id);
        added = true;
      }
    }
  }
  for (const req of source.requests) {
    if (req.folderId && includedFldIds.has(req.folderId)) {
      includedReqIds.add(req.id);
    }
  }

  // 3. Ensure FK ancestors: every included request needs its collection + folder chain
  const addFolderAncestors = (folderId: string | null) => {
    let cur = folderId;
    let guard = 0;
    while (cur && guard < 32) {
      includedFldIds.add(cur);
      const f = fldById.get(cur);
      if (!f) break;
      includedColIds.add(f.collectionId);
      cur = f.parentId;
      guard += 1;
    }
  };

  for (const reqId of includedReqIds) {
    const req = source.requests.find((r) => r.id === reqId);
    if (!req) continue;
    includedColIds.add(req.collectionId);
    if (req.folderId) addFolderAncestors(req.folderId);
  }
  for (const fldId of Array.from(includedFldIds)) {
    const fld = fldById.get(fldId);
    if (!fld) continue;
    includedColIds.add(fld.collectionId);
    if (fld.parentId) addFolderAncestors(fld.parentId);
  }

  return exportNativeV1({
    collections: source.collections.filter((c) => includedColIds.has(c.id) && colById.has(c.id)),
    folders: source.folders.filter((f) => includedFldIds.has(f.id)),
    requests: source.requests.filter((r) => includedReqIds.has(r.id)),
    environments: source.environments.filter((e) => selection.environmentIds.has(e.id)),
  });
}

export function downloadNativeJsonFile(payload: NativeExportV1, filenamePrefix = 'api-space-export'): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
