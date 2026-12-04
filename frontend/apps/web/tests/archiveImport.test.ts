import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  dryRunWorkspaceArchiveZip,
  extractRulesFromScript,
  normalizeTemplateVars,
  parseExternalCollections,
  parseExternalEnvironments,
} from '../src/lib/archiveImport.js';

describe('archiveImport', () => {
  it('converts <<var>> syntax to {{var}}', () => {
    expect(normalizeTemplateVars('<<base_url>>/api/<<version>>/users')).toBe(
      '{{base_url}}/api/{{version}}/users',
    );
  });

  it('parses external collections, strips saved responses & scripts, and maps auth/body', () => {
    const res = parseExternalCollections(
      [
        {
          name: 'Core API',
          data: { auth: { authType: 'bearer', authActive: true, token: '<<token>>' } },
          requests: [
            {
              name: 'Inherited Auth Req',
              method: 'GET',
              endpoint: '<<base_url>>/me',
              auth: { authType: 'inherit', authActive: true },
              params: [{ key: 'expand', value: 'true', active: true }],
              headers: [],
              preRequestScript: 'pw.env.set("x", "1")',
              responses: { ok: { status: 200, body: '{}' } },
            },
          ],
          folders: [
            {
              name: 'Upload',
              requests: [
                {
                  name: 'Upload Avatar',
                  method: 'POST',
                  endpoint: '<<base_url>>/avatar',
                  auth: { authType: 'oauth-2', authActive: true },
                  body: {
                    contentType: 'multipart/form-data',
                    body: [{ key: 'file', isFile: true, active: true, value: '' }],
                  },
                },
              ],
              folders: [],
            },
          ],
        },
      ],
      'ws-1',
    );

    expect(res.collections).toHaveLength(1);
    expect(res.folders).toHaveLength(1);
    expect(res.requests).toHaveLength(2);
    expect(res.requests[0]?.template.url).toBe('{{base_url}}/me');
    expect(res.requests[0]?.template.auth).toEqual({ type: 'bearer', token: '{{token}}' });
    expect(res.requests[1]?.template.auth).toEqual({ type: 'bearer', token: '{{access_token}}' });
    expect(res.requests[1]?.template.body.type).toBe('multipart');
    expect(res.strippedResponsesCount).toBe(1);
    expect(res.inertScriptsCount).toBe(1);
    expect(res.oauth2MappedCount).toBe(1);
  });

  it('splits secret environment variables into local overrides', () => {
    const envRes = parseExternalEnvironments(
      [
        {
          name: 'Staging',
          variables: [
            { key: 'base_url', initialValue: 'https://stg.api.local', currentValue: '', secret: false },
            { key: 'api_token', initialValue: '', currentValue: 'secret-xyz', secret: true },
          ],
        },
      ],
      'ws-1',
    );

    expect(envRes.environments).toHaveLength(1);
    const baseVar = envRes.environments[0]?.variables.find((v) => v.key === 'base_url');
    expect(baseVar?.value).toBe('https://stg.api.local');
    const sharedSecret = envRes.environments[0]?.variables.find((v) => v.key === 'api_token');
    expect(sharedSecret?.value).toBe('');
    const envId = envRes.environments[0]!.id;
    expect(envRes.localOverridesByEnvId[envId]?.[0]?.value).toBe('secret-xyz');
  });

  it('parses a multi-workspace zip archive and blocks path traversal', () => {
    const zipBytes = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          version: 1,
          workspaces: [{ id: 'w1', name: 'HRM-GO', folder: 'workspaces/hrm' }],
        }),
      ),
      'workspaces/hrm/collections.json': strToU8(
        JSON.stringify([{ name: 'Auth', folders: [], requests: [{ name: 'Login', method: 'POST', endpoint: '<<url>>/login' }] }]),
      ),
      'workspaces/hrm/environments.json': strToU8(
        JSON.stringify([{ name: 'Dev', variables: [{ key: 'url', initialValue: 'https://dev.local', secret: false }] }]),
      ),
      'workspaces/hrm/members.json': strToU8(
        JSON.stringify([
          { email: 'Dev.One@DataOn.com', displayName: 'Dev One', role: 'EDITOR' },
          { email: 'owner@dataon.com', displayName: null, role: 'OWNER' },
        ]),
      ),
    });

    const dryRun = dryRunWorkspaceArchiveZip(zipBytes);
    expect(dryRun.workspaces).toHaveLength(1);
    expect(dryRun.workspaces[0]?.workspace.name).toBe('HRM-GO');
    expect(dryRun.workspaces[0]?.requests[0]?.template.url).toBe('{{url}}/login');
    expect(dryRun.workspaces[0]?.members).toEqual([
      { email: 'dev.one@dataon.com', displayName: 'Dev One', role: 'editor' },
      { email: 'owner@dataon.com', displayName: null, role: 'owner' },
    ]);

    const evilZip = zipSync({
      '../evil.txt': strToU8('oops'),
      'manifest.json': strToU8('{"workspaces":[]}'),
    });
    expect(() => dryRunWorkspaceArchiveZip(evilZip)).toThrow(/Unsafe zip entry path/);
  });

  it('statically extracts pw.env.set rules from testScript into declarative extractors', () => {
    const script = `
      const data = pw.response.body.DATA;
      pw.env.set("token", data.jwt_token);
      pw.env.set("company_id", data.company_id);
    `;
    const rules = extractRulesFromScript(script);
    expect(rules).toHaveLength(2);
    expect(rules[0]?.jsonPath).toBe('DATA.jwt_token');
    expect(rules[0]?.targetVar).toBe('token');
    expect(rules[1]?.jsonPath).toBe('DATA.company_id');
    expect(rules[1]?.targetVar).toBe('company_id');
  });
});
