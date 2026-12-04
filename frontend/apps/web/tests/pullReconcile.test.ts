import { describe, expect, it } from 'vitest';
import { createEmptyRequestTemplate } from '@api-space/shared';
import type { Collection, Environment, Folder, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord } from '../src/lib/db.js';
import { findAutoReconcilablePendingItems, type PullRemoteDataPayload } from '../src/lib/pullReconcile.js';

describe('findAutoReconcilablePendingItems', () => {
  const wsId = 'ws-1';
  const baseTpl = { ...createEmptyRequestTemplate(), url: 'https://api.example.com/users' };

  const localCols: Collection[] = [
    { id: 'col-1', workspaceId: wsId, name: 'General', sortKey: 0, version: 1 },
  ];
  const localFolders: Folder[] = [
    { id: 'fld-1', workspaceId: wsId, collectionId: 'col-1', parentId: null, name: 'Auth', sortKey: 0, version: 1 },
  ];
  const localReqs: SavedRequest[] = [
    {
      id: 'req-same',
      workspaceId: wsId,
      collectionId: 'col-1',
      folderId: 'fld-1',
      name: 'Login',
      method: 'POST',
      template: baseTpl,
      sortKey: 0,
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'req-diff',
      workspaceId: wsId,
      collectionId: 'col-1',
      folderId: 'fld-1',
      name: 'Profile Edited',
      method: 'GET',
      template: { ...baseTpl, url: 'https://api.example.com/me/v2' },
      sortKey: 1,
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const localEnvs: Environment[] = [
    {
      id: 'env-same',
      workspaceId: wsId,
      name: 'DEV',
      variables: [{ id: 'v1', key: 'url', value: 'https://dev.example.com', enabled: true, isSecret: true }],
    },
  ];

  const pull: PullRemoteDataPayload = {
    collections: [{ id: 'col-1', workspace_id: wsId, name: 'General', sort_key: 0, version: 3 }],
    folders: [
      { id: 'fld-1', workspace_id: wsId, collection_id: 'col-1', parent_id: null, name: 'Auth', sort_key: 0, version: 2 },
    ],
    requests: [
      {
        id: 'req-same',
        workspace_id: wsId,
        collection_id: 'col-1',
        folder_id: 'fld-1',
        name: 'Login',
        method: 'POST',
        template: baseTpl,
        sort_key: 0,
        version: 4,
        updated_at: '2026-02-01T00:00:00.000Z',
      },
      {
        id: 'req-diff',
        workspace_id: wsId,
        collection_id: 'col-1',
        folder_id: 'fld-1',
        name: 'Profile',
        method: 'GET',
        template: { ...baseTpl, url: 'https://api.example.com/me' },
        sort_key: 1,
        version: 2,
        updated_at: '2026-02-01T00:00:00.000Z',
      },
    ],
    environments: [{ id: 'env-same', workspace_id: wsId, name: 'DEV', version: 2 }],
    environmentVariables: [
      { id: 'v1', workspace_id: wsId, environment_id: 'env-same', key: 'url', value: 'https://dev.example.com', enabled: true },
    ],
  };

  it('auto-resolves only non-ignored upsert items whose content is identical to server', () => {
    const pendingItems: PendingSyncRecord[] = [
      { id: 'ws-1:collection:col-1', workspaceId: wsId, resourceType: 'collection', resourceId: 'col-1', action: 'upsert', name: 'General', updatedAt: '' },
      { id: 'ws-1:folder:fld-1', workspaceId: wsId, resourceType: 'folder', resourceId: 'fld-1', action: 'upsert', name: 'Auth', updatedAt: '' },
      { id: 'ws-1:request:req-same', workspaceId: wsId, resourceType: 'request', resourceId: 'req-same', action: 'upsert', name: 'Login', updatedAt: '' },
      { id: 'ws-1:request:req-diff', workspaceId: wsId, resourceType: 'request', resourceId: 'req-diff', action: 'upsert', name: 'Profile Edited', updatedAt: '' },
      { id: 'ws-1:environment:env-same', workspaceId: wsId, resourceType: 'environment', resourceId: 'env-same', action: 'upsert', name: 'DEV', updatedAt: '' },
    ];

    const res = findAutoReconcilablePendingItems({ pendingItems, pull, localCols, localFolders, localReqs, localEnvs });

    expect(res.resolvedSyncIds).toEqual([
      'ws-1:collection:col-1',
      'ws-1:folder:fld-1',
      'ws-1:request:req-same',
      'ws-1:environment:env-same',
    ]);
    expect(res.resolvedSyncIds).not.toContain('ws-1:request:req-diff');
    expect(res.versionUpdates.cols[0]?.version).toBe(3);
    expect(res.versionUpdates.flds[0]?.version).toBe(2);
    expect(res.versionUpdates.reqs[0]?.version).toBe(4);
    expect(res.summaryItems.every((s) => s.action === 'auto-resolved')).toBe(true);
  });

  it('never auto-resolves ignored items or delete actions', () => {
    const pendingItems: PendingSyncRecord[] = [
      { id: 'ws-1:request:req-same', workspaceId: wsId, resourceType: 'request', resourceId: 'req-same', action: 'upsert', name: 'Login', updatedAt: '', ignored: true },
      { id: 'ws-1:collection:col-1', workspaceId: wsId, resourceType: 'collection', resourceId: 'col-1', action: 'delete', name: 'General', updatedAt: '' },
    ];

    const res = findAutoReconcilablePendingItems({ pendingItems, pull, localCols, localFolders, localReqs, localEnvs });
    expect(res.resolvedSyncIds).toEqual([]);
    expect(res.summaryItems).toEqual([]);
  });
});
