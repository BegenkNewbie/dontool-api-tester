import type { Collection, Environment, Folder, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord } from './db.js';

export interface ConflictKeyValueDiffRow {
  key: string;
  status: 'added' | 'removed' | 'modified';
  localVal?: string;
  serverVal?: string;
}

export interface ConflictFieldDiff {
  section: string;
  summary: string;
  localValue?: string;
  serverValue?: string;
  rows?: ConflictKeyValueDiffRow[];
}

export interface ConflictItemDetail {
  syncId: string;
  resourceType: PendingSyncRecord['resourceType'];
  resourceId: string;
  name: string;
  locationPath: string;
  localVersion: number;
  serverVersion: number;
  serverUpdatedBy: string;
  serverUpdatedAt: string;
  changes: ConflictFieldDiff[];
  localRawJson: string;
  serverRawJson: string;
}

export function formatResourceTypeLabel(type: PendingSyncRecord['resourceType']): string {
  switch (type) {
    case 'collection':
      return 'Collection';
    case 'folder':
      return 'Sub-collection';
    case 'request':
      return 'Request';
    case 'environment':
      return 'Environment';
  }
}

export function buildResourceLocationPath(
  item: { resourceType: PendingSyncRecord['resourceType']; resourceId: string },
  collections: Collection[],
  folders: Folder[],
  requests: SavedRequest[],
): string {
  const colMap = new Map(collections.map((c) => [c.id, c]));
  const fldMap = new Map(folders.map((f) => [f.id, f]));

  const buildFolderChain = (collectionId: string, folderId: string | null): string => {
    const colName = colMap.get(collectionId)?.name ?? 'Collection';
    const parts: string[] = [];
    let cur = folderId;
    let guard = 0;
    while (cur && guard < 16) {
      const f = fldMap.get(cur);
      if (!f) break;
      parts.unshift(f.name);
      cur = f.parentId;
      guard += 1;
    }
    return parts.length > 0 ? `${colName} / ${parts.join(' / ')}` : colName;
  };

  if (item.resourceType === 'collection') return 'Workspace Root';
  if (item.resourceType === 'environment') return 'Workspace Environments';
  if (item.resourceType === 'folder') {
    const f = fldMap.get(item.resourceId);
    return f ? buildFolderChain(f.collectionId, f.parentId) : 'Collection';
  }
  const r = requests.find((x) => x.id === item.resourceId);
  return r ? buildFolderChain(r.collectionId, r.folderId) : 'Collection';
}

function diffKeyValueLists(
  localRows: Array<{ key: string; value: string; enabled?: boolean }>,
  serverRows: Array<{ key: string; value: string; enabled?: boolean }>,
): ConflictKeyValueDiffRow[] {
  const localMap = new Map<string, string>();
  const serverMap = new Map<string, string>();
  localRows.filter((r) => r.key.trim()).forEach((r) => localMap.set(r.key, r.value));
  serverRows.filter((r) => r.key.trim()).forEach((r) => serverMap.set(r.key, r.value));

  const keys = new Set([...localMap.keys(), ...serverMap.keys()]);
  const diffs: ConflictKeyValueDiffRow[] = [];
  for (const key of keys) {
    const inLocal = localMap.has(key);
    const inServer = serverMap.has(key);
    const lVal = localMap.get(key) ?? '';
    const sVal = serverMap.get(key) ?? '';
    if (inLocal && !inServer) {
      diffs.push({ key, status: 'removed', localVal: lVal });
    } else if (!inLocal && inServer) {
      diffs.push({ key, status: 'added', serverVal: sVal });
    } else if (lVal !== sVal) {
      diffs.push({ key, status: 'modified', localVal: lVal, serverVal: sVal });
    }
  }
  return diffs;
}

function describeBody(req: { template: { body?: SavedRequest['template']['body'] } }): string {
  const b = req.template?.body;
  if (!b || b.type === 'none') return 'none (empty)';
  if (b.type === 'json' || b.type === 'text') return `[${b.type}] ${b.raw || '(empty)'}`;
  if (b.type === 'urlencoded') {
    return `[urlencoded] ${b.rows.map((r) => `${r.key}=${r.value}`).join('&') || '(empty)'}`;
  }
  return `[multipart] ${b.fields.map((f) => `${f.key} (${f.kind})`).join(', ') || '(empty)'}`;
}

