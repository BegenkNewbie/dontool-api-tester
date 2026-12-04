import { describe, expect, it } from 'vitest';
import { createEmptyRequestTemplate } from '@api-space/shared';
import {
  dryRunImportJson,
  exportNativeV1,
  generateCurlCommand,
  parseCurlCommand,
} from '../src/lib/importExport.js';
import { buildSelectiveExport } from '../src/lib/selectiveExport.js';
import { buildSmartMergePlan } from '../src/lib/smartMergeImport.js';

describe('importExport', () => {
  it('imports Postman v2.1 with dry-run warnings and keeps scripts inert', () => {
    const postman = JSON.stringify({
      info: { name: 'Demo API' },
      event: [{ listen: 'prerequest', script: { exec: ['console.log(1)'] } }],
      item: [
        {
          name: 'Auth',
          item: [
            {
              name: 'Login',
              event: [{ listen: 'test', script: { exec: ['pm.test()'] } }],
              request: {
                method: 'POST',
                url: { raw: 'https://api.test/login?next=home', query: [{ key: 'next', value: 'home' }] },
                header: [{ key: 'Content-Type', value: 'application/json' }],
                body: { mode: 'raw', raw: '{"email":"a@b.com"}' },
              },
            },
          ],
        },
      ],
    });

    const result = dryRunImportJson(postman);
    expect(result.format).toBe('postman-v2.1');
    expect(result.collections).toHaveLength(1);
    expect(result.folders).toHaveLength(1);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]?.method).toBe('POST');
    expect(result.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('strips secret environment variables on native export', () => {
    const exported = exportNativeV1({
      collections: [],
      folders: [],
      requests: [],
      environments: [
        {
          id: 'e1',
          workspaceId: 'ws-local-personal',
          name: 'Prod',
          variables: [
            { id: 'v1', key: 'base_url', value: 'https://prod.test', enabled: true },
            { id: 'v2', key: 'api_key', value: 'super-secret', enabled: true, isSecret: true },
          ],
        },
      ],
    });

    expect(exported.environments[0]?.variables[1]?.value).toBe('');
    expect(exported.environments[0]?.variables[0]?.value).toBe('https://prod.test');
  });

  it('parses and generates redacted cURL commands safely', () => {
    const parsed = parseCurlCommand(
      'curl -X POST "https://api.test/items" -H "Authorization: Bearer tok123" -d \'{"a":1}\'',
    );
    expect(parsed.method).toBe('POST');
    expect(parsed.template.url).toBe('https://api.test/items');
    expect(parsed.template.body.type).toBe('json');

    const tpl = createEmptyRequestTemplate();
    tpl.url = 'https://api.test/items';
    tpl.auth = { type: 'bearer', token: 'secret-token' };
    const cmd = generateCurlCommand('GET', tpl, true);
    expect(cmd).toContain('[REDACTED]');
    expect(cmd).not.toContain('secret-token');
  });

  it('selectively exports a single request with its FK ancestor collection & folder chain', () => {
    const tpl = createEmptyRequestTemplate();
    const out = buildSelectiveExport(
      {
        collections: [
          { id: 'c1', workspaceId: 'w1', name: 'Employee', sortKey: 0, version: 1 },
          { id: 'c2', workspaceId: 'w1', name: 'Payroll', sortKey: 1, version: 1 },
        ],
        folders: [
          { id: 'f1', workspaceId: 'w1', collectionId: 'c1', parentId: null, name: 'Personal', sortKey: 0, version: 1 },
          { id: 'f2', workspaceId: 'w1', collectionId: 'c1', parentId: 'f1', name: 'Detail', sortKey: 0, version: 1 },
        ],
        requests: [
          { id: 'r1', workspaceId: 'w1', collectionId: 'c1', folderId: 'f2', name: 'Get Detail', method: 'POST', template: tpl, sortKey: 0, version: 1, updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'r2', workspaceId: 'w1', collectionId: 'c2', folderId: null, name: 'Run Payroll', method: 'POST', template: tpl, sortKey: 0, version: 1, updatedAt: '2026-01-01T00:00:00Z' },
        ],
        environments: [
          { id: 'e1', workspaceId: 'w1', name: 'QA', variables: [] },
        ],
      },
      {
        collectionIds: new Set(),
        folderIds: new Set(),
        requestIds: new Set(['r1']),
        environmentIds: new Set(['e1']),
      },
    );

    expect(out.collections.map((c) => c.id)).toEqual(['c1']);
    expect(out.folders.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(out.requests.map((r) => r.id)).toEqual(['r1']);
    expect(out.environments.map((e) => e.id)).toEqual(['e1']);
  });

  it('smart-merges across workspaces without deleting unrelated items and remaps new IDs', () => {
    const tpl = createEmptyRequestTemplate();
    const plan = buildSmartMergePlan(
      'ws-target',
      {
        collections: [{ id: 'c-tgt', workspaceId: 'ws-target', name: 'Employee', sortKey: 0, version: 2 }],
        folders: [{ id: 'f-tgt', workspaceId: 'ws-target', collectionId: 'c-tgt', parentId: null, name: 'Personal', sortKey: 0, version: 1 }],
        requests: [{ id: 'r-existing', workspaceId: 'ws-target', collectionId: 'c-tgt', folderId: 'f-tgt', name: 'Existing Req', method: 'GET', template: tpl, sortKey: 0, version: 1, updatedAt: '2026-01-01T00:00:00Z' }],
        environments: [{ id: 'e-tgt', workspaceId: 'ws-target', name: 'QA', variables: [{ id: 'v1', key: 'OLD_KEY', value: '1', enabled: true }] }],
      },
      {
        collections: [{ id: 'c-src', workspaceId: 'ws-source', name: 'Employee', sortKey: 0, version: 1 }],
        folders: [{ id: 'f-src', workspaceId: 'ws-source', collectionId: 'c-src', parentId: null, name: 'Personal', sortKey: 0, version: 1 }],
        requests: [{ id: 'r-new', workspaceId: 'ws-source', collectionId: 'c-src', folderId: 'f-src', name: 'New Req', method: 'POST', template: tpl, sortKey: 1, version: 1, updatedAt: '2026-01-01T00:00:00Z' }],
        environments: [{ id: 'e-src', workspaceId: 'ws-source', name: 'QA', variables: [{ id: 'v2', key: 'NEW_KEY', value: '2', enabled: true }] }],
      },
    );

    expect(plan.collections[0]?.id).toBe('c-tgt');
    expect(plan.folders[0]?.id).toBe('f-tgt');
    expect(plan.requests[0]?.id).not.toBe('r-new');
    expect(plan.requests[0]?.collectionId).toBe('c-tgt');
    expect(plan.requests[0]?.folderId).toBe('f-tgt');
    expect(plan.environments[0]?.variables.map((v) => v.key)).toEqual(['OLD_KEY', 'NEW_KEY']);
  });
});
