import Dexie, { type Table } from 'dexie';
import type {
  Collection,
  Environment,
  EnvironmentVariable,
  Folder,
  SavedRequest,
  Workspace,
} from '@api-space/shared';
import type { RedactedHistoryEntry } from '@api-space/transport';

export const DEFAULT_LOCAL_WORKSPACE_ID = 'ws-local-personal';

export interface PersonalOverrideRecord {
  id: string; // `${environmentId}:${key}`
  environmentId: string;
  variable: EnvironmentVariable;
}

export interface PendingSyncSnapshot {
  name?: string;
  method?: string;
  url?: string;
  headerCount?: number;
  paramCount?: number;
  authType?: string;
  bodyType?: string;
  bodyPreview?: string;
  headersText?: string;
  paramsText?: string;
  authSummary?: string;
  extractorsText?: string;
  locationKey?: string;
  variableCount?: number;
  variablesText?: string;
}

export interface PendingSyncRecord {
  id: string; // `${workspaceId}:${resourceType}:${resourceId}`
  workspaceId: string;
  resourceType: 'collection' | 'folder' | 'request' | 'environment';
  resourceId: string;
  action: 'upsert' | 'delete';
  name: string;
  updatedAt: string;
  createdLocally?: boolean;
  baseVersion?: number;
  ignored?: boolean;
  changeSummary?: string[];
  beforeSnapshot?: PendingSyncSnapshot;
  parentCollectionId?: string;
  parentFolderId?: string | null;
}

class ApiSpaceLocalDb extends Dexie {
  workspaces!: Table<Workspace, string>;
  collections!: Table<Collection, string>;
  folders!: Table<Folder, string>;
  requests!: Table<SavedRequest, string>;
  environments!: Table<Environment, string>;
  personalOverrides!: Table<PersonalOverrideRecord, string>;
  history!: Table<RedactedHistoryEntry, string>;
  pendingSync!: Table<PendingSyncRecord, string>;

  constructor() {
    super('api_space_local_v1');
    this.version(1).stores({
      collections: 'id, sortKey',
      folders: 'id, collectionId, parentId, sortKey',
      requests: 'id, collectionId, folderId, sortKey',
      environments: 'id, name',
      personalOverrides: 'id, environmentId',
      history: 'id, workspaceId, createdAt',
    });

    this.version(2)
      .stores({
        workspaces: 'id, kind, createdAt',
        collections: 'id, workspaceId, sortKey',
        folders: 'id, workspaceId, collectionId, parentId, sortKey',
        requests: 'id, workspaceId, collectionId, folderId, sortKey',
        environments: 'id, workspaceId, name',
        personalOverrides: 'id, environmentId',
        history: 'id, workspaceId, createdAt',
      })
      .upgrade(async (tx) => {
        const defaultWs: Workspace = {
          id: DEFAULT_LOCAL_WORKSPACE_ID,
          name: 'Personal Workspace',
          kind: 'personal',
          createdAt: new Date().toISOString(),
        };
        await tx.table('workspaces').put(defaultWs);
        await tx.table('collections').toCollection().modify((c: Collection) => {
          if (!c.workspaceId) c.workspaceId = DEFAULT_LOCAL_WORKSPACE_ID;
        });
        await tx.table('folders').toCollection().modify((f: Folder) => {
          if (!f.workspaceId) f.workspaceId = DEFAULT_LOCAL_WORKSPACE_ID;
        });
        await tx.table('requests').toCollection().modify((r: SavedRequest) => {
          if (!r.workspaceId) r.workspaceId = DEFAULT_LOCAL_WORKSPACE_ID;
        });
        await tx.table('environments').toCollection().modify((e: Environment) => {
          if (!e.workspaceId) e.workspaceId = DEFAULT_LOCAL_WORKSPACE_ID;
        });
      });

    this.version(3).stores({
      workspaces: 'id, kind, createdAt',
      collections: 'id, workspaceId, sortKey',
      folders: 'id, workspaceId, collectionId, parentId, sortKey',
      requests: 'id, workspaceId, collectionId, folderId, sortKey',
      environments: 'id, workspaceId, name',
      personalOverrides: 'id, environmentId',
      history: 'id, workspaceId, createdAt',
      pendingSync: 'id, workspaceId, resourceType, updatedAt',
    });
  }
}

export const localDb = new ApiSpaceLocalDb();

export async function seedInitialLocalWorkspaceIfEmpty(): Promise<void> {
  const wsCount = await localDb.workspaces.count();
  if (wsCount === 0) {
    await localDb.workspaces.put({
      id: DEFAULT_LOCAL_WORKSPACE_ID,
      name: 'Personal Workspace',
      kind: 'personal',
      createdAt: new Date().toISOString(),
    });
  }

  const colCount = await localDb.collections.count();
  if (colCount > 0) return;

  const colId = 'col-starter';
  const folderId = 'fld-users';
  const envId = 'env-local-demo';

  await localDb.transaction(
    'rw',
    [localDb.collections, localDb.folders, localDb.requests, localDb.environments],
    async () => {
      await localDb.collections.put({
        id: colId,
        workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
        name: 'Starter Collection',
        sortKey: 0,
        version: 1,
      });
      await localDb.folders.put({
        id: folderId,
        workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
        collectionId: colId,
        parentId: null,
        name: 'Users & Auth',
        sortKey: 0,
        version: 1,
      });
      await localDb.requests.bulkPut([
        {
          id: 'req-get-users',
          workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
          collectionId: colId,
          folderId,
          name: 'List Users',
          method: 'GET',
          sortKey: 0,
          version: 1,
          updatedAt: new Date().toISOString(),
          template: {
            schemaVersion: 1,
            url: '{{base_url}}/users',
            params: [{ id: 'p1', key: '_limit', value: '5', enabled: true }],
            headers: [{ id: 'h1', key: 'Accept', value: 'application/json', enabled: true }],
            auth: { type: 'none' },
            body: { type: 'none' },
            timeoutMs: 30_000,
          },
        },
        {
          id: 'req-create-post',
          workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
          collectionId: colId,
          folderId: null,
          name: 'Create Post',
          method: 'POST',
          sortKey: 1,
          version: 1,
          updatedAt: new Date().toISOString(),
          template: {
            schemaVersion: 1,
            url: '{{base_url}}/posts',
            params: [],
            headers: [{ id: 'h1', key: 'Content-Type', value: 'application/json', enabled: true }],
            auth: { type: 'none' },
            body: {
              type: 'json',
              raw: JSON.stringify({ title: 'Hello API Space', body: 'Sample payload', userId: 1 }, null, 2),
            },
            timeoutMs: 30_000,
          },
        },
      ]);
      await localDb.environments.put({
        id: envId,
        workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
        name: 'JSONPlaceholder Demo',
        variables: [
          { id: 'v1', key: 'base_url', value: 'https://jsonplaceholder.typicode.com', enabled: true },
        ],
      });
    },
  );
}