export function buildSimulatedConflictDetail(
  item: PendingSyncRecord,
  collections: Collection[],
  folders: Folder[],
  requests: SavedRequest[],
  environments: Environment[],
): ConflictItemDetail {
  const locationPath = buildResourceLocationPath(item, collections, folders, requests);
  const serverUpdatedBy = 'Rina (Backend Dev)';
  const serverUpdatedAt = new Date().toISOString();

  if (item.resourceType === 'request') {
    const localReq = requests.find((r) => r.id === item.resourceId);
    if (localReq) {
      const serverReq: SavedRequest = {
        ...localReq,
        version: localReq.version + 1,
        name: `${localReq.name}`,
        template: {
          ...structuredClone(localReq.template),
          url: localReq.template.url
            ? `${localReq.template.url}${localReq.template.url.includes('?') ? '&' : '?'}v=2`
            : 'https://api.example.com/v2/resource',
          headers: [
            ...localReq.template.headers,
            { id: 'sim-h1', key: 'X-Api-Revision', value: '2026-11', enabled: true },
          ],
        },
      };

      const changes: ConflictFieldDiff[] = [];
      if (localReq.method !== serverReq.method || localReq.template.url !== serverReq.template.url) {
        changes.push({
          section: 'Endpoint & Method',
          summary: 'Request URL or HTTP method differs',
          localValue: `${localReq.method} ${localReq.template.url || '(empty URL)'}`,
          serverValue: `${serverReq.method} ${serverReq.template.url}`,
        });
      }
      const headerRows = diffKeyValueLists(localReq.template.headers, serverReq.template.headers);
      if (headerRows.length > 0) {
        changes.push({
          section: 'Headers',
          summary: `${headerRows.length} header difference(s)`,
          rows: headerRows,
        });
      }
      const paramRows = diffKeyValueLists(localReq.template.params, serverReq.template.params);
      if (paramRows.length > 0) {
        changes.push({
          section: 'Params',
          summary: `${paramRows.length} param difference(s)`,
          rows: paramRows,
        });
      }
      if (describeBody(localReq) !== describeBody(serverReq)) {
        changes.push({
          section: 'Body',
          summary: 'Payload body changed',
          localValue: describeBody(localReq),
          serverValue: describeBody(serverReq),
        });
      }

      return {
        syncId: item.id,
        resourceType: item.resourceType,
        resourceId: item.resourceId,
        name: item.name,
        locationPath,
        localVersion: localReq.version,
        serverVersion: serverReq.version,
        serverUpdatedBy,
        serverUpdatedAt,
        changes,
        localRawJson: JSON.stringify({ name: localReq.name, method: localReq.method, template: localReq.template }, null, 2),
        serverRawJson: JSON.stringify({ name: serverReq.name, method: serverReq.method, template: serverReq.template }, null, 2),
      };
    }
  }

  if (item.resourceType === 'environment') {
    const localEnv = environments.find((e) => e.id === item.resourceId);
    const localVars = localEnv?.variables ?? [];
    const serverVars = [
      ...localVars,
      { id: 'sim-v', key: 'API_TIMEOUT_MS', value: '15000', enabled: true, isSecret: false },
    ];
    return {
      syncId: item.id,
      resourceType: item.resourceType,
      resourceId: item.resourceId,
      name: item.name,
      locationPath,
      localVersion: 1,
      serverVersion: 2,
      serverUpdatedBy,
      serverUpdatedAt,
      changes: [
        {
          section: 'Environment Variables',
          summary: '1 variable added on server',
          rows: diffKeyValueLists(localVars, serverVars),
        },
      ],
      localRawJson: JSON.stringify(localEnv ?? item, null, 2),
      serverRawJson: JSON.stringify({ ...(localEnv ?? item), variables: serverVars }, null, 2),
    };
  }

  const col = item.resourceType === 'collection' ? collections.find((c) => c.id === item.resourceId) : null;
  const fld = item.resourceType === 'folder' ? folders.find((f) => f.id === item.resourceId) : null;
  const localVersion = col?.version ?? fld?.version ?? 1;
  const serverName = `${item.name} (Updated)`;

  return {
    syncId: item.id,
    resourceType: item.resourceType,
    resourceId: item.resourceId,
    name: item.name,
    locationPath,
    localVersion,
    serverVersion: localVersion + 1,
    serverUpdatedBy,
    serverUpdatedAt,
    changes: [
      {
        section: `${formatResourceTypeLabel(item.resourceType)} Name`,
        summary: 'Renamed on server by teammate',
        localValue: item.name,
        serverValue: serverName,
      },
    ],
    localRawJson: JSON.stringify(col ?? fld ?? item, null, 2),
    serverRawJson: JSON.stringify({ ...(col ?? fld ?? item), name: serverName, version: localVersion + 1 }, null, 2),
  };
}

