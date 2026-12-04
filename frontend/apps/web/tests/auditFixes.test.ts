import { describe, expect, it } from 'vitest';
import { createEmptyRequestTemplate } from '@api-space/shared';
import type { Collection, Environment, Folder, SavedRequest } from '@api-space/shared';
import type { PendingSyncRecord } from '../src/lib/db.js';
import { buildBeforeAfterRows, buildRequestSnapshot, computeSyncChangeSummary } from '../src/lib/syncDiff.js';
import { buildPullSummaryItems, type PullRemotePayload } from '../src/lib/pullSummary.js';
import { buildCreateNewImportPlan, buildSmartMergePlan } from '../src/lib/smartMergeImport.js';

describe('Detailed Diff, Pull Summary, and Import Audit Fixes', () => {
  const wsId = 'ws-audit';

  it('captures header value, param value, auth token, extractor, and location changes in request diff', () => {
    const reqBefore: SavedRequest = {
      id: 'r1',
      workspaceId: wsId,
      collectionId: 'c1',
      folderId: 'f1',
      name: 'Get Users',
      method: 'GET',
      template: {
        ...createEmptyRequestTemplate(),
        url: 'https://api.example.com/users',
        headers: [{ id: 'h1', key: 'X-Api-Key', value: 'v1', enabled: true }],
        params: [{ id: 'p1', key: 'page', value: '1', enabled: true }],
        auth: { type: 'bearer', token: 'tok-old' },
        extractors: [{ id: 'e1', jsonPath: 'data.token', targetVar: 'token', enabled: true }],
      },
      sortKey: 0,
      version: 1,
      updatedAt: '',
    };

    const reqAfter: SavedRequest = {
      ...reqBefore,
      folderId: 'f2',
      template: {
        ...reqBefore.template,
        headers: [{ id: 'h1', key: 'X-Api-Key', value: 'v2', enabled: true }],
        params: [{ id: 'p1', key: 'page', value: '2', enabled: false }],
        auth: { type: 'bearer', token: 'tok-new' },
        extractors: [{ id: 'e1', jsonPath: 'data.accessToken', targetVar: 'token', enabled: true }],
      },
    };

    const beforeSnap = buildRequestSnapshot(reqBefore);
    const afterSnap = buildRequestSnapshot(reqAfter);
    const summary = computeSyncChangeSummary('request', beforeSnap, afterSnap);
    const rows = buildBeforeAfterRows('request', beforeSnap, afterSnap);

    expect(summary).toEqual([
      'Moved location',
      'Params (1 → 1)',
      'Headers (1 → 1)',
      'Auth (bearer)',
      'Extractors',
    ]);
    expect(rows.map((r) => r.field)).toEqual(['Location', 'Params', 'Headers', 'Auth', 'Extractors']);
  });

  it('flags skippedStatus on pending/ignored pulled items and detects server-deleted items', () => {
    const cols: Collection[] = [
      { id: 'c1', workspaceId: wsId, name: 'General', sortKey: 0, version: 1 },
      { id: 'c-del', workspaceId: wsId, name: 'Removed Col', sortKey: 1, version: 1 },
    ];
    const flds: Folder[] = [];
    const reqs: SavedRequest[] = [
      {
        id: 'r-pending',
        workspaceId: wsId,
        collectionId: 'c1',
        folderId: null,
        name: 'Pending Req',
        method: 'GET',
        template: { ...createEmptyRequestTemplate(), url: 'https://api.example.com/local' },
        sortKey: 0,
        version: 1,
        updatedAt: '',
      },
      {
        id: 'r-deleted-srv',
        workspaceId: wsId,
        collectionId: 'c1',
        folderId: null,
        name: 'Gone On Server',
        method: 'GET',
        template: { ...createEmptyRequestTemplate(), url: 'https://api.example.com/gone' },
        sortKey: 1,
        version: 1,
        updatedAt: '',
      },
    ];
    const envs: Environment[] = [];

    const pull: PullRemotePayload = {
      collections: [{ id: 'c1', name: 'General' }],
      folders: [],
      requests: [
        {
          id: 'r-pending',
          collection_id: 'c1',
          folder_id: null,
          name: 'Pending Req',
          method: 'GET',
          template: { ...createEmptyRequestTemplate(), url: 'https://api.example.com/server' },
          sort_key: 0,
          version: 2,
          updated_at: '2026-11-29T00:00:00Z',
        },
      ],
      activeRequestIds: ['r-pending'],
      environments: [],
      environmentVariables: [],
    };

    const pendingItems: PendingSyncRecord[] = [
      {
        id: 'ws-audit:request:r-pending',
        workspaceId: wsId,
        resourceType: 'request',
        resourceId: 'r-pending',
        action: 'upsert',
        name: 'Pending Req',
        updatedAt: '',
      },
    ];

    const summary = buildPullSummaryItems(pull, cols, flds, reqs, envs, { pendingItems });
    const skippedItem = summary.find((s) => s.id === 'r-pending');
    const serverDeletedCol = summary.find((s) => s.id === 'c-del');
    const serverDeletedReq = summary.find((s) => s.id === 'r-deleted-srv');

    expect(skippedItem?.skippedStatus).toBe('pending');
    expect(serverDeletedCol?.action).toBe('server-deleted');
    expect(serverDeletedReq?.action).toBe('server-deleted');
  });

  it('preserves existing secret variable values during merge import and remaps FKs on create-new import', () => {
    const existingEnvs: Environment[] = [
      {
        id: 'env-1',
        workspaceId: wsId,
        name: 'Prod',
        variables: [{ id: 'v1', key: 'API_SECRET', value: 'keep-me', enabled: true, isSecret: true }],
      },
    ];
    const incomingRedactedEnvs: Environment[] = [
      {
        id: 'env-exp',
        workspaceId: wsId,
        name: 'Prod',
        variables: [{ id: 'v2', key: 'API_SECRET', value: '', enabled: true, isSecret: true }],
      },
    ];

    const mergePlan = buildSmartMergePlan(
      wsId,
      { collections: [], folders: [], requests: [], environments: existingEnvs },
      { collections: [], folders: [], requests: [], environments: incomingRedactedEnvs },
    );
    expect(mergePlan.changedIds.has('env-1')).toBe(false);

    const createPlan = buildCreateNewImportPlan(wsId, {
      collections: [{ id: 'orig-col', workspaceId: 'other', name: 'C1', sortKey: 0, version: 1 }],
      folders: [{ id: 'orig-fld', workspaceId: 'other', collectionId: 'orig-col', parentId: null, name: 'F1', sortKey: 0, version: 1 }],
      requests: [{ id: 'orig-req', workspaceId: 'other', collectionId: 'orig-col', folderId: 'orig-fld', name: 'R1', method: 'GET', template: createEmptyRequestTemplate(), sortKey: 0, version: 1, updatedAt: '' }],
      environments: incomingRedactedEnvs,
    });

    const newCol = createPlan.collections[0]!;
    const newFld = createPlan.folders[0]!;
    const newReq = createPlan.requests[0]!;

    expect(newCol.id).not.toBe('orig-col');
    expect(newFld.collectionId).toBe(newCol.id);
    expect(newReq.collectionId).toBe(newCol.id);
    expect(newReq.folderId).toBe(newFld.id);
    expect(createPlan.createdIds.has(newCol.id)).toBe(true);
    expect(createPlan.createdIds.has(newFld.id)).toBe(true);
    expect(createPlan.createdIds.has(newReq.id)).toBe(true);
  });
});
