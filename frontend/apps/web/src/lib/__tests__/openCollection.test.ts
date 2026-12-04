import { describe, expect, it } from 'vitest';
import { createEmptyRequestTemplate, type Collection, type Environment, type Folder, type SavedRequest } from '@api-space/shared';
import {
  buildOpenCollectionFiles,
  dryRunImportOpenCollectionFiles,
  dryRunImportOpenCollectionYaml,
  dryRunImportOpenCollectionZip,
  exportOpenCollectionZip,
  isOpenCollectionZip,
} from '../openCollection.js';

describe('OpenCollection YAML import/export', () => {
  const sampleCollection: Collection = {
    id: 'col-1',
    workspaceId: 'ws-1',
    name: 'Payments API',
    sortKey: 0,
    version: 1,
  };

  const sampleFolders: Folder[] = [
    {
      id: 'fld-1',
      workspaceId: 'ws-1',
      collectionId: 'col-1',
      parentId: null,
      name: 'Orders',
      sortKey: 0,
      version: 1,
    },
    {
      id: 'fld-2',
      workspaceId: 'ws-1',
      collectionId: 'col-1',
      parentId: 'fld-1',
      name: 'Refunds',
      sortKey: 0,
      version: 1,
    },
  ];

  const tpl = createEmptyRequestTemplate();
  tpl.url = '{{baseUrl}}/orders';
  tpl.headers = [{ id: 'h1', key: 'Accept', value: 'application/json', enabled: true }];
  tpl.params = [{ id: 'p1', key: 'limit', value: '20', enabled: true }];
  tpl.auth = { type: 'bearer', token: '{{apiToken}}' };
  tpl.body = { type: 'json', raw: '{"amount":100}' };

  const sampleRequests: SavedRequest[] = [
    {
      id: 'req-1',
      workspaceId: 'ws-1',
      collectionId: 'col-1',
      folderId: 'fld-2',
      name: 'Create Refund',
      method: 'POST',
      template: tpl,
      sortKey: 0,
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  const sampleEnvs: Environment[] = [
    {
      id: 'env-1',
      workspaceId: 'ws-1',
      name: 'Production',
      version: 1,
      variables: [
        { id: 'v1', key: 'baseUrl', value: 'https://api.example.com', isSecret: false, enabled: true },
        { id: 'v2', key: 'apiToken', value: 'super-secret-value', isSecret: true, enabled: true },
      ],
    },
  ];

  it('round-trips collection, nested folders, request, and strips secret env values by default', () => {
    const files = buildOpenCollectionFiles({
      collections: [sampleCollection],
      folders: sampleFolders,
      requests: sampleRequests,
      environments: sampleEnvs,
    });

    expect(files['opencollection.yml']).toContain('Payments API');
    expect(files['Orders/folder.yml']).toContain('Orders');
    expect(files['Orders/Refunds/folder.yml']).toContain('Refunds');
    expect(files['Orders/Refunds/Create-Refund.yml']).toContain('POST');
    expect(files['environments/Production.yml']).not.toContain('super-secret-value');
    expect(files['environments/Production.yml']).toContain('apiToken');

    const imported = dryRunImportOpenCollectionFiles(files, 'ws-target');
    expect(imported.format).toBe('opencollection');
    expect(imported.collections).toHaveLength(1);
    expect(imported.collections[0]!.name).toBe('Payments API');
    expect(imported.folders).toHaveLength(2);
    expect(imported.requests).toHaveLength(1);
    expect(imported.requests[0]!.name).toBe('Create Refund');
    expect(imported.requests[0]!.method).toBe('POST');
    expect(imported.requests[0]!.template.url).toBe('{{baseUrl}}/orders');
    expect(imported.requests[0]!.template.auth).toEqual({ type: 'bearer', token: '{{apiToken}}' });
    expect(imported.requests[0]!.template.body).toEqual({ type: 'json', raw: '{"amount":100}' });
    expect(imported.environments).toHaveLength(1);
    const tokenVar = imported.environments[0]!.variables.find((v) => v.key === 'apiToken');
    expect(tokenVar?.isSecret).toBe(true);
    expect(tokenVar?.value).toBe('');
  });

  it('includes secret env values when includeSecrets is true and round-trips via zip', () => {
    const zipBytes = exportOpenCollectionZip(
      {
        collections: [sampleCollection],
        folders: sampleFolders,
        requests: sampleRequests,
        environments: sampleEnvs,
      },
      { includeSecrets: true },
    );

    expect(isOpenCollectionZip(zipBytes)).toBe(true);
    const imported = dryRunImportOpenCollectionZip(zipBytes, 'ws-target');
    const tokenVar = imported.environments[0]!.variables.find((v) => v.key === 'apiToken');
    expect(tokenVar?.value).toBe('super-secret-value');
  });

  it('imports single OpenCollection YAML request and warns about runtime scripts', () => {
    const raw = `
info:
  name: Get Orders
  type: http
  seq: 1
http:
  method: GET
  url: "{{baseUrl}}/orders?status=open"
  headers:
    - name: Authorization
      value: "Bearer {{token}}"
runtime:
  scripts:
    - type: tests
      code: "test('ok', () => {})"
`;
    const imported = dryRunImportOpenCollectionYaml(raw, 'ws-target', 'get-orders.yml');
    expect(imported.requests).toHaveLength(1);
    expect(imported.requests[0]!.name).toBe('Get Orders');
    expect(imported.requests[0]!.template.url).toBe('{{baseUrl}}/orders');
    expect(imported.requests[0]!.template.params[0]?.key).toBe('status');
    expect(imported.requests[0]!.template.params[0]?.value).toBe('open');
    expect(imported.warnings.some((w) => w.includes('runtime scripts'))).toBe(true);
  });
});