export function buildConflictFromServerData(params: {
  item: PendingSyncRecord;
  serverVersion: number;
  serverUpdatedBy: string;
  serverUpdatedAt: string;
  serverData: Record<string, unknown> | null;
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
}): ConflictItemDetail {
  const { item, serverVersion, serverUpdatedBy, serverUpdatedAt, serverData, collections, folders, requests, environments } = params;
  const locationPath = buildResourceLocationPath(item, collections, folders, requests);
  const changes: ConflictFieldDiff[] = [];

  if (item.resourceType === 'request') {
    const localReq = requests.find((r) => r.id === item.resourceId);
    const srvTpl = (serverData?.template ?? {}) as SavedRequest['template'];
    const srvMethod = String(serverData?.method ?? localReq?.method ?? 'GET');
    const srvName = String(serverData?.name ?? item.name);

    if (localReq) {
      if (localReq.name !== srvName) {
        changes.push({
          section: 'Name',
          summary: 'Request name differs',
          localValue: localReq.name,
          serverValue: srvName,
        });
      }
      if (localReq.method !== srvMethod || localReq.template.url !== (srvTpl?.url ?? '')) {
        changes.push({
          section: 'Endpoint & Method',
          summary: 'URL or HTTP method changed',
          localValue: `${localReq.method} ${localReq.template.url || '(empty URL)'}`,
          serverValue: `${srvMethod} ${srvTpl?.url || '(empty URL)'}`,
        });
      }
      const headerRows = diffKeyValueLists(localReq.template.headers, srvTpl?.headers ?? []);
      if (headerRows.length > 0) {
        changes.push({ section: 'Headers', summary: `${headerRows.length} difference(s)`, rows: headerRows });
      }
      const paramRows = diffKeyValueLists(localReq.template.params, srvTpl?.params ?? []);
      if (paramRows.length > 0) {
        changes.push({ section: 'Params', summary: `${paramRows.length} difference(s)`, rows: paramRows });
      }
      if (JSON.stringify(localReq.template.body) !== JSON.stringify(srvTpl?.body)) {
        changes.push({
          section: 'Body',
          summary: 'Payload body changed',
          localValue: describeBody(localReq),
          serverValue: describeBody({ template: srvTpl }),
        });
      }
    }
    return {
      syncId: item.id,
      resourceType: 'request',
      resourceId: item.resourceId,
      name: item.name,
      locationPath,
      localVersion: localReq?.version ?? 1,
      serverVersion,
      serverUpdatedBy,
      serverUpdatedAt,
      changes: changes.length > 0 ? changes : [{ section: 'Version', summary: 'Server version updated', localValue: `v${localReq?.version ?? 1}`, serverValue: `v${serverVersion}` }],
      localRawJson: JSON.stringify(localReq ?? item, null, 2),
      serverRawJson: JSON.stringify(serverData ?? {}, null, 2),
    };
  }

  const localObj =
    item.resourceType === 'collection'
      ? collections.find((c) => c.id === item.resourceId)
      : item.resourceType === 'folder'
        ? folders.find((f) => f.id === item.resourceId)
        : environments.find((e) => e.id === item.resourceId);

  const localVer = (localObj && 'version' in localObj ? localObj.version : 1) ?? 1;
  const srvName = String(serverData?.name ?? item.name);
  if (localObj?.name !== srvName) {
    changes.push({
      section: 'Name',
      summary: 'Renamed on server',
      localValue: localObj?.name ?? item.name,
      serverValue: srvName,
    });
  }
  if (item.resourceType === 'environment' && Array.isArray(serverData?.variables)) {
    const localVars = (localObj as Environment | undefined)?.variables ?? [];
    const srvVars = serverData.variables as Array<{ key: string; value: string; enabled?: boolean }>;
    const varRows = diffKeyValueLists(localVars, srvVars);
    if (varRows.length > 0) {
      changes.push({
        section: 'Environment Variables',
        summary: `${varRows.length} variable difference(s)`,
        rows: varRows,
      });
    }
  }
  if (changes.length === 0) {
    changes.push({
      section: 'Order / Metadata',
      summary: 'Updated on server',
      localValue: `v${localVer}`,
      serverValue: `v${serverVersion}`,
    });
  }

  return {
    syncId: item.id,
    resourceType: item.resourceType,
    resourceId: item.resourceId,
    name: item.name,
    locationPath,
    localVersion: localVer,
    serverVersion,
    serverUpdatedBy,
    serverUpdatedAt,
    changes,
    localRawJson: JSON.stringify(localObj ?? item, null, 2),
    serverRawJson: JSON.stringify(serverData ?? {}, null, 2),
  };
}
